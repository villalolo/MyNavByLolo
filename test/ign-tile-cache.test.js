"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SOURCE, DEFAULT_LIMIT_BYTES, validateTile, tileUrl, validJpeg, createIgnTileCache } = require("../js/server/ign-tile-cache.cjs");

const image = Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,1,0,1,0,1,3,1,17,0,2,17,0,3,17,0,0xff,0xd9]);
function fixture(t, options={}) {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"ign-mbtiles-"));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    return {root,...options};
}
function response(bytes=image, {status=200,type="image/jpeg"}={}) {
    return {ok:status>=200&&status<300,status,headers:new Headers({"content-type":type,"content-length":String(bytes.length)}),arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
}

test("IGN BD ORTHO source matches verified WMTS layer and PM_6_19 addressing",()=>{
    assert.equal(SOURCE.layer,"HR.ORTHOIMAGERY.ORTHOPHOTOS");
    assert.equal(SOURCE.matrixSet,"PM_6_19");assert.equal(SOURCE.crs,"EPSG:3857");
    assert.equal(SOURCE.minZoom,6);assert.equal(SOURCE.maxZoom,19);
    assert.equal(validateTile(13,4184,2991),true);
    assert.equal(validateTile(5,0,0),false);assert.equal(validateTile(13,8192,0),false);
    assert.equal(validateTile(13,4184,0),false,'layer TileMatrixLimits exclude rows outside its advertised coverage');
    const url=tileUrl({z:13,x:4184,y:2991});
    assert.equal(url.origin,"https://data.geopf.fr");
    assert.equal(url.searchParams.get("TILEMATRIXSET"),"PM_6_19");
    assert.equal(url.searchParams.get("TILEROW"),"2991");assert.equal(url.searchParams.get("TILECOL"),"4184");
    assert.equal(validJpeg(image),true);assert.equal(validJpeg(Buffer.from("not an image")),false);
});

test("visible tile fetch is persisted in portable MBTiles and reused after cache restart",async t=>{
    const {root}=fixture(t);let requests=0;
    const opts={root,fetchImpl:async()=>{requests++;return response();}};
    let cache=createIgnTileCache(opts);
    const first=await cache.retrieve({z:13,x:4184,y:2991});
    assert.equal(first.cached,false);assert.equal(requests,1);assert.equal(cache.usage().tileCount,1);
    const dbPath=path.join(root,"runtime","ign-satellite","bd-ortho.mbtiles");
    cache.close();
    const db=new DatabaseSync(dbPath);
    assert.equal(db.prepare("SELECT count(*) AS n FROM tiles WHERE zoom_level=13 AND tile_column=4184 AND tile_row=?").get(8191-2991).n,1);
    assert.equal(db.prepare("SELECT value FROM metadata WHERE name='format'").get().value,"jpg");db.close();
    cache=createIgnTileCache({...opts,fetchImpl:async()=>{requests++;return response();}});
    const second=await cache.retrieve({z:13,x:4184,y:2991});
    assert.equal(second.cached,true);assert.deepEqual(second.data,image);assert.equal(requests,1);
    cache.close();
});

test("concurrent requests for the same visible tile are deduplicated",async t=>{
    const {root}=fixture(t);let requests=0;
    const cache=createIgnTileCache({root,fetchImpl:async()=>{requests++;await new Promise(resolve=>setTimeout(resolve,15));return response();}});
    const tile={z:13,x:4184,y:2991};
    const [a,b]=await Promise.all([cache.retrieve(tile),cache.retrieve(tile)]);
    assert.equal(requests,1);assert.deepEqual(a.data,b.data);cache.close();
});

test("manual refresh waits for a missing visible fetch, then bypasses it",async t=>{
    const {root}=fixture(t);let requests=0,announce,release;
    const announced=new Promise(resolve=>announce=resolve),gate=new Promise(resolve=>release=resolve);
    const cache=createIgnTileCache({root,fetchImpl:async()=>{requests++;if(requests===1){announce();await gate;}return response();}});
    const tile={z:13,x:4184,y:2991},initial=cache.retrieve(tile);await announced;
    const refresh=cache.refreshVisible([tile]);release();await Promise.all([initial,refresh]);
    assert.equal(requests,2,'refresh obtains a new source response after the automatic miss completes');cache.close();
});

test("refresh replaces only validated visible tiles and preserves old tile on failure",async t=>{
    const {root}=fixture(t);let fail=false,requested=[];
    const cache=createIgnTileCache({root,fetchImpl:async url=>{requested.push(new URL(url).searchParams.get("TILECOL"));return fail?response(Buffer.from("error"),{type:"text/plain"}):response();}});
    const first=await cache.retrieve({z:13,x:4184,y:2991});assert.equal(first.cached,false);
    fail=true;
    const result=await cache.refreshVisible([{z:13,x:4184,y:2991}]);
    assert.equal(result.results[0].refreshed,false);
    const retained=await cache.retrieve({z:13,x:4184,y:2991});assert.equal(retained.cached,true);assert.deepEqual(retained.data,image);
    assert.deepEqual(requested,["4184","4184"]);cache.close();
});

test("invalid response, invalid coordinates and cache limit cannot corrupt stored tiles",async t=>{
    const {root}=fixture(t);let requests=0;
    const cache=createIgnTileCache({root,limitBytes:image.length+1,fetchImpl:async()=>{requests++;return response();}});
    await assert.rejects(cache.retrieve({z:5,x:0,y:0}),{code:"INVALID_TILE"});assert.equal(requests,0);
    await cache.retrieve({z:13,x:4184,y:2991});
    await assert.rejects(cache.retrieve({z:13,x:4185,y:2991}),{code:"CACHE_LIMIT"});
    assert.equal(cache.usage().tileCount,1);assert.equal(cache.usage().limitBytes,image.length+1);
    const responseCache=createIgnTileCache({root:path.join(root,"invalid"),fetchImpl:async()=>response(Buffer.from("bad"))});
    await assert.rejects(responseCache.retrieve({z:13,x:4184,y:2991}),/invalid|JPEG|size/i);assert.equal(responseCache.usage().tileCount,0);
    cache.close();responseCache.close();assert.equal(DEFAULT_LIMIT_BYTES,5*1024*1024*1024);
});
