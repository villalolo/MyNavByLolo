const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { parseCalibration } = require('../js/geography.mjs');
const { readPdfGeographicViewport, geographicZoomForPdfViewport, fitPdfViewportToGeographicView }
    = require('../js/route-map-viewport.mjs');

const calibration = parseCalibration(JSON.parse(fs.readFileSync('maps/marseille-2026.calibration.json', 'utf8')));
const transform = calibration.transform;
const pageWidth = 2863, pageHeight = 1871;

function fromPdfView({ centerX = 1120, centerY = 950, width = 600, height = 450, zoom = 1.2 } = {}) {
    return readPdfGeographicViewport({ transform,
        scrollLeft:centerX * zoom - width / 2, scrollTop:centerY * zoom - height / 2,
        width, height, zoom, pageWidth, pageHeight });
}

function pdfTarget(center, satelliteZoom, width = 600, height = 450) {
    return fitPdfViewportToGeographicView({ transform, center, satelliteZoom, width, height, pageWidth, pageHeight });
}

test('initial SIA route viewport converts to its geographic center and equivalent IGN scale', () => {
    const pdf = fromPdfView();
    assert.equal(pdf.ok, true);
    assert.equal(pdf.coverageCalibrated, true);
    const satelliteZoom = geographicZoomForPdfViewport(transform, pdf.center, pdf.pdfZoom);
    const restored = pdfTarget(pdf.center, satelliteZoom);
    assert.equal(restored.ok, true);
    assert.ok(Math.abs(restored.centerPdf.x - pdf.pdfCenter.x) < 1e-7);
    assert.ok(Math.abs(restored.centerPdf.y - pdf.pdfCenter.y) < 1e-7);
    assert.ok(Math.abs(restored.metersPerPixel - pdf.metersPerPixel) / pdf.metersPerPixel < 0.02);
});

test('SIA to IGN to SIA keeps the center and comparable ground coverage', () => {
    for (const dimensions of [{ width:600,height:450 }, { width:900,height:600 }, { width:480,height:720 }]) {
        const pdf = fromPdfView({ ...dimensions, centerX:1100, centerY:950, zoom:1.4 });
        assert.equal(pdf.ok, true);
        const satZoom = geographicZoomForPdfViewport(transform, pdf.center, pdf.pdfZoom);
        const restored = pdfTarget(pdf.center, satZoom, dimensions.width, dimensions.height);
        assert.equal(restored.ok, true);
        assert.ok(Math.abs(restored.centerPdf.x - pdf.pdfCenter.x) < 1e-7);
        assert.ok(Math.abs(restored.centerPdf.y - pdf.pdfCenter.y) < 1e-7);
        assert.ok(Math.abs(restored.metersPerPixel / pdf.metersPerPixel - 1) < 0.02);
    }
});

test('repeated background conversion has no accumulated PDF center drift', () => {
    const initial = fromPdfView({ centerX:1200, centerY:900, width:700, height:500, zoom:1.8 });
    let center = initial.center;
    let zoom = geographicZoomForPdfViewport(transform, center, initial.pdfZoom);
    for (let i = 0; i < 20; i++) {
        const pdf = pdfTarget(center, zoom, 700, 500);
        assert.equal(pdf.ok, true);
        const current = readPdfGeographicViewport({ transform, scrollLeft:pdf.left, scrollTop:pdf.top,
            width:700, height:500, zoom:pdf.zoom, pageWidth, pageHeight });
        assert.equal(current.ok, true);
        center = current.center;
        zoom = geographicZoomForPdfViewport(transform, center, pdf.zoom);
    }
    const final = pdfTarget(center, zoom, 700, 500);
    assert.ok(Math.abs(final.centerPdf.x - initial.pdfCenter.x) < 1e-6);
    assert.ok(Math.abs(final.centerPdf.y - initial.pdfCenter.y) < 1e-6);
});

test('manually panned and zoomed PDF views, then satellite views, take precedence over route fit', () => {
    const manual = fromPdfView({ centerX:1450, centerY:850, width:500, height:400, zoom:2.4 });
    assert.equal(manual.ok, true);
    const satZoom = geographicZoomForPdfViewport(transform, manual.center, manual.pdfZoom);
    const restored = pdfTarget(manual.center, satZoom, 500, 400);
    assert.equal(restored.ok, true);
    assert.ok(Math.abs(restored.centerPdf.x - 1450) < 1e-7);
    assert.ok(Math.abs(restored.centerPdf.y - 850) < 1e-7);
    assert.ok(Math.abs(restored.zoom - manual.pdfZoom) < 0.02);
});

test('a later satellite pan and zoom are the source view restored into PDF', () => {
    const manualCenterPoint = { x:1350, y:980 };
    const manualCenter = require('../js/geography.mjs').pdfToGeographic(transform,
        manualCenterPoint.x, manualCenterPoint.y);
    const manualSatelliteZoom = 9.25;
    const restored = pdfTarget(manualCenter, manualSatelliteZoom, 720, 480);
    assert.equal(restored.ok, true);
    const pdf = readPdfGeographicViewport({ transform, scrollLeft:restored.left, scrollTop:restored.top,
        width:720, height:480, zoom:restored.zoom, pageWidth, pageHeight });
    assert.equal(pdf.ok, true);
    assert.ok(Math.abs(pdf.center.latitude - manualCenter.latitude) < 1e-5);
    assert.ok(Math.abs(pdf.center.longitude - manualCenter.longitude) < 1e-5);
    assert.ok(Math.abs(pdf.metersPerPixel - restored.metersPerPixel) / restored.metersPerPixel < 1e-8);
});

test('CODEX-098: extrapolated centers transfer as approximate views; off-page centers are refused', () => {
    const inside = fromPdfView({ centerX:665.6, centerY:950, width:240, height:200, zoom:1 });
    assert.equal(inside.ok, true);
    assert.equal(inside.coverageCalibrated, false, 'viewport overhang is reported independently of its calibrated center');
    const outside = fromPdfView({ centerX:300, centerY:300, width:200, height:150, zoom:1 });
    assert.equal(outside.ok, true);
    assert.equal(outside.centerExtrapolated, true);
    assert.equal(outside.coverageCalibrated, false);
    const back = pdfTarget(outside.center, 13, 200, 150);
    assert.equal(back.ok, true);
    assert.equal(back.centerExtrapolated, true);
    assert.ok(Math.abs(back.centerPdf.x - 300) < 1e-6 && Math.abs(back.centerPdf.y - 300) < 1e-6, 'round trip keeps the view');
    assert.equal(inside.centerExtrapolated, false);
    assert.equal(pdfTarget({ latitude:44.4, longitude:3.9 }, 13).ok, true);
    assert.equal(pdfTarget({ latitude:46, longitude:3.9 }, 13).reason, 'pdf-page-boundary');
    assert.equal(fitPdfViewportToGeographicView({ transform:null, center:{ latitude:43.6, longitude:3.9 }, satelliteZoom:13,
        width:600, height:450, pageWidth, pageHeight }).reason, 'outside-calibration');
});

test('hidden or zero-sized viewport dimensions are rejected rather than replaced with defaults', () => {
    const result = readPdfGeographicViewport({ transform, scrollLeft:0, scrollTop:0, width:0, height:0,
        zoom:1, pageWidth, pageHeight });
    assert.deepEqual(result, { ok:false, reason:'invalid-pdf-viewport' });
    assert.equal(pdfTarget({ latitude:43.8, longitude:4 }, 13, 0, 500).reason, 'invalid-viewport-dimensions');
});

test('live background wiring transfers the active viewport and keeps the PDF render version guard', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const background = app.slice(app.indexOf('mapBackgroundSelect.addEventListener("change"'),
        app.indexOf('const offlineEls='));
    assert.match(background, /readPdfGeographicViewport/);
    assert.match(background, /geographicZoomForPdfViewport/);
    assert.match(background, /fitPdfViewportToGeographicView/);
    assert.match(background, /if \(routeSatelliteMap\) routeSatelliteMap\.setView\(view\.center, view\.zoom\)/);
    assert.match(background, /pendingRoutePdfViewport = \{ centerPdf: target\.centerPdf/);
    assert.match(app, /renderMap\(restore \? \{ centerPdf: restore\.centerPdf \} : \{\}\)/);
    assert.match(app, /await centerRouteViewport\(\{ waitForMap: true \}\)/,
        'route loading keeps its initial fit action');
    assert.doesNotMatch(background, /centerRouteViewport/,
        'background changes never invoke the route-fit command');
    const render = app.slice(app.indexOf('async function renderMap'), app.indexOf('function currentPdfFilters'));
    assert.match(render, /const version = \+\+renderVersion/);
    assert.match(render, /if \(version !== renderVersion\) return/g);
});

test('viewport handoff leaves navigation data and map filter state untouched', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const transition = app.slice(app.indexOf('mapBackgroundSelect.addEventListener("change"'),
        app.indexOf('const offlineEls='));
    assert.doesNotMatch(transition, /waypoints\s*=|\.x\s*=|\.y\s*=|pdfDetailedFilterState\s*=|applyPdfFilterState/);
});
