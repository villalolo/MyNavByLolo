const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { filterPoisNearRoute } = require('../js/poi-corridor.mjs');
const { visiblePoiMarkers } = require('../js/poi-overlay.mjs');
const { captureSatelliteMapBackground, satellitePrintOverlayCopy, fitSatelliteView,
    appendSatelliteRouteGeometry, requireCompleteTileCoverage, renderSatelliteMapSnapshot } = require('../js/map-print.mjs');
const { webMercatorProject } = require('../js/satellite-map.mjs');
const { summarizeTileReadiness } = require('../js/geographic-map.mjs');

const plan = { pixelWidth: 400, pixelHeight: 300, width: 200, height: 150, left: 12, top: 8, scale: 2 };
const poi = (id, latitude, longitude, { visible = true, category = 'other', name = id } = {}) =>
    ({ id, latitude, longitude, visible, category, name });

test('satellite print includes visible POIs only when the print visibility option is enabled', () => {
    const records = [poi('inside', 1, 2), poi('hidden', 1, 3, { visible: false })];
    const project = (latitude, longitude) => ({ x: longitude * 10, y: latitude * 10 });
    const included = visiblePoiMarkers({ pois: records, project, width: 100, height: 100, visible: true });
    const excluded = visiblePoiMarkers({ pois: records, project, width: 100, height: 100, visible: false });
    assert.deepEqual(included.map(item => item.poi.id), ['inside']);
    assert.deepEqual(excluded, []);
});

test('satellite print respects category filters and individual POI visibility', () => {
    const records = [poi('castle', 1, 1, { category: 'castle' }), poi('church', 1, 2, { category: 'church' }),
        poi('hidden', 1, 3, { category: 'church', visible: false })];
    const entries = visiblePoiMarkers({ pois: records, project: (latitude, longitude) => ({ x: longitude, y: latitude }),
        width: 20, height: 20, categoryVisibility: { castle: false } });
    assert.deepEqual(entries.map(item => item.poi.id), ['church']);
});

test('satellite print reuses the navigation corridor result before shared POI overlay eligibility', () => {
    const records = [poi('near', 0.02, 0.5), poi('far', 1, 0.5)];
    const route = [{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }];
    const corridor = filterPoisNearRoute(records, route, { corridorKm: 5 });
    const markers = visiblePoiMarkers({ pois: corridor,
        project: (latitude, longitude) => ({ x: longitude * 100, y: latitude * 100 }),
        width: 100, height: 100 });
    assert.deepEqual(markers.map(({ poi }) => poi.id), ['near']);
});

function fakeOverlay() {
    return fakeSvgNode('svg');
}
function fakeSvgNode(tag) {
    const properties = {};
    const node = { tag, localName: tag, attributes: {}, children: [], textContent: '',
        style: { setProperty(name, value) { properties[name] = String(value); }, get properties() { return properties; } },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        getAttribute(name) { return this.attributes[name] ?? null; },
        removeAttribute(name) { delete this.attributes[name]; },
        append(child) { this.children.push(child); },
        querySelectorAll() { return this.children.flatMap(child => [child, ...child.querySelectorAll('*')]); },
        cloneNode(deep = false) { const copy = fakeSvgNode(tag); copy.attributes = { ...this.attributes }; copy.textContent = this.textContent;
            if (deep) copy.children = this.children.map(child => child.cloneNode(true)); return copy; } };
    return node;
}
function fakeSvgDocument() { return { createElementNS: (_ns, tag) => fakeSvgNode(tag) }; }

test('closed-loop route geometry is stroked as open, unfilled segments and keeps waypoint annotations', () => {
    const overlay = fakeOverlay(), doc = fakeSvgDocument();
    const route = [{ name: 'A', latitude: 1, longitude: 1 }, { name: 'B', latitude: 1, longitude: 2 },
        { name: 'C', latitude: 2, longitude: 2 }, { name: 'A retour', latitude: 1, longitude: 1 }];
    appendSatelliteRouteGeometry(overlay, [route], (latitude, longitude) => ({ x: longitude * 10, y: latitude * 10 }), doc);
    const paths = overlay.children.filter(node => node.tag === 'path');
    assert.equal(paths.length, 2);
    for (const path of paths) {
        assert.equal(path.attributes.fill, 'none');
        assert.equal(path.attributes['stroke-linejoin'], 'round');
        assert.match(path.attributes.d, /^M10 10\s+L20 10\s+L20 20\s+L10 10$/);
        assert.doesNotMatch(path.attributes.d, /Z\s*$/i);
    }
    assert.deepEqual(paths.map(path => path.attributes.stroke), ['#7c351d', '#ffe0a6']);
    assert.deepEqual(paths.map(path => path.attributes['stroke-width']), ['5', '2']);
    assert.equal(overlay.children.filter(node => node.tag === 'circle').length, route.length);
    assert.ok(overlay.children.some(node => node.tag === 'text' && node.textContent === 'C'));

    const previousGetComputedStyle = global.getComputedStyle;
    global.getComputedStyle = element => ({ fill: element.getAttribute('fill') || 'black',
        stroke: element.getAttribute('stroke') || 'none', getPropertyValue: property => element.getAttribute(property) || '' });
    try {
        const printed = satellitePrintOverlayCopy(overlay, plan, [], false, doc);
        const printedPaths = printed.children.filter(node => node.tag === 'path');
        assert.equal(printedPaths.length, 2);
        assert.ok(printedPaths.every(path => path.attributes.fill === 'none' && path.style.properties.fill === 'none'));
        assert.deepEqual(printedPaths.map(path => path.style.properties.stroke), ['#7c351d', '#ffe0a6']);
        assert.ok(printed.children.some(node => node.tag === 'g' && node.attributes['aria-label'] === 'Attribution IGN'));
    } finally { global.getComputedStyle = previousGetComputedStyle; }
});

test('satellite composition draws imagery before the independent route and POI SVG overlay', async () => {
    const operations = [], background = { layer: 'satellite' };
    const context = { drawImage(image) { operations.push(image); } };
    const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
    const original = { Image: global.Image, XMLSerializer: global.XMLSerializer,
        createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    class FakeImage { async decode() {} set src(value) { this.source = value; } }
    global.Image = FakeImage; global.XMLSerializer = class { serializeToString(value) { return value; } };
    URL.createObjectURL = () => 'blob:satellite-overlay'; URL.revokeObjectURL = () => {};
    try {
        const overlay = fakeOverlay();
        await renderSatelliteMapSnapshot({ backgroundCanvas: background, plan, overlayCopy: overlay, doc });
        assert.equal(operations.length, 2);
        assert.equal(operations[0], background);
        assert.ok(operations[1] instanceof FakeImage);
    } finally {
        global.Image = original.Image; global.XMLSerializer = original.XMLSerializer;
        URL.createObjectURL = original.createObjectURL; URL.revokeObjectURL = original.revokeObjectURL;
    }
});

test('satellite tile readiness distinguishes decoded coverage from failures and refuses incomplete print output', () => {
    const required = [{ z: 13, x: 1, y: 2, displayX: 1 }, { z: 13, x: 2, y: 2, displayX: 2 }];
    const states = new Map([['13/1/2/1', 'ready'], ['13/2/2/2', 'missing']]);
    const readiness = summarizeTileReadiness(required, states, 0);
    assert.deepEqual(readiness, { total: 2, loaded: 1, missing: 1, failed: 1, unsupported: 0 });
    assert.throws(() => requireCompleteTileCoverage(readiness), /Carte satellite incomplète.*1 tuile/);
    assert.throws(() => requireCompleteTileCoverage({ total: 0, loaded: 0, missing: 0 }), /Aucune tuile satellite/);
    assert.deepEqual(requireCompleteTileCoverage({ total: 2, loaded: 2, missing: 0 }), { total: 2, loaded: 2, missing: 0 });
});

test('satellite POI SVG uses renderer-projected positions, category symbols and names, and obeys the print checkbox', () => {
    const overlay = fakeOverlay(), documentObject = fakeSvgDocument();
    const entries = [{ poi: poi('point', 43.6, 3.8, { name: 'Lac', category: 'lake' }), point: { x: 64.25, y: 92.5 } }];
    const disabled = satellitePrintOverlayCopy(overlay, plan, entries, false, documentObject);
    assert.equal(disabled.children.length, 1, 'the required IGN attribution remains even when POIs are excluded');
    assert.equal(disabled.children[0].attributes['aria-label'], 'Attribution IGN');
    const enabled = satellitePrintOverlayCopy(overlay, plan, entries, true, documentObject);
    assert.equal(enabled.children.length, 2);
    const marker = enabled.children[0];
    assert.equal(marker.attributes.transform, 'translate(64.25 92.5)');
    assert.equal(marker.attributes['aria-label'], 'Lac');
    assert.equal(marker.children[1].textContent, '≈');
    assert.equal(marker.children[2].textContent, 'Lac');
    assert.equal(marker.children[2].attributes['font-size'], '12');
});

test('satellite print background keeps tile alignment through the captured pan and print scale', () => {
    const draws = [];
    const image = { complete: true, naturalWidth: 256,
        parentElement: { getBoundingClientRect: () => ({ left: 80, top: 100, width: 256, height: 256 }) } };
    const context = { fillRect() {}, drawImage(...args) { draws.push(args); } };
    const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
    const surface = { getBoundingClientRect: () => ({ left: 100, top: 120 }),
        querySelectorAll: () => [image] };
    const canvas = captureSatelliteMapBackground(surface, plan, doc);
    assert.equal(canvas.width, 400); assert.equal(canvas.height, 300);
    assert.deepEqual(draws, [[image, -64, -56, 512, 512]]);
});

test('satellite print fits all calibrated route points instead of the interactive viewport', () => {
    const route = [{ latitude: 43.2, longitude: 3.1 }, { latitude: 44.1, longitude: 4.3 }, { latitude: 43.7, longitude: 3.8 }];
    const width = 1000, height = 650, padding = 48;
    const fitted = fitSatelliteView(route, width, height, padding);
    const center = webMercatorProject(fitted.center.latitude, fitted.center.longitude, fitted.zoom);
    const screen = route.map(point => {
        const projected = webMercatorProject(point.latitude, point.longitude, fitted.zoom);
        let dx = projected.x - center.x;
        const world = 256 * 2 ** fitted.zoom;
        if (dx > world / 2) dx -= world;
        if (dx < -world / 2) dx += world;
        return { x: width / 2 + dx, y: height / 2 + projected.y - center.y };
    });
    assert.ok(screen.every(point => point.x >= padding && point.x <= width - padding && point.y >= padding && point.y <= height - padding));
    assert.ok(fitted.zoom >= 6 && fitted.zoom <= 19);
});

test('satellite route fitting handles routes that cross the antimeridian', () => {
    const fitted = fitSatelliteView([{ latitude: 10, longitude: 179 }, { latitude: 10, longitude: -179 }], 900, 600);
    assert.ok(Math.abs(fitted.center.longitude) > 170);
});

test('satellite route fitting refuses to silently crop a route broader than one printable extent', () => {
    assert.throws(() => fitSatelliteView([{ latitude: -70, longitude: -150 }, { latitude: 70, longitude: 150 }], 900, 600),
        /trop étendue pour une seule carte satellite/);
});

test('satellite print renders after mode switching through the shared composed preview and print path', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const composer = fs.readFileSync('js/print-composer.mjs', 'utf8');
    const html = fs.readFileSync('index.html', 'utf8');
    assert.match(html, /data-print-item="satelliteMap"> Carte satellite IGN/);
    for (const annotation of ['timing','pois','cm'])
        assert.match(html, new RegExp(`data-print-item="annotation:satelliteMap:${annotation}"`));
    const satelliteBuilder = app.slice(app.indexOf('async function buildComposedSatelliteMap'), app.indexOf('async function buildComposedMap'));
    assert.match(satelliteBuilder, /fitSatelliteView/);
    assert.match(satelliteBuilder, /waitForVisibleTiles/);
    assert.match(satelliteBuilder, /requireCompleteTileCoverage/);
    assert.match(satelliteBuilder, /selection\.has\(printAnnotationKey\(annotationOwner, "pois"\)\)/);
    assert.match(satelliteBuilder, /pdfToGeographic\(geographicTransform, marker\.x, marker\.y\)/);
    assert.match(satelliteBuilder, /selection\.has\(printAnnotationKey\(annotationOwner, "timing"\)\)/);
    assert.match(satelliteBuilder, /selection\.has\(printAnnotationKey\(annotationOwner, "cm"\)\)/);
    assert.match(app, /appendSatelliteRouteGeometry\(target, segments/);
    assert.match(app, /satelliteMap: buildComposedSatelliteMap/);
    const mapBuilder = app.slice(app.indexOf('async function buildComposedMap'), app.indexOf('printComposer = installPrintComposer'));
    assert.match(mapBuilder, /resolvePrintMapConfiguration\(item, printMapContext\?\.kind\)/);
    assert.match(mapBuilder, /"ign-satellite": \(\) => buildComposedSatelliteMap/);
    assert.match(mapBuilder, /"aviation-pdf": \(\) => buildComposedPdfMap/);
    assert.match(mapBuilder, /buildMapPrintDocument\(canvas, plan, title, document, \{ background: "aviation-pdf" \}\)/);
    assert.match(satelliteBuilder, /buildMapPrintDocument\(canvas, plan, title, document, \{ background: "ign-satellite" \}\)/);
    assert.doesNotMatch(mapBuilder, /Satellite IGN/);
    assert.match(app, /printMapContext = \{ kind: "satellite", plan, view: routeSatelliteMap\.getView\(\) \}/);
    assert.doesNotMatch(app.slice(app.indexOf('function setWeatherMode'), app.indexOf('function routeWeatherLocations')),
        /captureSatelliteMapBackground/);
    assert.match(app, /routeSatelliteMap\?\.geoToScreen\(latitude, longitude\)/);
    assert.match(app, /const point = map\.geoToScreen\(waypoint\.latitude, waypoint\.longitude\)/);
    assert.match(composer, /composePrintDocument\(frame\.contentDocument, result\.documents/);
    assert.match(composer, /nativeRoot\.replaceChildren\(doc\.importNode\(frame\.contentDocument\.getElementById\("navLogPreview"\), true\)\)/);
});
