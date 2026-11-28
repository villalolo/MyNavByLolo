const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCalibration, pdfToGeographic } = require('../js/geography.mjs');
const { geographicToMap } = require('../js/arome.mjs');
const { resolvePdfMapContext, resolveSatelliteMapContext } = require('../js/map-context-geo.mjs');

const calibration = () => parseCalibration({ map: 'marseille-2026.pdf', page: 3, calibrationType: 'latitude-scale',
    latitudeSpanDegrees: .5, verticalDistanceNM: 30, points: {
        A: { x: 200, y: 1200, latitude: 0, longitude: 0 },
        B: { x: 200, y: 600, latitude: .5, longitude: 0 },
        C: { x: 600, y: 600, latitude: .5, longitude: 1 / 3 },
        D: { x: 600, y: 1200, latitude: 0, longitude: 1 / 3 }
    } }).transform;

test('PDF context uses the calibrated point under the cursor after zoom and pan', () => {
    const transform = calibration(), point = { x: 400, y: 900 };
    const expected = pdfToGeographic(transform, point.x, point.y);
    for (const zoom of [.5, 1, 2.75, 5]) {
        const rect = { left: 300 - 640, top: 150 - 410 };
        const event = { clientX: rect.left + point.x * zoom, clientY: rect.top + point.y * zoom };
        const result = resolvePdfMapContext(event, { rect, zoom, transform });
        assert.deepEqual(result.point, point);
        assert.deepEqual(result.geographic, { latitude: expected.latitude, longitude: expected.longitude });
    }
});

test('satellite context converts screen pixels through its geographic renderer and retains exact WGS84', () => {
    const transform = calibration(), rect = { left: 40, top: 75 };
    const event = { clientX: 167, clientY: 238 };
    const screenToGeo = (x, y) => ({ latitude: .1 + y / 1000, longitude: .05 + x / 1000 });
    const result = resolveSatelliteMapContext(event, { rect, screenToGeo, transform, geographicToMap });
    assert.deepEqual(result.geographic, { latitude: .263, longitude: .177 });
    const roundTrip = pdfToGeographic(transform, result.point.x, result.point.y);
    assert.ok(Math.abs(roundTrip.latitude - result.geographic.latitude) < 1e-10);
    assert.ok(Math.abs(roundTrip.longitude - result.geographic.longitude) < 1e-10);
});

test('CODEX-098: extrapolated PDF positions are valid, approximate and flagged', () => {
    const transform = calibration();
    const expected = pdfToGeographic(transform, 800, 900);
    assert.equal(expected.extrapolated, true);
    const result = resolvePdfMapContext({ clientX: 800, clientY: 900 }, { rect: { left: 0, top: 0 }, zoom: 1, transform });
    assert.deepEqual(result.geographic, { latitude: expected.latitude, longitude: expected.longitude, extrapolated: true });
    assert.deepEqual(result.point, { x: 800, y: 900 });
    assert.equal(result.reason, undefined);
    // Inside the controls: no flag.
    assert.equal(resolvePdfMapContext({ clientX: 400, clientY: 900 },
        { rect: { left: 0, top: 0 }, zoom: 1, transform }).geographic.extrapolated, undefined);
});

test('satellite waypoint point accepts an extrapolated round trip but must fall on the PDF page', () => {
    const transform = calibration(), rect = { left: 0, top: 0 };
    const outsideControls = { latitude: -0.1, longitude: 0.5 };   // PDF ≈ (800, 1320): off the controls
    const onPage = resolveSatelliteMapContext({ clientX: 1, clientY: 1 }, { rect, transform, geographicToMap,
        screenToGeo: () => outsideControls, pageSize: { width: 2863, height: 1871 } });
    assert.deepEqual(onPage.geographic, outsideControls);
    assert.ok(onPage.point && Number.isFinite(onPage.point.x));
    const offPage = resolveSatelliteMapContext({ clientX: 1, clientY: 1 }, { rect, transform, geographicToMap,
        screenToGeo: () => outsideControls, pageSize: { width: 700, height: 700 } });
    assert.deepEqual(offPage.geographic, outsideControls, "GPS/Maps/POI stay available");
    assert.equal(offPage.point, null);
    assert.match(offPage.waypointReason, /hors de la carte PDF/);
});

test('PDF and satellite context reject unavailable and out-of-range coordinates', () => {
    const transform = calibration();
    assert.match(resolvePdfMapContext({ clientX: 200, clientY: 600 },
        { rect: { left: 0, top: 0 }, zoom: 1, transform: null }).reason, /calibration/i);
    const invalid = resolveSatelliteMapContext({ clientX: 5, clientY: 5 }, {
        rect: { left: 0, top: 0 }, screenToGeo: () => ({ latitude: 91, longitude: 3 }), transform, geographicToMap
    });
    assert.equal(invalid.geographic, null); assert.equal(invalid.point, null); assert.match(invalid.reason, /WGS84/);
});
