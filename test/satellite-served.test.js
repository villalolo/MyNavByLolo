"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");

test("HTTP-served app exposes the shared IGN selector and offline controls", async () => {
    const server = createServer({
        root: path.join(__dirname, ".."),
        ignCachePath: path.join(os.tmpdir(), `mynavai-satellite-served-${process.pid}.mbtiles`)
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const [htmlResponse, appResponse, composerResponse, mapPrintResponse, aromeResponse, backgroundResponse,
            viewportResponse, mapsResponse] = await Promise.all([
            fetch(`${base}/`), fetch(`${base}/js/app.js`), fetch(`${base}/js/print-composer.mjs`),
            fetch(`${base}/js/map-print.mjs`), fetch(`${base}/js/arome-view.mjs`),
            fetch(`${base}/js/route-map-background.mjs`), fetch(`${base}/js/route-map-viewport.mjs`), fetch(`${base}/api/maps`)
        ]);
        assert.equal(htmlResponse.status, 200);
        assert.match(htmlResponse.headers.get("content-type"), /text\/html/);
        const html = await htmlResponse.text();
        const mainMap = html.indexOf('data-print-item="map"');
        const satelliteMap = html.indexOf('data-print-item="satelliteMap"');
        const printPois = html.indexOf('data-print-item="annotation:satelliteMap:pois"');
        assert.ok(mainMap >= 0 && mainMap < satelliteMap && satelliteMap < printPois,
            "the served UI places the independent satellite document before its POI annotation controls");
        const satelliteCheckbox = html.slice(html.lastIndexOf('<input', satelliteMap), html.indexOf('>', satelliteMap));
        assert.match(satelliteCheckbox, /type="checkbox"/);
        assert.doesNotMatch(satelliteCheckbox, /\bchecked\b/);
        assert.match(html.slice(satelliteMap, printPois), /Carte satellite IGN/);
        assert.match(html, /data-print-item="map" checked> Carte SIA<\/label>/);
        for (const owner of ["map", "satelliteMap"]) {
            const groupStart = html.indexOf(`data-print-annotations-for="${owner}"`);
            const groupEnd = html.indexOf("</fieldset>", groupStart);
            const group = html.slice(groupStart, groupEnd);
            for (const option of ["timing", "pois", "cm"])
                assert.ok(group.includes(`data-print-item="annotation:${owner}:${option}"`));
            assert.equal((group.match(/type="checkbox"/g) || []).length, 3);
        }
        assert.doesNotMatch(html, /data-print-item="pois"/,
            "the former global POI checkbox is replaced by per-map controls");
        assert.match(html, /<header id="toolbar">[\s\S]*?<label id="mapBackgroundLabel" for="aromeMapSelect">Fond<\/label>/);
        assert.match(html, /<select id="aromeMapSelect" aria-label="Fond de carte" autocomplete="off">[\s\S]*?value="ign-satellite">Satellite [—\u2014] IGN/);
        assert.ok(html.indexOf('id="mapBackgroundLabel"') < html.indexOf('id="zoomOut"'), "map selection appears before other toolbar controls that can overflow");
        assert.match(html, /id="ignRefreshVisible"/);
        assert.match(html, /id="ignOfflinePanel" hidden/);
        assert.match(html, /data-domain="poi"/);
        assert.match(html, /<option value="\/maps\/marseille-2026\.pdf" selected>Carte aviation PDF<\/option>/,
            'a fresh served interface defaults to the SIA aviation PDF');
        assert.ok(html.indexOf('id="aromeMapSelect"') < html.indexOf('data-domain-panel="poi"'), "POI panel cannot contain or hide the global selector");
        for (const domain of ["carte", "route", "meteo"]) {
            assert.ok(html.indexOf('id="aromeMapSelect"') < html.indexOf('id="workspace"'), `${domain} uses the global toolbar selector`);
        }

        assert.equal(appResponse.status, 200);
        const app = await appResponse.text();
        assert.equal(composerResponse.status, 200);
        const composer = await composerResponse.text();
        assert.match(composer, /key: "satelliteMap", title: "Carte satellite IGN"/);
        assert.match(composer, /key: "map", title: "Carte SIA", page: "map", background: "aviation-pdf"/);
        assert.match(composer, /annotations\.dataset\.printAnnotationsFor = owner/);
        assert.equal(mapPrintResponse.status, 200);
        assert.match(await mapPrintResponse.text(), /export function fitSatelliteView/);
        assert.match(app, /mapBackgroundSelect\.addEventListener\("change"/);
        assert.match(app, /satellitePrintOverlayCopy, renderVisibleMap,/);
        assert.match(app, /async function ensurePrintMapReady\(\)[\s\S]*?await mapLoadPromise[\s\S]*?await initializePdfRendering\(\)/);
        assert.match(app, /map: buildComposedMap, satelliteMap: buildComposedSatelliteMap, profile: buildComposedMap/);
        assert.match(app, /ensureRouteSatelliteMap\(\)/);
        assert.match(app, /updateRouteMapBackground\(/);
        assert.match(app, /readPdfGeographicViewport/);
        assert.match(app, /fitPdfViewportToGeographicView/);
        assert.match(app, /onRestorePdf:[\s\S]*?renderMap\(restore \? \{ centerPdf: restore\.centerPdf \} : \{\}\)/);
        assert.match(app, /setSatelliteMode\?\.\(satelliteBackground/);
        assert.equal(backgroundResponse.status, 200);
        assert.match(await backgroundResponse.text(), /export function updateRouteMapBackground/);
        assert.equal(viewportResponse.status, 200);
        assert.match(await viewportResponse.text(), /export function readPdfGeographicViewport/);
        assert.equal(aromeResponse.status, 200);
        const arome = await aromeResponse.text();
        assert.match(arome, /Satellite [—\u2014] IGN/);
        assert.match(arome, /mapSelect\.disabled=false/);
        assert.doesNotMatch(arome, /mapSelect\.disabled=mapCatalog\.length===0/);

        const cssResponse = await fetch(`${base}/css/style.css`);
        assert.equal(cssResponse.status, 200);
        assert.match(await cssResponse.text(), /#aromeMapSelect\s*\{[^}]*flex:\s*0\s+0\s+auto/);

        assert.equal(mapsResponse.status, 200);
        const { maps } = await mapsResponse.json();
        assert.ok(maps.some(map => map.url === "/maps/marseille-2026.pdf" && map.calibrated), "PDF map and calibration are served");
    } finally {
        await new Promise(resolve => server.close(resolve));
        server.closeAllConnections?.();
    }
});
