"use strict";
// CODEX-095: POI corridor tolerant of extrapolated route points, 5 km default, N/M count.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { corridorRoute, selectCorridorPois, corridorCountText, DEFAULT_POI_CORRIDOR_KM,
    CORRIDOR_UNAVAILABLE_MESSAGE, CORRIDOR_APPROXIMATE_MESSAGE } = require("../js/poi-corridor.mjs");
const { parseCalibration, pdfToGeographic } = require("../js/geography.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const poi = (id, latitude, longitude) => ({ id, name: id, category: "other", latitude, longitude, visible: true });

// Real calibration and the real saved Bezier-Candi route (read-only).
const transform = parseCalibration(JSON.parse(read("maps/marseille-2026.calibration.json"))).transform;
const bezierCandi = JSON.parse(read("nav/saved-routes/Bezier-Candi.json"));
const positions = bezierCandi.waypoints.map(wp => pdfToGeographic(transform, wp.x, wp.y));

test("the real Bezier-Candi route has extrapolated points but now yields an approximate corridor", () => {
    assert.ok(positions.some(position => position?.extrapolated), "fixture precondition: points outside the calibration");
    assert.ok(positions.every(Boolean), "extrapolated points still have positions");
    const route = corridorRoute(positions);
    assert.equal(route.extrapolated, true);
    assert.equal(route.points.length, positions.length);
    assert.deepEqual(Object.keys(route.points[0]).sort(), ["latitude", "longitude"]);

    // One POI on a waypoint, one ~3 km away, one far away: the filter separates them.
    const first = positions[0], last = positions.at(-1);
    const near = poi("on-route", first.latitude, first.longitude);
    const close = poi("close", last.latitude + 0.027, last.longitude); // ≈ 3 km north of the last point
    const far = poi("far", first.latitude + 1, first.longitude + 1);
    const result = selectCorridorPois([near, close, far], { enabled: true, corridorKm: 5 }, route);
    assert.deepEqual(result.pois.map(item => item.id), ["on-route", "close"]);
    assert.equal(result.message, CORRIDOR_APPROXIMATE_MESSAGE);
    assert.equal(result.message, "Couloir : distances approximatives hors zone calibrée.");
    assert.equal(result.countText, "2 POI affichés sur 3");
    // Narrower than the close POI's distance: only the on-route POI stays.
    assert.deepEqual(selectCorridorPois([near, close, far], { enabled: true, corridorKm: 1 }, route).pois.map(item => item.id), ["on-route"]);
});

test("a fully calibrated route filters without the approximate message", () => {
    const route = corridorRoute([{ latitude: 43.6, longitude: 3.9, extrapolated: false }, { latitude: 43.8, longitude: 4.2, extrapolated: false }]);
    assert.equal(route.extrapolated, false);
    const result = selectCorridorPois([poi("a", 43.6, 3.9), poi("b", 44.5, 3.0)], { enabled: true, corridorKm: 5 }, route);
    assert.deepEqual(result.pois.map(item => item.id), ["a"]);
    assert.equal(result.message, "");
    assert.equal(result.countText, "1 POI affichés sur 2");
});

test("a null or invalid position keeps the unavailable behaviour", () => {
    assert.equal(corridorRoute([{ latitude: 43.6, longitude: 3.9 }, null]), null);
    assert.equal(corridorRoute([{ latitude: Number.NaN, longitude: 3.9 }]), null);
    assert.equal(corridorRoute([]), null);
    assert.equal(corridorRoute(null), null);
    // Beyond the transform's validity pdfToGeographic returns null: still unavailable.
    assert.equal(corridorRoute([pdfToGeographic(transform, 1e7, 1e7)]), null);
    const pois = [poi("a", 43.6, 3.9)];
    const result = selectCorridorPois(pois, { enabled: true, corridorKm: 5 }, null);
    assert.deepEqual(result.pois, []);
    assert.equal(result.message, CORRIDOR_UNAVAILABLE_MESSAGE);
    assert.equal(result.countText, "0 POI affichés sur 1");
});

test("corridor off returns every POI, no message and no count", () => {
    const pois = [poi("a", 43.6, 3.9), poi("b", 50, 10)];
    const result = selectCorridorPois(pois, { enabled: false, corridorKm: 5 }, null);
    assert.deepEqual(result.pois, pois);
    assert.equal(result.message, "");
    assert.equal(result.countText, "");
});

test("the default corridor width is 5 km everywhere; saved widths are kept as they are", () => {
    assert.equal(DEFAULT_POI_CORRIDOR_KM, 5);
    assert.equal(corridorCountText(3, 14), "3 POI affichés sur 14");
    const view = read("js/poi-view.mjs");
    assert.equal((view.match(/corridorKm: DEFAULT_POI_CORRIDOR_KM/g) || []).length, 1, "catch fallback");
    assert.match(view, /saved\.corridorKm <= 200 \? saved\.corridorKm : DEFAULT_POI_CORRIDOR_KM/, "saved width wins, otherwise 5");
    assert.doesNotMatch(view, /corridorKm: 20\b|: 20 \}/);
    assert.match(view, /data-role="corridor-count"/);
    assert.doesNotMatch(read("js/arome-view.mjs"), /corridorKm: 20\b/);
});

test("CODEX-098: marker projection draws extrapolated positions at their calibrated PDF point", () => {
    const { createPdfPoiProjection } = require("../js/poi-projection.mjs");
    const extrapolated = positions.find(position => position?.extrapolated);
    const projection = createPdfPoiProjection({ transform, zoom: 2 });
    const point = projection(extrapolated.latitude, extrapolated.longitude);
    assert.ok(point && Number.isFinite(point.x) && Number.isFinite(point.y));
    assert.equal(projection(NaN, 3), null, "invalid coordinates stay refused");
    assert.equal(projection(95, 3), null);
});
