const test = require('node:test');
const assert = require('node:assert/strict');
const { installMapInteraction, mapPointToPdf } = require('../js/map-interaction.mjs');
const { installWaypointDragging } = require('../js/waypoint-drag.mjs');
const { createMapMeasurement } = require('../js/map-measurement.mjs');

function fixture({ resolveContext = null, copyGPS = async () => {} } = {}) {
    const node = () => ({ handlers: {}, style: {}, hidden: true, offsetWidth: 180, offsetHeight: 80,
        addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); },
        contains(target) { return target === this; }, focus() {},
        setPointerCapture(id) { this.capture = id; }, hasPointerCapture(id) { return this.capture === id; },
        releasePointerCapture() { this.capture = null; } });
    const surface = node(), viewer = node(), menu = node(), button = node(), poiButton = node(), gpsButton = node(), contextStatus = node(), host = node(), measureButton = node();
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
    const points = [{ id: 'a', x: 100, y: 100 }], created = [], createdPois = [], wheels = [];
    const waypointDrag = installWaypointDragging({ surface, host, getWaypoints: () => points,
        getZoom: () => 1, toPdf: e => ({ x: e.clientX, y: e.clientY }), enabled: () => true,
        getBounds: () => ({ width: 2863, height: 1871 }), preview() {}, redraw() {}, commit() {} });
    installMapInteraction({ surface, viewer, menu, createButton: button, poiButton, gpsButton, contextStatus, host, waypointDrag, measurement, measureButton, copyGPS,
        enabled: () => true, toPdf: e => ({ x: e.clientX / 5, y: e.clientY / 5 }),
        zoomWheel: e => wheels.push(e.deltaY), createWaypoint: p => created.push(p), createPOI: p => createdPois.push(p), resolveContext });
    const send = (n, x = 300, y = 300, extra = {}, target = surface) => {
        const e = { clientX: x, clientY: y, pointerId: 1, button: 0, target: surface,
            preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
        for (const fn of target.handlers[n] ?? []) fn(e);
        return e;
    };
    return { surface, viewer, menu, button, poiButton, gpsButton, contextStatus, host, points, created, createdPois, wheels, send, measurement, measureButton, overlay };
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
    assert.deepEqual(f.createdPois, []);
    assert.equal(f.menu.hidden, true);
    for (const [name, extra] of [['keydown', { key: 'Escape' }], ['pointerdown', {}], ['contextmenu', {}]]) {
        f.send('contextmenu'); f.send(name, 0, 0, { target: {}, ...extra }, f.host);
        assert.equal(f.menu.hidden, true); assert.equal(f.created.length, 1);
    }
    f.send('contextmenu'); f.send('wheel', 300, 300, { deltaY: -100 });
    assert.equal(f.menu.hidden, true); assert.deepEqual(f.wheels, [-100]);
});

test('POI action captures WGS84 at right-click time, remains independent of waypoint creation and route state', () => {
    const satellite = { handlers: {}, contains(target) { return target === this; }, addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); } };
    let current = { point: { x: 80, y: 90 }, geographic: { latitude: 43.6123456789, longitude: 3.923456789 } };
    const resolve = () => structuredClone(current);
    const g = contextTargetFixture({ element: satellite, resolve });
    const routeBefore = structuredClone(g.points);
    const event = { clientX: 220, clientY: 180, target: satellite, preventDefault() { this.defaultPrevented = true; } };
    satellite.handlers.contextmenu[0](event);
    assert.equal(event.defaultPrevented, true); assert.equal(g.menu.hidden, false); assert.equal(g.poiButton.disabled, false);
    current = { point: { x: 500, y: 700 }, geographic: { latitude: 44, longitude: 4 } }; // map moves before the menu action
    g.send('click', 0, 0, {}, g.poiButton);
    assert.deepEqual(g.createdPois, [{ latitude: 43.6123456789, longitude: 3.923456789 }]);
    assert.deepEqual(g.points, routeBefore); assert.deepEqual(g.created, []);
    assert.equal(g.menu.hidden, true);
});

test('Copier GPS uses the exact WGS84 point captured at right-click and leaves navigation and POIs unchanged', async () => {
    const copies = [];
    const current = { point: { x: 80, y: 90 }, geographic: { latitude: -43.6123456789, longitude: -3.923456789 } };
    const satellite = { handlers: {}, contains(target) { return target === this; }, addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); } };
    const g = contextTargetFixture({ element: satellite, resolve: () => structuredClone(current), copyGPS: async point => copies.push(point) });
    const routeBefore = structuredClone(g.points);
    satellite.handlers.contextmenu[0]({ clientX: 220, clientY: 180, target: satellite, preventDefault() {} });
    assert.equal(g.gpsButton.disabled, false);
    current.geographic = { latitude: 44, longitude: 4 };
    g.send('click', 0, 0, {}, g.gpsButton);
    await Promise.resolve();
    assert.deepEqual(copies, [{ latitude: -43.6123456789, longitude: -3.923456789 }]);
    assert.deepEqual(g.points, routeBefore); assert.deepEqual(g.created, []); assert.deepEqual(g.createdPois, []);
    assert.equal(g.contextStatus.textContent, 'Coordonnées GPS copiées');
});

test('Copier GPS reports a clipboard failure and remains disabled without valid calibration', async () => {
    const satellite = { handlers: {}, contains(target) { return target === this; }, addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); } };
    const failed = contextTargetFixture({ element: satellite,
        resolve: () => ({ point: null, geographic: { latitude: 1, longitude: 2 } }),
        copyGPS: async () => { throw new Error('clipboard denied'); } });
    satellite.handlers.contextmenu[0]({ clientX: 10, clientY: 15, target: satellite, preventDefault() {} });
    failed.send('click', 0, 0, {}, failed.gpsButton);
    await Promise.resolve();
    assert.match(failed.contextStatus.textContent, /Copie GPS impossible.*clipboard denied/);

    const unavailable = contextTargetFixture({ element: satellite,
        resolve: () => ({ point: null, geographic: null, reason: 'calibration invalid' }) });
    satellite.handlers.contextmenu[1]({ clientX: 10, clientY: 15, target: satellite, preventDefault() {} });
    assert.equal(unavailable.gpsButton.disabled, true);
    unavailable.send('click', 0, 0, {}, unavailable.gpsButton);
    assert.match(unavailable.contextStatus.textContent, /calibration invalid/);
});

test('ROUTE/CARTE PDF context resolves the same calibrated WGS84 position as its PDF waypoint point', () => {
    const expected = { point: { x: 420, y: 910 }, geographic: { latitude: 43.6234, longitude: 3.9123 } };
    const f = fixture({ resolveContext: () => structuredClone(expected) });
    f.send('contextmenu', 900, 450);
    assert.equal(f.poiButton.disabled, false);
    f.send('click', 0, 0, {}, f.poiButton);
    assert.deepEqual(f.createdPois, [expected.geographic]);
    assert.deepEqual(f.created, []);
    assert.deepEqual(f.points, [{ id: 'a', x: 100, y: 100 }]);
});

test('unavailable geographic calibration disables POI action and explains why without removing waypoint action', () => {
    const surface = { handlers: {}, contains(target) { return target === this; }, addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); } };
    const f = contextTargetFixture({ element: surface, resolve: () => ({ point: { x: 10, y: 20 }, geographic: null,
        reason: 'Position indisponible : calibration absente.' }) });
    const event = { clientX: 100, clientY: 100, target: surface, preventDefault() { this.defaultPrevented = true; } };
    surface.handlers.contextmenu[0](event);
    assert.equal(f.poiButton.disabled, true); assert.equal(f.contextStatus.textContent, 'Position indisponible : calibration absente.');
    assert.equal(f.button.disabled, false);
    f.send('click', 0, 0, {}, f.poiButton); assert.deepEqual(f.createdPois, []);
});

function contextTargetFixture({ element, resolve, copyGPS = async () => {} }) {
    const node = () => ({ handlers: {}, style: {}, hidden: true, offsetWidth: 180, offsetHeight: 80,
        addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); }, contains(target) { return target === this; }, focus() {},
        setPointerCapture() {}, hasPointerCapture() { return false; }, releasePointerCapture() {} });
    const surface = node(), viewer = node(), menu = node(), button = node(), poiButton = node(), gpsButton = node(), contextStatus = node(), host = node();
    Object.assign(host, { innerWidth: 1000, innerHeight: 700 });
    const points = [{ id: 'a', x: 10, y: 20 }], created = [], createdPois = [];
    const waypointDrag = { isActive: () => false, hit: () => false };
    const { installMapInteraction } = require('../js/map-interaction.mjs');
    installMapInteraction({ surface, viewer, menu, createButton: button, poiButton, gpsButton, contextStatus, host, waypointDrag,
        enabled: () => false, toPdf: () => ({ x: 0, y: 0 }), zoomWheel() {}, createWaypoint: p => created.push(p),
        createPOI: p => createdPois.push(p), copyGPS, contextTargets: [{ element, enabled: () => true, resolve }] });
    const send = (n, x = 0, y = 0, extra = {}, target = poiButton) => {
        const event = { clientX: x, clientY: y, target, preventDefault() { this.defaultPrevented = true; }, ...extra };
        for (const fn of target.handlers[n] ?? []) fn(event);
        return event;
    };
    return { surface, viewer, menu, button, poiButton, gpsButton, contextStatus, host, points, created, createdPois, send };
}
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
