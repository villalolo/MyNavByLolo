"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const { createServer, validateRoute } = require("../server.js");
const { validateAircraft } = require("../server.js");
const { updateWaypointGeography } = require("../js/geography.mjs");
const navigationSheet = require("../js/navigation-sheet.mjs");
const fuelPlan = require("../js/fuel-plan.mjs");
const windNavigation = require("../js/wind-navigation.mjs");
const waypointOrder = require("../js/waypoint-order.mjs");

const route = (name = "Candillargues - Nîmes") => ({
    format: "mynavai-route", version: 1, name,
    map: "marseille-2026.pdf", page: 3, speedKt: 90,
    waypoints: [
        { name: "Départ", altitudeFt: 2000, x: 208, y: 1277 },
        { name: "Arrivée", altitudeFt: 2500, x: 207, y: 645 }
    ]
});

async function fixture(t) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "mynavai-test-"));
    const server = createServer({ root });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        // Only remove this test's freshly allocated directory, never project route storage.
        assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
        assert.match(path.basename(root), /^mynavai-test-/);
        fs.rmSync(root, { recursive: true, force: true });
    });
    const request = async (url, options) => {
        const response = await fetch(base + url, {
            ...options, headers: { Connection: "close", ...options?.headers }
        });
        return { status: response.status, data: await response.json() };
    };
    const save = (value, overwrite = false) => request("/api/routes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route: value, overwrite })
    });
    return { root, server, base, request, save, directory: path.join(root, "nav", "saved-routes") };
}

test("disk CRUD, overwrite confirmation, derived values omitted, restart persistence", async t => {
    const f = await fixture(t);
    assert.ok(fs.statSync(f.directory).isDirectory());
    const value = route();
    value.availablePassengerWeightKg = 185.6;
    Object.assign(value.waypoints[1], { legDistance: 999, cumulativeDistance: 999, time: "+99:99" });
    value.filename = "../../outside.json";
    const saved = await f.save(value);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.filename, "Candillargues-Nimes.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.directory, saved.data.filename))), validateRoute(route()));
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.directory, saved.data.filename))).availablePassengerWeightKg, undefined);
    assert.deepEqual((await f.request("/api/routes")).data.routes, [saved.data]);
    assert.deepEqual((await f.request("/api/routes/" + saved.data.filename)).data, validateRoute(route()));
    assert.equal((await f.save(value)).status, 409);
    value.speedKt = 120;
    assert.equal((await f.save(value, true)).status, 200);
    assert.equal((await f.request("/api/routes/" + saved.data.filename)).data.speedKt, 120);
    await new Promise(resolve => { f.server.close(resolve); f.server.closeAllConnections(); });
    await new Promise(resolve => f.server.listen(Number(new URL(f.base).port), "127.0.0.1", resolve));
    assert.equal((await f.request("/api/routes")).data.routes.length, 1);
    assert.equal((await f.request("/api/routes/" + saved.data.filename, { method: "DELETE" })).status, 200);
    assert.equal((await f.request("/api/routes/" + saved.data.filename)).status, 404);
    assert.deepEqual(fs.readdirSync(f.directory), []);
});

test("safe filenames, accents, reserved names, collisions, concurrent saves", async t => {
    const f = await fixture(t);
    const first = await f.save(route("Été")), second = await f.save(route("Ete"));
    assert.equal(first.data.filename, "Ete.json");
    assert.match(second.data.filename, /^Ete-[a-f0-9]{12}\.json$/);
    for (const name of ["../../CON", "CON", "東京", "a\\b:c*?", "__proto__", "été"]) {
        const result = await f.save(route(name));
        assert.equal(result.status, 200, name);
        assert.match(result.data.filename, /^[A-Za-z0-9][A-Za-z0-9_-]*\.json$/);
        assert.equal(path.dirname(path.resolve(f.directory, result.data.filename)), f.directory);
    }
    const results = await Promise.all([f.save(route("Concurrent")), f.save(route("Concurrent"))]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal((await f.save(route("Ete"), true)).data.filename, second.data.filename);
});

test("invalid route payloads and malformed JSON never create files", async t => {
    const f = await fixture(t);
    const invalid = [null, [], {}, { ...route(), version: 2 }, { ...route(), name: " " },
        { ...route(), name: "x".repeat(51) }, { ...route(), map: "../secret.pdf" },
        { ...route(), page: 1 }, { ...route(), speedKt: "90" },
        { ...route(), speedKt: 0 }, { ...route(), speedKt: 501 },
        { ...route(), waypoints: [] }, { ...route(), waypoints: [null] },
        ...[{ name: "" }, { altitudeFt: -1 }, { altitudeFt: 20001 }, { x: null },
            { x: -1 }, { x: 2864 }, { y: 1872 }].map(change => ({
            ...route(), waypoints: [{ ...route().waypoints[0], ...change }]
        }))];
    for (const value of invalid) assert.equal((await f.save(value)).status, 422);
    assert.throws(() => validateRoute({ ...route(), speedKt: Infinity }));
    assert.throws(() => validateRoute({ ...route(), waypoints: [{ ...route().waypoints[0], x: NaN }] }));
    assert.equal((await f.request("/api/routes", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{broken"
    })).status, 400);
    assert.equal((await f.request("/api/routes", { method: "POST", body: "{}" })).status, 415);
    assert.deepEqual(fs.readdirSync(f.directory), []);
});

test("oversized request returns 413", async t => {
    const f = await fixture(t);
    const result = await f.request("/api/routes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ padding: "x".repeat(1024 * 1024) })
    });
    assert.equal(result.status, 413);
    assert.deepEqual(fs.readdirSync(f.directory), []);
});

test("invalid on-disk files are reported and preserved", async t => {
    const f = await fixture(t);
    fs.writeFileSync(path.join(f.directory, "Broken.json"), "{invalid");
    assert.equal((await f.request("/api/routes")).data.warnings.length, 1);
    assert.equal((await f.request("/api/routes/Broken.json")).status, 422);
    assert.match((await f.save(route("Broken"), true)).data.filename, /^Broken-[a-f0-9]{12}\.json$/);
    assert.equal(fs.readFileSync(path.join(f.directory, "Broken.json"), "utf8"), "{invalid");
});

test('printed legs pair effective origins and destinations in both directions and units', () => {
    const ui = returnRouteClient();
    for (const reverse of [false, true]) {
        toggleReturn(ui, reverse);
        for (const unit of ['NM', 'km']) {
            ui.element('distanceUnit').value = unit;
            ui.element('distanceUnit').handlers.change();
            ui.context.window.handlers.beforeprint();
            const points = ui.context.getEffectiveWaypoints();
            const rows = ui.element('printWaypointRows').children;
            assert.equal(rows.length, points.length * 2);
            assert.equal(ui.element('printReturnRoute').hidden, !reverse);
            assert.equal(ui.element('printLeftLegDistanceUnit').textContent, unit);
            const bearing = value => String(Math.round(value) % 360).padStart(3, '0') + '°';
            points.forEach((wp, i) => {
                const waypoint = rows[i * 2];
                assert.equal(waypoint.className, 'navigationWaypointRow');
                assert.equal(waypoint.children.length, 8);
                assert.equal(waypoint.children[0].textContent, String(i + 1));
                assert.equal(waypoint.children[1].textContent, wp.name);
                assert.equal(waypoint.children[1].colSpan, 3);
                assert.equal(waypoint.children[2].textContent, 'F');
                assert.equal(waypoint.children[2].className, 'navigationHandwritingCell navigationFtaCell');
                assert.equal(waypoint.children[3].textContent, 'A');
                assert.equal(waypoint.children[3].className, 'navigationHandwritingCell navigationAtaCell');
                assert.equal(waypoint.children[4].textContent, '');
                assert.equal(waypoint.children[4].className, 'navigationHandwritingCell navigationRadioCell');
                assert.equal(waypoint.children[5].textContent,
                    `${require('../js/waypoint-altitude.mjs').formatWaypointAltitude(wp.altitude, wp.altitudeReference)} (QNH = ${wp.qnh ?? 1013.25} hPa)`);
                if (i === points.length - 1) return;
                const leg = rows[i * 2 + 1];
                assert.equal(leg.className, 'navigationLegRow');
                assert.equal(leg.children.length, 8);
                assert.deepEqual(leg.children.map(cell => cell.textContent), [
                    '', bearing(wp.magneticHeading) + '/' + bearing(wp.trueTrack),
                    navigationSheet.distanceFromNM(points[i+1].legDistance, unit).toFixed(1),
                    ui.context.formatFlightTime(points[i+1].legTimeHours * 3600).replace(/^\+/, ''), '', '', '', ''
                ]);
            });
            assert.equal(rows.at(-2).className, 'navigationWaypointRow');
            const total = rows.at(-1);
            assert.equal(total.className, 'navigationTotalRow');
            assert.equal(total.children.length, 8);
            assert.deepEqual(total.children.map(cell => cell.textContent), [
                '', 'TOTAL', ui.element('totalDistance').textContent,
                ui.element('totalTime').textContent, '', '', '', ''
            ]);
        }
    }
});

test('printed navigation HTML defines only the requested left columns before unchanged right headings', () => {
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const heading = html.match(/<thead><tr>([\s\S]*?)<\/tr><\/thead>/)[1];
    assert.match(heading, /<th scope="col"><\/th><th scope="col">CM\/RV<\/th>/);
    assert.match(heading, /DISTANCE<br>\(<span id="printLeftLegDistanceUnit">NM<\/span>\)/);
    assert.match(heading, /<th scope="col">ETE<\/th><th scope="col">FTA<\/th><th scope="col">ATA<\/th>/);
    assert.match(heading, /ATA<\/th>\s*<th scope="col">RADIO<\/th>\s*<th scope="col" class="navigationAltitudeCell">Altitude planifiée<\/th>/);
    assert.match(heading, /Altitude planifiée<\/th>\s*<th scope="col" class="navigationCompactCell">Passage<\/th>/);
    assert.doesNotMatch(heading, /<th scope="col">(?:RV|CV|CM)<br>/);
    assert.doesNotMatch(heading, /(?:Branche|Cumul|Temps branche)/);
    const print = html.match(/<section id="navigationPrintSheet"[\s\S]*?<\/section>/)[0];
    assert.doesNotMatch(print, /(?:Fv moyen|<dt>Consommation|Distance totale|>VS<|class="printSpeed")/);
    assert.equal((print.match(/<col class=/g) || []).length, 10);
    assert.equal((heading.match(/<th scope=/g) || []).length, 10);
    assert.equal((html.match(/class="navigationPrintTable"/g) || []).length, 1);
    assert.equal((html.match(/id="navigationPrintSheet"/g) || []).length, 1);
    assert.match(print, /<dt>Navigation :<\/dt><dd id="printNavigationType">/);
    const screen = html.slice(0, html.indexOf('<section id="navigationPrintSheet"'));
    for (const id of ['baseFactor', 'fuelConsumption', 'totalDistance'])
        assert.ok(screen.includes(`id="${id}"`));
});

test('compact print labels and removed blocks leave application labels intact', () => {
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const print = html.match(/<section id="navigationPrintSheet"[\s\S]*?<\/section>/)[0];
    const labels = [...print.matchAll(/<dt>(.*?)<\/dt>/g)].map(match => match[1]);
    assert.deepEqual(labels, ['Immatriculation', 'TAS', 'Navigation :', 'Vent :', 'Dm',
        'Carburant total consommé', 'Devis carburant', 'Poids dispo', 'Fb (min/Nm)', 'Fb (min/Km)']);
    assert.doesNotMatch(print, /printAircraftName|printAircraftBlock|printTime|printNavigationNote|Vent météorologique|Route vraie :/);
    assert.match(print, />E95\(l\)<\/th>/);
    assert.doesNotMatch(print, /Carburant consommé/);
    const screen = html.slice(0, html.indexOf('<section id="navigationPrintSheet"'));
    assert.match(screen, /Vitesse vraie \(TAS\)/);
    assert.match(screen, /DM — Déclinaison magnétique/);
    assert.match(screen, /Nom \/ Type/);
    assert.doesNotMatch(screen, /\bRADIO\b|printRadio|navigationRadioCell/);
    const css = fs.readFileSync(path.join(__dirname, '../css/style.css'), 'utf8');
    const printCss = css.slice(css.indexOf('@media print'));
    for (const [name, weight] of Object.entries({number:3, course:7, distance:4, ete:4,
        fta:3, ata:3, radio:10, altitude:16, passage:5, consumed:4})) {
        assert.ok(printCss.includes(`--print-${name}: ${weight};`));
        assert.ok(printCss.includes(`width: calc(var(--print-${name}) * 1%)`));
    }
    assert.match(printCss, /\.navigationCompactCell\s*{\s*padding-left: 0.5mm;\s*padding-right: 0.5mm;/);
});

test('independent blank ATIS forms follow the supplied merged-cell reference around navigation', () => {
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const forms = [...html.matchAll(/<table class="printAtis printAtis(Departure|Arrival)"[^>]*>([\s\S]*?)<\/table>/g)];
    assert.equal(forms.length, 2);
    const navigationStart = html.indexOf('<table class="navigationPrintTable">');
    const navigationEnd = html.indexOf('</table>', navigationStart);
    assert.ok(forms[0].index < navigationStart && forms[1].index > navigationEnd);
    assert.equal(forms[0][2].replace('DÉPART','CONTEXT'), forms[1][2].replace('ARRIVÉE','CONTEXT'));
    for (const [, , form] of forms) {
        const labels = [...form.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map(match=>match[1]);
        assert.deepEqual(labels.slice(1), ['Info','Heure','App/CFU','Sunset','Pt Rosée','Vent ° / Kt',
            'Visi','T°','QNH','Remarques','ATIS','Clearance','Horamètre','Bloc Départ']);
        assert.equal((form.match(/<tr /g) || []).length, 3);
        assert.match(form, /<th colspan="2">App\/CFU<\/th>/);
        assert.match(form, /<td rowspan="2"><\/td>/);
        assert.match(form, /<th>Clearance<\/th><td><\/td><td colspan="3"><\/td><th>Horamètre<\/th><td colspan="2"><\/td><th>Bloc Départ<\/th><td colspan="2"><\/td>/);
        assert.ok([...form.matchAll(/<td[^>]*>(.*?)<\/td>/g)].every(match=>match[1] === ''));
        assert.doesNotMatch(form, /input|contenteditable|printWaypointRows/);
    }
    const screen = html.slice(0, html.indexOf('<section id="navigationPrintSheet"'));
    assert.doesNotMatch(screen, /printAtis|Horamètre|Bloc Départ/);
    const css = fs.readFileSync(path.join(__dirname, '../css/style.css'), 'utf8');
    assert.match(css, /\.printAtisDeparture\s*{ margin-bottom: 3mm; }/);
    assert.match(css, /\.printAtisArrival\s*{ margin-top: 3mm; }/);
    assert.match(css, /width: calc\(\(100% - 1px\) \* var\(--print-atis-span\) \/ var\(--print-column-total\) \+ 0.5px\)/);
});

test('navigation type follows planned fuel return independently of display direction with one table', () => {
    const ui = returnRouteClient();
    for (const reverse of [false, true]) {
        toggleReturn(ui, reverse);
        for (const planned of [false, true, false]) {
            ui.element('includeReturnFuel').checked = planned;
            ui.element('includeReturnFuel').handlers.change();
            const before = JSON.stringify(ui.context.getEffectiveWaypoints());
            ui.context.window.handlers.beforeprint();
            assert.equal(ui.element('printNavigationType').textContent, planned ? 'ALLER-RETOUR' : 'ALLER SIMPLE');
            assert.equal(JSON.stringify(ui.context.getEffectiveWaypoints()), before);
            const rows = ui.element('printWaypointRows').children;
            assert.equal(rows.filter(row => row.className === 'navigationWaypointRow').length, 3);
            assert.equal(rows.filter(row => row.className === 'navigationTotalRow').length, 1);
            assert.ok(rows.filter(row => row.className === 'navigationWaypointRow').every(row => row.children.length === 8));
        }
    }
});

function rawRequest(base, pathname, method = "GET", headers = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(base);
        const req = http.request({ hostname: url.hostname, port: url.port, path: pathname, method, headers }, res => {
            res.resume();
            res.on("end", () => resolve(res.statusCode));
        });
        req.on("error", reject);
        req.end();
    });
}

test("path traversal, arbitrary files, external origins/hosts and wrong methods blocked", async t => {
    const f = await fixture(t);
    for (const pathname of ["/api/routes/../secret.json", "/api/routes/%2e%2e%2fsecret.json",
        "/api/routes/%2e%2e%5csecret.json", "/api/routes/C:%5csecret.json", "/api/routes/x.json%00",
        "/api/routes/a/b.json", "/api/routes/CON.json", "/%2e%2e/server.js", "/api/routes/%ZZ"]) {
        for (const method of ["GET", "DELETE"]) assert.equal(await rawRequest(f.base, pathname, method), 400, pathname);
    }
    for (const pathname of ["/server.js", "/package.json", "/CODEX.md", "/nav/saved-routes/a.json", "/node_modules/@napi-rs/canvas/package.json"]) {
        assert.equal(await rawRequest(f.base, pathname), 404);
    }
    assert.equal(await rawRequest(f.base, "/api/routes", "GET", { Host: "evil.example:3000" }), 403);
    assert.equal(await rawRequest(f.base, "/api/routes", "POST", { Origin: "https://evil.example" }), 403);
    assert.equal(await rawRequest(f.base, "/api/routes", "GET", { "Sec-Fetch-Site": "cross-site" }), 403);
    assert.equal(await rawRequest(f.base, "/api/routes", "PUT"), 405);
});

test("hard links and directory junctions cannot escape route storage", async t => {
    const f = await fixture(t);
    const outside = path.join(f.root, "outside.json");
    fs.writeFileSync(outside, JSON.stringify(route("Outside")));
    fs.linkSync(outside, path.join(f.directory, "Linked.json"));
    assert.equal((await f.request("/api/routes/Linked.json")).status, 403);
    assert.equal((await f.request("/api/routes/Linked.json", { method: "DELETE" })).status, 403);
    assert.equal((await f.request("/api/routes")).data.warnings.length, 1);
    fs.unlinkSync(path.join(f.directory, "Linked.json"));
    const destination = path.join(f.root, "outside-directory");
    fs.mkdirSync(destination);
    fs.rmdirSync(f.directory); // Known empty test directory.
    fs.symlinkSync(destination, f.directory, process.platform === "win32" ? "junction" : "dir");
    try {
        assert.equal((await f.request("/api/routes")).status, 403);
        assert.equal((await f.save(route())).status, 403);
        assert.deepEqual(fs.readdirSync(destination), []);
    } finally {
        fs.unlinkSync(f.directory);
        fs.mkdirSync(f.directory);
    }
});

test("static allowlist serves required assets, JavaScript MIME types and HEAD", async t => {
    const f = await fixture(t);
    const assets = {
        "index.html": "text/html", "css/style.css": "text/css", "js/app.js": "text/javascript",
        "maps/marseille-2026.pdf": "application/pdf", "maps/marseille-2026.calibration.json": "application/json",
        "js/viewport-render.mjs": "text/javascript", "js/waypoint-order.mjs": "text/javascript",
        "js/map-context-geo.mjs": "text/javascript",
        "js/pdf-content-filter.mjs": "text/javascript", "js/navigation-sheet.mjs": "text/javascript",
        "js/fuel-plan.mjs": "text/javascript",
        "js/wind-navigation.mjs": "text/javascript", "js/sidebar-domains.mjs": "text/javascript",
        "js/waypoint-altitude.mjs": "text/javascript",
        "js/poi-model.mjs": "text/javascript", "js/poi-view.mjs": "text/javascript",
        "js/poi-overlay.mjs": "text/javascript", "js/poi-corridor.mjs": "text/javascript",
        "js/poi-projection.mjs": "text/javascript", "css/poi.css": "text/css",
        "js/poi-map-readiness.mjs": "text/javascript",
        "node_modules/pdfjs-dist/build/pdf.mjs": "text/javascript",
        "node_modules/pdfjs-dist/build/pdf.worker.mjs": "text/javascript"
    };
    for (const [filename, type] of Object.entries(assets)) {
        const target = path.join(f.root, filename);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, "fixture asset");
        const response = await fetch(f.base + "/" + filename);
        assert.equal(response.status, 200);
        assert.ok(response.headers.get("content-type").startsWith(type));
        assert.equal(await response.text(), "fixture asset");
    }
    const head = await fetch(f.base + "/", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
});

// Real event handlers/navigation with a minimal DOM stub; not a browser rendering test.
function client(base, legacy = null) {
    const elements = new Map();
    const element = id => {
        if (!elements.has(id)) elements.set(id, {
            value: "", checked: false, textContent: "", disabled: false, options: [], files: [], handlers: {}, children: [],
            hidden: true, style: {}, clientWidth: 1200,
            addEventListener(type, handler) { this.handlers[type] = handler; },
            focus() {},
            querySelectorAll(selector) { return selector === ".navLogPreviewPage" ? [element("navigationPrintSheet")] : []; },
            setCustomValidity(message) { this.validationMessage = message; },
            attributes: {},
            setAttribute(key, value) { this.attributes[key] = value; },
            replaceChildren(...options) { this.children = options; this.options = options; this.value = options[0]?.value || ""; },
            appendChild(child) { this.children.push(child); },
            add(option) { this.options.push(option); if (option.selected) this.value = option.value; },
            get selectedOptions() { return this.options.filter(option => option.value === this.value); }
        });
        return elements.get(id);
    };
    element("fuelConsumption").value = "18";
    element("distanceUnit").value = "NM";
    element("speedUnit").value = "kt";
    element("aircraftSpeed").value = "90";
    element("windDirection").value = "0";
    element("windSpeed").value = "0";
    element("magneticDeclination").value = "0";
    element("waypointQnh").value = "1013.25";
    const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const centerSnapshots = [];
    let context;
        context = vm.createContext({
        ...navigationSheet, ...fuelPlan, ...windNavigation, ...waypointOrder, ...require("../js/route-time-markers.mjs"),
        ...require("../js/waypoint-altitude.mjs"),
        routeWeatherLocations: () => [], weatherSnapshot: null,
        // app.js declares `let currentCalculationModel = null;` near its top, outside the slices this
        // harness evaluates; prepareNavigationSheet() and calculateNavigation() read and assign it.
        currentCalculationModel: null,
        document: { getElementById: element, querySelector: () => null, body: { classList: { add() {}, remove() {} } }, addEventListener() {},
            createElement: () => ({ textContent: "", children: [], appendChild(child) { this.children.push(child); } }) },
        Option: function(text, value, defaultSelected, selected) { return { textContent: text, value, selected }; },
        fetch: (url, options) => fetch(base + url, options),
        window: { confirm: () => true, handlers: {}, printCalls: 0,
            addEventListener(type, handler) { this.handlers[type] = handler; }, print() { this.printCalls++; } },
        console: { error() {} }, crypto: { randomUUID },
        localStorage: { getItem: () => legacy,
            setItem() { assert.fail("Legacy storage must remain untouched"); },
            removeItem() { assert.fail("Legacy storage must remain untouched"); } },
        status: element("status"), aircraftSpeed: element("aircraftSpeed"), MAP_PAGE: 3,
        totalDistanceElement: element("totalDistance"), totalTimeElement: element("totalTime"),
        totalFuelElement: element("totalFuel"), fuelConsumption: element("fuelConsumption"),
        fuelConsumptionError: element("fuelConsumptionError"),
        distanceUnit: element("distanceUnit"), speedUnit: element("speedUnit"),
        speedUnitLabel: element("speedUnitLabel"), baseFactor: element("baseFactor"),
        baseFactorUnit: element("baseFactorUnit"), baseFactorError: element("baseFactorError"),
        windDirection: element("windDirection"), windSpeed: element("windSpeed"),
        windSpeedUnitLabel: element("windSpeedUnitLabel"), magneticDeclination: element("magneticDeclination"),
        windError: element("windError"), magneticDeclinationError: element("magneticDeclinationError"),
        canonicalSpeedKt: 90, canonicalWindSpeedKt: 0,
        nmPerPdfUnit: 0.047505640245541735, waypoints: [], geographicTransform: null,
        updateWaypointGeography,
        displayedDistance: value => navigationSheet.distanceFromNM(value, element("distanceUnit").value),
        setCanonicalSpeedKt(value) {
            context.canonicalSpeedKt = value;
            const displayed = navigationSheet.speedFromKt(value, element("speedUnit").value);
            element("aircraftSpeed").value = navigationSheet.formatEditableNumber(displayed);
            element("baseFactor").value = navigationSheet.baseFactorFromSpeed(displayed).toFixed(3);
            element("windSpeed").value = navigationSheet.formatEditableNumber(
                navigationSheet.speedFromKt(context.canonicalWindSpeedKt, element("speedUnit").value));
            element("windSpeedUnitLabel").textContent = element("speedUnit").value;
        },
        syncSpeedControls() {
            context.setCanonicalSpeedKt(context.canonicalSpeedKt);
            element("speedUnitLabel").textContent = element("speedUnit").value;
            element("baseFactorUnit").textContent = element("speedUnit").value === "kt" ? "min/NM" : "min/km";
        },
        updateWaypointList() {}, drawOverlay() {},
        centerRouteViewport: async options => centerSnapshots.push({
            options,
            waypointNames: context.waypoints.map(waypoint => waypoint.name),
            totalDistance: element("totalDistance").textContent
        })
    });
    context.measurement = require('../js/map-measurement.mjs').createMapMeasurement({
        overlay: { children: [], replaceChildren() { this.children = []; }, appendChild(node) { this.children.push(node); },
            ownerDocument: { createElementNS: () => ({ setAttribute() {} }) } },
        button: element('mapMeasure'), getTransform: () => context.geographicTransform,
        getUnit: () => element('distanceUnit').value, getZoom: () => context.zoom ?? 1
    });
    vm.runInContext(source.slice(source.indexOf("function updateWindIndicator()"), source.indexOf("// SPEED CHANGE")), context);
    vm.runInContext(source.slice(source.indexOf("aircraftSpeed.addEventListener("), source.indexOf("function drawOverlay()")), context);
    vm.runInContext(source.slice(source.indexOf("let routeTimer ="), source.indexOf("const LEGACY_ROUTE_STORAGE_KEY")), context);
    vm.runInContext(source.slice(source.indexOf("const LEGACY_ROUTE_STORAGE_KEY"), source.indexOf("routeAction(() => updateSavedRouteList());")), context);
    return { context, element, centerSnapshots, click: id => element(id).handlers.click() };
}

test('RADIO stays blank and printing adds no route or waypoint persistence fields', async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base);
    const before = JSON.stringify(ui.context.waypoints);
    ui.context.window.handlers.beforeprint();
    assert.equal(JSON.stringify(ui.context.waypoints), before);
    const rows = ui.element('printWaypointRows').children.filter(row => row.className === 'navigationWaypointRow');
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.children[4].textContent === '' &&
        row.children[4].className === 'navigationHandwritingCell navigationRadioCell'));
    await ui.click('saveRoute');
    const filename = ui.element('savedRoutes').value;
    const stored = JSON.parse(fs.readFileSync(path.join(f.directory, filename), 'utf8'));
    assert.doesNotMatch(JSON.stringify(stored), /"[^"\n]*(?:radio|frequency|atis|clearance|horametre|horameter|sunset)[^"\n]*"\s*:/i);
    for (const wp of stored.waypoints)
        assert.deepEqual(Object.keys(wp).sort(), ['altitude', 'altitudeReference', 'id', 'name', 'qnh', 'x', 'y']);
    await ui.click('loadRoute');
    ui.context.window.handlers.beforeprint();
    assert.ok(ui.element('printWaypointRows').children.filter(row => row.className === 'navigationWaypointRow')
        .every(row => row.children[4].textContent === ''));
});

test('temporary measurement is absent from saved JSON, survives failed loading and clears on successful loading', async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base), m = ui.context.measurement;
    const routeBefore = JSON.stringify(ui.context.waypoints);
    m.start({ x: 500, y: 500 }); m.add({ x: 700, y: 800 });
    assert.equal(JSON.stringify(ui.context.waypoints), routeBefore);
    await ui.click('saveRoute');
    const filename = ui.element('savedRoutes').value;
    const stored = JSON.parse(fs.readFileSync(path.join(f.directory, filename), 'utf8'));
    assert.doesNotMatch(JSON.stringify(stored), /measurement|measurementPoints|totalNM/);
    assert.equal(stored.waypoints.length, ui.context.waypoints.length);
    ui.element('savedRoutes').value = 'Does-not-exist.json';
    await ui.click('loadRoute'); assert.equal(m.state.active, true); assert.equal(m.state.points.length, 2);
    ui.element('savedRoutes').value = filename;
    await ui.click('loadRoute');
    assert.deepEqual(m.state, { active: false, points: [] }); assert.equal(ui.element('mapMeasure').textContent, 'Mesurer');
});

test("UI save/load/delete writes files and recalculates navigation with persistent IDs", async t => {
    const f = await fixture(t), ui = client(f.base);
    ui.context.waypoints = route().waypoints.map(wp => ({ ...wp, altitude: wp.altitudeFt, id: randomUUID() }));
    ui.element("routeName").value = "Tour Camargue";
    ui.element("aircraftSpeed").value = "90";
    await ui.click("saveRoute");
    assert.equal(ui.element("savedRoutes").value, "Tour-Camargue.json");
    ui.context.waypoints = [];
    ui.element("aircraftSpeed").value = "180";
    await ui.click("loadRoute");
    assert.equal(ui.context.waypoints.length, 2);
    assert.equal(Number(ui.element("aircraftSpeed").value), 90);
    assert.equal(ui.element("totalDistance").textContent, "30.0 NM");
    assert.equal(ui.element("totalTime").textContent, "20:01");
    assert.equal(ui.centerSnapshots.length, 1);
    assert.equal(ui.centerSnapshots[0].options.waitForMap, true);
    assert.deepEqual(Array.from(ui.centerSnapshots[0].waypointNames),
        route().waypoints.map(waypoint => waypoint.name));
    assert.equal(ui.centerSnapshots[0].totalDistance, "30.0 NM");
    const ids = ui.context.waypoints.map(wp => wp.id);
    await ui.click("loadRoute");
    assert.deepEqual(ui.context.waypoints.map(wp => wp.id), ids);
    assert.equal(ui.centerSnapshots.length, 2);
    ui.context.window.confirm = () => false;
    await ui.click("deleteRoute");
    assert.equal((await f.request("/api/routes")).data.routes.length, 1);
    ui.context.window.confirm = () => true;
    await ui.click("deleteRoute");
    assert.equal((await f.request("/api/routes")).data.routes.length, 0);
    assert.equal(ui.context.waypoints.length, 2);
});

test("CODEX-091 quit dirty rule: saved or loaded routes are clean; route or context edits make them dirty", async t => {
    const f = await fixture(t), ui = client(f.base);
    const dirty = () => vm.runInContext("isRouteSessionDirty()", ui.context);
    assert.equal(dirty(), false, "no waypoints: nothing to save");
    ui.context.waypoints = route().waypoints.map(wp => ({ ...wp, altitude: wp.altitudeFt, id: randomUUID() }));
    ui.element("routeName").value = "Quit Dirty";
    assert.equal(dirty(), true, "never saved");
    await ui.click("saveRoute");
    assert.equal(ui.element("savedRoutes").value, "Quit-Dirty.json");
    assert.equal(dirty(), false, "just saved");
    const saved = (await f.request("/api/routes/Quit-Dirty.json")).data;
    assert.deepEqual(JSON.parse(vm.runInContext("JSON.stringify(currentRouteDocument())", ui.context)).waypoints, saved.waypoints);
    ui.element("windDirection").value = "270";
    assert.equal(dirty(), true, "wind edit");
    await ui.click("loadRoute");
    assert.equal(dirty(), false, "just loaded");
    assert.equal(dirty(), false, "re-reading does not change the state");
    ui.context.waypoints[0].x += 10;
    assert.equal(dirty(), true, "waypoint moved");
    await ui.click("loadRoute");
    assert.equal(dirty(), false);
    ui.element("routeName").value = "Quit Dirty renamed";
    assert.equal(dirty(), true, "renamed");
    ui.context.waypoints = [];
    assert.equal(dirty(), false, "empty route");
});

test("timer UI persists UUID selection on disk, recalculates and falls back after deletion", async t => {
    const f = await fixture(t), ui = client(f.base);
    ui.context.waypoints = [
        { id: randomUUID(), name: "Same", x: 100, y: 100 },
        { id: randomUUID(), name: "Same", x: 300, y: 100 },
        { id: randomUUID(), name: "End", x: 600, y: 100 }
    ];
    ui.context.calculateNavigation();
    const startId = ui.context.waypoints[1].id;
    assert.deepEqual(Array.from(ui.element("timerStart").options, option => option.value),
        ui.context.waypoints.map(wp => wp.id));
    ui.element("timerInterval").value = "2";
    ui.element("timerStart").value = startId;
    ui.element("timerInterval").handlers.change();
    assert.ok(vm.runInContext("timerMarkers.every(m => m.legIndex === 1) && timerMarkers.length > 0", ui.context));
    const oldX = vm.runInContext("timerMarkers[0].x", ui.context);
    ui.element("aircraftSpeed").value = "120";
    ui.element("aircraftSpeed").handlers.input();
    assert.ok(vm.runInContext("timerMarkers[0].x", ui.context) > oldX);
    ui.element("routeName").value = "Timer UI";
    await ui.click("saveRoute");
    const disk = JSON.parse(fs.readFileSync(path.join(f.directory, "Timer-UI.json")));
    assert.equal(disk.timerStartWaypointId, startId);
    assert.equal(disk.timerIntervalMinutes, 2);
    assert.equal(disk.timerMarkers, undefined);
    ui.context.waypoints = [];
    await ui.click("loadRoute");
    assert.equal(ui.element("timerStart").value, startId);
    assert.equal(ui.element("timerInterval").value, "2");
    ui.context.waypoints = ui.context.waypoints.filter(wp => wp.id !== startId);
    ui.context.calculateNavigation();
    assert.equal(ui.element("timerStart").value, ui.context.waypoints[0].id);
    ui.element("timerInterval").value = "0";
    ui.element("timerInterval").handlers.change();
    assert.equal(vm.runInContext("timerMarkers.length", ui.context), 0);
});

test("top-bar wind uses live METEO FROM text and clockwise blowing-TO SVG direction", () => {
    const ui = client("http://localhost:3000");
    ui.element("windSpeed").value = "15";
    ui.element("windSpeed").handlers.input();
    for (const [from, toward, east, north] of [
        [0, 180, 0, -1], [10, 190, -Math.sin(Math.PI / 18), -Math.cos(Math.PI / 18)],
        [90, 270, -1, 0], [180, 0, 0, 1], [270, 90, 1, 0]
    ]) {
        ui.element("windDirection").value = String(from);
        ui.element("windDirection").handlers.input();
        assert.equal(ui.element("windIndicatorRotation").attributes.transform, `rotate(${toward} 12 12)`);
        assert.equal(ui.element("windIndicatorArrow").attributes.visibility, "visible");
        assert.equal(ui.element("windIndicatorText").textContent, `${String(from).padStart(3, '0')}°  15 kt`);
        // Rotate the actual northward SVG tip vector (0,-9); screen y is south.
        const radians = toward * Math.PI / 180;
        assert.ok(Math.abs(Math.sin(radians) - east) < 1e-10);
        assert.ok(Math.abs(Math.cos(radians) - north) < 1e-10);
    }
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const toolbar = html.slice(html.indexOf('<header id="toolbar">'), html.indexOf('</header>'));
    assert.match(toolbar, /id="windIndicator"/);
    assert.match(toolbar, /M12 21 V3 M8 9 L12 3 L16 9/);
});

test("top-bar wind updates units and speed immediately; calm and invalid values hide arrow", () => {
    const ui = client("http://localhost:3000");
    assert.equal(ui.element("windIndicatorText").textContent, "CALME");
    assert.equal(ui.element("windIndicatorArrow").attributes.visibility, "hidden");
    ui.element("windDirection").value = "10";
    ui.element("windSpeed").value = "15";
    ui.element("windSpeed").handlers.input();
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    assert.equal(ui.element("windIndicatorText").textContent, "010°  28 km/h");
    assert.equal(ui.context.canonicalWindSpeedKt, 15);
    ui.element("windSpeed").value = "37.04";
    ui.element("windSpeed").handlers.input();
    assert.equal(ui.element("windIndicatorText").textContent, "010°  37 km/h");
    ui.element("speedUnit").value = "kt";
    ui.element("speedUnit").handlers.change();
    assert.equal(ui.element("windIndicatorText").textContent, "010°  20 kt");
    ui.element("windSpeed").value = "0";
    ui.element("windSpeed").handlers.input();
    assert.equal(ui.element("windIndicatorText").textContent, "CALME");
    assert.equal(ui.element("windIndicatorArrow").attributes.visibility, "hidden");
    ui.element("windSpeed").value = "-1";
    ui.element("windSpeed").handlers.input();
    assert.equal(ui.element("windIndicatorText").textContent, "Vent —");
    assert.equal(ui.element("windIndicatorArrow").attributes.visibility, "hidden");
});

test("printed wind shares live FROM/TO, units and calm semantics without changing navigation", () => {
    const ui = client("http://localhost:3000");
    ui.context.waypoints = Array.from({ length: 100 }, (_, i) => ({
        name: `WP${i}`, x: i * 10, y: i * 5, altitude: 2500, altitudeReference: "AMSL"
    }));
    ui.element("windSpeed").value = "15";
    ui.element("windSpeed").handlers.input();
    for (const [from, to] of [[10, 190], [0, 180], [90, 270], [180, 0], [270, 90]]) {
        ui.element("windDirection").value = String(from);
        ui.element("windDirection").handlers.input();
        const before = JSON.stringify(ui.context.waypoints);
        ui.context.window.handlers.beforeprint();
        assert.equal(JSON.stringify(ui.context.waypoints), before);
        assert.equal(ui.element("printWindText").textContent,
            `${String(from).padStart(3, '0')}°  15 kt`);
        assert.equal(ui.element("printWindRotation").attributes.transform, `rotate(${to} 12 12)`);
        assert.equal(ui.element("printWindArrow").attributes.visibility, "visible");
    }
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printWindText").textContent, "270°  28 km/h");
    assert.equal(ui.context.canonicalWindSpeedKt, 15);
const rows = ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow"));
    assert.equal(rows.length, 100);
    for (const row of rows) {
        assert.equal(row.children.length, 8);
        assert.equal(row.children[4].textContent, "");
        assert.equal(row.children[5].textContent, "2500 ft AMSL (QNH = 1013.25 hPa)");
    }
    ui.element("windSpeed").value = "0";
    ui.element("windSpeed").handlers.input();
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printWindText").textContent, "CALME");
    assert.equal(ui.element("printWindArrow").attributes.visibility, "hidden");
});

test("failed route loading does not center or replace the active route", async () => {
    const ui = client("http://localhost:3000");
    ui.context.waypoints = [{ name: "Active", altitude: 2000, x: 1, y: 2 }];
    ui.element("savedRoutes").value = "Missing.json";
    ui.context.fetch = async () => new Response(JSON.stringify({ error: "Route introuvable" }), {
        status: 404, headers: { "Content-Type": "application/json" }
    });
    await ui.click("loadRoute");
    assert.deepEqual(ui.context.waypoints.map(waypoint => waypoint.name), ["Active"]);
    assert.equal(ui.centerSnapshots.length, 0);
});

function returnRouteClient(base = "http://localhost:3000") {
    const ui = client(base);
    const geo = require("../js/geography.mjs");
    ui.context.geographicTransform = geo.buildLocalGeoTransform([
        { x: 0, y: 0, latitude: 44, longitude: 3 },
        { x: 1000, y: 0, latitude: 44, longitude: 4 },
        { x: 1000, y: 1000, latitude: 43, longitude: 4 },
        { x: 0, y: 1000, latitude: 43, longitude: 3 }
    ]);
    ui.context.waypoints = [
        { id: "a", name: "A", x: 100, y: 800, altitude: 2500, altitudeReference: "QNH" },
        { id: "b", name: "B", x: 100, y: 300, altitude: 65, altitudeReference: "FL" },
        { id: "c", name: "C", x: 800, y: 100, altitude: 800, altitudeReference: "QFE" }
    ];
    ui.element("routeName").value = "Return test";
    ui.element("windDirection").value = "10";
    ui.element("windSpeed").value = "15";
    ui.element("magneticDeclination").value = "2";
    ui.element("windSpeed").handlers.input();
    return ui;
}

test('Fv moyen calculation remains available with effective route times, units and wind', () => {
    const ui = returnRouteClient();
    const check = unit => {
        ui.context.window.handlers.beforeprint();
        const points = ui.context.getEffectiveWaypoints();
        const minutes = points.slice(1).reduce((sum, p) => sum + p.legTimeHours * 60, 0);
        const distance = points.slice(1).reduce((sum, p) => sum + p.legDistance, 0);
        const factor = navigationSheet.buildNavigationSheetWithUnits({
            name: '', waypoints: points, speedKt: ui.context.canonicalSpeedKt, distanceUnit: unit
        }, ui.context.formatFlightTime).averageWindFactor;
        assert.equal(factor, `${(minutes / distance / (unit === 'km' ? 1.852 : 1)).toFixed(3)} min/${unit}`);
        assert.equal(ui.element('printBaseFactorNm').textContent, (minutes / distance).toFixed(3));
        assert.equal(ui.element('printBaseFactorKm').textContent, (minutes / distance / 1.852).toFixed(3));
        assert.ok(ui.element('printWaypointRows').children.filter(row => row.className.includes("navigationWaypointRow")).every(row => row.children.length === 8));
        return { minutes, factor };
    };
    const outbound = check('NM');
    toggleReturn(ui, true);
    const inbound = check('NM');
    assert.notEqual(inbound.factor, outbound.factor);
    assert.equal(ui.element('printReturnRoute').hidden, false);
    ui.element('distanceUnit').value = 'km';
    ui.element('distanceUnit').handlers.change();
    assert.equal(check('km').minutes, inbound.minutes);
    ui.element('magneticDeclination').value = '-12';
    ui.element('magneticDeclination').handlers.input();
    assert.equal(check('km').minutes, inbound.minutes);
    ui.element('windSpeed').value = '0';
    ui.element('windSpeed').handlers.input();
    check('km');
});

test('departure timer UUID follows the new effective departure in both directions', () => {
    const ui = returnRouteClient();
    ui.element('timerInterval').value = '1';
    ui.element('timerStart').value = 'a';
    ui.element('timerStart').handlers.change();
    const original = JSON.stringify(vm.runInContext('timerMarkers', ui.context));
    assert.notEqual(original, '[]');
    toggleReturn(ui, true);
    assert.equal(ui.element('timerStart').value, 'c');
    const first = vm.runInContext('timerMarkers[0]', ui.context);
    const points = ui.context.getEffectiveWaypoints();
    assert.equal(first.legIndex, 0);
    assert.equal(first.elapsedMinutes, 1);
    assert.ok(Math.abs(first.fractionAlongLeg - points[0].groundSpeedKt / 60 / points[1].legDistance) < 1e-12);
    toggleReturn(ui, false);
    assert.equal(ui.element('timerStart').value, 'a');
    assert.equal(JSON.stringify(vm.runInContext('timerMarkers', ui.context)), original);
});

function toggleReturn(ui, checked) {
    ui.element("reverseRoute").checked = checked;
    ui.element("reverseRoute").handlers.change();
}

for (const startId of ['a', 'b']) {
test(`actual direction toggle redraws timer SVG and restores forward marks (start ${startId})`, () => {
    const ui = returnRouteClient();
    const source = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
    const overlay = { children: [], appendChild(child) { this.children.push(child); },
        set innerHTML(value) { this.children = []; } };
    Object.assign(ui.context, { overlay, zoom: 1.7, drawRoute() {}, drawWaypoints() {}, drawCalibration() {} });
    ui.context.document.createElementNS = (namespace, tag) => ({ tag, attributes: {},
        setAttribute(key, value) { this.attributes[key] = value; } });
    vm.runInContext(source.slice(source.indexOf('function drawOverlay()'), source.indexOf('function drawRoute()')), ui.context);
    ui.element('timerInterval').value = '1';
    ui.element('timerStart').value = startId;
    ui.element('timerStart').handlers.change();
    const original = JSON.stringify(overlay.children);
    const check = () => {
        const events = vm.runInContext('timerMarkers', ui.context);
        const points = ui.context.getEffectiveWaypoints();
        const ticks = overlay.children.filter(e => e.tag === 'line');
        const labels = overlay.children.filter(e => e.tag === 'text');
        assert.ok(events.length >= 5);
        assert.equal(ticks.length, events.length);
        assert.deepEqual(labels.map(e => e.textContent),
            Array.from(events).filter((e, i) => (i + 1) % 5 === 0).map(e => `t=${e.elapsedMinutes}`));
        events.forEach((e, i) => {
            const a = points[e.legIndex], b = points[e.legIndex + 1];
            assert.ok(Math.abs(e.x - (a.x + (b.x - a.x) * e.fractionAlongLeg)) < 1e-9);
            assert.ok(Math.abs(e.y - (a.y + (b.y - a.y) * e.fractionAlongLeg)) < 1e-9);
            const tick = ticks[i].attributes;
            assert.ok(Math.abs((tick.x1 + tick.x2) / 2 - e.x * 1.7) < 1e-9);
            assert.ok(Math.abs((tick.y1 + tick.y2) / 2 - e.y * 1.7) < 1e-9);
        });
    };
    check();
    toggleReturn(ui, true);
    assert.equal(ui.element('timerStart').value, startId === 'a' ? 'c' : 'b');
    check();
    assert.notEqual(JSON.stringify(overlay.children), original);
    toggleReturn(ui, false);
    assert.equal(ui.element('timerStart').value, startId);
    check();
    assert.equal(JSON.stringify(overlay.children), original);
});
}

test('automatically switched departure UUID persists and loads with the return route', async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base);
    ui.element('timerInterval').value = '1';
    ui.element('timerStart').value = 'a';
    ui.element('timerStart').handlers.change();
    toggleReturn(ui, true);
    await ui.click('saveRoute');
    const filename = ui.element('savedRoutes').value;
    const saved = JSON.parse(fs.readFileSync(path.join(f.directory, filename), 'utf8'));
    assert.equal(saved.timerStartWaypointId, 'c');
    assert.deepEqual(saved.waypoints.map(wp => wp.id), ['a', 'b', 'c']);
    toggleReturn(ui, false);
    await ui.click('loadRoute');
    assert.equal(ui.element('timerStart').value, 'c');
    assert.ok(vm.runInContext('timerMarkers.length', ui.context) > 0);
    toggleReturn(ui, false);
    assert.equal(ui.element('timerStart').value, 'a');
});

test("return navigation recalculates geometry, wind, VS, DM, time/fuel and restores normal data", () => {
    const ui = returnRouteClient();
    const geo = require("../js/geography.mjs");
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
    const originalArray = ui.context.waypoints;
    const normal = structuredClone(originalArray);
    const normalTotals = ["totalDistance", "totalTime", "totalFuel"].map(id => ui.element(id).textContent);
    for (let repeat = 0; repeat < 3; repeat++) {
        toggleReturn(ui, true);
        const effective = ui.context.getEffectiveWaypoints();
        assert.deepEqual(effective.map(wp => wp.id), ["c", "b", "a"]);
        assert.equal(ui.context.waypoints, originalArray);
        assert.deepEqual(originalArray, normal);
        assert.equal(effective[0].time, "+00:00");
        assert.equal(effective[0].cumulativeFuelLiters, 0);
        let hours = 0, distance = 0;
        for (let i = 0; i < effective.length - 1; i++) {
            const from = effective[i], to = effective[i + 1];
            near(from.trueTrack, geo.initialTrueBearing(from, to));
            const expected = windNavigation.solveWindTriangle(from.trueTrack, 90, 10, 15);
            near(from.trueHeading, expected.trueHeadingDeg);
            near(from.groundSpeedKt, expected.groundSpeedKt);
            near(from.magneticHeading, windNavigation.normalize360(from.trueHeading - 2));
            const legDistance = Math.hypot(to.x - from.x, to.y - from.y) * ui.context.nmPerPdfUnit;
            near(to.legDistance, legDistance);
            near(to.legTimeHours, legDistance / from.groundSpeedKt);
            distance += legDistance;
            hours += legDistance / from.groundSpeedKt;
            near(to.cumulativeDistance, distance);
            near(to.cumulativeTimeHours, hours);
            near(to.cumulativeFuelLiters, hours * 18);
        }
        assert.equal(effective.at(-1).trueTrack, null);
        assert.equal(effective.at(-1).trueHeading, null);
        assert.equal(effective.at(-1).groundSpeedKt, null);
        // The diagonal reciprocal bearing differs from a naive +180°, so drift
        // is not just the negation of the old value. Reconstruct its actual vector.
        const back = effective[0], outbound = normal[1];
        assert.ok(Math.abs(back.trueTrack - windNavigation.normalize360(outbound.trueTrack + 180)) > 0.01);
        assert.ok(Math.abs((back.trueHeading - back.trueTrack) +
            (outbound.trueHeading - outbound.trueTrack)) > 0.001);
        assert.notEqual(back.groundSpeedKt, outbound.groundSpeedKt);
        assert.equal(ui.element("totalDistance").textContent, normalTotals[0]);
        assert.notEqual(ui.element("totalTime").textContent, normalTotals[1]);
        assert.notEqual(ui.element("totalFuel").textContent, normalTotals[2]);
        assert.equal(ui.element("magneticDeclination").value, "2");
        assert.equal(ui.element("windDirection").value, "10");
        assert.equal(ui.context.canonicalWindSpeedKt, 15);
        toggleReturn(ui, false);
        assert.deepEqual(originalArray, normal);
        assert.deepEqual(["totalDistance", "totalTime", "totalFuel"].map(id => ui.element(id).textContent), normalTotals);
    }
});

test("return print follows effective navigation, altitude and units with a return-only banner", () => {
    const ui = returnRouteClient();
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printReturnRoute").hidden, true);
    assert.deepEqual(ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow")).map(row => row.children[1].textContent), ["A", "B", "C"]);
    toggleReturn(ui, true);
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printReturnRoute").hidden, false);
    const rows = ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow"));
    assert.deepEqual(rows.map(row => [row.children[1].textContent, row.children[5].textContent]),
        [["C", "800 ft QFE (QNH = 1013.25 hPa)"], ["B", "FL065 (QNH = 1013.25 hPa)"],
            ["A", "2500 ft QNH (QNH = 1013.25 hPa)"]]);
    const effective = ui.context.getEffectiveWaypoints();
    assert.equal(rows[0].children[6].textContent, effective[0].time);
    assert.equal(rows.at(-1).children[6].textContent, effective.at(-1).time);
    assert.equal(ui.element("printWindText").textContent, "010°  15 kt");
    assert.equal(ui.element("printWindRotation").attributes.transform, "rotate(190 12 12)");
    assert.equal(ui.element("printMagneticDeclination").textContent, "+2°");
    const beforeUnits = JSON.stringify(effective);
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    ui.element("distanceUnit").value = "km";
    ui.element("distanceUnit").handlers.change();
    ui.context.window.handlers.beforeprint();
    assert.equal(JSON.stringify(ui.context.getEffectiveWaypoints()), beforeUnits);
    assert.equal(ui.element("printWindText").textContent, "010°  28 km/h");
    assert.equal(ui.element("printLeftLegDistanceUnit").textContent, "km");
    toggleReturn(ui, false);
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printReturnRoute").hidden, true);
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    assert.match(html, /id="printReturnRoute" hidden><strong>ROUTE RETOUR<\/strong>/);
});

test("return timers retain UUID start and use return VS/geometry after weather and TAS changes", () => {
    const ui = returnRouteClient();
    ui.element("timerInterval").value = "1";
    ui.element("timerStart").value = "b";
    ui.element("timerStart").handlers.change();
    toggleReturn(ui, true);
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9);
    const check = () => {
        assert.equal(ui.element("timerStart").value, "b");
        const points = ui.context.getEffectiveWaypoints();
        const markers = vm.runInContext("timerMarkers", ui.context);
        assert.ok(markers.length > 0);
        assert.ok(markers.every(marker => marker.legIndex === 1));
        assert.equal(markers[0].elapsedMinutes, 1);
        const fraction = points[1].groundSpeedKt / 60 / points[2].legDistance;
        near(markers[0].fractionAlongLeg, fraction);
        near(markers[0].x, points[1].x + (points[2].x - points[1].x) * fraction);
        near(markers[0].y, points[1].y + (points[2].y - points[1].y) * fraction);
        return markers[0].y;
    };
    const firstY = check();
    ui.element("windSpeed").value = "30";
    ui.element("windSpeed").handlers.input();
    assert.notEqual(check(), firstY);
    const beforeTas = check();
    ui.element("aircraftSpeed").value = "120";
    ui.element("aircraftSpeed").handlers.input();
    assert.notEqual(check(), beforeTas);
    const beforeDm = JSON.stringify(ui.context.getEffectiveWaypoints().map(wp => [wp.trueHeading, wp.groundSpeedKt, wp.legTimeHours]));
    ui.element("magneticDeclination").value = "-3";
    ui.element("magneticDeclination").handlers.input();
    assert.equal(JSON.stringify(ui.context.getEffectiveWaypoints().map(wp => [wp.trueHeading, wp.groundSpeedKt, wp.legTimeHours])), beforeDm);
    near(ui.context.getEffectiveWaypoints()[0].magneticHeading,
        windNavigation.normalize360(ui.context.getEffectiveWaypoints()[0].trueHeading + 3));
    ui.element("timerStart").value = "a";
    ui.element("timerStart").handlers.change();
    assert.equal(vm.runInContext("timerMarkers.length", ui.context), 0);
});

test("return flag persists separately from original waypoint order; legacy defaults normal", async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base);
    const ids = ui.context.waypoints.map(wp => wp.id);
    toggleReturn(ui, true);
    ui.element("includeReturnFuel").checked = true;
    ui.element("includeReturnFuel").handlers.change();
    ui.element("timerStart").value = "b";
    ui.element("timerStart").handlers.change();
    await ui.click("saveRoute");
    const filename = ui.element("savedRoutes").value;
    const saved = JSON.parse(fs.readFileSync(path.join(f.directory, filename), "utf8"));
    assert.equal(saved.reverseRoute, true);
    assert.equal(saved.includeReturnFuel, true);
    assert.deepEqual(saved.waypoints.map(wp => wp.id), ids);
    assert.equal(saved.magneticDeclinationDeg, 2);
    assert.equal(saved.windDirectionTrueDeg, 10);
    assert.equal(saved.windSpeedKt, 15);
    assert.ok(saved.waypoints.every(wp => !Object.hasOwn(wp, "trueHeading")));
    toggleReturn(ui, false);
    await ui.click("loadRoute");
    assert.equal(ui.element("reverseRoute").checked, true);
    assert.equal(ui.element("includeReturnFuel").checked, true);
    assert.deepEqual(Array.from(ui.context.getEffectiveWaypoints(), wp => wp.id), ["c", "b", "a"]);
    assert.equal(ui.element("timerStart").value, "b");
    assert.deepEqual(Array.from(ui.centerSnapshots.at(-1).waypointNames), ["A", "B", "C"]);
    toggleReturn(ui, false);
    await ui.click("saveRoute");
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.directory, filename), "utf8")).reverseRoute, false);
    const legacy = await f.save(route("Legacy return"));
    toggleReturn(ui, true);
    ui.element("savedRoutes").value = legacy.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("reverseRoute").checked, false);
    assert.equal(ui.element("includeReturnFuel").checked, false);
    for (const invalid of ["true", 1, null, [], {}])
        assert.equal((await f.save({ ...route(), reverseRoute: invalid })).status, 422);
    for (const invalid of ["true", 1, null, [], {}])
        assert.equal((await f.save({ ...route(), includeReturnFuel: invalid })).status, 422);
});

test("fuel plan uses normal outbound and independent return regardless of Route inverse", () => {
    const ui = returnRouteClient();
    ui.element("savedAircraft").value = "test-aircraft.json";
    ui.element("emptyWeightKg").value = "310";
    ui.element("maxTakeoffWeightKg").value = "525";
    ui.element("fuelReserveL").value = "10";
    ui.element("taxiFuelReserveL").value = "2";
    ui.element("fuelReserveL").handlers.input();
    const consumption = Number(ui.element("fuelConsumption").value);
    const outboundHours = ui.context.getEffectiveWaypoints().at(-1).cumulativeTimeHours;
    const oneWayLiters = (outboundHours * consumption + 10 + 2) * 1.05;
    const oneWayText = `Devis carburant : ${oneWayLiters.toFixed(1)} L — ${(oneWayLiters * 0.7).toFixed(1)} kg`;
    assert.equal(ui.element("fuelPlanDisplay").hidden, false);
    assert.equal(ui.element("fuelPlanDisplay").textContent, oneWayText);
    const oneWayAvailable = 525 - 310 - oneWayLiters * 0.7;
    assert.equal(ui.element("passengerWeightDisplay").textContent,
        `Poids disponible passagers : ${oneWayAvailable.toFixed(1)} kg`);
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printNavigationType").textContent, "ALLER SIMPLE");
    assert.equal(ui.element("printFuelPlan").textContent, oneWayText.replace(/^Devis carburant : /, ""));
    assert.equal(ui.element("printPassengerWeight").textContent, `${oneWayAvailable.toFixed(1)} kg`);

    toggleReturn(ui, true);
    const returnHours = ui.context.getEffectiveWaypoints().at(-1).cumulativeTimeHours;
    assert.notEqual(returnHours, outboundHours);
    assert.equal(ui.element("fuelPlanDisplay").textContent, oneWayText);

    ui.element("includeReturnFuel").checked = true;
    ui.element("includeReturnFuel").handlers.change();
    const returnLiters = ((outboundHours + returnHours) * consumption + 10 + 2) * 1.05 + 3;
    const returnText = `Devis carburant : ${returnLiters.toFixed(1)} L — ${(returnLiters * 0.7).toFixed(1)} kg`;
    assert.equal(ui.element("fuelPlanDisplay").textContent, returnText);
    const returnAvailable = 525 - 310 - returnLiters * 0.7;
    assert.equal(ui.element("passengerWeightDisplay").textContent,
        `Poids disponible passagers : ${returnAvailable.toFixed(1)} kg`);
    ui.element("windSpeed").value = "20";
    ui.element("windSpeed").handlers.input();
    assert.notEqual(ui.element("passengerWeightDisplay").textContent,
        `Poids disponible passagers : ${returnAvailable.toFixed(1)} kg`);
    ui.element("windSpeed").value = "15";
    ui.element("windSpeed").handlers.input();
    assert.equal(ui.element("passengerWeightDisplay").textContent,
        `Poids disponible passagers : ${returnAvailable.toFixed(1)} kg`);
    toggleReturn(ui, false);
    assert.equal(ui.element("fuelPlanDisplay").textContent, returnText);
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printFuelPlanBlock").hidden, false);
    assert.equal(ui.element("printFuelPlan").textContent, returnText.replace(/^Devis carburant : /, ""));
    assert.equal(ui.element("printPassengerWeightBlock").hidden, false);
    assert.equal(ui.element("printPassengerWeight").textContent, `${returnAvailable.toFixed(1)} kg`);

    ui.element("emptyWeightKg").value = "320";
    ui.element("emptyWeightKg").handlers.input();
    assert.equal(ui.element("passengerWeightDisplay").textContent,
        `Poids disponible passagers : ${(returnAvailable - 10).toFixed(1)} kg`);
    ui.element("maxTakeoffWeightKg").value = String(320 + returnLiters * 0.7);
    ui.element("maxTakeoffWeightKg").handlers.input();
    assert.equal(ui.element("passengerWeightDisplay").textContent, "Poids disponible passagers : 0.0 kg");
    ui.element("maxTakeoffWeightKg").value = "300";
    ui.element("maxTakeoffWeightKg").handlers.input();
    assert.match(ui.element("passengerWeightDisplay").textContent, /-\d+\.\d kg$/);
    assert.equal(ui.element("passengerWeightDisplay").className, "danger");

    ui.element("fuelReserveL").value = "";
    ui.element("fuelReserveL").handlers.input();
    assert.equal(ui.element("fuelPlanDisplay").hidden, true);
    assert.equal(ui.element("passengerWeightDisplay").hidden, true);
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printFuelPlanBlock").hidden, true);
    assert.equal(ui.element("printPassengerWeightBlock").hidden, true);
});

test("round-trip worksheet shares fuel and mass with NavLog and restores one-way on toggle", () => {
    const ui = returnRouteClient();
    ui.context.selectedSidebarDomain = "route";
    ui.context.calculationSources = {};
    ui.context.buildCalculationWorksheet = require("../js/calculation-worksheet.mjs").buildCalculationWorksheet;
    ui.element("savedAircraft").value = "test-aircraft.json";
    for (const [id, value] of Object.entries({ maxTakeoffWeightKg: 472.5, emptyWeightKg: 285,
        fuelReserveL: 15, taxiFuelReserveL: 2.5 })) ui.element(id).value = String(value);
    ui.element("fuelReserveL").handlers.input();
    const check = () => {
        ui.context.prepareNavigationSheet();
        const model = ui.context.currentCalculationModel;
        assert.equal(ui.element("printFuelPlan").textContent, fuelPlan.formatFuelPlan(model.fuelContext.plan));
        assert.equal(ui.element("printPassengerWeight").textContent,
            fuelPlan.formatAvailablePassengerWeightKg(model.massContext.availableWeightKg));
        assert.equal(model.massContext.availableWeightText, ui.element("printPassengerWeight").textContent);
        assert.equal(model.fuelContext.fuelReserveL, 15);
        assert.equal(model.fuelContext.taxiFuelReserveL, 2.5);
        assert.ok(model.checks.every(check => check.ok));
        return model;
    };
    const one = check();
    ui.element("includeReturnFuel").checked = true; ui.element("includeReturnFuel").handlers.change();
    const round = check(); assert.equal(round.fuelContext.plan.returnTaxiFuelL, 3);
    const roundTripDistanceNm = ui.context.waypoints.slice(1).reduce((sum, point) => sum + point.legDistance, 0) * 2;
    const roundTripMinutes = (round.fuelContext.outboundTimeHours + round.fuelContext.returnTimeHours) * 60;
    assert.equal(ui.element("printBaseFactorNm").textContent, (roundTripMinutes / roundTripDistanceNm).toFixed(3));
    assert.equal(ui.element("printBaseFactorKm").textContent, (roundTripMinutes / (roundTripDistanceNm * 1.852)).toFixed(3));
    const liters = round.fuelContext.plan.fuelDepartureL;
    toggleReturn(ui, true); assert.equal(check().fuelContext.plan.fuelDepartureL, liters);
    toggleReturn(ui, false);
    ui.element("includeReturnFuel").checked = false; ui.element("includeReturnFuel").handlers.change();
    const restored = check();
    assert.equal(restored.fuelContext.plan.fuelDepartureL, one.fuelContext.plan.fuelDepartureL);
    assert.equal(restored.massContext.availableWeightKg, one.massContext.availableWeightKg);
});

test("return sidebar edits the displayed UUID and position updates preserve its altitude", () => {
    const ui = returnRouteClient();
    const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const altitude = require("../js/waypoint-altitude.mjs");
    const list = { children: [], set innerHTML(value) { this.children = []; },
        appendChild(child) { this.children.push(child); } };
    const buttons = selector => list.children.map(item => {
        const match = item.innerHTML.match(new RegExp(`class="${selector.slice(1)}" data-id="([^"]+)"`));
        return { dataset: { id: match[1] }, addEventListener(type, handler) { this[type] = handler; } };
    });
    const controls = {};
    ui.context.document.createElement = () => ({ name: {}, querySelector() { return this.name; } });
    ui.context.document.querySelectorAll = selector => (controls[selector] = buttons(selector));
    Object.assign(ui.context, altitude, require("../js/geography.mjs"), {
        waypointList: list, pendingPoint: null, editingWaypointId: null,
        openWaypointEditor(wp) { ui.context.editingWaypointId = wp.id; },
        waypointForm: ui.element("waypointForm"), waypointName: ui.element("waypointName"),
        waypointAltitude: ui.element("waypointAltitude"), waypointAltitudeReference: ui.element("waypointAltitudeReference"),
        waypointQnhInput: ui.element("waypointQnh"),
        waypointAltitudeError: ui.element("waypointAltitudeError"), dialog: { close() {} }
    });
    vm.runInContext(source.slice(source.indexOf("function updateWaypointList()"), source.indexOf("let routeTimer =")), ui.context);
    vm.runInContext(source.slice(source.indexOf("waypointForm.addEventListener("), source.indexOf("// CANCEL WAYPOINT")), ui.context);
    toggleReturn(ui, true);
    assert.deepEqual(list.children.map(item => item.name.textContent), ["C", "B", "A"]);
    assert.match(list.children[0].innerHTML, /Branche :\s+Départ/);
    assert.match(list.children.at(-1).innerHTML, /RV : —/);
    const untouched = structuredClone(ui.context.waypoints.slice(0, 2));
    controls[".editWaypoint"][0].click();
    assert.equal(ui.context.editingWaypointId, "c");
    ui.element("waypointName").value = "Edited C";
    ui.element("waypointAltitude").value = "3500";
    ui.element("waypointAltitudeReference").value = "AMSL";
    ui.element("waypointQnh").value = "1007";
    ui.element("waypointForm").handlers.submit({ preventDefault() {} });
    assert.deepEqual(ui.context.waypoints.slice(0, 2), untouched);
    assert.equal(ui.context.waypoints[2].name, "Edited C");
    assert.equal(ui.context.getEffectiveWaypoints()[0].altitudeReference, "AMSL");
    assert.equal(ui.context.getEffectiveWaypoints()[0].qnh, 1007);
    assert.match(list.children[0].innerHTML, /3500 ft AMSL/);
    const displayed = ui.context.getEffectiveWaypoints()[0];
    const stored = ui.context.waypoints.find(wp => wp.id === displayed.id);
    altitude.moveWaypointPosition(stored, 750, 200);
    ui.context.calculateNavigation();
    assert.equal(ui.context.getEffectiveWaypoints()[0].x, 750);
    assert.equal(ui.context.getEffectiveWaypoints()[0].altitude, 3500);
    assert.equal(ui.context.getEffectiveWaypoints()[0].altitudeReference, "AMSL");
    toggleReturn(ui, false);
    assert.deepEqual(list.children.map(item => item.name.textContent), ["A", "B", "Edited C"]);
    assert.deepEqual(ui.context.waypoints.map(wp => wp.id), ["a", "b", "c"]);
});

test('drag commits through existing navigation in both directions and preserves timer identity and metadata', () => {
    const {installWaypointDragging}=require('../js/waypoint-drag.mjs');
    for(const reverse of [false,true]) {
        const ui=returnRouteClient();toggleReturn(ui,reverse);
        ui.element('timerStart').value='b';ui.element('timerStart').handlers.change();
        ui.element('timerInterval').value='1';ui.element('timerInterval').handlers.change();
        ui.element('savedAircraft').value='aircraft.json';
        ui.element('emptyWeightKg').value='310';ui.element('maxTakeoffWeightKg').value='525';
        ui.element('fuelReserveL').value='10';ui.element('taxiFuelReserveL').value='2';
        ui.element('includeReturnFuel').checked=true;ui.element('includeReturnFuel').handlers.change();
        const point=ui.context.waypoints.find(p=>p.id==='b'),before={...point};
        const geoBefore=ui.context.getEffectiveWaypoints().find(p=>p.id==='b').latitude;
        const fuelBefore=ui.element('fuelPlanDisplay').textContent;
        const massBefore=ui.element('passengerWeightDisplay').textContent;
        const handlers={};let commits=0,captured=false;
        require('../js/waypoint-drag.mjs').installWaypointDragging({
            surface:{style:{},addEventListener:(n,fn)=>handlers[n]=fn,
                setPointerCapture(){captured=true;},hasPointerCapture:()=>captured,releasePointerCapture(){captured=false;}},
            host:{addEventListener(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){}},
            getWaypoints:()=>ui.context.waypoints,getZoom:()=>1,toPdf:e=>({x:e.clientX,y:e.clientY}),
            getBounds:()=>({width:2863,height:1871}),enabled:()=>true,preview(){},redraw(){},
            commit(){commits++;ui.context.calculateNavigation();}
        });
        const event=(x,y)=>({clientX:x,clientY:y,pointerId:1,button:0,preventDefault(){},stopPropagation(){}});
        handlers.pointerdown(event(point.x+6,point.y));
        handlers.pointermove(event(point.x+156,point.y+80));
        assert.deepEqual(point,before);assert.equal(commits,0);
        handlers.pointerup(event(point.x+156,point.y+80));
        assert.equal(commits,1);assert.equal(point.x,before.x+150);assert.equal(point.y,before.y+80);
        assert.deepEqual(ui.context.waypoints.map(p=>p.id),['a','b','c']);
        for(const key of ['id','name','altitude','altitudeReference']) assert.equal(point[key],before[key]);
        assert.equal(ui.element('timerStart').value,'b');
        assert.notEqual(ui.context.getEffectiveWaypoints().find(p=>p.id==='b').latitude,geoBefore);
        assert.notEqual(ui.element('fuelPlanDisplay').textContent,fuelBefore);
        assert.notEqual(ui.element('passengerWeightDisplay').textContent,massBefore);
        const moved=ui.context.getEffectiveWaypoints().find(p=>p.id==='b');
        for(const key of ['trueTrack','trueHeading','magneticHeading','groundSpeedKt','legTimeHours'])
            assert.ok(Number.isFinite(moved[key]),key);
    }
});

test("return mode handles empty, single and impossible legs without stale outbound values", () => {
    const ui = returnRouteClient();
    toggleReturn(ui, true);
    ui.context.canonicalWindSpeedKt = 200;
    ui.element("windDirection").value = "90";
    ui.element("windDirection").handlers.input();
    const points = ui.context.getEffectiveWaypoints();
    assert.equal(points[1].windTriangleAchievable, false);
    assert.equal(points[1].trueHeading, null);
    assert.equal(points[1].groundSpeedKt, null);
    assert.equal(points[2].cumulativeTimeHours, null);
    assert.equal(points[2].cumulativeFuelLiters, null);
    ui.context.waypoints = [ui.context.waypoints[1]];
    ui.context.calculateNavigation();
    assert.equal(ui.context.getEffectiveWaypoints()[0].trueTrack, null);
    assert.equal(ui.context.getEffectiveWaypoints()[0].groundSpeedKt, null);
    assert.equal(ui.context.getEffectiveWaypoints()[0].cumulativeTimeHours, 0);
    ui.context.waypoints = [];
    ui.context.calculateNavigation();
    assert.equal(ui.context.getEffectiveWaypoints().length, 0);
    assert.equal(vm.runInContext("timerMarkers.length", ui.context), 0);
});

test("migration keeps browser data, reports invalid entries and respects overwrite cancellation", async t => {
    const f = await fixture(t);
    const old = {
        "Ancienne route": { name: "Ancienne route", map: "marseille-2026.pdf", page: 3, speed: 90,
            waypoints: [{ name: "WP1", altitude: 2000, x: 208, y: 1277 }] },
        "Invalide": { waypoints: [null] }
    };
    const ui = client(f.base, JSON.stringify(old));
    await ui.click("importBrowserRoutes");
    assert.equal((await f.request("/api/routes")).data.routes.length, 1);
    assert.match(ui.element("migrationStatus").textContent, /1 importée\(s\), 0 ignorée\(s\), 1 en erreur/);
    ui.context.window.confirm = () => false;
    await ui.click("importBrowserRoutes");
    assert.match(ui.element("migrationStatus").textContent, /0 importée\(s\), 1 ignorée\(s\)/);
    ui.element("importRouteFile").files = [{ size: 500, text: async () => JSON.stringify(route("Fichier importé")) }];
    await ui.element("importRouteFile").handlers.change();
    assert.equal((await f.request("/api/routes")).data.routes.length, 2);
    assert.equal(ui.element("importRouteFile").value, "");
    assert.equal(ui.element("saveRoute").disabled, false);
});

test("HTML/text/invalid JSON responses report status and body without overwrite prompts", async () => {
    const ui = client("http://localhost:3000");
    let confirmations = 0;
    ui.context.window.confirm = () => { confirmations++; return true; };
    ui.context.waypoints = route().waypoints.map(wp => ({ ...wp, altitude: wp.altitudeFt }));
    ui.element("routeName").value = "Diagnostic";
    ui.element("aircraftSpeed").value = "90";
    for (const [code, type, body] of [
        [404, "text/html", "<!DOCTYPE html><h1>Not Found</h1>"],
        [200, "text/html", "<!DOCTYPE html><title>MyNavAI</title>"],
        [409, "text/html", "<!DOCTYPE html><h1>Conflict</h1>"],
        [503, "text/plain", "Service unavailable"],
        [200, "application/json", "{invalid JSON"]
    ]) {
        ui.context.fetch = async (url, options) => {
            assert.equal(url, "/api/routes");
            assert.equal(options.method, "POST");
            return new Response(body, { status: code, headers: { "Content-Type": type } });
        };
        await ui.click("saveRoute");
        const message = ui.element("routeStorageStatus").textContent;
        assert.ok(message.includes(`POST /api/routes — HTTP ${code}`));
        assert.ok(message.includes(type));
        assert.ok(message.includes(body));
        assert.equal(ui.element("saveRoute").disabled, false);
    }
    assert.equal(confirmations, 0);
});

test("API success and error responses are JSON, including unknown API paths", async t => {
    const f = await fixture(t);
    for (const [url, method, body, expected] of [
        ["/api/routes", "GET", undefined, 200],
        ["/api/routes", "POST", "{}", 422],
        ["/api/routes", "POST", "{invalid", 400],
        ["/api/routes", "PUT", undefined, 405],
        ["/api/unknown", "GET", undefined, 404],
        ["/api/unknown", "POST", "{}", 404],
        ["/api/routes/missing.json", "GET", undefined, 404],
        ["/api/routes/missing.json", "DELETE", undefined, 404]
    ]) {
        const response = await fetch(f.base + url, {
            method, body, headers: { "Content-Type": "application/json" }
        });
        assert.equal(response.status, expected);
        assert.match(response.headers.get("content-type"), /^application\/json/);
        const data = await response.json();
        if (expected !== 200) assert.equal(typeof data.error, "string");
    }
});

test("fuel consumption round-trips in route files, derived fuel is omitted, legacy stays valid", async t => {
    const f = await fixture(t);
    const value = { ...route("Fuel route"), fuelConsumptionLph: 18 };
    value.waypoints[1].legFuelLiters = 123;
    value.waypoints[1].cumulativeFuelLiters = 456;
    const saved = await f.save(value);
    assert.equal(saved.status, 200);
    const loaded = (await f.request("/api/routes/" + saved.data.filename)).data;
    assert.equal(loaded.fuelConsumptionLph, 18);
    assert.equal(loaded.waypoints[1].legFuelLiters, undefined);
    assert.equal(loaded.waypoints[1].cumulativeFuelLiters, undefined);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.directory, saved.data.filename))), loaded);
    for (const invalid of [0, -1, null, "18", Infinity]) {
        assert.equal((await f.save({ ...route("Invalid fuel"), fuelConsumptionLph: invalid })).status, 422);
    }
    const old = await f.save(route("Legacy fuel"));
    assert.equal(old.status, 200);
    assert.equal((await f.request("/api/routes/" + old.data.filename)).data.fuelConsumptionLph, undefined);
    const ui = client(f.base);
    ui.element("savedRoutes").value = saved.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("fuelConsumption").value, 18);
    assert.ok(ui.context.waypoints[1].cumulativeFuelLiters > 6);
    ui.element("savedRoutes").value = old.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("fuelConsumption").value, "");
    assert.equal(ui.context.waypoints[0].cumulativeFuelLiters, 0);
    assert.equal(ui.context.waypoints[1].cumulativeFuelLiters, null);
});

test("structured waypoint altitude round-trips and legacy altitude loads without an invented reference", async t => {
    const f = await fixture(t);
    const structured = { ...route("Vertical references"), waypoints: [
        { name: "QNH", altitude: 2500, altitudeReference: "QNH", qnh: 1007, x: 208, y: 1277 },
        { name: "QFE", altitude: 800, altitudeReference: "QFE", x: 207, y: 1000 },
        { name: "FL", altitude: 65, altitudeReference: "FL", x: 207, y: 645 },
        { name: "AMSL", altitude: 3500, altitudeReference: "AMSL", x: 300, y: 645 },
        { name: "ASFC", altitude: 1500, altitudeReference: "ASFC", x: 400, y: 645 },
        { name: "Unspecified", altitude: null, altitudeReference: "QNH", x: 500, y: 645 }
    ] };
    const saved = await f.save(structured);
    assert.equal(saved.status, 200);
    assert.deepEqual((await f.request("/api/routes/" + saved.data.filename)).data,
        { ...structured, waypoints: structured.waypoints.map(wp => ({ ...wp, qnh: wp.qnh ?? 1013.25 })) });

    const legacy = await f.save(route("Legacy vertical"));
    assert.equal(legacy.status, 200);
    const loadedLegacy = (await f.request("/api/routes/" + legacy.data.filename)).data;
    assert.deepEqual(loadedLegacy.waypoints.map(wp => [wp.altitude, wp.altitudeReference]),
        [[2000, null], [2500, null]]);
    assert.deepEqual(loadedLegacy.waypoints.map(wp => wp.qnh), [1013.25, 1013.25]);
    for (const qnh of [0, "1007", 1200]) {
        const invalid = { ...structured, waypoints: [{ ...structured.waypoints[0], qnh }] };
        assert.equal((await f.save(invalid)).status, 422);
    }

    for (const waypoint of [
        { name: "Bad", altitude: "2500", altitudeReference: "QNH", x: 1, y: 1 },
        { name: "Bad", altitude: null, altitudeReference: "STD", x: 1, y: 1 },
        { name: "Bad", altitude: 2500, x: 1, y: 1 }
    ]) {
        assert.equal((await f.save({ ...route("Bad vertical"), waypoints: [waypoint] })).status, 422);
    }
});

test("wind and magnetic conditions round-trip while legacy routes default in the UI", async t => {
    const f = await fixture(t);
    const value = { ...route("Wind route"), fuelConsumptionLph: 18,
        windDirectionTrueDeg: 10, windSpeedKt: 12.5, magneticDeclinationDeg: 2 };
    Object.assign(value.waypoints[0], { trueHeading: 42, magneticHeading: 40, groundSpeedKt: 75 });
    const saved = await f.save(value);
    assert.equal(saved.status, 200);
    const loaded = (await f.request("/api/routes/" + saved.data.filename)).data;
    assert.equal(loaded.windDirectionTrueDeg, 10);
    assert.equal(loaded.windSpeedKt, 12.5);
    assert.equal(loaded.magneticDeclinationDeg, 2);
    assert.equal(loaded.waypoints[0].trueHeading, undefined);
    assert.equal(loaded.waypoints[0].groundSpeedKt, undefined);
    for (const change of [
        { windDirectionTrueDeg: 360 }, { windDirectionTrueDeg: "10" },
        { windSpeedKt: -1 }, { windSpeedKt: null },
        { magneticDeclinationDeg: 181 }, { magneticDeclinationDeg: -181 }
    ]) assert.equal((await f.save({ ...value, ...change })).status, 422);

    const legacy = await f.save(route("Pre CODEX-008"));
    const ui = client(f.base);
    ui.element("savedRoutes").value = legacy.data.filename;
    await ui.click("loadRoute");
    assert.equal(Number(ui.element("windDirection").value), 0);
    assert.equal(Number(ui.element("windSpeed").value), 0);
    assert.equal(Number(ui.element("magneticDeclination").value), 0);
});

test("fuel input/speed events and shared print renderer use current navigation in waypoint order", async t => {
    const f = await fixture(t), ui = client(f.base);
    ui.context.nmPerPdfUnit = 1;
    ui.context.waypoints = [
        { name: "Zulu", altitude: 2000, x: 0, y: 0 },
        { name: "Alpha <tag>", altitude: 2500, x: 60, y: 0 },
        { name: "Bravo", altitude: 3000, x: 90, y: 0 }
    ];
    ui.element("aircraftSpeed").value = "60";
    ui.element("fuelConsumption").value = "18";
    ui.element("aircraftSpeed").handlers.input();
    ui.element("fuelConsumption").handlers.input();
    assert.equal(ui.element("totalFuel").textContent, "27.0 L");
    ui.element("aircraftSpeed").value = "120";
    ui.element("aircraftSpeed").handlers.input();
    assert.equal(ui.element("totalFuel").textContent, "13.5 L");
    ui.element("fuelConsumption").value = "36";
    ui.element("fuelConsumption").handlers.input();
    assert.equal(ui.element("totalFuel").textContent, "27.0 L");
    ui.context.prepareNavigationSheet();
    assert.equal(ui.context.window.printCalls, 0);
    let rows = ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow"));
    assert.deepEqual(rows.map(row => row.children[1].textContent), ["Zulu", "Alpha <tag>", "Bravo"]);
    assert.equal(rows[0].children[7].textContent, "0.0");
    assert.equal(rows[2].children[7].textContent, "27.0");
    assert.equal(ui.element("fuelConsumption").value, "36");
    ui.context.waypoints.reverse();
    ui.context.window.handlers.beforeprint();
    rows = ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow"));
    assert.equal(rows[0].children[1].textContent, "Bravo");
    assert.equal(rows[0].children[7].textContent, "0.0");
    assert.equal(rows[1].children[7].textContent, "9.0");
    ui.context.waypoints[1].x = 30;
    ui.context.window.handlers.beforeprint();
    assert.equal(ui.element("printWaypointRows").children.filter(row => row.className.includes("navigationWaypointRow"))[1].children[7].textContent, "18.0");
});

test("UI units and editable Fb stay synchronized while navigation remains canonical", async t => {
    const f = await fixture(t), ui = client(f.base);
    ui.context.nmPerPdfUnit = 1;
    ui.context.waypoints = [
        { name: "A", altitude: 1000, x: 0, y: 0 },
        { name: "B", altitude: 1000, x: 60, y: 0 }
    ];
    assert.equal(ui.element("distanceUnit").value, "NM");
    assert.equal(ui.element("speedUnit").value, "kt");
    ui.element("aircraftSpeed").value = "120";
    ui.element("aircraftSpeed").handlers.input();
    assert.equal(ui.context.canonicalSpeedKt, 120);
    assert.equal(ui.element("baseFactor").value, "0.500");
    assert.equal(ui.element("totalTime").textContent, "30:00");

    vm.runInContext("canonicalWindSpeedKt = 10", ui.context);
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    assert.equal(Number(ui.element("aircraftSpeed").value), 222.24);
    assert.equal(Number(ui.element("windSpeed").value), 18.52);
    ui.element("windSpeed").value = "0";
    ui.element("windSpeed").handlers.input();
    assert.equal(ui.element("baseFactor").value, "0.270");
    assert.equal(ui.element("baseFactorUnit").textContent, "min/km");
    assert.equal(ui.element("totalTime").textContent, "30:00");
    for (let index = 0; index < 20; index++) {
        ui.element("speedUnit").value = "kt";
        ui.element("speedUnit").handlers.change();
        ui.element("speedUnit").value = "km/h";
        ui.element("speedUnit").handlers.change();
    }
    assert.ok(Math.abs(ui.context.canonicalSpeedKt - 120) < 1e-12);

    ui.element("distanceUnit").value = "km";
    ui.element("distanceUnit").handlers.change();
    assert.equal(ui.element("totalDistance").textContent, "111.1 km");
    assert.equal(ui.element("speedUnit").value, "km/h");
    assert.equal(ui.element("totalTime").textContent, "30:00");

    ui.element("baseFactor").value = "0.4";
    ui.element("baseFactor").handlers.input();
    assert.equal(Number(ui.element("aircraftSpeed").value), 150);
    assert.ok(Math.abs(ui.context.canonicalSpeedKt - 150 / 1.852) < 1e-12);
    const previousSpeed = ui.context.canonicalSpeedKt;
    ui.element("baseFactor").value = "0";
    ui.element("baseFactor").handlers.input();
    assert.equal(ui.context.canonicalSpeedKt, previousSpeed);
    assert.ok(ui.element("baseFactorError").textContent);
    assert.ok(!ui.element("totalTime").textContent.includes("NaN"));

    ui.element("fuelConsumption").value = "18";
    ui.context.prepareNavigationSheet();
    assert.equal(ui.element("printSpeed").textContent, "150 km/h");
    assert.equal(navigationSheet.baseFactorFromSpeed(Number(ui.element("aircraftSpeed").value)), 0.4);
    assert.equal(ui.element("printWaypointRows").children.at(-1).children[2].textContent.endsWith(" km"), true);
    assert.equal(ui.element("printLeftLegDistanceUnit").textContent, "km");
});

const aircraftProfile = (changes = {}) => ({ format: "MyNavAI-aircraft", version: 1,
    name: "KR2S", registration: "F-JABC", speedKt: 90, fuelConsumptionLph: 18, ...changes });
const aircraftWrite = (f, value, filename) => f.request("/api/aircraft" + (filename ? "/" + filename : ""), {
    method: filename ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value)
});

test("optional aircraft mass and reserve fields persist, switch, and preserve explicit zero", async t => {
    const f = await fixture(t), ui = client(f.base);
    const values = {
        emptyWeightKg: 278.75,
        fuelReserveL: 12.5,
        taxiFuelReserveL: 0,
        maxTakeoffWeightKg: 472.5
    };
    Object.assign(ui.element("aircraftName"), { value: "Profile A" });
    ui.element("aircraftRegistration").value = "F-A";
    ui.element("aircraftSpeed").value = "90";
    ui.element("fuelConsumption").value = "18";
    for (const [id, value] of Object.entries(values)) ui.element(id).value = String(value);
    await ui.click("saveAircraft");
    const firstId = ui.element("savedAircraft").value;
    const disk = JSON.parse(fs.readFileSync(path.join(f.root, "nav/aircraft", firstId), "utf8"));
    assert.deepEqual(disk, aircraftProfile({ name: "Profile A", registration: "F-A", ...values }));
    assert.deepEqual((await f.request("/api/aircraft/" + firstId)).data, disk);

    await ui.click("newAircraft");
    for (const id of Object.keys(values)) assert.equal(ui.element(id).value, "");
    ui.element("aircraftName").value = "Profile B";
    ui.element("aircraftRegistration").value = "F-B";
    ui.element("emptyWeightKg").value = "300.125";
    await ui.click("saveAircraft");
    const secondId = ui.element("savedAircraft").value;

    ui.element("savedAircraft").value = firstId;
    await ui.element("savedAircraft").handlers.change();
    for (const [id, value] of Object.entries(values)) assert.equal(Number(ui.element(id).value), value);
    ui.element("savedAircraft").value = secondId;
    await ui.element("savedAircraft").handlers.change();
    assert.equal(Number(ui.element("emptyWeightKg").value), 300.125);
    for (const id of ["fuelReserveL", "taxiFuelReserveL", "maxTakeoffWeightKg"])
        assert.equal(ui.element(id).value, "");
    assert.equal(ui.context.canonicalSpeedKt, 90);
    assert.equal(Number(ui.element("fuelConsumption").value), 18);
});

test("aircraft profile UI exposes optional numeric fields with visible units", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    for (const [id, unit] of [["emptyWeightKg", "kg"], ["fuelReserveL", "L"],
        ["taxiFuelReserveL", "L"], ["maxTakeoffWeightKg", "kg"]]) {
        assert.match(html, new RegExp(`<input id="${id}" type="number" min="0" step="any">\\s*<span>${unit}<\\/span>`));
    }
});

test("aircraft disk creation/list/load/update/delete preserves routes and other aircraft", async t => {
    const f = await fixture(t), directory = path.join(f.root, "nav", "aircraft");
    assert.ok(fs.statSync(directory).isDirectory());
    const savedRoute = await f.save({ ...route(), fuelConsumptionLph: 18 });
    const routePath = path.join(f.directory, savedRoute.data.filename);
    const routeBytes = fs.readFileSync(routePath, "utf8");
    const created = await aircraftWrite(f, { ...aircraftProfile(), path: "../../outside.json",
        availablePassengerWeightKg: 185.6 });
    assert.equal(created.status, 200);
    assert.equal(created.data.filename, "F-JABC.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "F-JABC.json"))), aircraftProfile());
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "F-JABC.json"))).availablePassengerWeightKg, undefined);
    assert.deepEqual((await f.request("/api/aircraft")).data.aircraft, [created.data]);
    assert.deepEqual((await f.request("/api/aircraft/F-JABC.json")).data, aircraftProfile());
    const second = await aircraftWrite(f, aircraftProfile({ registration: "", name: "Été / ULM" }));
    assert.equal(second.data.filename, "Ete-ULM.json");
    const updated = aircraftProfile({ registration: "NEW", name: "Updated", speedKt: 120, fuelConsumptionLph: 22 });
    assert.equal((await aircraftWrite(f, updated, "F-JABC.json")).status, 200);
    assert.deepEqual((await f.request("/api/aircraft/F-JABC.json")).data, updated);
    assert.equal(fs.existsSync(path.join(directory, "NEW.json")), false);
    assert.equal((await aircraftWrite(f, updated, "Missing.json")).status, 404);
    assert.equal((await f.request("/api/aircraft/F-JABC.json", { method: "DELETE" })).status, 200);
    assert.equal(fs.existsSync(path.join(directory, "F-JABC.json")), false);
    assert.equal((await f.request("/api/aircraft/F-JABC.json")).status, 404);
    assert.equal(fs.readFileSync(routePath, "utf8"), routeBytes);
    assert.deepEqual(fs.readdirSync(directory), [second.data.filename]);
});

test("aircraft validation, safe filenames, collisions, traversal and JSON errors", async t => {
    const f = await fixture(t), directory = path.join(f.root, "nav", "aircraft");
    for (const field of ["speedKt", "fuelConsumptionLph"]) {
        for (const value of [0, -1, "90", null, undefined, Infinity, NaN]) {
            assert.throws(() => validateAircraft(aircraftProfile({ [field]: value })));
            assert.equal((await aircraftWrite(f, aircraftProfile({ [field]: value }))).status, 422);
        }
    }
    for (const change of [{ name: " " }, { registration: null }, { registration: "x\n" }, { version: 2 }]) {
        assert.equal((await aircraftWrite(f, aircraftProfile(change))).status, 422);
    }
    for (const field of ["emptyWeightKg", "fuelReserveL", "taxiFuelReserveL", "maxTakeoffWeightKg"]) {
        for (const value of [-1, "1", null, Infinity, NaN]) {
            assert.throws(() => validateAircraft(aircraftProfile({ [field]: value })));
            assert.equal((await aircraftWrite(f, aircraftProfile({ [field]: value }))).status, 422);
        }
        assert.equal(validateAircraft(aircraftProfile({ [field]: 0 }))[field], 0);
        assert.equal(Object.hasOwn(validateAircraft(aircraftProfile()), field), false);
    }
    for (const registration of ["../../CON", "CON", "a\\b:c*?", "Été", "Ete", "F-JABC", "F-JABC"]) {
        const saved = await aircraftWrite(f, aircraftProfile({ registration }));
        assert.equal(saved.status, 200);
        assert.match(saved.data.filename, /^[A-Za-z0-9][A-Za-z0-9_-]*\.json$/);
        assert.equal(path.dirname(path.resolve(directory, saved.data.filename)), directory);
    }
    assert.equal(fs.readdirSync(directory).length, 7);
    for (const suffix of ["%2e%2e%2foutside.json", "%2e%2e%5coutside.json", "a/b.json", "C:%5cx.json", "CON.json", "x.json%00"]) {
        for (const method of ["GET", "PUT", "DELETE"]) {
            const response = await f.request("/api/aircraft/" + suffix, { method });
            assert.equal(response.status, 400);
            assert.equal(typeof response.data.error, "string");
        }
    }
    assert.equal((await f.request("/api/aircraft/unknown.json")).status, 404);
    assert.equal((await f.request("/api/aircraft", { method: "PATCH" })).status, 405);
    assert.equal((await f.request("/api/aircraft", { method: "POST", body: "{}" })).status, 415);
    assert.equal((await f.request("/api/aircraft", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{broken" })).status, 400);
    fs.writeFileSync(path.join(directory, "Broken.json"), "broken");
    assert.equal((await f.request("/api/aircraft")).data.warnings.length, 1);
    const outside = path.join(f.root, "outside.json");
    fs.writeFileSync(outside, JSON.stringify(aircraftProfile()));
    fs.linkSync(outside, path.join(directory, "Linked.json"));
    for (const method of ["GET", "DELETE"]) assert.equal((await f.request("/api/aircraft/Linked.json", { method })).status, 403);
    assert.equal((await aircraftWrite(f, aircraftProfile(), "Linked.json")).status, 403);
    assert.deepEqual(JSON.parse(fs.readFileSync(outside)), aircraftProfile());
});

test("aircraft selection recalculates navigation, print header and independent route snapshots", async t => {
    const f = await fixture(t), ui = client(f.base);
    ui.context.waypoints = route().waypoints.map(wp => ({ ...wp, altitude: wp.altitudeFt }));
    ui.element("aircraftName").value = "KR2S";
    ui.element("aircraftRegistration").value = "F-JABC";
    ui.element("aircraftSpeed").value = "90";
    ui.element("fuelConsumption").value = "18";
    await ui.click("saveAircraft");
    assert.equal(ui.element("savedAircraft").value, "F-JABC.json");
    await ui.element("savedAircraft").handlers.change();
    const initialFuel = ui.context.waypoints[1].cumulativeFuelLiters;
    const initialTime = ui.context.waypoints[1].cumulativeTimeHours;
    ui.context.prepareNavigationSheet();
    assert.equal(ui.element("aircraftName").value, "KR2S");
    assert.equal(ui.element("printAircraftRegistration").textContent, "F-JABC");
    assert.equal(ui.element("printRegistrationBlock").hidden, false);
    ui.element("routeName").value = "Snapshot";
    await ui.click("saveRoute");
    ui.element("aircraftSpeed").value = "180";
    ui.element("fuelConsumption").value = "27";
    ui.element("aircraftRegistration").value = "";
    await ui.click("saveAircraft");
    await ui.click("newAircraft");
    assert.equal(ui.element("aircraftName").value, "");
    ui.element("savedAircraft").value = "F-JABC.json";
    await ui.element("savedAircraft").handlers.change();
    assert.equal(Number(ui.element("aircraftSpeed").value), 180);
    assert.equal(Number(ui.element("fuelConsumption").value), 27);
    assert.equal(ui.context.waypoints[1].cumulativeTimeHours, initialTime / 2);
    assert.ok(Math.abs(ui.context.waypoints[1].cumulativeFuelLiters - initialFuel * 0.75) < 1e-12);
    assert.ok(Math.abs(ui.context.waypoints[1].legFuelLiters - initialFuel * 0.75) < 1e-12);
    assert.equal(ui.element("totalFuel").textContent, `${(initialFuel * 0.75).toFixed(1)} L`);
    ui.context.prepareNavigationSheet();
    assert.equal(ui.element("aircraftName").value, "KR2S");
    assert.equal(ui.element("printRegistrationBlock").hidden, true);
    ui.context.window.confirm = () => false;
    await ui.click("deleteAircraft");
    assert.equal((await f.request("/api/aircraft")).data.aircraft.length, 1);
    ui.context.window.confirm = () => true;
    await ui.click("deleteAircraft");
    assert.equal((await f.request("/api/aircraft")).data.aircraft.length, 0);
    await ui.click("loadRoute");
    assert.equal(Number(ui.element("aircraftSpeed").value), 90);
    assert.equal(Number(ui.element("fuelConsumption").value), 18);
    assert.equal(ui.context.waypoints[1].cumulativeFuelLiters, initialFuel);
    assert.equal(ui.element("savedAircraft").value, "");
    ui.context.prepareNavigationSheet();
    assert.equal(ui.element("printRegistrationBlock").hidden, true);
    const snapshot = (await f.request("/api/routes/Snapshot.json")).data;
    assert.equal(snapshot.speedKt, 90);
    assert.equal(snapshot.fuelConsumptionLph, 18);
    const legacy = await f.save(route("Legacy"));
    ui.element("savedRoutes").value = legacy.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("fuelConsumption").value, "");
    assert.equal(ui.context.waypoints.length, 2);
});

test("saved route preserves inserted waypoint array order with structured altitude", async t => {
    const f = await fixture(t);
    const points = [
        { id: "a", name: "Départ", altitude: 2000, x: 100, y: 100 },
        { id: "b", name: "WP2", altitude: 2200, x: 300, y: 100 },
        { id: "c", name: "Arrivée", altitude: 2000, x: 500, y: 100 }
    ];
    waypointOrder.insertWaypoint(points,
        { id: "x", name: "WPX", altitude: 2100, x: 200, y: 100 }, "b");
    const value = {
        ...route("Insertion"), fuelConsumptionLph: 18,
        waypoints: points.map(point => ({ name: point.name, altitudeFt: point.altitude, x: point.x, y: point.y }))
    };
    const saved = await f.save(value);
    assert.equal(saved.status, 200);
    const loaded = (await f.request("/api/routes/" + saved.data.filename)).data;
    assert.deepEqual(loaded.waypoints.map(point => point.name), ["Départ", "WPX", "WP2", "Arrivée"]);
    assert.deepEqual(Object.keys(loaded).sort(),
        ["format", "fuelConsumptionLph", "map", "name", "page", "speedKt", "version", "waypoints"].sort());
    assert.deepEqual(Object.keys(loaded.waypoints[1]).sort(), ["altitude", "altitudeReference", "name", "qnh", "x", "y"].sort());
});

async function contextAircraft(f, name, speedKt, fuelConsumptionLph) {
    const result = await f.request("/api/aircraft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "MyNavAI-aircraft", version: 1,
            name, registration: name, speedKt, fuelConsumptionLph })
    });
    assert.equal(result.status, 200);
    return result.data.filename;
}

test("route context saves profile ID and units, restores current profile with one calculation before centering", async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base);
    const id = await contextAircraft(f, "Aircraft-A", 90, 18);
    const otherId = await contextAircraft(f, "Aircraft-B", 140, 30);
    ui.element("savedAircraft").value = id;
    await ui.element("savedAircraft").handlers.change();
    toggleReturn(ui, true);
    ui.element("timerInterval").value = "2";
    ui.element("timerStart").value = "b";
    ui.element("timerStart").handlers.change();
    for (const [speed, distance] of [["kt", "NM"], ["km/h", "km"], ["kt", "km"], ["km/h", "NM"]]) {
        ui.element("speedUnit").value = speed;
        ui.element("speedUnit").handlers.change();
        ui.element("distanceUnit").value = distance;
        ui.element("distanceUnit").handlers.change();
        await ui.click("saveRoute");
        const saved = JSON.parse(fs.readFileSync(path.join(f.directory, "Return-test.json"), "utf8"));
        assert.equal(saved.selectedAircraftId, id);
        assert.equal(saved.speedUnit, speed);
        assert.equal(saved.distanceUnit, distance);
        assert.equal(saved.windSpeedKt, 15);
        assert.deepEqual(Object.keys(saved).sort(), ["format", "version", "name", "map", "page",
            "speedKt", "fuelConsumptionLph", "selectedAircraftId", "speedUnit", "distanceUnit",
            "windDirectionTrueDeg", "windSpeedKt", "magneticDeclinationDeg", "reverseRoute", "includeReturnFuel",
            "timerIntervalMinutes", "timerStartWaypointId", "waypoints"].sort());
        assert.deepEqual(saved.waypoints.map(wp => wp.id), ["a", "b", "c"]);
        // Profile changes after route save must win over the legacy scalar fallback.
        await f.request("/api/aircraft/" + id, { method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ format: "MyNavAI-aircraft", version: 1,
                name: "Updated A", registration: "A", speedKt: 123.456789123, fuelConsumptionLph: 23 }) });
        ui.element("savedAircraft").value = otherId;
        await ui.element("savedAircraft").handlers.change();
        ui.element("speedUnit").value = speed === "kt" ? "km/h" : "kt";
        ui.element("distanceUnit").value = distance === "NM" ? "km" : "NM";
        const calculate = ui.context.calculateNavigation;
        let count = 0;
        ui.context.calculateNavigation = () => { count++; calculate(); };
        const centers = ui.centerSnapshots.length;
        await ui.click("loadRoute");
        ui.context.calculateNavigation = calculate;
        assert.equal(count, 1);
        assert.equal(ui.centerSnapshots.length, centers + 1);
        assert.equal(ui.element("savedAircraft").value, id);
        assert.equal(ui.element("aircraftName").value, "Updated A");
        assert.equal(ui.context.canonicalSpeedKt, 123.456789123);
        assert.equal(Number(ui.element("fuelConsumption").value), 23);
        assert.equal(ui.element("speedUnit").value, speed);
        assert.equal(ui.element("distanceUnit").value, distance);
        assert.equal(ui.context.canonicalWindSpeedKt, 15);
        assert.equal(Number(ui.element("windDirection").value), 10);
        assert.equal(Number(ui.element("magneticDeclination").value), 2);
        assert.equal(ui.element("reverseRoute").checked, true);
        assert.equal(ui.element("timerStart").value, "b");
        assert.equal(ui.element("timerInterval").value, "2");
        const points = ui.context.getEffectiveWaypoints();
        const expected = windNavigation.solveWindTriangle(points[0].trueTrack, 123.456789123, 10, 15);
        assert.equal(points[0].groundSpeedKt, expected.groundSpeedKt);
        assert.equal(points[1].legDistance, Math.hypot(700, 200) * ui.context.nmPerPdfUnit);
        assert.equal(points[1].legFuelLiters, points[1].legTimeHours * 23);
        assert.equal(ui.centerSnapshots.at(-1).totalDistance, ui.element("totalDistance").textContent);
    }
});

test("missing saved aircraft and legacy routes preserve current aircraft and legacy unit selections", async t => {
    const f = await fixture(t), ui = client(f.base);
    const id = await contextAircraft(f, "Current-B", 120, 22);
    ui.element("savedAircraft").value = id;
    await ui.element("savedAircraft").handlers.change();
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    ui.element("distanceUnit").value = "km";
    const missing = await f.save({ ...route("Missing aircraft"), fuelConsumptionLph: 18,
        selectedAircraftId: "Deleted-A.json", speedUnit: "kt", distanceUnit: "NM" });
    ui.element("savedRoutes").value = missing.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("savedAircraft").value, id);
    assert.equal(ui.context.canonicalSpeedKt, 120);
    assert.equal(Number(ui.element("fuelConsumption").value), 22);
    assert.equal(ui.element("speedUnit").value, "kt");
    assert.equal(ui.element("distanceUnit").value, "NM");
    assert.match(ui.element("routeStorageStatus").textContent, /introuvable/);
    assert.equal(ui.context.waypoints.length, 2);
    const old = await f.save(route("Old context"));
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    ui.element("distanceUnit").value = "km";
    ui.element("savedRoutes").value = old.data.filename;
    await ui.click("loadRoute");
    assert.equal(ui.element("savedAircraft").value, id);
    assert.equal(ui.context.canonicalSpeedKt, 120);
    assert.equal(Number(ui.element("fuelConsumption").value), 22);
    assert.equal(ui.element("speedUnit").value, "km/h");
    assert.equal(ui.element("distanceUnit").value, "km");
    assert.equal(ui.element("routeStorageStatus").textContent, "");
    assert.equal(ui.centerSnapshots.length, 2);
});

test("explicit no-aircraft context restores manual canonical performance without rounding loss", async t => {
    const f = await fixture(t), ui = returnRouteClient(f.base);
    ui.context.setCanonicalSpeedKt(93.123456789);
    ui.element("speedUnit").value = "km/h";
    ui.element("speedUnit").handlers.change();
    await ui.click("saveRoute");
    const saved = (await f.request("/api/routes/Return-test.json")).data;
    assert.equal(saved.selectedAircraftId, null);
    assert.equal(saved.speedKt, 93.123456789);
    const id = await contextAircraft(f, "Temporary", 140, 30);
    ui.element("savedAircraft").value = id;
    await ui.element("savedAircraft").handlers.change();
    await ui.click("loadRoute");
    assert.equal(ui.element("savedAircraft").value, "");
    assert.equal(ui.context.canonicalSpeedKt, 93.123456789);
    assert.equal(Number(ui.element("fuelConsumption").value), 18);
    assert.equal(ui.element("speedUnit").value, "km/h");
});

test("route context rejects invalid units and profile IDs while accepting absent and missing profiles", async t => {
    const f = await fixture(t);
    for (const [key, values] of Object.entries({
        selectedAircraftId: ["", "../A.json", "C:\\A.json", "A", 123, {}, "nul.json"],
        speedUnit: [null, "mph", "KT", 1], distanceUnit: [null, "nm", "miles", false]
    })) for (const value of values) assert.equal((await f.save({ ...route(), [key]: value })).status, 422);
    assert.equal((await f.save({ ...route(), selectedAircraftId: "Absent.json" })).status, 200);
});

test("aircraft lookup server failure leaves active route context intact", async () => {
    const ui = returnRouteClient();
    const original = JSON.stringify(ui.context.waypoints);
    ui.element("savedRoutes").value = "Other.json";
    ui.context.fetch = async url => url.includes("/api/aircraft/")
        ? Response.json({ error: "Unavailable" }, { status: 503 })
        : Response.json({ ...route("Other"), selectedAircraftId: "A.json", speedUnit: "km/h", distanceUnit: "km" });
    await ui.click("loadRoute");
    assert.equal(JSON.stringify(ui.context.waypoints), original);
    assert.equal(ui.element("speedUnit").value, "kt");
    assert.equal(ui.element("distanceUnit").value, "NM");
    assert.equal(ui.centerSnapshots.length, 0);
    assert.match(ui.element("routeStorageStatus").textContent, /503/);
});

// CODEX-106: « Imprimer l'aller et le retour » computes the other direction with the app's own
// « Route inverse » path, synchronously, and leaves the live state exactly as it was.
function returnTripClient(start, liveReverse = false) {
    const ui = returnRouteClient();
    ui.element('timerInterval').value = '1';
    ui.element('timerStart').value = start;
    ui.element('timerStart').handlers.change();
    if (liveReverse) toggleReturn(ui, true);
    ui.sheet = () => ({
        rows: ui.element('printWaypointRows').children.map(row => row.children.map(cell => cell.textContent)),
        banner: ui.element('printReturnRoute').hidden,
        distance: ui.element('totalDistance').textContent, time: ui.element('totalTime').textContent,
        fuel: ui.element('totalFuel').textContent,
        markers: JSON.stringify(vm.runInContext('timerMarkers', ui.context)),
        timerStart: vm.runInContext('routeTimer.timerStartWaypointId', ui.context)
    });
    ui.live = () => ({ checked: ui.element('reverseRoute').checked, waypoints: JSON.stringify(ui.context.waypoints),
        timer: vm.runInContext('JSON.stringify(routeTimer)', ui.context), timerStart: ui.element('timerStart').value,
        route: vm.runInContext('JSON.stringify(currentRouteDocument())', ui.context),
        effective: JSON.stringify(ui.context.getEffectiveWaypoints()), markers: JSON.stringify(vm.runInContext('timerMarkers', ui.context)),
        totals: [ui.element('totalDistance').textContent, ui.element('totalTime').textContent, ui.element('totalFuel').textContent] });
    ui.counters = { notam: 0, invalidate: 0, arome: 0 };
    ui.context.markNotamRouteChanged = () => ui.counters.notam++;
    ui.context.printComposer = { invalidate: () => ui.counters.invalidate++ };
    ui.context.aromeController = { routeChanged: () => ui.counters.arome++ };
    ui.context.captureSheet = ui.sheet;
    return ui;
}
const printIn = (ui, reverse) => vm.runInContext(`withPrintDirection(${reverse}, () => { prepareNavigationSheet();
    return { sheet: captureSheet(), checked: reverseRoute.checked, depth: printDirectionDepth }; })`, ui.context);

for (const start of ['a', 'b']) {
test(`CODEX-106 the return NavLog equals the Route inverse computation and the live state is untouched (timer start ${start})`, () => {
    const reference = returnTripClient(start, true);
    reference.context.prepareNavigationSheet();
    const expected = reference.sheet();
    assert.equal(expected.banner, false, 'ROUTE RETOUR banner');
    assert.equal(expected.timerStart, start === 'a' ? 'c' : 'b', 'the departure timer follows the return departure');

    const ui = returnTripClient(start);
    ui.context.prepareNavigationSheet();
    const liveSheet = ui.sheet(), live = ui.live();
    Object.assign(ui.counters, { notam: 0, invalidate: 0, arome: 0 });
    const inside = printIn(ui, true);
    assert.deepEqual(inside.sheet, expected);
    assert.equal(inside.checked, true);
    assert.equal(inside.depth, 1);
    assert.deepEqual(ui.counters, { notam: 0, invalidate: 0, arome: 0 }, 'no NOTAM, composer or AROME side effect');
    assert.deepEqual(ui.live(), live, 'direction, timer, route document, waypoints, marks and totals restored');
    assert.equal(vm.runInContext('printDirectionDepth', ui.context), 0);
    ui.context.prepareNavigationSheet();
    assert.deepEqual(ui.sheet(), liveSheet);
    assert.notDeepEqual(expected.rows, liveSheet.rows);
    assert.deepEqual(expected.rows.filter(row => row[2] === 'F').map(row => row[1]), ['C', 'B', 'A'], 'swapped endpoints');
});
}

test('CODEX-106 with Route inverse shown, the outbound NavLog is the stored order and the live return view is kept', () => {
    const reference = returnTripClient('a');
    reference.context.prepareNavigationSheet();
    const expected = reference.sheet();
    const ui = returnTripClient('a', true);
    const live = ui.live();
    const inside = printIn(ui, false);
    assert.deepEqual(inside.sheet, expected);
    assert.equal(inside.sheet.banner, true);
    assert.equal(inside.sheet.timerStart, 'a');
    assert.deepEqual(ui.live(), live);
    assert.equal(ui.element('timerStart').value, 'c');
    assert.equal(vm.runInContext('withPrintDirection(true, () => printDirectionDepth)', ui.context), 0,
        'the live direction runs build() directly');
});

test('CODEX-106 the live direction is restored when the print build throws', () => {
    const ui = returnTripClient('a');
    const live = ui.live();
    assert.throws(() => vm.runInContext('withPrintDirection(true, () => { throw new Error("boom"); })', ui.context), /boom/);
    assert.deepEqual(ui.live(), live);
    assert.equal(vm.runInContext('printDirectionDepth', ui.context), 0);
});

test('CODEX-106 Route inverse on and box off: the real NavLog builder prints the return only, with ROUTE RETOUR', async () => {
    const reference = returnTripClient('a', true);
    reference.context.prepareNavigationSheet();
    const expected = reference.sheet();
    const ui = returnTripClient('a', true);
    const source = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
    const start = source.indexOf('async navlog(item = {})');
    const builders = vm.runInContext(`({ ${source.slice(start, source.indexOf('weather() {', start))} })`,
        Object.assign(ui.context, { ensureSiaLoaded: async () => {}, weatherPending: null }));
    ui.element('navigationPrintSheet').cloneNode = function () { return this; };
    const live = ui.live();
    // Box off: the composer passes the item without a direction (orderedPrintDocuments, print-return-trip.test.js).
    const node = await builders.navlog({ key: 'navlog' });
    assert.equal(node, ui.element('navigationPrintSheet'), 'the builder returns the shared sheet clone');
    assert.deepEqual(ui.sheet(), expected);
    assert.equal(ui.sheet().banner, false, 'ROUTE RETOUR banner shown');
    assert.deepEqual(ui.sheet().rows.filter(row => row[2] === 'F').map(row => row[1]), ['C', 'B', 'A']);
    assert.deepEqual(ui.live(), live);
});
