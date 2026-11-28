'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const { createPoiMapReadiness } = require('../js/poi-map-readiness.mjs');

test('POI domain is mounted in the main navigation and all map hosts have independent layers', () => {
    const html = read('index.html');
    assert.match(html, /data-domain="poi"/);
    assert.match(html, /id="poiManager"/);
    assert.match(html, /id="poiMapOverlay"/);
    assert.match(html, /id="routeSatellitePoiOverlay"/);
    assert.match(html, /id="aromePoiOverlay"/);
    assert.match(html, /css\/poi\.css/);
    const app = read('js/app.js');
    assert.match(app, /poiPanel = mountPoiView/);
    assert.match(app, /onPOIsChange:/);
    assert.match(app, /onCorridorChange:/);
    assert.match(app, /onCenter: centerPoiOnCurrentMap/);
    assert.match(app, /onDisplayFiltersChange: filters => \{ poiDisplayFilters = filters; poiMapReadiness\.run\("map-overlays", syncPoiMapOverlays\); printComposer\?\.invalidate\(\); \}/);
    assert.ok(app.indexOf('poiPanel = mountPoiView') < app.indexOf('let geographicTransform = null;'), 'regression fixture retains the original declaration ordering');
    assert.match(app, /await renderMap\(\);[\s\S]*?poiMapReadiness\.markReady\(\);/);
    assert.match(app, /if \(typeof poiMapReadiness !== "undefined" && !poiMapReadiness\.isReady\) return;/);
    assert.match(read('server.js'), /registerPoiApi\(\{ root \}\)/);
    assert.match(read('.gitignore'), /\/nav\/poi\//);
});

test('AROME POI overlay updates are display-only and each PDF projection is calibration checked', () => {
    const arome = read('js/arome-view.mjs');
    assert.match(arome, /createPoiOverlay/);
    assert.match(arome, /setPOIs:\(\)=>refreshPoiOverlay\(\)/);
    assert.match(arome, /setPoiDisplayFilters:\(\)=>refreshPoiOverlay\(\)/);
    assert.match(arome, /Math\.abs\(round\.latitude-lat\)<\.01/);
    assert.match(arome, /overlayHost\.append\(routeOverlay,poiOverlayRoot,overlay\)/);
    const app = read('js/app.js');
    // CODEX-098: centering keeps the round-trip tolerance but accepts extrapolated positions.
    assert.match(app, /Math\.abs\(roundTrip\.latitude - poi\.latitude\) > 0\.01/);
    assert.doesNotMatch(app, /roundTrip\.extrapolated/);
    // CODEX-095: ROUTE and AROME both apply the shared corridor eligibility helper.
    assert.match(app, /selectCorridorPois\(poiRecords, poiCorridorFilter/);
    assert.match(arome, /selectCorridorPois\(pois,/);
});

test('synchronous POI mount callbacks wait for calibration, coalesce startup state, then update live', () => {
    const readiness = createPoiMapReadiness();
    const rendered = [];
    let latestFilter = 'saved preference';
    const onDisplayFiltersChange = filters => {
        latestFilter = filters;
        readiness.run('map-overlays', () => rendered.push(geographicTransform.calibration + ':' + latestFilter));
    };

    // mountPoiView calls this callback synchronously before app.js initializes its
    // lexical geographicTransform binding. The old direct redraw hit a TDZ error.
    assert.doesNotThrow(() => onDisplayFiltersChange('initial preference'));
    onDisplayFiltersChange('latest startup preference');
    assert.deepEqual(rendered, []);

    let geographicTransform = { calibration: 'ready' };
    readiness.markReady();
    assert.deepEqual(rendered, ['ready:latest startup preference']);
    onDisplayFiltersChange('live preference');
    assert.deepEqual(rendered, ['ready:latest startup preference', 'ready:live preference']);
});

test('map context adds a captured POI action across PDF and satellite viewers and reuses the POI form', () => {
    const html = read('index.html');
    assert.match(html, /id="mapCreateWaypoint"[^>]*>[^<]*waypoint/i);
    assert.match(html, /id="mapCreatePOI"[^>]*>Ajouter un POI ici/);
    assert.match(html, /id="mapCopyGPS"[^>]*>Copier GPS/);
    assert.match(html, /id="mapContextMenuStatus"/);
    const app = read('js/app.js');
    assert.match(app, /contextTargets:\s*\[[\s\S]*?element: routeSatelliteElement[\s\S]*?element: document\.getElementById\('aromeMapViewport'\)/);
    assert.match(app, /resolveContext: event => resolvePdfMapContext\(event/);
    assert.match(app, /resolveSatelliteMapContext\(event/);
    assert.match(app, /poiPanel\.openCreateForm\?\.\(coordinates\)/);
    assert.match(read('js/arome-view.mjs'), /getContextPosition:contextPosition/);
    const geo = read('js/map-context-geo.mjs');
    assert.match(geo, /resolvePdfMapContext\(event/);
    assert.match(geo, /resolveSatelliteMapContext\(event/);
    assert.match(read('js/map-interaction.mjs'), /contextCoordinates/);
    assert.match(read('js/map-interaction.mjs'), /poiButton\.disabled = !contextCoordinates/);
    assert.match(read('js/map-interaction.mjs'), /gpsButton\.disabled = !contextCoordinates/);
    assert.match(read('js/map-interaction.mjs'), /copyGPS\(coordinates\)/);
    const poi = read('js/poi-view.mjs');
    assert.match(poi, /openCreateForm\(coordinates\)/);
    assert.match(poi, /form\.elements\.latitude\.value = coordinates\?\.latitude/);
    assert.match(poi, /form\.elements\.longitude\.value = coordinates\?\.longitude/);
    assert.match(poi, /await request\(id \? `\/\$\{encodeURIComponent\(id\)\}` : "", \{ method: id \? "PUT" : "POST"/);
    assert.match(poi, /await refresh\(\); status\("Repère enregistré\."\)/);
    assert.match(poi, /action === "cancel"\) \{ form\.hidden = true; editingId = null; \}/);
    const cancel = poi.slice(poi.indexOf('else if (action === "cancel")'), poi.indexOf('else if (action === "select")'));
    assert.doesNotMatch(cancel, /request\(/);
    assert.match(app, /onPOIsChange: pois => \{ poiRecords = pois; poiMapReadiness\.run\("map-overlays", syncPoiMapOverlays\); printComposer\?\.invalidate\(\); \}/);
    assert.match(app, /function syncPoiMapOverlays\(\) \{[\s\S]*?renderRoutePoiOverlays\(\);[\s\S]*?aromeController\?\.setPOIs/);
    const opening = app.slice(app.indexOf('function openPoiCreationFormAt'), app.indexOf('// ==================================================\n// FINISH MANUAL CALIBRATION'));
    assert.doesNotMatch(opening, /reloadVisible|arome\/update|arome\/wind|refreshSatellite/);
});
