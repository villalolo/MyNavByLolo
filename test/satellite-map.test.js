"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {IGN_BD_ORTHO,webMercatorProject,webMercatorUnproject,satelliteTileForCoordinate,mbtilesRowFromXYZ}=require("../js/satellite-map.mjs");

test("WMTS PM_6_19 uses 256px EPSG:3857 tiles and XYZ coordinates map to the verified Montpellier tile",()=>{
    assert.deepEqual({layer:IGN_BD_ORTHO.layer,matrix:IGN_BD_ORTHO.matrixSet,crs:IGN_BD_ORTHO.crs,size:[IGN_BD_ORTHO.tileWidth,IGN_BD_ORTHO.tileHeight]},
        {layer:"HR.ORTHOIMAGERY.ORTHOPHOTOS",matrix:"PM_6_19",crs:"EPSG:3857",size:[256,256]});
    assert.deepEqual(satelliteTileForCoordinate(43.6,3.88,13),{z:13,x:4184,y:2991});
    assert.equal(mbtilesRowFromXYZ(13,2991),5200);
    assert.equal(satelliteTileForCoordinate(43.6,3.88,5),null);
});

test("Web Mercator projection round-trips geographic coordinates and clamps polar display",()=>{
    const projected=webMercatorProject(43.6,3.88,13),geo=webMercatorUnproject(projected.x,projected.y,13);
    assert.ok(Math.abs(geo.latitude-43.6)<1e-10);assert.ok(Math.abs(geo.longitude-3.88)<1e-10);
    assert.ok(webMercatorProject(90,0,13).y>=0);assert.ok(webMercatorProject(-90,0,13).y<256*2**13);
    assert.equal(webMercatorProject(91,0,13),null);
});

test("existing Fond selector, PDF filter state, IGN refresh controls and geographic overlays are wired additively",()=>{
    const html=fs.readFileSync("index.html","utf8"),app=fs.readFileSync("js/app.js","utf8"),arome=fs.readFileSync("js/arome-view.mjs","utf8");
    assert.equal((html.match(/id="aromeMapSelect"/g)||[]).length,1);
    assert.match(html,/value="\/maps\/marseille-2026\.pdf" selected>Carte aviation PDF/);
    assert.match(html,/value="ign-satellite">Satellite — IGN/);
    assert.match(html,/id="ignRefreshVisible"[^>]*>Actualiser les images/);
    // CODEX-101: startup always shows the PDF; the former stored background key is no longer used.
    assert.doesNotMatch(app,/lolonavlog\.map-background\.v1/);
    // CODEX-098: timer marks project extrapolated positions too; only unavailable ones are skipped.
    assert.match(app,/if \(!geographic\) return null;/);
    assert.doesNotMatch(app,/geographic\.extrapolated\) return null/);
    assert.match(arome,/satelliteMap\?\.screenToGeo\(sample\.screenX,sample\.screenY\)/);
    assert.match(arome,/WIND_BARB_SPACING_PX/);
    assert.match(arome,/lolonavlog\.arome\.pdf-filter-profile\.v1/);
});
