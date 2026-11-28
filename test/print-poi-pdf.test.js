"use strict";
// CODEX-096: POIs on PDF print maps. Runs the real poiMarkersForPrint() source from app.js with the
// real calibration, a route-fitted PDF print plan (non-zero crop origin) and synthetic POIs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseCalibration, pdfToGeographic } = require("../js/geography.mjs");
const { createPdfPoiProjection } = require("../js/poi-projection.mjs");
const { visiblePoiMarkers } = require("../js/poi-overlay.mjs");
const { fitPdfRoutePrintPlan, appendPdfNavigationGeometry } = require("../js/map-print.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("js/app.js");
const source = app.slice(app.indexOf("function poiMarkersForPrint"), app.indexOf("async function ensurePrintMapReady"));
const transform = parseCalibration(JSON.parse(read("maps/marseille-2026.calibration.json"))).transform;
const route = JSON.parse(read("nav/saved-routes/lfng-lfme.json")).waypoints;
const poi = (id, position) => ({ id, name: id, category: "other", visible: true,
    latitude: position.latitude, longitude: position.longitude });

function printMarkers(pois, plan) {
    const context = vm.createContext({ createPdfPoiProjection, visiblePoiMarkers, geographicTransform: transform,
        routeSatelliteMap: null, poisForCurrentRoute: () => pois,
        poiDisplayFilters: { globallyVisible: true, categoryVisibility: {} } });
    vm.runInContext(source, context);
    return context.poiMarkersForPrint("pdf", plan);
}

test("PDF print POIs inside a crop with a non-zero origin are kept, aligned with the route, and outside ones dropped", () => {
    const plan = fitPdfRoutePrintPlan(route, 2863, 1871, 960, 640);
    assert.ok(plan.left > plan.width || plan.top > plan.height, "fixture precondition: the crop origin lies beyond the crop size");

    // One POI exactly on each waypoint (inside the crop by construction of the route-fitted plan).
    const onRoute = route.map((waypoint, index) => poi(`wp${index}`, pdfToGeographic(transform, waypoint.x, waypoint.y)));
    // One POI inside the calibration but well outside the printed crop.
    const farX = plan.left / plan.zoom > 900 ? 700 : 2000, outside = poi("outside", pdfToGeographic(transform, farX, 700));
    assert.equal(pdfToGeographic(transform, farX, 700).extrapolated, false, "fixture precondition: calibrated position");

    const markers = printMarkers([...onRoute, outside], plan);
    assert.deepEqual(markers.map(marker => marker.poi.id), onRoute.map(item => item.id));
    // Same frame as the printed route: appendPdfNavigationGeometry draws waypoint.x × zoom.
    const nodes = [];
    const doc = { createElementNS: (_ns, tag) => ({ tag, attrs: {}, setAttribute(key, value) { this.attrs[key] = value; } }) };
    appendPdfNavigationGeometry({ append: node => nodes.push(node) }, route, plan.zoom, doc);
    const circles = nodes.filter(node => node.tag === "circle");
    markers.forEach((marker, index) => {
        assert.ok(Math.abs(marker.point.x - Number(circles[index].attrs.cx)) < 1e-3, `x aligned for ${marker.poi.id}`);
        assert.ok(Math.abs(marker.point.y - Number(circles[index].attrs.cy)) < 1e-3, `y aligned for ${marker.poi.id}`);
        assert.ok(marker.point.x >= plan.left && marker.point.x < plan.left + plan.width);
        assert.ok(marker.point.y >= plan.top && marker.point.y < plan.top + plan.height);
    });
});

test("the previous 0-origin culling reproduces the bug: POIs inside the crop were dropped", () => {
    const plan = fitPdfRoutePrintPlan(route, 2863, 1871, 960, 640);
    const onRoute = route.map((waypoint, index) => poi(`wp${index}`, pdfToGeographic(transform, waypoint.x, waypoint.y)));
    const legacy = visiblePoiMarkers({ pois: onRoute, project: createPdfPoiProjection({ transform, zoom: plan.zoom }),
        width: plan.width, height: plan.height });
    assert.equal(legacy.length, 0, "old culling against 0..width/0..height dropped every route POI");
    assert.equal(printMarkers(onRoute, plan).length, onRoute.length);
});

test("CODEX-098: extrapolated POI positions are drawn on PDF print maps", () => {
    const plan = fitPdfRoutePrintPlan(route, 2863, 1871, 960, 640);
    const outsideCalibration = pdfToGeographic(transform, 200, 200);
    assert.equal(outsideCalibration.extrapolated, true, "fixture precondition");
    assert.equal(printMarkers([poi("extrapolated", outsideCalibration)], { ...plan, left: 0, top: 0, width: 1e6, height: 1e6 }).length, 1);
});

test("visiblePoiMarkers keeps its 0-origin default for screen overlays", () => {
    const project = () => ({ x: 5, y: 5 });
    const item = { id: "a", visible: true, category: "other", latitude: 43.6, longitude: 3.9 };
    assert.equal(visiblePoiMarkers({ pois: [item], project, width: 10, height: 10 }).length, 1);
    assert.equal(visiblePoiMarkers({ pois: [item], project, width: 10, height: 10, left: 6, top: 0 }).length, 0);
    assert.equal(visiblePoiMarkers({ pois: [item], project, width: 10, height: 10, left: 0, top: 6 }).length, 0);
});
