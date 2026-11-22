"use strict";
const test=require("node:test");const assert=require("node:assert/strict");const fs=require("node:fs");const os=require("node:os");const path=require("node:path");
const {createServer}=require("../server.js");
const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,1,0,1,0,1,3,1,17,0,2,17,0,3,17,0,0xff,0xd9]);

test("offline route API estimates before explicit start, reports progress and rejects unsupported levels",async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"ign-offline-http-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const server=createServer({root,ignFetchImpl:async()=>({ok:true,status:200,headers:new Headers({"content-type":"image/jpeg","content-length":String(jpeg.length)}),arrayBuffer:async()=>jpeg.buffer.slice(jpeg.byteOffset,jpeg.byteOffset+jpeg.byteLength)})});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const base=`http://127.0.0.1:${server.address().port}`;
    const body={route:[{latitude:43.6,longitude:3.88}],corridorKm:1,zooms:[6]};
    try{
        const invalid=await fetch(`${base}/api/ign/offline/estimate`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...body,zooms:[20]})});assert.equal(invalid.status,422);
        const before=await fetch(`${base}/api/ign/offline/estimate`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});assert.equal(before.status,200);const estimate=await before.json();assert.ok(estimate.totalTiles>0);assert.equal(estimate.missingTiles,estimate.totalTiles);
        const start=await fetch(`${base}/api/ign/offline/start`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});assert.equal(start.status,202);
        let status;for(let i=0;i<100;i++){status=await (await fetch(`${base}/api/ign/offline/status`)).json();if(status.state==="complete")break;await new Promise(resolve=>setTimeout(resolve,10));}
        assert.equal(status.state,"complete");assert.equal(status.cachedTiles+status.downloadedTiles,estimate.totalTiles);
        const coverage=await fetch(`${base}/api/ign/offline/coverage`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});assert.equal((await coverage.json()).status,"Disponible hors connexion");
    }finally{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
});
