"use strict";
// CODEX-102: « Centrer sur la route » in IMPRIMER re-frames the view used by the printed
// "current viewport" maps, makes it the interactive view restored on leaving IMPRIMER, and
// rebuilds only the map documents.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCalibration, pdfToGeographic } = require("../js/geography.mjs");
const { fitSatelliteRouteView } = require("../js/route-map-viewport.mjs");
const { createMapPrintPlan } = require("../js/map-print.mjs");
const { PrintCompositionState, isViewportMapDocument } = require("../js/print-composer.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("js/app.js");
const between = (from, to) => { const start = app.indexOf(from); return app.slice(start, app.indexOf(to, start)); };
const transform = parseCalibration(JSON.parse(read("maps/marseille-2026.calibration.json"))).transform;
const route = JSON.parse(read("nav/saved-routes/lfng-lfme.json")).waypoints;
const PAGE = { width: 2863, height: 1871 };
const plain = value => JSON.parse(JSON.stringify(value)); // objects built inside the vm context

// Independent statement of the PDF fit rule: route bbox + 10 % per side, centred, clamped to the page.
function expectedPdfFit(points, width, height) {
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const zoom = Math.max(0.5, Math.min(5, Math.min(width / ((maxX - minX) * 1.2), height / ((maxY - minY) * 1.2))));
    const mapWidth = Math.floor(PAGE.width * zoom), mapHeight = Math.floor(PAGE.height * zoom);
    const clamp = (value, max) => Math.max(0, Math.min(Math.max(0, max), value));
    return { zoom, left: clamp((minX + maxX) / 2 * zoom - width / 2, mapWidth - width),
        top: clamp((minY + maxY) / 2 * zoom - height / 2, mapHeight - height) };
}

function imprimer({ waypoints = route, satellite = false } = {}) {
    const calls = { refresh: 0, overlay: 0, setView: [] };
    const satelliteView = { center: { latitude: 44.5, longitude: 2 }, zoom: 15 };
    const context = vm.createContext({
        waypoints, selectedSidebarDomain: "imprimer", mapLoadPromise: null, MIN_ZOOM: 0.5, MAX_ZOOM: 5,
        zoom: 2.4, satelliteBackground: satellite, pdfPage: {},
        // In IMPRIMER #viewer shows the composer: its size and scroll are not the map's.
        viewer: { clientWidth: 700, clientHeight: 1500, scrollLeft: 123, scrollTop: 45 },
        preservedMapScroll: { left: 3000, top: 1500 },
        printMapContext: satellite
            ? { kind: "satellite", plan: createMapPrintPlan({ width: 900, height: 600, left: 0, top: 0, zoom: 1 }), view: satelliteView }
            : { kind: "pdf", plan: createMapPrintPlan({ width: 900, height: 600, left: 3000, top: 1500, zoom: 2.4 }) },
        routeSatelliteMap: satellite ? { getView: () => ({ ...satelliteView }),
            setView(center, zoom) { calls.setView.push({ center, zoom }); Object.assign(satelliteView, { center, zoom }); } } : null,
        status: { textContent: "" }, printComposer: { refresh: () => { calls.refresh++; } },
        waitForRenderIdle: async () => {}, drawOverlay: () => { calls.overlay++; }, createMapPrintPlan, fitSatelliteRouteView,
        sizeMapForCurrentZoom: () => ({ mapWidth: Math.floor(PAGE.width * context.zoom), mapHeight: Math.floor(PAGE.height * context.zoom) }),
        calibratedRoutePoints: () => waypoints.map(w => ({ ...w, ...pdfToGeographic(transform, w.x, w.y) }))
    });
    vm.runInContext(`${between("function routeViewportFit", 'document.getElementById("centerRoute").addEventListener')}
        ${between("function printMapKey", "function poiMarkersForPrint")}`
        .replace(/^let /gm, "var "), context);
    return { context, calls };
}

test("PDF: a panned and zoomed view is replaced by the route fit at the visible map size", async () => {
    const { context, calls } = imprimer();
    const keyBefore = context.printMapKey();
    await context.centerRouteViewport();
    const fit = expectedPdfFit(route, 900, 600);
    assert.deepEqual(plain(context.printMapContext), { kind: "pdf",
        plan: createMapPrintPlan({ width: 900, height: 600, left: fit.left, top: fit.top, zoom: fit.zoom }) });
    assert.ok(Math.abs(context.zoom - fit.zoom) < 1e-12);
    assert.deepEqual(plain(context.preservedMapScroll), { left: fit.left, top: fit.top },
        "leaving IMPRIMER restores the centred scroll, not the old one");
    assert.deepEqual([context.viewer.scrollLeft, context.viewer.scrollTop], [123, 45], "the composer is not scrolled");
    assert.equal(calls.overlay, 1, "the live overlay used by the printed map is redrawn at the new zoom");
    assert.equal(calls.refresh, 1, "the preview is refreshed once");
    assert.notEqual(context.printMapKey(), keyBefore);
    // Every waypoint inside the printed crop, the route filling the limiting axis with its margins.
    const plan = context.printMapContext.plan;
    for (const w of route) {
        assert.ok(w.x * plan.zoom >= plan.left && w.x * plan.zoom <= plan.left + plan.width);
        assert.ok(w.y * plan.zoom >= plan.top && w.y * plan.zoom <= plan.top + plan.height);
    }
});

test("IGN: the satellite view gets the CODEX-100 fit; printed maps are route-fitted and keep their cache", async () => {
    const { context, calls } = imprimer({ satellite: true });
    const keyBefore = context.printMapKey();
    await context.centerRouteViewport();
    const expected = fitSatelliteRouteView(context.calibratedRoutePoints(), 900, 600, { singlePointZoom: 15 });
    assert.deepEqual(plain(calls.setView), [{ center: expected.center, zoom: expected.zoom }]);
    assert.deepEqual(plain(context.printMapContext.view), { center: expected.center, zoom: expected.zoom });
    assert.equal(context.zoom, 2.4, "the hidden PDF map is not touched");
    assert.equal(calls.refresh, 0);
    assert.equal(context.printMapKey(), keyBefore, "no printed map depends on the satellite view");
});

test("empty route: nothing changes", async () => {
    const { context, calls } = imprimer({ waypoints: [] });
    const before = JSON.stringify(context.printMapContext);
    await context.centerRouteViewport();
    assert.equal(JSON.stringify(context.printMapContext), before);
    assert.deepEqual(plain(context.preservedMapScroll), { left: 3000, top: 1500 });
    assert.equal(context.zoom, 2.4);
    assert.equal(calls.refresh + calls.overlay, 0);
});

test("a new map key rebuilds only Carte SIA and saved-profile maps; NavLog, weather, calculations, NOTAM and IGN stay cached", async () => {
    const state = new PrintCompositionState();
    state.reconcileProfiles([{ filename: "carte-sans-aero.json", name: "sans aéro" }]);
    for (const key of ["weather", "notam", "satelliteMap", "calculations", "profile:carte-sans-aero.json"]) state.select(key, true);
    const built = [];
    const builder = item => { built.push(item.key); return { key: item.key }; };
    const builders = { navlog: builder, weather: builder, notam: builder, map: builder, satelliteMap: builder,
        calculations: builder, profile: builder };
    let mapKey = "view-1";
    await state.generate(builders, () => "context", { getMapKey: () => mapKey });
    assert.deepEqual(built.sort(), ["calculations", "map", "navlog", "notam", "profile:carte-sans-aero.json", "satelliteMap", "weather"]);
    built.length = 0;
    await state.generate(builders, () => "context", { getMapKey: () => mapKey });
    assert.deepEqual(built, [], "unchanged keys reuse every document");
    mapKey = "view-2";
    const result = await state.generate(builders, () => "context", { getMapKey: () => mapKey });
    assert.deepEqual(built.sort(), ["map", "profile:carte-sans-aero.json"]);
    assert.equal(result.documents.length, 7);
    assert.deepEqual(["map", "profile:x.json", "navlog", "satelliteMap"].map(isViewportMapDocument), [true, true, false, false]);
});

test("app.js wiring: the map view is out of the global print key and passed as the map key", () => {
    assert.doesNotMatch(between("function printContextKey", "function printMapKey"), /printMapContext/);
    assert.match(app, /installPrintComposer\(\{ getKey: printContextKey, getMapKey: printMapKey,/);
    assert.match(app, /selectedSidebarDomain === "imprimer"\) return centerPrintRouteViewport\(\);/);
});
