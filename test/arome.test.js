const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PRESSURE_LEVELS, validatePressure, windFromUV, routeBounds, geographicToMap, barbParts, windColor } = require('../js/arome.mjs');
const { buildLocalGeoTransform, pdfToGeographic } = require('../js/geography.mjs');
const { createAromeProvider, parseRuns, parseBlocks, selectBlock, blockHours, cacheKey, validateGrib, decodeCsv, safeError } = require('../js/server/arome-provider.cjs');
const base='https://public-api.meteofrance.fr/previnum/DPPaquetAROME/models/AROME/grids/0.025/packages/IP1';
const run='2026-10-08T12:00:00Z';
const links=(...items)=>({links:items.map(href=>({href}))});
const blocks=links(...['00H06H','07H12H','49H51H'].map(time=>`${base}/productARO?referencetime=${run}&time=${time}&format=grib2`));
const route=[{lat:43.3,lon:3.3},{lat:43.6,lon:4}];
const request={runTime:run,forecastHour:3,pressureHpa:850,route};
const grib=()=>{const b=Buffer.alloc(20);b.write('GRIB');b[7]=2;b.writeBigUInt64BE(20n,8);b.write('7777',16);return b;};
test('exact 24 native pressure levels reject intermediates and coercion',()=>{
    assert.equal(PRESSURE_LEVELS.length,24);for(const p of PRESSURE_LEVELS)assert.equal(validatePressure(p),p);
    for(const p of [975,1013,0,'850',null])assert.throws(()=>validatePressure(p));
});
test('UV conversion uses knots and meteorological FROM including calm',()=>{
    for(const [u,v,d] of [[0,-1,0],[-1,0,90],[0,1,180],[1,0,270],[1,1,225],[-1,-1,45]]){
        const value=windFromUV(u,v);assert.equal(value.directionDeg,d);assert.ok(Math.abs(value.speedKt-Math.hypot(u,v)*3600/1852)<1e-12);
    }
    assert.equal(windFromUV(3,4).speedKt,5*3600/1852);assert.deepEqual(windFromUV(0,0),{speedKt:0,directionDeg:0});
});
test('catalog parses official links, picks latest, ignores other origins/models and duplicates',()=>{
    assert.deepEqual(parseRuns(links(`${base}?referencetime=2026-10-07T12:00:00Z`,`${base}?referencetime=${run}`,`${base}?referencetime=${run}`,
        `https://evil.invalid/?referencetime=2099-01-01T00:00:00Z`,`${base.replace('IP1','SP1')}?referencetime=${run}`)),[new Date(run).toISOString(),'2026-10-07T12:00:00.000Z']);
    assert.deepEqual(parseRuns({}),[]);assert.deepEqual(parseBlocks(blocks,run).map(b=>b.name),['00H06H','07H12H','49H51H']);
    assert.deepEqual(parseBlocks(blocks,'2020-01-01T00:00:00Z'),[]);
});
test('block selection follows discovered availability and boundaries without assuming H+51',()=>{
    const parsed=parseBlocks(blocks,run);
    for(const h of [0,3,6])assert.equal(selectBlock(parsed,h).name,'00H06H');
    for(const h of [7,8,12])assert.equal(selectBlock(parsed,h).name,'07H12H');
    for(const h of [49,50,51])assert.equal(selectBlock(parsed,h).name,'49H51H');
    for(const h of [-1,13,48,52,3.5,'3'])assert.throws(()=>selectBlock(parsed,h),{code:'PACKAGE_UNAVAILABLE'});
    for(const name of ['../00H06H','06H00H','00H999H','H+3'])assert.deepEqual(blockHours(name),[]);
});
test('cache names canonicalize UTC and vary only by run/block',()=>{
    assert.equal(cacheKey(run,'00H06H'),cacheKey('2026-10-08T14:00:00+02:00','00H06H'));
    assert.notEqual(cacheKey(run,'00H06H'),cacheKey(run,'07H12H'));
    assert.match(cacheKey(run,'00H06H'),/^AROME_0\.025_IP1_[\w]+_00H06H\.grib2$/);
    assert.throws(()=>cacheKey('bad','00H06H'));assert.throws(()=>cacheKey(run,'../../x'));
});
test('route bounds expand immutably, handle singleton and reject incomplete geography',()=>{
    const before=JSON.stringify(route),b=routeBounds(route);assert.equal(JSON.stringify(route),before);
    assert.ok(b.west<3.3&&b.east>4&&b.south<43.3&&b.north>43.6);
    assert.deepEqual(routeBounds([{lat:43,lon:3}]),{west:2.75,east:3.25,south:42.8,north:43.2});
    for(const value of [[],[null],[{}],[{lat:null,lon:3}],[{lat:43,lon:NaN}],[{lat:43,lon:-179},{lat:44,lon:179}]])assert.throws(()=>routeBounds(value));
});
test('display inverse agrees with existing affine transform including skew without changing its model',()=>{
    const transform=buildLocalGeoTransform([{x:600,y:1200,latitude:43.5,longitude:3.5},
        {x:590,y:600,latitude:44,longitude:3.5},{x:1500,y:590,latitude:44,longitude:4.5},{x:1510,y:1190,latitude:43.5,longitude:4.5}]);
    for(const [x,y] of [[800,900],[1300,600],[1700,1200]]){
        const p=pdfToGeographic(transform,x,y),back=geographicToMap(transform,p.latitude,p.longitude);
        assert.ok(Math.abs(back.x-x)<1e-6&&Math.abs(back.y-y)<1e-6);
    }
});
test('barb encoding and continuous bounded secondary colors',()=>{
    for(const [speed,parts] of [[0,[0,0,0]],[5,[0,0,1]],[10,[0,1,0]],[18,[0,2,0]],[50,[1,0,0]],[65,[1,1,1]],[100,[2,0,0]]])
        assert.deepEqual(Object.values(barbParts(speed)),parts);
    assert.equal(windColor(0),'rgb(105,191,244)');assert.equal(windColor(60),windColor(200));
});
test('sanitized unexpected errors never expose secrets',()=>{
    assert.ok(!JSON.stringify(safeError(new Error('Bearer SECRET'))).includes('SECRET'));
});
test('GRIB validates all framing and rejects truncated/cache corruption',async t=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arome-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    const file=path.join(dir,'sample.grib2');await fs.writeFile(file,Buffer.concat([grib(),grib()]));assert.equal((await validateGrib(file)).count,2);
    await fs.writeFile(file,Buffer.concat([grib(),grib().subarray(0,19)]));await assert.rejects(validateGrib(file),{code:'CACHE_CORRUPT'});
    await fs.writeFile(file,'not a GRIB file');await assert.rejects(validateGrib(file),{code:'CACHE_CORRUPT'});
});
test('CSV matches paired UV, wraps longitude, filters outside crop and verifies time/level',async t=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arome-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    const file=path.join(dir,'wind.csv'),line=(f,lon,v)=>`"2026-10-08 12:00:00","2026-10-08 15:00:00","${f}","850 mb",${lon},43.5,${v}`;
    await fs.writeFile(file,[line('UGRD',359,3),line('VGRD',359,4),line('UGRD',5,999)].join('\n'));
    const result=await decodeCsv(file,{...request,bounds:{west:-2,east:0,south:43,north:44}});
    assert.equal(result.points.length,1);assert.equal(result.points[0].lon,-1);assert.equal(result.points[0].speedKt,windFromUV(3,4).speedKt);
    await assert.rejects(decodeCsv(file,{...request,pressureHpa:900,bounds:routeBounds(route)}),{code:'MALFORMED_GRIB'});
});
test('local fallback derives hours and levels from inventory and loads without token or network',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-local-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,grib());
    const inventory=Array.from({length:7},(_,h)=>[850,900].flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=2026100812:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const p=createAromeProvider({root,authenticator:{beginOperation:()=>({getToken:async()=>{throw Object.assign(new Error('Local credentials are unavailable.'),{code:'MANUAL_AUTH_REQUIRED',status:503});}})},fetchImpl:async()=>{throw Error('network should not be used');},runner:async(_r,args)=>{
        if(args.includes('-s'))return inventory;
        if(args.includes('-match')){await fs.writeFile(args.at(-1),Buffer.concat([grib(),grib()]));return '1:0:UGRD:\n2:20:VGRD:';}
        if(args.includes('-grid'))return 'lat-lon grid: winds(N/S)';
        if(args.includes('-csv')){await fs.writeFile(args[2],['UGRD','VGRD'].map(f=>`"2026-10-08 12:00:00","2026-10-08 15:00:00","${f}","850 mb",3.5,43.5,${f==='UGRD'?3:4}`).join('\n'));return '';}
        throw Error('Unexpected command');
    }});
    const info=await p.discover();assert.equal(info.runTime,new Date(run).toISOString());assert.deepEqual(info.forecastHours,[0,1,2,3,4,5,6]);assert.deepEqual(info.pressureLevels,[850,900]);
    const job=p.start({...request,route:[{lat:43.5,lon:3.5}],sourceId:info.sourceId});
    for(let i=0;i<100&&p.job(job.jobId).state!=='ready';i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(p.job(job.jobId).state,'ready');assert.equal(p.job(job.jobId).result.points.length,1);
});
test('newest valid cached IP1 source takes priority over the development fallback',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-cache-priority-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const baseDir=path.join(root,'runtime','arome'),fallback=path.join(baseDir,'arome-ip1-00H06H.grib2'),cacheDir=path.join(baseDir,'cache');
    await fs.mkdir(cacheDir,{recursive:true});await fs.writeFile(fallback,grib());
    const cached=path.join(cacheDir,cacheKey('2026-10-07T12:00:00Z','00H06H'));await fs.writeFile(cached,grib());
    await fs.writeFile(cached+'.json',JSON.stringify({bytes:20,runTime:'2026-10-07T12:00:00Z',block:'00H06H'}));
    const invFor=stamp=>Array.from({length:7},(_,h)=>[850].flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=${stamp}:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const p=createAromeProvider({root,runner:async(_r,args)=>invFor(args[0]===cached?'2026100712':'2026100812')});
    const info=await p.discover();assert.equal(info.sourceLabel,'cache');assert.equal(info.runTime,'2026-10-07T12:00:00.000Z');
});
test('local wind jobs coalesce identical requests and serialize different fields without network access',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-job-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,grib());
    const stages=[],sourceInventory=Array.from({length:13},(_,h)=>PRESSURE_LEVELS.flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=2026100812:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const fields=new Map();
    const p=createAromeProvider({root,fetchImpl:async()=>{throw Error('local wind extraction must not use the network');},runner:async(_root,args)=>{
        if(args.includes('-s'))return sourceInventory;
        if(args.includes('-match')) {
            const m=/:([0-9]+) mb:(anl|([0-9]+) hour fcst):/.exec(args[2]),target=args.at(-1);
            fields.set(target,{pressure:+m[1],hour:m[2]==='anl'?0:+m[3]});await fs.writeFile(target,Buffer.concat([grib(),grib()]));
            return '1:0:UGRD:\n2:20:VGRD:';
        }
        if(args.includes('-grid'))return 'lat-lon grid: winds(N/S)';
        if(args.includes('-csv')) {
            const f=fields.get(args[0]),valid=new Date(Date.parse(run)+f.hour*3600000).toISOString().slice(0,19).replace('T',' ');
            await fs.writeFile(args[2],['UGRD','VGRD'].map(field=>`"2026-10-08 12:00:00","${valid}","${field}","${f.pressure} mb",3.75,43.25,${f.hour+1}`).join('\n'));
            return '';
        }
        throw Error('Unexpected command');
    }});
    const info=await p.discover(),localRequest={...request,sourceId:info.sourceId};
    const first=p.start(localRequest);assert.deepEqual(p.start(localRequest),first);
    const second=p.start({...localRequest,forecastHour:4,pressureHpa:900}),third=p.start({...localRequest,forecastHour:8});
    for(const {jobId} of [first,second,third]){
        for(let i=0;i<300&&!['ready','error'].includes(p.job(jobId).state);i++){
            stages.push(p.job(jobId).state);await new Promise(r=>setTimeout(r,5));
        }
        assert.equal(p.job(jobId).state,'ready',JSON.stringify(p.job(jobId)));
        assert.ok(!JSON.stringify(p.job(jobId)).includes('SECRET'));assert.equal(p.job(jobId).result.points.length,1);
    }
    assert.equal(p.job(second.jobId).result.pressureHpa,900);assert.equal(p.job(third.jobId).result.forecastHour,8);
    assert.ok(stages.includes('processing'));
    assert.deepEqual(p.start(localRequest),first);assert.throws(()=>p.job('missing'),{code:'JOB_MISSING'});
});
test('failed explicit update keeps the validated local fallback available',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-update-fallback-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,grib());
    const inventory=Array.from({length:7},(_,h)=>[850].flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=2026100812:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const p=createAromeProvider({root,fetchImpl:async()=>new Response('',{status:404}),runner:async(_r,args)=>args.includes('-s')?inventory:''});
    const before=await fs.readFile(fallback);const local=await p.discover();const {jobId}=p.update({runTime:run,groups:['00H06H']});
    for(let i=0;i<100&&p.job(jobId).state!=='error';i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(p.job(jobId).state,'error');assert.deepEqual(await fs.readFile(fallback),before);
    assert.equal((await p.discover()).sourceId,local.sourceId);
});
test('HTTP API reports unavailable public source, denies runtime/source files and retains same-origin access checks',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-http-test-'));
    const {createServer}=require('../server.js'),server=createServer({root,aromeFetchImpl:async()=>new Response('',{status:404})});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
    t.after(async()=>{await new Promise(r=>{server.close(r);server.closeAllConnections();});await fs.rm(root,{recursive:true,force:true});});
    const response=await fetch(origin+'/api/arome/catalog');assert.equal(response.status,503);assert.equal((await response.json()).error.code,'LOCAL_GRIB_MISSING');
    const options=await fetch(origin+'/api/arome/download-options');assert.equal(options.status,404);
    const update=await fetch(origin+'/api/arome/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({runTime:run,groups:['00H06H']})});assert.equal(update.status,202);
    const {jobId}=await update.json();let job;
    for(let i=0;i<100;i++){job=await(await fetch(origin+'/api/arome/jobs/'+jobId)).json();if(job.state==='error')break;await new Promise(r=>setTimeout(r,5));}
    assert.equal(job.state,'error');assert.equal(job.error.code,'PUBLIC_RESOURCE_MISSING');
    assert.equal((await fetch(origin+'/api/arome/catalog',{headers:{Origin:'https://other.invalid'}})).status,403);
    for(const url of ['/runtime/arome/cache/example.grib2','/runtime/meteo-france/credentials.json','/runtime/meteo-france/chromium-profile/Default/Network/Cookies','/runtime/wgrib2/wgrib2.exe','/js/server/arome-provider.cjs'])assert.equal((await fetch(origin+url)).status,404);
});
