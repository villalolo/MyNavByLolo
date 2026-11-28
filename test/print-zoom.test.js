"use strict";
// CODEX-105: in IMPRIMER, +, − and 100 % zoom the view of the printed "current viewport" maps.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { zoomCenterPosition } = require("../js/viewport-render.mjs");
const { createMapPrintPlan } = require("../js/map-print.mjs");
const { PrintCompositionState } = require("../js/print-composer.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("js/app.js");
const between = (from, to) => { const start = app.indexOf(from); return app.slice(start, app.indexOf(to, start)); };
const plain = value => JSON.parse(JSON.stringify(value));
const PAGE = { width: 2863, height: 1871 };
const W = 900, H = 600;

function imprimer({ zoom = 2, left = 1500, top = 900, satellite = false } = {}) {
    const timers = [], calls = { refresh: 0, overlay: 0, sized: [], setView: [] };
    const satelliteView = { center: { latitude: 43.7, longitude: 4.1 }, zoom: 11 };
    const context = vm.createContext({
        Math, zoom, MIN_ZOOM: 0.5, MAX_ZOOM: 5, ZOOM_FACTOR: 1.25, satelliteBackground: satellite, pdfPage: {},
        viewer: { clientWidth: 700, clientHeight: 1500, scrollLeft: 123, scrollTop: 45 },
        preservedMapScroll: { left, top },
        printMapContext: satellite
            ? { kind: "satellite", plan: createMapPrintPlan({ width: W, height: H, left: 0, top: 0, zoom: 1 }), view: satelliteView }
            : { kind: "pdf", plan: createMapPrintPlan({ width: W, height: H, left, top, zoom }) },
        routeSatelliteMap: satellite ? { getView: () => ({ center: { ...satelliteView.center }, zoom: satelliteView.zoom }),
            setView(center, nextZoom) { calls.setView.push(nextZoom); satelliteView.center = center; satelliteView.zoom = Math.max(6, Math.min(19, nextZoom)); } } : null,
        mapBaseSize: () => ({ ...PAGE }), zoomCenterPosition, createMapPrintPlan,
        sizeMapForCurrentZoom: () => { calls.sized.push(context.zoom); },
        drawOverlay: () => { calls.overlay++; },
        zoomIndicator: { textContent: "" }, status: { textContent: "" },
        printComposer: { refresh: () => { calls.refresh++; } },
        setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
        clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; }
    });
    vm.runInContext(`${between("const PRINT_ZOOM_REFRESH_MS", "async function centerRouteViewport")}
        ${between("function printMapKey", "function poiMarkersForPrint")}`.replace(/^(let|const) /gm, "var "), context);
    const flush = () => { for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn(); };
    return { context, calls, timers, flush };
}
const centre = plan => ({ x: (plan.left + plan.width / 2) / plan.zoom, y: (plan.top + plan.height / 2) / plan.zoom });

test("PDF +: zoom ×1.25 around the centre of the printed view; plan and restored scroll agree; composer not scrolled", () => {
    const { context, calls, timers } = imprimer();
    const before = centre(context.printMapContext.plan);
    context.zoomPrintMap("in");
    const plan = plain(context.printMapContext.plan);
    assert.equal(context.zoom, 2.5);
    assert.equal(plan.zoom, 2.5);
    assert.deepEqual([plan.width, plan.height], [W, H]);
    const after = centre(plan);
    assert.ok(Math.abs(after.x - before.x) < 1 && Math.abs(after.y - before.y) < 1, "same PDF point at the centre");
    assert.deepEqual(plain(context.preservedMapScroll), { left: plan.left, top: plan.top }, "ROUTE returns to exactly the printed view");
    assert.deepEqual(plain(context.printMapContext.plan), plain(createMapPrintPlan({ width: W, height: H, left: plan.left, top: plan.top, zoom: 2.5 })));
    assert.deepEqual([context.viewer.scrollLeft, context.viewer.scrollTop], [123, 45]);
    assert.deepEqual(calls.sized, [2.5]);
    assert.equal(calls.overlay, 1);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 300);
    assert.equal(calls.refresh, 0, "the refresh is deferred");
});

test("PDF −, 100 %, the 50 % and 500 % limits, and a page-edge clamp", () => {
    const { context } = imprimer();
    const start = centre(context.printMapContext.plan);
    context.zoomPrintMap("out");
    assert.equal(context.zoom, 1.6);
    const out = centre(context.printMapContext.plan);
    assert.ok(Math.abs(out.x - start.x) < 1 && Math.abs(out.y - start.y) < 1);
    context.zoomPrintMap("reset");
    assert.equal(context.zoom, 1);
    for (let i = 0; i < 20; i++) context.zoomPrintMap("in");
    assert.equal(context.zoom, 5);
    const atMax = JSON.stringify(context.printMapContext);
    context.zoomPrintMap("in");
    assert.equal(JSON.stringify(context.printMapContext), atMax, "no change past 500 %");
    for (let i = 0; i < 20; i++) context.zoomPrintMap("out");
    assert.equal(context.zoom, 0.5);

    const edge = imprimer({ zoom: 1, left: 0, top: 0 });
    edge.context.zoomPrintMap("out");
    const plan = edge.context.printMapContext.plan;
    assert.deepEqual([plan.left, plan.top], [0, 0], "clamped to the top-left page corner");
    assert.ok(plan.left >= 0 && plan.top >= 0);
});

test("a burst of 3 clicks gives one refresh at the final zoom, and only the map documents rebuild", async () => {
    const { context, calls, flush } = imprimer();
    const state = new PrintCompositionState();
    state.reconcileProfiles([{ filename: "carte-sans-aero.json", name: "sans aéro" }]);
    for (const key of ["weather", "notam", "calculations", "profile:carte-sans-aero.json"]) state.select(key, true);
    const built = [], builder = item => { built.push(`${item.key}@${context.zoom}`); return { key: item.key }; };
    const builders = { navlog: builder, weather: builder, notam: builder, map: builder, calculations: builder, profile: builder };
    const generate = () => state.generate(builders, () => "context", { getMapKey: () => context.printMapKey() });
    await generate();
    built.length = 0;
    context.zoomPrintMap("in"); context.zoomPrintMap("in"); context.zoomPrintMap("in");
    assert.equal(calls.refresh, 0);
    flush();
    assert.equal(calls.refresh, 1, "one refresh after the burst");
    assert.ok(Math.abs(context.zoom - 2 * 1.25 ** 3) < 1e-12);
    await generate();
    assert.deepEqual(built.sort(), [`map@${context.zoom}`, `profile:carte-sans-aero.json@${context.zoom}`]);
});

test("IGN: the hidden satellite view zooms like the screen buttons, no refresh, and the route-fitted status is shown", () => {
    const { context, calls, timers } = imprimer({ satellite: true });
    const key = context.printMapKey();
    context.zoomPrintMap("in");
    context.zoomPrintMap("in");
    context.zoomPrintMap("out");
    assert.deepEqual(calls.setView, [11.5, 12, 11.5]);
    context.zoomPrintMap("reset");
    assert.equal(calls.setView.at(-1), 13);
    assert.equal(plain(context.printMapContext.view).zoom, 13);
    assert.equal(context.zoom, 2, "the hidden PDF map is untouched");
    assert.equal(timers.length + calls.refresh, 0);
    assert.equal(context.printMapKey(), key);
    assert.equal(context.status.textContent, "En mode satellite, les cartes imprimées restent cadrées sur la route.");
    assert.equal(context.zoomIndicator.textContent, "Zoom satellite : 13.0");
});

test("wiring: the three buttons hand over to zoomPrintMap only in IMPRIMER", () => {
    const handlers = between('.getElementById("zoomIn")', "function routeViewportFit");
    for (const action of ["in", "out", "reset"])
        assert.match(handlers, new RegExp(`selectedSidebarDomain === "imprimer"\\) \\{ zoomPrintMap\\("${action}"\\); return; \\}`));
});
