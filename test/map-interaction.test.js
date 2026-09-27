const test = require('node:test');
const assert = require('node:assert/strict');
const { installMapInteraction, mapPointToPdf } = require('../js/map-interaction.mjs');
const { installWaypointDragging } = require('../js/waypoint-drag.mjs');
const { createMapMeasurement } = require('../js/map-measurement.mjs');

function fixture() {
    const node = () => ({ handlers: {}, style: {}, hidden: true, offsetWidth: 180, offsetHeight: 80,
        addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); },
        contains(target) { return target === this; }, focus() {},
        setPointerCapture(id) { this.capture = id; }, hasPointerCapture(id) { return this.capture === id; },
        releasePointerCapture() { this.capture = null; } });
    const surface = node(), viewer = node(), menu = node(), button = node(), host = node(), measureButton = node();
    const overlay = { children: [], replaceChildren() { this.children = []; }, appendChild(n) { this.children.push(n); },
        ownerDocument: { createElementNS: (ns, tag) => ({ tag, setAttribute() {} }) } };
    const measurement = createMapMeasurement({ overlay, button: measureButton,
        getTransform: () => null, getUnit: () => 'NM', getZoom: () => 5 });
    Object.assign(host, { innerWidth: 1000, innerHeight: 700, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
    let left = 500, top = 500;
    Object.defineProperties(viewer, {
        scrollLeft: { get: () => left, set: v => left = Math.max(0, Math.min(1000, v)) },
        scrollTop: { get: () => top, set: v => top = Math.max(0, Math.min(800, v)) }
    });
    const points = [{ id: 'a', x: 100, y: 100 }], created = [], wheels = [];
    const waypointDrag = installWaypointDragging({ surface, host, getWaypoints: () => points,
        getZoom: () => 1, toPdf: e => ({ x: e.clientX, y: e.clientY }), enabled: () => true,
        getBounds: () => ({ width: 2863, height: 1871 }), preview() {}, redraw() {}, commit() {} });
    installMapInteraction({ surface, viewer, menu, createButton: button, host, waypointDrag, measurement, measureButton,
        enabled: () => true, toPdf: e => ({ x: e.clientX / 5, y: e.clientY / 5 }),
        zoomWheel: e => wheels.push(e.deltaY), createWaypoint: p => created.push(p) });
    const send = (n, x = 300, y = 300, extra = {}, target = surface) => {
        const e = { clientX: x, clientY: y, pointerId: 1, button: 0, target: surface,
            preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
        for (const fn of target.handlers[n] ?? []) fn(e);
        return e;
    };
    return { surface, viewer, menu, button, host, points, created, wheels, send, measurement, measureButton, overlay };
}

test('empty click/jitter has no action; pan follows pointer on both axes with 4 screen pixel threshold', () => {
    const f = fixture(); f.send('pointerdown'); f.send('pointermove', 302, 302);
    assert.equal(f.viewer.scrollLeft, 500); assert.equal(f.viewer.scrollTop, 500);
    f.send('pointerup'); f.send('click'); assert.deepEqual(f.created, []);
    f.send('pointerdown'); f.send('pointermove', 400, 350);
    assert.equal(f.viewer.scrollLeft, 400); assert.equal(f.viewer.scrollTop, 450);
    f.send('pointerup'); assert.equal(f.surface.capture, null);
});
test('pan clamps all four edges and cancels cleanly', () => {
    const f = fixture(); f.send('pointerdown'); f.send('pointermove', 5000, 5000);
    assert.equal(f.viewer.scrollLeft, 0); assert.equal(f.viewer.scrollTop, 0);
    f.send('pointermove', -5000, -5000);
    assert.equal(f.viewer.scrollLeft, 1000); assert.equal(f.viewer.scrollTop, 800);
    f.send('pointercancel'); f.send('pointermove'); assert.equal(f.viewer.scrollLeft, 1000);
});
test('real waypoint handler owns gesture exclusively, including right click exclusion', () => {
    const f = fixture(); f.send('pointerdown', 100, 100); f.send('pointermove', 160, 180); f.send('pointerup', 160, 180);
    assert.equal(f.viewer.scrollLeft, 500); assert.equal(f.viewer.scrollTop, 500);
    assert.deepEqual(f.points[0], { id: 'a', x: 160, y: 180 });
    f.send('contextmenu', 160, 180); assert.equal(f.menu.hidden, true);
});
test('context position is captured once; command and dismissal never create POIs', () => {
    const f = fixture(); assert.equal(f.send('contextmenu').defaultPrevented, true);
    assert.equal(f.menu.hidden, false); f.send('pointermove', 800, 600);
    f.send('click', 0, 0, {}, f.button); assert.deepEqual(f.created, [{ x: 60, y: 60 }]);
    assert.equal(f.menu.hidden, true);
    for (const [name, extra] of [['keydown', { key: 'Escape' }], ['pointerdown', {}], ['contextmenu', {}]]) {
        f.send('contextmenu'); f.send(name, 0, 0, { target: {}, ...extra }, f.host);
        assert.equal(f.menu.hidden, true); assert.equal(f.created.length, 1);
    }
    f.send('contextmenu'); f.send('wheel', 300, 300, { deltaY: -100 });
    assert.equal(f.menu.hidden, true); assert.deepEqual(f.wheels, [-100]);
});
test('canonical cursor coordinates ignore nonzero tile origin at every existing zoom', () => {
    for (const oldZoom of [0.5, 1, 3, 5]) for (const newZoom of [0.5, 1.25, 4, 5]) {
        const e = { clientX: 720, clientY: 420 }, viewer = { left: 410, top: 48 };
        const point = mapPointToPdf(e, { left: viewer.left - 700, top: viewer.top - 400 }, oldZoom);
        const left = point.x * newZoom - (e.clientX - viewer.left);
        const top = point.y * newZoom - (e.clientY - viewer.top);
        const after = mapPointToPdf(e, { left: viewer.left - left, top: viewer.top - top }, newZoom);
        assert.ok(Math.abs(point.x - after.x) < 1e-9); assert.ok(Math.abs(point.y - after.y) < 1e-9);
    }
});

test('measurement uses original context point; each simple click adds once and right click adds nothing', () => {
    const f = fixture(), route = structuredClone(f.points);
    f.send('pointerdown'); f.send('pointerup'); assert.equal(f.measurement.state.active, false);
    f.send('contextmenu', 300, 400); f.send('pointermove', 900, 600);
    f.send('click', 900, 600, {}, f.measureButton);
    assert.deepEqual(f.measurement.state, { active: true, points: [{ x: 60, y: 80 }] });
    assert.equal(f.measureButton.textContent, 'Fin mesure');
    f.send('pointerdown', 350, 450); f.send('pointermove', 352, 452); f.send('pointerup', 352, 452); f.send('click', 352, 452);
    assert.deepEqual(f.measurement.state.points, [{ x: 60, y: 80 }, { x: 70.4, y: 90.4 }]);
    f.send('pointerdown', 700, 700, { button: 2 }); f.send('contextmenu', 700, 700); f.send('pointerup', 700, 700, { button: 2 });
    assert.equal(f.measurement.state.points.length, 2); assert.equal(f.menu.hidden, false);
    // Waypoint creation keeps measurement intact and uses the new context point.
    f.send('click', 0, 0, {}, f.button); assert.deepEqual(f.created, [{ x: 140, y: 140 }]);
    assert.equal(f.measurement.state.points.length, 2);
    f.send('contextmenu'); f.send('keydown', 0, 0, { key: 'Escape' }, f.host);
    assert.equal(f.menu.hidden, true); assert.equal(f.measurement.state.active, true);
    f.send('contextmenu'); f.send('click', 0, 0, {}, f.measureButton);
    assert.deepEqual(f.measurement.state, { active: false, points: [] });
    assert.deepEqual(f.overlay.children, []); assert.equal(f.measureButton.textContent, 'Mesurer');
    assert.deepEqual(f.points, route);
});

test('measurement never receives pan, waypoint gestures, cancellation or release-only threshold crossings', () => {
    const f = fixture(); f.measurement.start({ x: 10, y: 20 });
    f.send('pointerdown'); f.send('pointermove', 400, 400); f.send('pointermove', 300, 300); f.send('pointerup');
    f.send('pointerdown'); f.send('pointerup', 310, 300);
    for (const name of ['pointercancel', 'lostpointercapture']) {
        f.send('pointerdown'); f.send(name); f.send('pointerup');
    }
    f.send('pointerdown', 100, 100); f.send('pointermove', 160, 180); f.send('pointerup', 160, 180);
    assert.deepEqual(f.points[0], { id: 'a', x: 160, y: 180 });
    assert.equal(f.viewer.scrollLeft, 500); assert.equal(f.viewer.scrollTop, 500);
    assert.deepEqual(f.measurement.state.points, [{ x: 10, y: 20 }]);
});
