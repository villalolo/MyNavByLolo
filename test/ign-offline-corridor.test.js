"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");const os=require("node:os");const path=require("node:path");
const {buildGeometry,enumerateTiles,validateRequest,createOfflinePreparation}=require("../js/server/ign-offline-corridor.cjs");
const {webMercatorProject}=require("../js/satellite-map.mjs");
const {createIgnTileCache}=require("../js/server/ign-tile-cache.cjs");
const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,1,0,1,0,1,3,1,17,0,2,17,0,3,17,0,0xff,0xd9]);
const route=[{latitude:43.6,longitude:3.88},{latitude:43.7,longitude:4.02},{latitude:43.72,longitude:4.15}];
function tileAt(p,z){const q=webMercatorProject(p.latitude,p.longitude,z);return {z,x:Math.floor(q.x/256),y:Math.floor(q.y/256)};}
function fixture(t,options={}){const root=fs.mkdtempSync(path.join(os.tmpdir(),"ign-corridor-"));const cache=createIgnTileCache({root,fetchImpl:async()=>({ok:true,status:200,headers:new Headers({"content-type":"image/jpeg","content-length":String(jpeg.length)}),arrayBuffer:async()=>jpeg.buffer.slice(jpeg.byteOffset,jpeg.byteOffset+jpeg.byteLength)}),...options});t.after(()=>{cache.close();fs.rmSync(root,{recursive:true,force:true});});return cache;}

test("route geometry validates widths and buffers multi-leg endpoints with metric longitude scaling",()=>{
    const g=buildGeometry({route,corridorKm:20,zooms:[10,11]});
    assert.ok(g.radius===20000);assert.ok(g.areaKm2>100&&g.areaKm2<3000);assert.ok(g.cos<1&&g.cos>.7);
    assert.throws(()=>validateRequest({route,corridorKm:0,zooms:[10]}),{code:"INVALID_WIDTH"});
    assert.throws(()=>validateRequest({route,corridorKm:20,zooms:[20]}),{code:"INVALID_ZOOMS"});
    assert.throws(()=>validateRequest({route:[route[0],{latitude:NaN,longitude:0}],corridorKm:20,zooms:[10]}),{code:"INVALID_ROUTE"});
    assert.throws(()=>validateRequest({route:[route[0],route[0]],corridorKm:20,zooms:[10]}),{code:"INVALID_ROUTE"});
});

test("WMTS selection is deterministic, deduplicated, zoom-specific and includes route endpoints",()=>{
    const input={route,corridorKm:5,zooms:[10,11]},first=enumerateTiles(input),again=enumerateTiles(input);
    assert.deepEqual(first.tiles,again.tiles);assert.equal(new Set(first.tiles.map(t=>`${t.z}/${t.x}/${t.y}`)).size,first.tiles.length);
    for(const p of [route[0],route.at(-1)])for(const z of input.zooms)assert.ok(first.tiles.some(t=>t.z===z&&t.x===tileAt(p,z).x&&t.y===tileAt(p,z).y),`endpoint included at zoom ${z}`);
    assert.equal(first.tiles.filter(t=>t.z===10).length>0,true);assert.equal(first.tiles.filter(t=>t.z===11).length>0,true);
    assert.ok(enumerateTiles({...input,corridorKm:20}).tiles.length>=first.tiles.length);
    assert.ok(first.tiles.every(t=>t.y>=({10:114,11:229}[t.z])&&t.y<=({10:909,11:1818}[t.z])));
    const distant=tileAt({latitude:48,longitude:8},10);assert.equal(first.tiles.some(t=>t.z===10&&t.x===distant.x&&t.y===distant.y),false,"tiles outside the corridor are excluded");
});

test("antimeridian route selects wrapped PM_6_19 columns without duplicate tile identities",()=>{
    const selected=enumerateTiles({route:[{latitude:10,longitude:179.8},{latitude:10,longitude:-179.8}],corridorKm:5,zooms:[8]}).tiles;
    assert.ok(selected.some(t=>t.x===0));assert.ok(selected.some(t=>t.x===255));
    assert.equal(new Set(selected.map(t=>`${t.z}/${t.x}/${t.y}`)).size,selected.length);
});

test("estimation reuses valid MBTiles and corridor job progress, pause, resume and cancel preserve tiles",async t=>{
    let requests=0;const cache=fixture(t,{fetchImpl:async()=>{requests++;return {ok:true,status:200,headers:new Headers({"content-type":"image/jpeg","content-length":String(jpeg.length)}),arrayBuffer:async()=>jpeg.buffer.slice(jpeg.byteOffset,jpeg.byteOffset+jpeg.byteLength)};}});
    const input={route:[{latitude:43.6,longitude:3.88}],corridorKm:1,zooms:[6]};
    const prep=createOfflinePreparation({cache});
    const estimate=await prep.estimate(input);assert.equal(estimate.totalTiles,estimate.cachedTiles+estimate.missingTiles);assert.ok(estimate.estimatedTransferBytes>=0);assert.equal(estimate.estimate,true);
    const started=prep.start(input);assert.equal(started.state,"running");
    for(let i=0;i<100&&["running","paused"].includes(prep.status().state);i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(prep.status().state,"complete");assert.equal(prep.status().cachedTiles+prep.status().downloadedTiles,estimate.totalTiles);
    const reused=await prep.estimate(input);assert.equal(reused.missingTiles,0);assert.equal(reused.cachedTiles,estimate.totalTiles);
    const cancelled=prep.start({...input,corridorKm:10});prep.cancel();assert.equal(prep.status().state,"cancelled");assert.ok(cancelled.requiredTiles>=1);assert.ok(requests>0);
});

test("pause stops scheduling, resume retries only missing tiles, and cancel retains completed tiles",async()=>{
    const pending=[];let calls=0,block=false;
    const cache={inspectTiles:tiles=>({cachedTiles:0,missingTiles:tiles.length,missingByZoom:{},averageCachedBytesByZoom:{}}),
        averageTileBytesByZoom:()=>({}),usage:()=>({tileDataBytes:0,usedBytes:0,limitBytes:1e9}),
        retrieve:()=>{calls++;if(!block)return Promise.resolve({data:Buffer.alloc(32),cached:false});return new Promise(resolve=>pending.push(()=>resolve({data:Buffer.alloc(32),cached:false})));}};
    const prep=createOfflinePreparation({cache,concurrency:2});
    const input={route,corridorKm:20,zooms:[10]};block=true;const start=prep.start(input);assert.ok(start.requiredTiles>2);
    prep.pause();pending.splice(0).forEach(resolve=>resolve());await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(prep.status().state,"paused");assert.equal(calls,2);
    block=false;prep.resume();for(let i=0;i<50&&prep.status().state==="running";i++)await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(prep.status().state,"complete");assert.equal(prep.status().downloadedTiles,start.requiredTiles);
    block=true;const second=prep.start({...input,corridorKm:30});prep.pause();prep.cancel();pending.splice(0).forEach(resolve=>resolve());await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(prep.status().state,"cancelled");assert.ok(prep.status().downloadedTiles>0);assert.ok(second.requiredTiles>0);
});

test("partial network failures remain missing and retry; storage exhaustion pauses until capacity returns",async()=>{
    const routeOne=[{latitude:43.6,longitude:3.88}],input={route:routeOne,corridorKm:10,zooms:[8]};let failOnce=true;
    const cache={retrieve:async(_tile,options)=>{if(failOnce){failOnce=false;throw Object.assign(new Error("fixture network failure"),{code:"IGN_UNAVAILABLE"});}assert.equal(options.retryFailed,true);return {data:Buffer.alloc(40),cached:false};}};
    const partial=createOfflinePreparation({cache,concurrency:1});partial.start(input);
    for(let i=0;i<50&&partial.status().state==="running";i++)await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(partial.status().state,"partial");assert.ok(partial.status().failedTiles>0);assert.ok(partial.status().remainingTiles>0);
    partial.resume();for(let i=0;i<50&&partial.status().state==="running";i++)await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(partial.status().state,"complete");assert.equal(partial.status().failedTiles,0);

    let full=true;const limitedCache={retrieve:async()=>{if(full)throw Object.assign(new Error("capacity"),{code:"CACHE_LIMIT"});return {data:Buffer.alloc(40),cached:false};}};
    const limited=createOfflinePreparation({cache:limitedCache,concurrency:1});limited.start(input);
    for(let i=0;i<50&&limited.status().state==="running";i++)await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(limited.status().state,"paused");assert.equal(limited.status().cacheLimit,true);
    full=false;limited.resume();for(let i=0;i<50&&limited.status().state==="running";i++)await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(limited.status().state,"complete");
});
