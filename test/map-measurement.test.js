const test = require('node:test');
const assert = require('node:assert/strict');
const { measurementDistanceNM, formatMeasurementDistance, createMapMeasurement } = require('../js/map-measurement.mjs');
const { buildLocalGeoTransform, pdfToGeographic, geographicDistanceNM } = require('../js/geography.mjs');
const { canvasPointToPdf } = require('../js/viewport-render.mjs');
const { mapPointToPdf } = require('../js/map-interaction.mjs');
const { distanceFromNM } = require('../js/navigation-sheet.mjs');
const transform = buildLocalGeoTransform([
    { x: 0, y: 1000, latitude: 43, longitude: 3 }, { x: 0, y: 0, latitude: 44, longitude: 3 },
    { x: 1000, y: 0, latitude: 44, longitude: 4 }, { x: 1000, y: 1000, latitude: 43, longitude: 4 }
]);
const points = [{ x: 100, y: 900 }, { x: 500, y: 300 }, { x: 700, y: 800 }, { x: 900, y: 100 }];

test('cumulative geographic distances sum every full-precision segment without altering canonical points', () => {
    const frozen = Object.freeze(points.map(p => Object.freeze({ ...p })));
    const positions = frozen.map(p => pdfToGeographic(transform, p.x, p.y));
    let total = 0;
    for (let i = 1; i < frozen.length; i++) {
        total += geographicDistanceNM(positions[i - 1], positions[i]);
        assert.equal(measurementDistanceNM(frozen.slice(0, i + 1), transform), total);
    }
    assert.notEqual(total, Number(total.toFixed(1)));
    assert.equal(measurementDistanceNM([points[0], points[0]], transform), 0);
    assert.equal(measurementDistanceNM(points, null), null);
    assert.equal(measurementDistanceNM([...points, { x: 1e9, y: 1e9 }], transform), null);
    assert.equal(formatMeasurementDistance(null, 'NM'), 'Distance indisponible');
});

test('origin, cumulative overlay, unit switching, zoom and clear keep state separate and geometry map attached', () => {
    const overlay = { children: [], replaceChildren() { this.children = []; }, appendChild(n) { this.children.push(n); },
        ownerDocument: { createElementNS: (ns, tag) => ({ tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }) } };
    const button = {}; let zoom = 1, unit = 'NM';
    const m = createMapMeasurement({ overlay, button, getTransform: () => transform, getZoom: () => zoom, getUnit: () => unit });
    const origin = { ...points[0] }; m.start(origin); origin.x = 999;
    assert.deepEqual(m.state.points, [points[0]]);
    assert.deepEqual(overlay.children.map(n => n.tag), ['circle']);
    for (const p of points.slice(1)) m.add(p);
    const original = structuredClone(m.state.points), total = measurementDistanceNM(original, transform);
    for (zoom of [0.5, 1, 1.25, 3, 5]) for (unit of ['NM', 'km']) {
        m.render();
        assert.equal(overlay.children[0].attrs.points, points.map(p => `${p.x * zoom},${p.y * zoom}`).join(' '));
        assert.equal(overlay.children.at(-1).textContent, `${distanceFromNM(total, unit).toFixed(1)} ${unit}`);
        assert.deepEqual(m.state.points, original); assert.equal(measurementDistanceNM(m.state.points, transform), total);
    }
    assert.equal(distanceFromNM(total, 'km'), total * 1.852);
    m.clear(); assert.deepEqual(overlay.children, []); assert.deepEqual(m.state, { active: false, points: [] });
    m.add(points[0]); assert.deepEqual(m.state.points, []);
});

test('nonzero tile and pan offsets recover the same canonical measurement point at high zoom', () => {
    for (const zoom of [0.5, 1, 5]) for (const pan of [0, 700, 2000]) {
        const map = { left: 410 - pan, top: 48 - pan / 2 }, tile = { left: pan + 30, top: pan / 2 + 20 };
        const e = { clientX: map.left + points[0].x * zoom, clientY: map.top + points[0].y * zoom };
        const canonical = mapPointToPdf(e, map, zoom);
        assert.deepEqual(canonical, points[0]);
        assert.deepEqual(canvasPointToPdf(e.clientX - map.left - tile.left, e.clientY - map.top - tile.top, tile, zoom), canonical);
        assert.equal(measurementDistanceNM([canonical, ...points.slice(1)], transform), measurementDistanceNM(points, transform));
    }
});
