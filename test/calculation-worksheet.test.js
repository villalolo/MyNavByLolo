"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { buildCalculationWorksheet, renderCalculationWorksheet } = require("../js/calculation-worksheet.mjs");
const { applyWindNavigation } = require("../js/wind-navigation.mjs");
const { updateWaypointGeography, buildLocalGeoTransform } = require("../js/geography.mjs");
const { updateFuelConsumptionFromTimes, distanceFromNM, formatFuelLiters } = require("../js/navigation-sheet.mjs");
const { calculateFuelPlan, formatFuelPlan } = require("../js/fuel-plan.mjs");
const app = fs.readFileSync("js/app.js", "utf8");
const ctx = vm.createContext({});
vm.runInContext(app.slice(app.indexOf("function formatFlightTime("), app.indexOf("// SPEED CHANGE")), ctx);
const formatTime = ctx.formatFlightTime;
const controls = [{ x: 0, y: 100, latitude: 0, longitude: 0 }, { x: 0, y: 0, latitude: 1, longitude: 0 },
    { x: 100, y: 0, latitude: 1, longitude: 1 }, { x: 100, y: 100, latitude: 0, longitude: 1 }];
const transform = buildLocalGeoTransform(controls);

function fixture({ reverse = false, tas = 80, wind = 10, dm = 2, rate = 18, includeReturnFuel = true, reserves = [10, 2], count = 3, unit = "NM" } = {}) {
    const stored = [{ name: "A", x: 20, y: 80 }, { name: "B", x: 40, y: 50 }, { name: "C", x: 90, y: 40 }].slice(0, count);
    const compute = points => {
        updateWaypointGeography(points, transform);
        let distance = 0;
        points.forEach((wp, index) => {
            wp.legDistance = index ? Math.hypot(wp.x - points[index - 1].x, wp.y - points[index - 1].y) * 0.1 : 0;
            distance += wp.legDistance; wp.cumulativeDistance = distance;
        });
        const time = applyWindNavigation(points, { tasKt: tas, windDirectionTrueDeg: 10, windSpeedKt: wind, magneticDeclinationDeg: dm });
        updateFuelConsumptionFromTimes(points, rate);
        return { points, time };
    };
    const outbound = compute(structuredClone(stored)), inbound = compute(structuredClone(stored).reverse());
    const active = reverse ? inbound : outbound;
    const fuelContext = { outboundTimeHours: outbound.time, returnTimeHours: inbound.time,
        fuelConsumptionLph: rate, fuelReserveL: reserves[0], taxiFuelReserveL: reserves[1], includeReturnFuel };
    fuelContext.plan = calculateFuelPlan(fuelContext);
    const options = { name: "Test", waypoints: active.points, speedKt: tas, fuelConsumptionLph: rate,
        windDirectionTrueDeg: 10, windSpeedKt: wind, magneticDeclinationDeg: dm, nmPerPdfUnit: 0.1,
        distanceUnit: unit, speedUnit: "kt", totalDistance: `${distanceFromNM(active.points.at(-1).cumulativeDistance, unit).toFixed(1)} ${unit}`,
        totalTime: Number.isFinite(active.time) ? formatTime(active.time * 3600).slice(1) : "--:--",
        totalFuel: formatFuelLiters(active.points.at(-1).cumulativeFuelLiters), fuelContext, fuelPlanText: formatFuelPlan(fuelContext.plan),
        sources: { fuelReserveL: "Profil avion : Test", taxiFuelReserveL: "Valeur saisie / modifiée par l’utilisateur" } };
    return { options, model: buildCalculationWorksheet(options, formatTime) };
}

test("Calculs follows the map domains with central worksheet and compact print context", () => {
    const html = fs.readFileSync("index.html", "utf8");
    assert.match(html, /data-domain="carte"[^\n]*\n\s*<button[^>]*data-domain="poi"[^\n]*\n\s*<button[^>]*data-domain="calculs"/);
    assert.match(html, /id="calculsPanel"[\s\S]*id="openPrintComposer"/);
    assert.match(html, /<main id="viewer">[\s\S]*<section id="calculationsView"/);
});

test("actual central switch preserves map scroll across Calculs, weather and map, including queued callbacks", () => {
    const elements = { mapContainer: { hidden: false }, calculationsView: { hidden: true }, printComposerView: { hidden: true }, weatherView: {}, weatherRefresh: {}, mapContextMenu: {} };
    const callbacks = [];
    const state = vm.createContext({ document: { getElementById: id => elements[id] }, viewer: { scrollLeft: 456, scrollTop: 789 },
        selectedSidebarDomain: "calculs", currentCalculationModel: null, preservedMapScroll: null,
        requestAnimationFrame: cb => callbacks.push(cb), scheduleVisibleRegionRender: () => {}, loadRouteWeather: async () => {} });
    vm.runInContext(app.slice(app.indexOf("function setWeatherMode("), app.indexOf("function routeWeatherLocations(")), state);
    state.setWeatherMode(false);
    assert.equal(elements.mapContainer.hidden, true);
    assert.equal(elements.calculationsView.hidden, false);
    state.viewer.scrollLeft = 0; state.viewer.scrollTop = 0;
    state.selectedSidebarDomain = "meteo"; state.setWeatherMode(true);
    state.selectedSidebarDomain = "carte"; state.setWeatherMode(false);
    callbacks.shift()();
    assert.deepEqual([state.viewer.scrollLeft, state.viewer.scrollTop], [456, 789]);
    state.selectedSidebarDomain = "calculs"; state.setWeatherMode(false);
    state.selectedSidebarDomain = "carte"; state.setWeatherMode(false);
    state.selectedSidebarDomain = "calculs"; state.setWeatherMode(false);
    state.viewer.scrollTop = 0; callbacks.shift()();
    assert.equal(state.viewer.scrollTop, 0);
    assert.equal(elements.mapContainer.hidden, true);
});

test("one leg reads the existing engine and NavLog display without mutating waypoints", () => {
    const { options, model } = fixture({ count: 2 });
    const before = structuredClone(options.waypoints);
    assert.equal(model.legs.length, 1);
    assert.equal(model.legs[0].wind, options.waypoints[0].windCalculation);
    buildCalculationWorksheet(options, formatTime);
    assert.deepEqual(options.waypoints, before);
    assert.deepEqual(model.legs[0].display, { rv: model.sheet.rows[0][3], cv: model.sheet.rows[0][4], cm: model.sheet.rows[0][5],
        gs: model.sheet.rows[0][6], distance: model.sheet.rows[1][7], ete: model.sheet.rows[1][9], fuel: formatFuelLiters(options.waypoints[1].legFuelLiters),
        fb: `${(60 / 80).toFixed(3)} min/NM`,
        fv: `${(options.waypoints[1].legTimeHours * 60 / options.waypoints[1].legDistance).toFixed(3)} min/NM` });
});

test("F3: per-leg Fb and Fv use full-precision engine values and the selected units", () => {
    for (const unit of ["NM", "km"]) {
        const { options, model } = fixture({ unit });
        model.legs.forEach((leg, index) => {
            const end = options.waypoints[index + 1];
            const expectedFv = end.legTimeHours * 60 / distanceFromNM(end.legDistance, unit);
            assert.equal(leg.windFactor, expectedFv);
            assert.equal(leg.display.fv, `${expectedFv.toFixed(3)} min/${unit}`);
            assert.equal(leg.baseFactor, 60 / 80);
            assert.equal(leg.display.fb, "0.750 min/NM", "Fb follows the speed unit, not the distance unit");
        });
    }
    // km/h speed unit → Fb in min/km from the displayed TAS (80 kt × 1.852).
    const { options } = fixture();
    const kmh = buildCalculationWorksheet({ ...options, speedUnit: "km/h" }, formatTime);
    assert.equal(kmh.legs[0].display.fb, `${(60 / (80 * 1.852)).toFixed(3)} min/km`);
    // TOTAL Fv moyen is exactly the printed NavLog value: total minutes / total distance.
    const { options: total, model } = fixture();
    const legs = total.waypoints.slice(1);
    const fvMean = legs.reduce((s, wp) => s + wp.legTimeHours * 60, 0) / legs.reduce((s, wp) => s + wp.legDistance, 0);
    assert.equal(model.sheet.averageWindFactor, `${fvMean.toFixed(3)} min/NM`);
    // Headwind/tailwind legs differ from Fb; with no wind Fv equals Fb.
    const calm = fixture({ wind: 0 }).model;
    for (const leg of calm.legs) assert.equal(leg.display.fv, leg.display.fb);
});

test("F3: unavailable legs show « — » for Fv and missing TAS shows « — » for Fb", () => {
    const { options } = fixture();
    const broken = structuredClone(options.waypoints);
    broken[1].legTimeHours = null;
    broken[2].legDistance = 0;
    const model = buildCalculationWorksheet({ ...options, waypoints: broken }, formatTime);
    assert.equal(model.legs[0].display.fv, "—");
    assert.equal(model.legs[1].display.fv, "—");
    const noTas = buildCalculationWorksheet({ ...options, speedKt: null }, formatTime);
    assert.equal(noTas.legs[0].display.fb, "—");
});

for (const [key, owner, property] of [["trueTrack", 0, "trueTrack"], ["trueHeading", 0, "trueHeading"],
    ["magneticHeading", 0, "magneticHeading"], ["groundSpeedKt", 0, "groundSpeedKt"], ["timeHours", 1, "legTimeHours"],
    ["fuelL", 1, "legFuelLiters"], ["distanceNM", 1, "legDistance"]]) {
    test(`worksheet ${key} is exactly the current engine result`, () => {
        const { options, model } = fixture();
        assert.equal(model.legs[0][key], options.waypoints[owner][property]);
    });
}
test("wind vectors and signed correction are exposed from the actual vector solution", () => {
    const { model } = fixture();
    for (const leg of model.legs) {
        const w = leg.wind;
        assert.equal(w.windToDeg, 190);
        assert.ok(Math.abs(Math.hypot(w.airEast, w.airNorth) - model.speedKt) < 1e-10);
        assert.ok(Math.abs(w.correctionDeg - (((leg.trueHeading - leg.trueTrack + 540) % 360) - 180)) < 1e-10);
    }
});
test("multi-leg order reverses with current route and asymmetric wind solution", () => {
    const forward = fixture().model, reverse = fixture({ reverse: true }).model;
    assert.deepEqual(forward.legs.map(leg => [leg.start.name, leg.end.name]), [["A", "B"], ["B", "C"]]);
    assert.deepEqual(reverse.legs.map(leg => [leg.start.name, leg.end.name]), [["C", "B"], ["B", "A"]]);
    assert.notEqual(forward.legs[0].groundSpeedKt, reverse.legs[1].groundSpeedKt);
    assert.equal(forward.fuelContext.plan.fuelDepartureL, reverse.fuelContext.plan.fuelDepartureL);
});
test("full precision distance, time and fuel reconcile with totals in both display units", () => {
    for (const unit of ["NM", "km"]) {
        const { model } = fixture({ unit });
        assert.ok(model.checks.every(check => check.ok));
        assert.equal(model.sheet.totalDistance, model.totalDistance);
        assert.equal(model.sheet.totalTime, model.totalTime);
        assert.equal(model.sheet.totalFuel, model.totalFuel);
    }
});
test("audit detects a divergent application total rather than silently accepting it", () => {
    const { options } = fixture(); options.totalDistance = "999.0 NM";
    assert.equal(buildCalculationWorksheet(options, formatTime).checks.find(c => c.label === "affichage distance NavLog").ok, false);
});
test("fuel reserves, taxi, return, margin and mass are authoritative current fuel-plan results", () => {
    const one = fixture({ includeReturnFuel: false }).model, both = fixture().model;
    for (const model of [one, both]) {
        const f = model.fuelContext;
        assert.deepEqual(f.plan, calculateFuelPlan(f));
        assert.equal(f.fuelReserveL, 10); assert.equal(f.taxiFuelReserveL, 2);
        assert.equal(model.fuelPlanText, formatFuelPlan(f.plan));
    }
    assert.equal(one.fuelContext.plan.returnFuelL, 0);
    assert.ok(both.fuelContext.plan.fuelDepartureL > one.fuelContext.plan.fuelDepartureL);
});
test("wind and aircraft performance edits produce current worksheet results", () => {
    const first = fixture().model, wind = fixture({ wind: 20 }).model, aircraft = fixture({ tas: 100, rate: 22 }).model;
    assert.notEqual(first.legs[0].groundSpeedKt, wind.legs[0].groundSpeedKt);
    assert.notEqual(first.legs[0].timeHours, aircraft.legs[0].timeHours);
    assert.notEqual(first.legs[0].fuelL, aircraft.legs[0].fuelL);
    assert.ok(aircraft.checks.every(c => c.ok));
});
test("declination changes magnetic heading only with the existing East/West convention", () => {
    const east = fixture().model, west = fixture({ dm: -3 }).model;
    assert.equal(east.legs[0].trueHeading, west.legs[0].trueHeading);
    assert.equal(east.legs[0].timeHours, west.legs[0].timeHours);
    assert.ok(Math.abs(west.legs[0].magneticHeading - east.legs[0].magneticHeading - 5) < 1e-10);
});

function render(model) {
    const doc = { createElement(tag) { return { tag, children: [], dataset: {}, ownerDocument: doc,
        appendChild(child) { this.children.push(child); return child; }, replaceChildren() { this.children = []; } }; } };
    const element = doc.createElement("article");
    renderCalculationWorksheet(element, model);
    const text = node => [node.textContent || "", ...node.children.map(text)].join("\n");
    return text(element);
}
test("F3: the rendered worksheet (also cloned for print) shows Fb and Fv per leg and Fv moyen in the total", () => {
    const { model } = fixture();
    const text = render(model);
    assert.equal(text.match(/Facteur de base Fb/g).length, model.legs.length);
    assert.equal(text.match(/Facteur vent Fv/g).length, model.legs.length);
    for (const leg of model.legs) { assert.ok(text.includes(leg.display.fb)); assert.ok(text.includes(leg.display.fv)); }
    assert.match(text, /Fv moyen/);
    assert.ok(text.includes(model.sheet.averageWindFactor));
});
test("source labels distinguish profile, user entry, fixed defaults and absent reserves", () => {
    const text = render(fixture().model);
    assert.match(text, /Profil avion : Test/); assert.match(text, /Valeur saisie/);
    assert.match(text, /valeur par défaut fixe, non saisie/);
    const absent = render(fixture({ reserves: [NaN, NaN] }).model);
    assert.match(absent, /Non renseignée — aucun défaut/); assert.match(absent, /Devis indisponible/);
    assert.match(app, /capture: true/);
    assert.match(app, /Valeur par défaut pour route ancienne/);
});
test("unachievable, calm-without-geography, empty and one-waypoint routes remain finite and clear stale audit vectors", () => {
    const impossible = fixture({ tas: 1, wind: 500 }).model;
    assert.match(render(impossible), /route non tenable/);
    const points = [{ trueTrack: 20 }, { legDistance: 10 }];
    applyWindNavigation(points, { tasKt: 80, windDirectionTrueDeg: 0, windSpeedKt: 10, magneticDeclinationDeg: 0 });
    points[0].trueTrack = null;
    applyWindNavigation(points, { tasKt: 80, windDirectionTrueDeg: 0, windSpeedKt: 0, magneticDeclinationDeg: 0 });
    assert.equal(points[0].windCalculation, null); assert.equal(points[0].groundSpeedKt, 80);
    for (const waypoints of [[], [{}]]) {
        assert.match(render(buildCalculationWorksheet({ name: "", waypoints }, formatTime)), /au moins deux waypoints/);
    }
});
test("worksheet print clones only the calculation document with unconstrained multipage flow", () => {
    const source = fs.readFileSync("js/calculation-worksheet.mjs", "utf8");
    const css = fs.readFileSync("css/calculations.css", "utf8");
    assert.match(source, /printDoc\.body\.appendChild\(worksheet\.cloneNode\(true\)\)/);
    assert.match(source, /frame\.contentWindow\.print\(\)/);
    assert.match(source, /await loaded/); assert.match(source, /afterprint/);
    assert.match(css, /A4 portrait/); assert.match(css, /overflow: visible/);
    assert.match(css, /break-inside: avoid/); assert.match(css, /break-after: avoid/);
    assert.doesNotMatch(css, /max-height|scale\(|overflow:\s*hidden/);
});
test("worksheet marks navigation and fuel sections independently without changing their values", () => {
    const doc = { createElement(tag) { return { tag, children:[], dataset:{}, ownerDocument:doc, textContent:"",
        appendChild(child) { this.children.push(child); return child; }, replaceChildren() { this.children=[]; } }; } };
    const container=doc.createElement("article"), model=fixture().model;
    renderCalculationWorksheet(container,model);
    const all=[]; const visit=node=>{all.push(node);for(const child of node.children)visit(child);}; visit(container);
    const navigation=all.filter(node=>node.dataset.calculationPrintSection==="navigation");
    const fuel=all.filter(node=>node.dataset.calculationPrintSection==="fuel");
    const textOf=node=>`${node.textContent}${node.children.map(textOf).join("")}`;
    assert.ok(navigation.some(node=>textOf(node).includes("CALCULS DE NAVIGATION")));
    assert.ok(navigation.some(node=>textOf(node).includes("TOTAL NAVIGATION")));
    assert.ok(fuel.some(node=>textOf(node).includes("DEVIS CARBURANT")));
    assert.ok(fuel.some(node=>textOf(node).includes("MASSE AU DÉCOLLAGE")));
    assert.equal(model.legs[0].timeHours,model.waypoints[1].legTimeHours);
    assert.equal(model.fuelContext.plan.fuelDepartureL,calculateFuelPlan(model.fuelContext).fuelDepartureL);
});
