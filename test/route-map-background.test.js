const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { updateRouteMapBackground } = require('../js/route-map-background.mjs');
const { installWaypointDragging } = require('../js/waypoint-drag.mjs');

function fixture() {
    const classes = new Set();
    return {
        pdf: { hidden: false },
        satellite: { hidden: true },
        viewer: { classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) } },
        classes
    };
}

test('PDF to satellite to PDF restores the visible PDF and reactivates rendering', () => {
    const f = fixture(); let restores = 0;
    assert.equal(f.pdf.hidden, false, 'PDF starts visible');
    assert.equal(updateRouteMapBackground({ satelliteRequested: true, routeDomainActive: true, calibrated: true,
        pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer }), true);
    assert.equal(f.pdf.hidden, true);
    assert.equal(f.satellite.hidden, false);
    assert.equal(f.viewer.classList.contains('satelliteActive'), true);

    assert.equal(updateRouteMapBackground({ satelliteRequested: false, routeDomainActive: true, calibrated: true,
        pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer, onRestorePdf: () => restores++ }), false);
    assert.equal(f.pdf.hidden, false, 'PDF must be made visible even though it was hidden by satellite mode');
    assert.equal(f.satellite.hidden, true);
    assert.equal(f.viewer.classList.contains('satelliteActive'), false);
    assert.equal(restores, 1, 'PDF renderer must rerender/reuse visible tiles after restore');
});

test('rapid repeated background switches restore the PDF after every satellite interval', () => {
    const f = fixture(); let restores = 0;
    for (const satelliteRequested of [true, false, true, false, true, false]) {
        updateRouteMapBackground({ satelliteRequested, routeDomainActive: true, calibrated: true,
            pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer, onRestorePdf: () => restores++ });
        assert.equal(f.satellite.hidden, !satelliteRequested);
        assert.equal(f.pdf.hidden, satelliteRequested);
    }
    assert.equal(restores, 3);
});

test('waypoint drag and route commit work again after restoring the PDF background', () => {
    const f = fixture(), listeners = {}, hostListeners = {}, frames = new Map();
    let nextFrame = 0, commits = 0, captured = null;
    const points = [{ id: 'wp', x: 50, y: 60 }, { id: 'next', x: 160, y: 120 }];
    const surface = { style: {}, addEventListener: (name, callback) => listeners[name] = callback,
        setPointerCapture: id => captured = id, hasPointerCapture: id => captured === id,
        releasePointerCapture: () => captured = null };
    const host = { addEventListener: (name, callback) => hostListeners[name] = callback,
        requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
        cancelAnimationFrame: id => frames.delete(id) };
    installWaypointDragging({ surface, host, getWaypoints: () => points, getZoom: () => 1,
        toPdf: event => ({ x: event.clientX, y: event.clientY }), getBounds: () => ({ width: 300, height: 200 }),
        enabled: () => !f.pdf.hidden, preview: () => {}, redraw: () => {}, commit: () => commits++ });
    const dispatch = (type, x, y, target = { closest: () => null }) => {
        if (f.pdf.hidden) return;
        listeners[type]({ pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true,
            clientX: x, clientY: y, target, preventDefault() {}, stopPropagation() {} });
    };

    updateRouteMapBackground({ satelliteRequested: true, routeDomainActive: true, calibrated: true,
        pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer });
    assert.equal(f.pdf.hidden, true);
    updateRouteMapBackground({ satelliteRequested: false, routeDomainActive: true, calibrated: true,
        pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer });
    dispatch('pointerdown', 50, 60);
    dispatch('pointermove', 80, 90);
    for (const callback of frames.values()) callback();
    dispatch('pointerup', 80, 90);
    assert.deepEqual(points[0], { id: 'wp', x: 80, y: 90 });
    assert.equal(commits, 1);
    assert.equal(captured, null);
});

test('background changes outside route domain do not reveal the route map', () => {
    const f = fixture(); f.pdf.hidden = true;
    updateRouteMapBackground({ satelliteRequested: false, routeDomainActive: false, calibrated: true,
        pdfElement: f.pdf, satelliteElement: f.satellite, viewer: f.viewer });
    assert.equal(f.pdf.hidden, true);
    assert.equal(f.satellite.hidden, true);
});

test('route wiring rerenders the existing PDF with its active filter state and leaves POI gestures scoped to markers', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const css = fs.readFileSync('css/poi.css', 'utf8');
    assert.match(app, /onRestorePdf:\s*\(\)\s*=>\s*\{\s*const restore = pendingRoutePdfViewport/);
    assert.match(app, /renderMap\(restore \? \{ centerPdf: restore\.centerPdf \} : \{\}\)/);
    assert.match(app, /operationsFilter:\s*getCurrentPdfOperationsFilter\(\)/);
    assert.match(app, /ignoreTarget:\s*event\s*=>\s*Boolean\(event\.target\.closest\?\.\("\.poiMapMarker"\)\)/);
    assert.match(css, /\.poiOverlay\s*\{[^}]*pointer-events:\s*none/);
    assert.match(css, /\.poiMapMarker\s*\{[^}]*pointer-events:\s*auto/);
});
