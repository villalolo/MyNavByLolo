"use strict";
// CODEX-100: « Centrer sur la route » on the IGN satellite background fits the route bounding box
// with the same 10 % margins as the PDF fit, instead of re-centring on the waypoint mean at the
// current zoom.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCalibration, pdfToGeographic } = require("../js/geography.mjs");
const { fitSatelliteRouteView } = require("../js/route-map-viewport.mjs");
const { webMercatorProject } = require("../js/satellite-map.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const transform = parseCalibration(JSON.parse(read("maps/marseille-2026.calibration.json"))).transform;
const geographicRoute = name => JSON.parse(read(`nav/saved-routes/${name}.json`)).waypoints
    .map(waypoint => ({ ...waypoint, ...pdfToGeographic(transform, waypoint.x, waypoint.y) }));

// Screen position of a point relative to the view centre, at a fractional satellite zoom.
function offset(point, view) {
    const p = webMercatorProject(point.latitude, point.longitude, view.zoom);
    const c = webMercatorProject(view.center.latitude, view.center.longitude, view.zoom);
    return { x: p.x - c.x, y: p.y - c.y };
}

function assertFramed(points, view, width, height) {
    const offsets = points.map(point => offset(point, view));
    const xs = offsets.map(o => o.x), ys = offsets.map(o => o.y);
    // Bounding-box centre is the view centre.
    assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2) < 1e-6, "horizontal bbox centre");
    assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2) < 1e-6, "vertical bbox centre");
    // Every waypoint inside the view, leaving a 10 % margin of the route span on each side.
    const halfW = (width / 2) / 1.2 + 1e-6, halfH = (height / 2) / 1.2 + 1e-6;
    for (const o of offsets) assert.ok(Math.abs(o.x) <= halfW && Math.abs(o.y) <= halfH, "waypoint inside the margins");
    // The limiting axis is filled exactly (padded route span = viewport size).
    const fillX = (Math.max(...xs) - Math.min(...xs)) * 1.2 / width, fillY = (Math.max(...ys) - Math.min(...ys)) * 1.2 / height;
    assert.ok(Math.abs(Math.max(fillX, fillY) - 1) < 1e-9, "route fills the limiting axis");
}

for (const name of ["lfng-lfme", "tour-de-CTR", "Bezier-Candi"]) {
    test(`${name}: satellite fit frames every waypoint with margins around the bounding-box centre`, () => {
        const points = geographicRoute(name);
        if (name === "Bezier-Candi") assert.ok(points.some(point => point.extrapolated), "fixture precondition: extrapolated points");
        for (const [width, height] of [[900, 600], [600, 800], [1400, 700]]) {
            const view = fitSatelliteRouteView(points, width, height);
            assert.equal(view.limited, false);
            assert.ok(view.zoom >= 6 && view.zoom <= 19);
            assertFramed(points, view, width, height);
        }
    });
}

test("the fit centre differs from the waypoint mean on an uneven loop", () => {
    const points = geographicRoute("tour-de-CTR");
    const view = fitSatelliteRouteView(points, 900, 600);
    const meanLat = points.reduce((s, p) => s + p.latitude, 0) / points.length;
    const meanLon = points.reduce((s, p) => s + p.longitude, 0) / points.length;
    assert.ok(Math.hypot(view.center.latitude - meanLat, view.center.longitude - meanLon) > 1e-4);
});

test("single and coincident points keep the supplied zoom; empty and invalid input give no fit", () => {
    const one = { latitude: 43.6, longitude: 3.9 };
    assert.deepEqual(fitSatelliteRouteView([one], 800, 600, { singlePointZoom: 11.5 }),
        { center: { latitude: 43.6, longitude: 3.9 }, zoom: 11.5, limited: false });
    const same = fitSatelliteRouteView([one, { ...one }, { ...one }], 800, 600, { singlePointZoom: 14 });
    assert.equal(same.zoom, 14);
    assert.ok(Math.abs(same.center.latitude - 43.6) < 1e-9 && Math.abs(same.center.longitude - 3.9) < 1e-9);
    assert.equal(fitSatelliteRouteView([], 800, 600), null);
    assert.equal(fitSatelliteRouteView([null, null], 800, 600), null);
    assert.equal(fitSatelliteRouteView([one], 0, 600), null);
});

test("zoom is clamped to the IGN range 6–19 and an over-wide route is reported as limited", () => {
    const tiny = fitSatelliteRouteView([{ latitude: 43.6, longitude: 3.9 }, { latitude: 43.60001, longitude: 3.90001 }], 900, 600);
    assert.equal(tiny.zoom, 19);
    assert.equal(tiny.limited, false);
    const wide = fitSatelliteRouteView([{ latitude: 35, longitude: -20 }, { latitude: 60, longitude: 40 }], 900, 600);
    assert.equal(wide.zoom, 6);
    assert.equal(wide.limited, true);
});

test("a route across the antimeridian is fitted contiguously", () => {
    const view = fitSatelliteRouteView([{ latitude: -17, longitude: 179.5 }, { latitude: -18, longitude: -179.5 }], 900, 600);
    assert.ok(Math.abs(Math.abs(view.center.longitude) - 180) < 1e-6);
    assert.ok(view.zoom > 8);
});

// Runs the real centerRouteViewport()/centerSatelliteRouteViewport() source from app.js.
function runCenter({ waypoints, points, width = 900, height = 600, zoom = 15, hidden = false }) {
    const app = read("js/app.js");
    const source = app.slice(app.indexOf("async function centerRouteViewport"),
        app.indexOf('document.getElementById("centerRoute").addEventListener'));
    const calls = [];
    const context = vm.createContext({
        fitSatelliteRouteView, waypoints, mapLoadPromise: Promise.resolve(), satelliteBackground: true,
        routeSatelliteElement: { hidden, clientWidth: width, clientHeight: height },
        routeSatelliteMap: { getView: () => ({ center: { latitude: 0, longitude: 0 }, zoom }),
            setView: (center, nextZoom) => calls.push({ center, zoom: nextZoom }) },
        calibratedRoutePoints: () => points, status: { textContent: "" },
        waitForRenderIdle: async () => { throw new Error("PDF branch must not run"); }
    });
    vm.runInContext(source, context);
    return context.centerRouteViewport({ waitForMap: true }).then(() => ({ calls, status: context.status.textContent }));
}

test("app.js: Centrer sur la route in satellite mode applies the bounding-box fit, including after a route load", async () => {
    const points = geographicRoute("lfng-lfme");
    const { calls, status } = await runCenter({ waypoints: points, points });
    assert.equal(calls.length, 1);
    const expected = fitSatelliteRouteView(points, 900, 600);
    assert.deepEqual(calls[0], { center: expected.center, zoom: expected.zoom });
    assert.equal(status, "");
    const app = read("js/app.js");
    assert.match(app, /await centerRouteViewport\(\{ waitForMap: true \}\)/, "route loading still auto-centres through the same path");
});

test("app.js: empty route does nothing, single point keeps the current zoom, over-wide route shows the status", async () => {
    assert.equal((await runCenter({ waypoints: [], points: [] })).calls.length, 0);
    const single = await runCenter({ waypoints: [{}], points: [{ latitude: 43.6, longitude: 3.9 }], zoom: 12.5 });
    assert.equal(single.calls[0].zoom, 12.5);
    const wide = [{ latitude: 35, longitude: -20 }, { latitude: 60, longitude: 40 }];
    const limited = await runCenter({ waypoints: wide, points: wide });
    assert.equal(limited.calls[0].zoom, 6);
    assert.match(limited.status, /Zoom minimal atteint/);
});
