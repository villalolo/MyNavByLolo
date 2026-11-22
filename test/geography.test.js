"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const geo = require("../js/geography.mjs");
const navigationSheet = require("../js/navigation-sheet.mjs");
const windNavigation = require("../js/wind-navigation.mjs");
const sidebarDomains = require("../js/sidebar-domains.mjs");
const viewportRender = require("../js/viewport-render.mjs");
const pdfContentFilter = require("../js/pdf-content-filter.mjs");
const waypointOrder = require("../js/waypoint-order.mjs");
const waypointAltitude = require("../js/waypoint-altitude.mjs");
const poiMapReadiness = require("../js/poi-map-readiness.mjs");
const { createServer } = require("../server.js");
const near = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);

// Fixed compatibility fixture: tests must not depend on the user's saved calibration.
const legacyCalibration = () => ({
    map: "marseille-2026.pdf", page: 3, calibrationType: "latitude-scale",
    latitudeSpanDegrees: 0.5, verticalDistanceNM: 30,
    points: {
        A: { x: 208, y: 1277 }, B: { x: 207, y: 645 },
        C: { x: 661, y: 644 }, D: { x: 664, y: 1275 }
    }
});

// Entirely synthetic equatorial controls, NOT coordinates of the Marseille chart.
const synthetic = () => ({
    map: "marseille-2026.pdf", page: 3, calibrationType: "latitude-scale",
    latitudeSpanDegrees: 0.5, verticalDistanceNM: 30,
    points: {
        A: { x: 200, y: 1200, latitude: 0, longitude: 0 },
        B: { x: 200, y: 600, latitude: 0.5, longitude: 0 },
        C: { x: 600, y: 600, latitude: 0.5, longitude: 1 / 3 },
        D: { x: 600, y: 1200, latitude: 0, longitude: 1 / 3 }
    }
});

test("degrees/minutes signs, comma and decimal conversion", () => {
    near(geo.degreesMinutesToDecimal("43", "30.000", "N", "latitude"), 43.5);
    near(geo.degreesMinutesToDecimal("43", "30,000", "S", "latitude"), -43.5);
    near(geo.degreesMinutesToDecimal("004", "15", "E", "longitude"), 4.25);
    near(geo.degreesMinutesToDecimal("004", "15", "W", "longitude"), -4.25);
    assert.equal(geo.degreesMinutesToDecimal("90", "0", "N", "latitude"), 90);
    assert.equal(geo.degreesMinutesToDecimal("180", "0", "W", "longitude"), -180);
});

test("invalid degrees, minutes, hemispheres and polar limits are rejected", () => {
    for (const minutes of ["60", "60.001", "-1", "", "NaN", "1e1", "1,2.3", "Infinity"]) {
        assert.throws(() => geo.degreesMinutesToDecimal("43", minutes, "N", "latitude"));
    }
    for (const args of [["91", "0", "N", "latitude"], ["181", "0", "E", "longitude"],
        ["90", ".1", "N", "latitude"], ["180", "0.001", "W", "longitude"],
        ["43.5", "0", "N", "latitude"], ["43", "0", "E", "latitude"], ["4", "0", "S", "longitude"]]) {
        assert.throws(() => geo.degreesMinutesToDecimal(...args));
    }
});

test("aviation coordinate display and degree carry", () => {
    assert.equal(geo.formatCoordinate(43.6457, "latitude"), "43° 38.742' N");
    assert.equal(geo.formatCoordinate(4.20525, "longitude"), "004° 12.315' E");
    assert.equal(geo.formatCoordinate(-43.5, "latitude"), "43° 30.000' S");
    assert.equal(geo.formatCoordinate(-4.25, "longitude"), "004° 15.000' W");
    assert.equal(geo.formatCoordinate(12.999999, "longitude"), "013° 00.000' E");
    assert.equal(geo.formatCoordinate(null, "latitude"), "—");
});

test("all four controls recover known affine coordinates and flag extrapolation", () => {
    const { points, transform } = geo.parseCalibration(synthetic());
    for (const control of points) {
        const result = geo.pdfToGeographic(transform, control.x, control.y);
        near(result.latitude, control.latitude);
        near(result.longitude, control.longitude);
    }
    const center = geo.pdfToGeographic(transform, 400, 900);
    near(center.latitude, 0.25);
    near(center.longitude, 1 / 6);
    assert.equal(center.extrapolated, false);
    assert.equal(geo.pdfToGeographic(transform, 800, 900).extrapolated, true);
    near(transform.maxResidualNM, 0);
    // At the centered point, the affine intercept is the four-control mean.
    const changed = synthetic();
    changed.points.D.longitude += 0.004;
    near(geo.pdfToGeographic(geo.parseCalibration(changed).transform, 400, 900).longitude, 1 / 6 + 0.001);
});

test("rotated chart derives true north from controls, not PDF vertical", () => {
    const points = Object.values(synthetic().points).map(p => ({ ...p, x: 1500 - p.y, y: p.x }));
    const transform = geo.buildLocalGeoTransform(points);
    const start = geo.pdfToGeographic(transform, 300, 200);
    const end = geo.pdfToGeographic(transform, 900, 200); // Horizontal PDF leg is true north.
    near(geo.initialTrueBearing(start, end), 0);
    near(geo.pdfToGeographic(transform, 600, 400).latitude, 0.25);
});

test("degenerate, crossed, incomplete geographic controls are rejected or disabled", () => {
    const data = synthetic();
    data.points.D.latitude = data.points.C.latitude;
    data.points.D.longitude = data.points.C.longitude;
    assert.throws(() => geo.parseCalibration(data, { strict: true }));
    assert.equal(geo.parseCalibration(data).transform, null);
    const partial = synthetic();
    delete partial.points.C.latitude;
    assert.throws(() => geo.parseCalibration(partial, { strict: true }));
    assert.equal(geo.parseCalibration(partial).document.verticalDistanceNM, 30);
    assert.ok(geo.parseCalibration(partial).warning);
    const crossed = synthetic();
    [crossed.points.B, crossed.points.C] = [crossed.points.C, crossed.points.B];
    assert.throws(() => geo.parseCalibration(crossed, { strict: true }));
});

test("local longitude unwrapping across the antimeridian", () => {
    const data = synthetic();
    data.points.A.longitude = data.points.B.longitude = 179.9;
    data.points.C.longitude = data.points.D.longitude = -179.9;
    near(Math.abs(geo.pdfToGeographic(geo.parseCalibration(data).transform, 400, 900).longitude), 180);
});

test("initial true bearings north, east, south and west", () => {
    const start = { latitude: 0, longitude: 0 };
    for (const [latitude, longitude, expected] of [[1, 0, 0], [0, 1, 90], [-1, 0, 180], [0, -1, 270]]) {
        near(geo.initialTrueBearing(start, { latitude, longitude }), expected);
    }
    assert.equal(geo.initialTrueBearing(start, start), null);
    assert.equal(geo.initialTrueBearing(start, { latitude: 0, longitude: 180 }), null);
});

test("bearing normalization and rounded north never display 360 degrees", () => {
    const bearing = geo.initialTrueBearing({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: -0.00001 });
    assert.ok(bearing > 359 && bearing < 360);
    assert.equal(geo.formatTrueBearing(bearing), "000°T");
    assert.equal(geo.formatTrueBearing(72.1), "072°T");
    assert.equal(geo.formatTrueBearing(3), "003°T");
    assert.equal(geo.formatTrueBearing(359), "359°T");
    assert.equal(geo.formatTrueBearing(null), "—");
});

test("haversine agrees with independently known equatorial quarter circumference", () => {
    near(geo.geographicDistanceNM({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 90 }),
        Math.PI * 6371008.8 / (2 * 1852), 1e-8);
    assert.equal(geo.geographicDistanceNM({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0 }), 0);
});

test("legacy calibration fixture loads with unchanged scale and no invented geography", () => {
    const legacy = legacyCalibration();
    const result = geo.parseCalibration(legacy);
    assert.equal(result.transform, null);
    assert.equal(result.warning, "");
    assert.equal(result.document.verticalDistanceNM, 30);
    const [a, b, c, d] = result.points;
    near(30 / ((Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - d.x, c.y - d.y)) / 2), 0.047505640245541735);
});

test("waypoint order and outbound true tracks remain independent of stored derived fields", () => {
    const waypoints = [
        { name: "A", x: 200, y: 1200 }, { name: "B", x: 200, y: 600 }, { name: "C", x: 600, y: 600 }
    ];
    geo.updateWaypointGeography(waypoints, geo.parseCalibration(synthetic()).transform);
    assert.deepEqual(waypoints.map(p => p.name), ["A", "B", "C"]);
    near(waypoints[0].trueTrack, 0);
    near(waypoints[1].trueTrack, geo.initialTrueBearing(waypoints[1], waypoints[2]));
    assert.equal(waypoints[2].trueTrack, null);
    near(waypoints[2].latitude, 0.5);
    geo.updateWaypointGeography(waypoints, null);
    assert.ok(waypoints.every(p => p.latitude === null && p.longitude === null && p.trueTrack === null));
});

test("outbound tracks handle empty/single routes and route-end mutations", () => {
    const transform = geo.parseCalibration(synthetic()).transform;
    const points = [];
    geo.updateWaypointGeography(points, transform);
    assert.deepEqual(points, []);
    points.push({ id: "a", x: 200, y: 1200 });
    geo.updateWaypointGeography(points, transform);
    assert.equal(points[0].trueTrack, null);
    points.push({ id: "b", x: 200, y: 600 });
    geo.updateWaypointGeography(points, transform);
    near(points[0].trueTrack, 0);
    assert.equal(points[1].trueTrack, null);
    points.push({ id: "c", x: 600, y: 600 });
    geo.updateWaypointGeography(points, transform);
    near(points[0].trueTrack, geo.initialTrueBearing(points[0], points[1]));
    near(points[1].trueTrack, geo.initialTrueBearing(points[1], points[2]));
    assert.equal(points[2].trueTrack, null);
    points.pop();
    geo.updateWaypointGeography(points, transform);
    assert.equal(points[1].trueTrack, null);
});

test("CODEX-002 insertion recalculates outbound tracks on both sides", () => {
    const transform = geo.parseCalibration(synthetic()).transform;
    const points = [{ id: "a", x: 200, y: 1200 }, { id: "b", x: 200, y: 600 },
        { id: "c", x: 600, y: 600 }];
    waypointOrder.insertWaypoint(points, { id: "x", x: 400, y: 900 }, "b");
    geo.updateWaypointGeography(points, transform);
    assert.deepEqual(points.map(point => point.id), ["a", "x", "b", "c"]);
    for (let i = 0; i < points.length - 1; i++) {
        near(points[i].trueTrack, geo.initialTrueBearing(points[i], points[i + 1]));
    }
    assert.equal(points.at(-1).trueTrack, null);
});

test("displayed PDF distances/times stay primary; report synthetic geographic differences", t => {
    const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const transform = geo.parseCalibration(synthetic()).transform;
    const context = vm.createContext({
        refreshTimerMarkers() {},
        updateWindIndicator() {},
        ...navigationSheet, ...windNavigation, ...waypointOrder,
        reverseRoute: { checked: false }, returnWaypoints: [],
        updateWaypointGeography: geo.updateWaypointGeography, geographicTransform: transform,
        waypoints: [], aircraftSpeed: { value: "90" }, canonicalSpeedKt: 90,
        distanceUnit: { value: "NM" }, displayedDistance: value => value, nmPerPdfUnit: 0.05,
        fuelConsumption: { value: "18", setCustomValidity() {} }, fuelConsumptionError: {}, totalFuelElement: {},
        totalDistanceElement: {}, totalTimeElement: {},
        windDirection: { value: "0", setCustomValidity() {} },
        windSpeed: { value: "0", setCustomValidity() {} },
        magneticDeclination: { value: "0", setCustomValidity() {} },
        windError: {}, magneticDeclinationError: {}, canonicalWindSpeedKt: 0
    });
    vm.runInContext(source.slice(source.indexOf("function calculateNavigation()"), source.indexOf("// SPEED CHANGE")), context);
    // Analytic PDF lengths: 600, 400, sqrt(600²+400²) units at 0.05 NM/unit.
    for (const [label, end, expected] of [
        ["north", { x: 200, y: 600 }, 30], ["east", { x: 600, y: 1200 }, 20],
        ["diagonal", { x: 600, y: 600 }, Math.sqrt(1300)]
    ]) {
        context.waypoints = [{ x: 200, y: 1200 }, end];
        vm.runInContext("calculateNavigation()", context);
        near(end.legDistance, expected);
        assert.equal(context.totalDistanceElement.textContent, expected.toFixed(1) + " NM");
        if (label === "north") assert.equal(context.totalTimeElement.textContent, "20:00");
        const difference = end.geographicLegDistance - end.legDistance;
        assert.ok(Math.abs(difference) < 0.03);
        t.diagnostic(`Synthetic ${label}: PDF ${end.legDistance.toFixed(6)} NM; geographic ${end.geographicLegDistance.toFixed(6)} NM; delta ${difference.toFixed(6)} NM (${(100 * difference / end.legDistance).toFixed(4)}%).`);
    }
});

test("calibration API saves only its fixed file, validates data, and preserves legacy route files", async t => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "mynavai-geo-test-"));
    fs.mkdirSync(path.join(root, "maps"));
    const target = path.join(root, "maps", "marseille-2026.calibration.json");
    const legacy = legacyCalibration();
    fs.writeFileSync(target, JSON.stringify(legacy));
    const server = createServer({ root });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
        assert.match(path.basename(root), /^mynavai-geo-test-/);
        fs.rmSync(root, { recursive: true, force: true });
    });
    const put = data => fetch(base + "/api/calibration", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
    });
    assert.equal((await fetch(base + "/api/calibration")).status, 200);
    const data = synthetic();
    data.filename = "../other.json";
    assert.equal((await put(data)).status, 200);
    assert.equal(fs.existsSync(path.join(root, "other.json")), false);
    const disk = JSON.parse(fs.readFileSync(target));
    assert.deepEqual(disk.points, synthetic().points);
    assert.equal(disk.geographicTransform, "local-affine-v1");
    assert.equal(disk.filename, undefined);
    assert.deepEqual(await (await fetch(base + "/api/calibration")).json(), disk);
    const before = fs.readFileSync(target, "utf8");
    for (const bad of [{ ...data, map: "../other.json" }, { ...data, page: 1 }, { ...data, verticalDistanceNM: 0 },
        { ...data, points: { ...data.points, D: { ...data.points.D, latitude: 91 } } },
        { ...data, points: { ...data.points, D: { x: 600, y: 1200 } } }]) {
        assert.equal((await put(bad)).status, 422);
        assert.equal(fs.readFileSync(target, "utf8"), before);
    }
    assert.equal((await fetch(base + "/api/calibration/other.json", { method: "PUT" })).status, 404);
    assert.equal((await fetch(base + "/api/calibration", { method: "DELETE" })).status, 405);
    const oldRoute = { format: "mynavai-route", version: 1, name: "Old route", map: "marseille-2026.pdf", page: 3, speedKt: 90,
        waypoints: [{ name: "A", altitudeFt: 2000, x: 200, y: 1200 }, { name: "B", altitudeFt: 2500, x: 200, y: 600 }] };
    const routePath = path.join(root, "nav", "saved-routes", "Old-route.json");
    fs.writeFileSync(routePath, JSON.stringify(oldRoute));
    const loaded = await (await fetch(base + "/api/routes/Old-route.json")).json();
    assert.deepEqual(loaded.waypoints.map(({ altitude, altitudeReference }) => ({ altitude, altitudeReference })), [
        { altitude: 2000, altitudeReference: null }, { altitude: 2500, altitudeReference: null }
    ]);
    geo.updateWaypointGeography(loaded.waypoints, geo.parseCalibration(disk).transform);
    near(loaded.waypoints[0].trueTrack, 0);
    assert.equal(loaded.waypoints[1].trueTrack, null);
    assert.deepEqual(loaded.waypoints.map(p => p.name), ["A", "B"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(routePath)), oldRoute);
    assert.equal((await put(legacy)).status, 200); // Scale-only API compatibility.
    const outside = path.join(root, "outside-calibration.json");
    fs.renameSync(target, outside);
    fs.linkSync(outside, target);
    assert.equal((await put(synthetic())).status, 403);
    assert.equal((await fetch(base + "/api/calibration")).status, 403);
    assert.deepEqual(JSON.parse(fs.readFileSync(outside)), geo.parseCalibration(legacy).document);
});

test("manual calibration UI validates each click, cancels safely, saves and reloads decimal coordinates", async () => {
    class Element {
        constructor() { this.value = ""; this.textContent = ""; this.style = {}; this.handlers = {}; this.children = []; this.open = false; }
        addEventListener(name, handler) { this.handlers[name] = handler; }
        appendChild(child) { this.children.push(child); }
        replaceChildren(...children) { this.children = children; }
        insertBefore(child) { this.children.unshift(child); }
        setAttribute() {}
        setCustomValidity() {}
        querySelector() { return new Element(); }
        getContext() { return {}; }
        getBoundingClientRect() { return { left: 10, top: 20 }; }
        showModal() { this.open = true; }
        close() { this.open = false; }
        focus() {}
        select() {}
        reset() {
            for (const id of ["latitudeDegrees", "latitudeMinutes", "longitudeDegrees", "longitudeMinutes"]) get(id).value = "";
            get("latitudeHemisphere").value = "N";
            get("longitudeHemisphere").value = "E";
        }
    }
    const elements = new Map();
    const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
    let saved = legacyCalibration();
    let rejectSave = false, puts = 0;
    const context = vm.createContext({
        ...geo, ...navigationSheet, ...windNavigation, ...sidebarDomains, ...viewportRender, ...pdfContentFilter,
        ...waypointAltitude, ...waypointOrder, ...poiMapReadiness, ...require("../js/route-time-markers.mjs"),
        ...require('../js/map-measurement.mjs'),
        Option: function(text, value) { return { textContent: text, value }; },
        pdfjsLib: { GlobalWorkerOptions: {}, OPS: {} },
        document: { getElementById: get, createElement: () => new Element(), createElementNS: () => new Element(), querySelectorAll: () => [] },
        console: { log() {}, table() {}, error() {} }, crypto: { randomUUID: () => "test-id" }, window: { confirm: () => true, addEventListener() {} },
        fetch: async (url, options) => {
            if (url === "/api/calibration") {
                assert.equal(options.method, "PUT");
                puts++;
                if (rejectSave) return Response.json({ error: "Synthetic write failure" }, { status: 500 });
                saved = geo.parseCalibration(JSON.parse(options.body), { strict: true }).document;
                return Response.json({ saved: "maps/marseille-2026.calibration.json" });
            }
            assert.equal(url, "/maps/marseille-2026.calibration.json");
            return Response.json(saved);
        }
    });
    get("distanceUnit").value = "NM";
    get("speedUnit").value = "kt";
    get("windDirection").value = "0";
    get("windSpeed").value = "0";
    get("magneticDeclination").value = "0";
    let source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    source = source.slice(0, source.indexOf("routeAction(() => updateSavedRouteList());"))
        .replace(/import[\s\S]*?from\s+"[^"]+";/g, "");
    vm.runInContext(source, context);
    await vm.runInContext("loadCalibration()", context);
    const oldScale = vm.runInContext("nmPerPdfUnit", context);
    vm.runInContext("pdfPage = {}; zoom = 2; waypoints = [{name:'A',altitude:2000,x:200,y:1200}, {name:'B',altitude:2000,x:200,y:600}];", context);
    get("aircraftSpeed").value = "90";
    const click = p => get("pdfCanvas").handlers.click({ clientX: 10 + p.x * 2, clientY: 20 + p.y * 2 });
    const enter = (latitudeMinutes, longitudeMinutes) => {
        get("latitudeDegrees").value = "0"; get("latitudeMinutes").value = latitudeMinutes;
        get("longitudeDegrees").value = "0"; get("longitudeMinutes").value = longitudeMinutes;
        get("calibrationForm").handlers.submit({ preventDefault() {} });
    };
    get("calibrateBtn").handlers.click();
    click(synthetic().points.A);
    enter("60", "0");
    assert.ok(get("calibrationPointError").textContent);
    assert.equal(get("calibrationDialog").open, true);
    assert.equal(vm.runInContext("calibrationDraft.length", context), 0);
    get("calibrationDialog").handlers.cancel({ preventDefault() {} });
    assert.equal(vm.runInContext("nmPerPdfUnit", context), oldScale);
    assert.equal(vm.runInContext("geographicTransform", context), null);
    get("calibrateBtn").handlers.click();
    const controls = Object.values(synthetic().points);
    for (let i = 0; i < 4; i++) {
        click(controls[i]);
        assert.ok(get("calibrationPointTitle").textContent.includes("ABCD"[i]));
        enter(i === 1 || i === 2 ? "30,000" : "0", i >= 2 ? "20.000" : "0");
        assert.equal(get("calibrationDialog").open, false);
        if (i < 3) assert.equal(vm.runInContext("nmPerPdfUnit", context), oldScale);
    }
    assert.equal(vm.runInContext("calibrationMode", context), false);
    assert.equal(get("saveCalibration").disabled, false);
    near(vm.runInContext("waypoints[1].latitude", context), 0.5);
    near(vm.runInContext("waypoints[0].trueTrack", context), 0);
    assert.equal(vm.runInContext("waypoints[1].trueTrack", context), null);
    assert.equal(get("totalDistance").textContent, "30.0 NM");
    assert.equal(get("totalTime").textContent, "20:00");
    assert.equal(puts, 0); // Completion does not silently write the file.
    rejectSave = true;
    await get("saveCalibration").handlers.click();
    assert.equal(vm.runInContext("calibrationDirty", context), true);
    assert.equal(get("saveCalibration").disabled, false);
    rejectSave = false;
    await get("saveCalibration").handlers.click();
    assert.equal(get("saveCalibration").disabled, true);
    near(saved.points.B.latitude, 0.5);
    near(saved.points.C.longitude, 1 / 3);
    assert.equal(saved.points.D.x, 600); // Clicks at zoom 2 saved at zoom 1.
    vm.runInContext("geographicTransform = null", context);
    await vm.runInContext("loadCalibration()", context);
    vm.runInContext("calculateNavigation()", context);
    near(vm.runInContext("waypoints[0].trueTrack", context), 0);
    assert.equal(vm.runInContext("waypoints[1].trueTrack", context), null);
});
