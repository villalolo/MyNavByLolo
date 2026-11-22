"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");const os=require("node:os");const path=require("node:path");
const {createServer}=require("../server.js");
const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,1,0,1,0,1,3,1,17,0,2,17,0,3,17,0,0xff,0xd9]);

test("localhost IGN API enforces source/coordinate allowlists and serves cache-first MBTiles",async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"ign-http-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    let remoteRequests=0,failRefresh=false;
    const server=createServer({root,ignFetchImpl:async url=>{
        remoteRequests++;assert.equal(new URL(url).origin,"https://data.geopf.fr");
        if(failRefresh)return {ok:false,status:502,headers:new Headers({"content-type":"text/plain"}),arrayBuffer:async()=>new ArrayBuffer(0)};
        return {ok:true,status:200,headers:new Headers({"content-type":"image/jpeg","content-length":String(jpeg.length)}),
            arrayBuffer:async()=>jpeg.buffer.slice(jpeg.byteOffset,jpeg.byteOffset+jpeg.byteLength)};
    }});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base=`http://127.0.0.1:${server.address().port}`;
    try {
    const bad=await fetch(`${base}/api/ign/tiles/5/0/0`);assert.equal(bad.status,422);assert.equal(remoteRequests,0);
    const proxy=await fetch(`${base}/api/ign/proxy/https://example.com`);assert.equal(proxy.status,404);
    const tileUrl=`${base}/api/ign/tiles/13/4184/2991`;
    const first=await fetch(tileUrl);assert.equal(first.status,200);assert.equal(first.headers.get("x-ign-cache"),"stored");
    assert.equal(first.headers.get("content-type"),"image/jpeg");assert.deepEqual(Buffer.from(await first.arrayBuffer()),jpeg);
    const second=await fetch(tileUrl);assert.equal(second.headers.get("x-ign-cache"),"hit");assert.equal(remoteRequests,1);await second.arrayBuffer();
    failRefresh=true;
    const refresh=await fetch(`${base}/api/ign/refresh`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({tiles:[{z:13,x:4184,y:2991}]})});
    assert.equal(refresh.status,200);assert.equal((await refresh.json()).results[0].refreshed,false);
    const retained=await fetch(tileUrl);assert.equal(retained.status,200);assert.equal(retained.headers.get("x-ign-cache"),"hit");assert.deepEqual(Buffer.from(await retained.arrayBuffer()),jpeg);
    const invalidList=await fetch(`${base}/api/ign/refresh`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({tiles:[{z:13,x:99999,y:0}]})});
    assert.equal(invalidList.status,422);
    const stats=await fetch(`${base}/api/ign/status`);assert.equal((await stats.json()).tileCount,1);
    } finally { await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}); }
});
