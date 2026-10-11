"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createAromeProvider,parsePublicRunResources,latestCompletePublicRun,latestPublicRun,validateSelectedGroupNames,publicRunTotalBytes,PUBLIC_GROUPS}=require('../js/server/arome-provider.cjs');
const {PRESSURE_LEVELS,AROME_IP1_GROUPS,forecastGroupHours,forecastGroupInterval,forecastGroupUTCLabel,defaultForecastGroup,reconcileForecastGroupSelection,forecastHoursForGroups,nearestForecastHour}=require('../js/arome.mjs');
const {downloadProgressLabel}=require('../js/arome.mjs');

const runTime='2026-10-11T03:00:00Z';
const groupNames=['00H06H','07H12H','13H18H','19H24H','25H30H','31H36H','37H42H','43H48H','49H51H'];
const updateRequest=(groups,at=runTime)=>({runTime:new Date(at).toISOString(),groups});
const groupHours=name=>{const [,from,to]=/^(\d+)H(\d+)H$/.exec(name);return Array.from({length:+to-+from+1},(_,i)=>+from+i);};
function dataset(names=groupNames,at=runTime) {
    return {organization:{slug:'meteo-france'},resources:names.map(name=>({
        title:`arome__0025__IP1__${name}__${at}.grib2`,url:`https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/pnt/${at}/arome/0025/IP1/arome__0025__IP1__${name}__${at}.grib2`,
        format:'grib2',type:'main',filetype:'remote',filesize:20,extras:{'check:available':true,'check:status':200}
    }))};
}
const validGrib=()=>Buffer.concat([Buffer.from([0x47,0x52,0x49,0x42,0,0,0,2,0,0,0,0,0,0,0,20]),Buffer.from('7777')]);
const inventoryFor=(name,stamp='2026101103')=>groupHours(name).flatMap(hour=>PRESSURE_LEVELS.flatMap(pressure=>['UGRD','VGRD'].map(field=>
    `1:0:d=${stamp}:${field}:${pressure} mb:${hour===0?'anl':`${hour} hour fcst`}:`))).join('\n');
const waitJob=async(provider,id)=>{for(let i=0;i<1000;i++){const job=provider.job(id);if(['ready','error'].includes(job.state))return job;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('job timeout');};

test('public catalogue selects the newest complete Météo-France AROME IP1 run',()=>{
    const catalog=dataset();
    catalog.resources.push({...dataset(['00H06H'],'2026-10-11T00:00:00Z').resources[0],url:'https://example.invalid/grib'});
    catalog.resources.push({...catalog.resources[0],title:catalog.resources[0].title.replace('0025','0050')});
    catalog.resources.push({...catalog.resources[0],title:catalog.resources[0].title.replace('IP1','IP2')});
    catalog.resources.push({...catalog.resources[0],format:'netcdf'});
    assert.equal(latestCompletePublicRun(catalog).runTime,new Date(runTime).toISOString());
    assert.equal(parsePublicRunResources(catalog)[0].groups.length,9);
    assert.equal(latestCompletePublicRun(dataset(groupNames.slice(0,8))),null);
    const partialNewer=dataset(groupNames.slice(0,8),'2026-10-11T06:00:00Z');
    assert.equal(latestCompletePublicRun({organization:{slug:'meteo-france'},resources:[...partialNewer.resources,...dataset().resources]}).runTime,new Date(runTime).toISOString());
});

test('all nine official groups map to their actual UTC validity intervals across midnight',()=>{
    assert.deepEqual(PUBLIC_GROUPS,groupNames);assert.deepEqual(AROME_IP1_GROUPS.map(group=>group.name),groupNames);
    for(let index=0;index<groupNames.length;index++) {
        const name=groupNames[index],group=AROME_IP1_GROUPS[index];
        assert.deepEqual(forecastGroupHours(name),Array.from({length:group.lastHour-group.firstHour+1},(_,i)=>group.firstHour+i));
        const interval=forecastGroupInterval(runTime,name);
        assert.equal(Date.parse(interval.start),Date.parse(runTime)+group.firstHour*3600000);
        assert.equal(Date.parse(interval.end),Date.parse(runTime)+group.lastHour*3600000);
    }
    assert.match(forecastGroupUTCLabel(runTime,'19H24H'),/11 OCT 2026 22:00–12 OCT 2026 03:00 UTC/);
    assert.match(forecastGroupUTCLabel(runTime,'49H51H'),/13 OCT 2026 04:00–13 OCT 2026 06:00 UTC/);
    assert.match(forecastGroupUTCLabel('2026-12-31T23:00:00Z','07H12H'),/01 JAN 2027 06:00–01 JAN 2027 11:00 UTC/);
    assert.equal(forecastGroupInterval(runTime,'unsupported'),null);
});

test('smart default selects the first group with a validity strictly after now and handles expired runs',()=>{
    const groups=groupNames.map(name=>({name}));
    const time=Date.parse(runTime);
    assert.equal(defaultForecastGroup(runTime,groups,time+3*3600000),'00H06H');
    assert.equal(defaultForecastGroup(runTime,groups,time+6*3600000),'07H12H');
    assert.equal(defaultForecastGroup(runTime,groups,time+24*3600000),'25H30H');
    assert.equal(defaultForecastGroup(runTime,groups,time+52*3600000),null);
    assert.deepEqual(reconcileForecastGroupSelection({runTime,groups,currentRunTime:null,now:time+6*3600000}),['07H12H']);
    assert.deepEqual(reconcileForecastGroupSelection({runTime:'2026-10-11T06:00:00.000Z',groups,currentRunTime:runTime,
        selected:['19H24H'],edited:false,now:time+6*3600000}),['00H06H']);
    assert.deepEqual(reconcileForecastGroupSelection({runTime:'2026-10-11T06:00:00.000Z',groups,currentRunTime:runTime,
        selected:['19H24H'],edited:true,now:time+6*3600000}),['19H24H']);
    assert.deepEqual(forecastHoursForGroups([{name:'07H12H'},{name:'19H24H'}]),[7,8,9,10,11,12,19,20,21,22,23,24]);
    assert.equal(nearestForecastHour([7,8,19,20],8),8);
    assert.equal(nearestForecastHour([7,8,19,20],9),19);
    assert.equal(nearestForecastHour([7,8,19,20],22),20);
});

test('public download options contain only actually available groups from the newest catalogue run',()=>{
    const latest=dataset(['07H12H','19H24H'],'2026-10-11T06:00:00Z');
    const older=dataset(groupNames,'2026-10-11T03:00:00Z');
    const result=latestPublicRun({organization:latest.organization,resources:[...latest.resources,...older.resources]});
    assert.equal(result.runTime,'2026-10-11T06:00:00.000Z');
    assert.deepEqual(result.groups.map(group=>group.name),['07H12H','19H24H']);
});

test('selected group validation accepts independent groups and rejects malformed selections',()=>{
    assert.deepEqual(validateSelectedGroupNames(['19H24H','07H12H']),['07H12H','19H24H']);
    for(const groups of [[],['07H12H','07H12H'],['07H12H','EVIL'],new Array(10).fill('00H06H'),'00H06H',null])
        assert.throws(()=>validateSelectedGroupNames(groups),{code:'INVALID_REQUEST'});
});

test('combined progress total is unknown until every group has a known size',()=>{
    assert.equal(publicRunTotalBytes([{bytes:20},{bytes:30}]),50);
    assert.equal(publicRunTotalBytes([{bytes:20},{bytes:null}]),null);
});

test('H+51 update streams all groups without credentials and atomically activates the complete run',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const runtime=path.join(root,'runtime','arome');await fs.mkdir(runtime,{recursive:true});
    await fs.writeFile(path.join(runtime,'active-public-run.json'),JSON.stringify({version:1,runTime:'2026-10-10T03:00:00.000Z',directory:'runtime/arome/cache/public-runs/previous',packages:[]}));
    const requests=[],runner=async(_root,args)=>{
        if(args.includes('-s')) {
            const match=/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0]);
            assert.ok(match,`unexpected inventory path ${args[0]}`);return inventoryFor(match[1]);
        }
        throw Error(`unexpected wgrib2 operation: ${args.join(' ')}`);
    };
    const provider=createAromeProvider({root,runner,fetchImpl:async(url,options)=>{
        requests.push({url:String(url),options});
        if(String(url).includes('data.gouv.fr'))return Response.json(dataset());
        const response=new Response(validGrib(),{headers:{'content-length':'20'}});
        response.arrayBuffer=()=>{throw Error('GRIB must be streamed, not buffered');};return response;
    }});
    const {jobId}=provider.update(updateRequest(groupNames));const job=await waitJob(provider,jobId);
    assert.equal(job.state,'ready',JSON.stringify(job));
    assert.equal(job.result.forecastHours.length,52);assert.equal(job.result.forecastHours[51],51);
    assert.equal(requests.length,10);assert.ok(requests.every(item=>item.options.headers?.Authorization===undefined));
    assert.ok(requests.every(item=>item.options.redirect==='error'));
    assert.deepEqual(requests.slice(1).map(item=>path.basename(new URL(item.url).pathname).match(/IP1__(\d+H\d+H)__/)?.[1]),groupNames);
    const activeFile=path.join(root,'runtime','arome','active-public-run.json');
    const active=JSON.parse(await fs.readFile(activeFile,'utf8'));
    assert.equal(active.packages.length,9);assert.equal(active.runTime,new Date(runTime).toISOString());
    const catalog=await provider.discover();assert.equal(catalog.sourceLabel,'public');assert.equal(catalog.forecastHours.length,52);
    assert.equal((await fs.readdir(path.join(root,'runtime','arome','cache','public-runs'))).length,1);
});

test('selected multi-package progress reports only selected files and totals',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-progress-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const provider=createAromeProvider({
        root,
        runner:async(_root,args)=>{const name=/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1];return inventoryFor(name);},
        fetchImpl:async url=>{
            if(String(url).includes('data.gouv.fr'))return Response.json(dataset());
            return new Response(new ReadableStream({start(controller){
                controller.enqueue(validGrib().subarray(0,10));
                setTimeout(()=>{controller.enqueue(validGrib().subarray(10));controller.close();},80);
            }}),{headers:{'content-length':'20'}});
        }
    });
    const selected=['07H12H','19H24H'];
    const {jobId}=provider.update(updateRequest(selected));let observed;
    for(let i=0;i<200;i++) {const job=provider.job(jobId);if(job.state==='downloading'&&job.fileBytes===10){observed=job;break;}await new Promise(resolve=>setTimeout(resolve,2));}
    assert.ok(observed);assert.equal(observed.fileIndex,1);assert.equal(observed.fileCount,2);assert.equal(observed.fileName,'07H12H');assert.equal(observed.fileTotalBytes,20);
    assert.equal(observed.overallBytes,10);assert.equal(observed.overallTotalBytes,40);
    assert.match(downloadProgressLabel(observed),/1\/2.*0 MB.*total 0 MB.*0 MB/);
    const final=await waitJob(provider,jobId);assert.equal(final.state,'ready');
});

test('catalogue resources with an unexpected object host are never requested',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-host-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const unsafe=dataset();for(const resource of unsafe.resources)resource.url=resource.url.replace('meteofrance-pnt.s3.rbx.io.cloud.ovh.net','attacker.invalid');
    const calls=[];const provider=createAromeProvider({root,fetchImpl:async url=>{calls.push(String(url));return Response.json(unsafe);}});
    await assert.rejects(provider.discoverRemote(),{code:'PUBLIC_RUN_INCOMPLETE'});
    assert.equal(calls.length,1);assert.ok(calls[0].includes('data.gouv.fr'));
});

test('incomplete public run is rejected without replacing the active manifest',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-incomplete-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const directory=path.join(root,'runtime','arome');await fs.mkdir(directory,{recursive:true});
    const active=path.join(directory,'active-public-run.json'),before=JSON.stringify({version:1,runTime:'2026-10-10T03:00:00Z',directory:'kept',packages:[]});
    await fs.writeFile(active,before);
    const provider=createAromeProvider({root,fetchImpl:async()=>Response.json(dataset(groupNames.slice(0,8)))});
    const {jobId}=provider.update(updateRequest(groupNames)),job=await waitJob(provider,jobId);
    assert.equal(job.state,'error');assert.equal(job.error.code,'GROUP_UNAVAILABLE');
    assert.equal(await fs.readFile(active,'utf8'),before);
});

test('failed package validation preserves the previous active manifest and removes staging files',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-invalid-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const directory=path.join(root,'runtime','arome'),kept=path.join(directory,'cache','public-runs','known-good');await fs.mkdir(kept,{recursive:true});
    await fs.writeFile(path.join(kept,'00H06H.grib2'),validGrib());
    const active=path.join(directory,'active-public-run.json'),prior={version:1,runTime:'2026-10-10T03:00:00.000Z',directory:path.relative(root,kept),packages:[{name:'00H06H',file:'00H06H.grib2',bytes:20}]},before=JSON.stringify(prior);
    await fs.writeFile(active,before);
    const provider=createAromeProvider({root,runner:async()=>'',fetchImpl:async(url)=>String(url).includes('data.gouv.fr')?Response.json(dataset()):new Response(validGrib(),{headers:{'content-length':'20'}})});
    const {jobId}=provider.update(updateRequest(['00H06H'])),job=await waitJob(provider,jobId);
    assert.equal(job.state,'error');assert.equal(job.error.code,'MALFORMED_GRIB');
    assert.equal(await fs.readFile(active,'utf8'),before);
    assert.equal((await provider.discover()).runTime,prior.runTime);
    assert.deepEqual(await fs.readdir(path.join(root,'runtime','arome','cache','public-runs')),['known-good']);
});

test('interrupted public stream removes staging data and preserves the offline fallback',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-interrupted-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,validGrib());
    let packageRequests=0;
    const before=await fs.readFile(fallback),provider=createAromeProvider({root,runner:async()=>inventoryFor('00H06H'),fetchImpl:async url=>{
        if(String(url).includes('data.gouv.fr'))return Response.json(dataset());
        packageRequests++;
        return new Response(new ReadableStream({start(controller){controller.enqueue(validGrib().subarray(0,10));controller.error(Error('connection interrupted'));}}));
    }});
    const {jobId}=provider.update(updateRequest(['00H06H'])),job=await waitJob(provider,jobId);
    assert.equal(job.state,'error');assert.equal(job.error.code,'DOWNLOAD_FAILED');
    assert.equal(packageRequests,2);
    assert.deepEqual(await fs.readFile(fallback),before);
    assert.deepEqual(await fs.readdir(path.join(root,'runtime','arome','cache','public-runs')),[]);
});

test('one checked group downloads exactly its catalogue resource and activates only its real forecast hours',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-default-h6-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const requests=[];
    const provider=createAromeProvider({root,runner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),
        fetchImpl:async url=>{requests.push(String(url));return String(url).includes('data.gouv.fr')?Response.json(dataset()):new Response(validGrib());}});
    const selection=await fs.readFile(path.join(__dirname,'..','index.html'),'utf8');
    assert.match(selection,/id="aromeLoadPeriods"/);assert.match(selection,/id="aromePeriodList"/);
    assert.doesNotMatch(selection,/<option value="(?:6|12|18|24|30|36|42|48|51)"/);
    const {jobId}=provider.update(updateRequest(['00H06H'])),job=await waitJob(provider,jobId);
    assert.equal(job.state,'ready');assert.deepEqual(job.result.forecastHours,[0,1,2,3,4,5,6]);
    assert.deepEqual(requests.slice(1).map(url=>new URL(url).pathname.match(/IP1__(\d+H\d+H)__/)?.[1]),['00H06H']);
    const manifest=JSON.parse(await fs.readFile(path.join(root,'runtime','arome','active-public-run.json'),'utf8'));
    assert.equal(manifest.packages.length,1);
    assert.deepEqual((await provider.discover()).forecastHours,[0,1,2,3,4,5,6]);
});

test('nonconsecutive selection downloads only checked groups and active forecast hours keep the gap',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-nonconsecutive-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const requests=[];
    const provider=createAromeProvider({root,runner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),
        fetchImpl:async(url,options)=>{if(String(url).includes('data.gouv.fr'))return Response.json(dataset());requests.push(String(url));assert.equal(options.headers?.Authorization,undefined);return new Response(validGrib(),{headers:{'content-length':'20'}});}});
    const selected=['07H12H','19H24H'];const {jobId}=provider.update(updateRequest(selected)),job=await waitJob(provider,jobId);
    assert.equal(job.state,'ready');assert.deepEqual(requests.map(url=>new URL(url).pathname.match(/IP1__(\d+H\d+H)__/)?.[1]),selected);
    assert.deepEqual(job.result.forecastHours,[7,8,9,10,11,12,19,20,21,22,23,24]);
    assert.deepEqual((await provider.discover()).forecastHours,job.result.forecastHours);
    assert.equal((await provider.discoverRemote()).groups.length,9);
});

test('selected cached group is copied safely without another object download and unselected cache remains',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-cache-reuse-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    let objectRequests=0;
    const provider=createAromeProvider({root,runner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),
        fetchImpl:async url=>{if(String(url).includes('data.gouv.fr'))return Response.json(dataset());objectRequests++;return new Response(validGrib(),{headers:{'content-length':'20'}});}});
    const first=await waitJob(provider,provider.update(updateRequest(['00H06H','07H12H'])).jobId);assert.equal(first.state,'ready');
    const priorDir=JSON.parse(await fs.readFile(path.join(root,'runtime','arome','active-public-run.json'),'utf8')).directory;
    const before=objectRequests;
    const second=await waitJob(provider,provider.update(updateRequest(['07H12H'])).jobId);assert.equal(second.state,'ready');
    assert.equal(objectRequests,before);
    assert.deepEqual(second.result.forecastHours,[7,8,9,10,11,12]);
    assert.equal(await fs.stat(path.join(root,priorDir,'00H06H.grib2')).then(s=>s.isFile()),true);
});

test('selection request must be nonempty, unique, known, bounded, and use a valid run timestamp',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-selection-validation-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const provider=createAromeProvider({root});
    for(const input of [{runTime,groups:[]},{runTime,groups:['00H06H','00H06H']},{runTime,groups:['BAD']},
        {runTime,groups:new Array(10).fill('00H06H')},{runTime:'bad',groups:['00H06H']},{groups:['00H06H']}])
        assert.throws(()=>provider.update(input),{code:'INVALID_REQUEST'});
});

test('a stale requested run is rejected without mixing it with the newer catalogue run',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-stale-run-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    let objectRequests=0;
    const provider=createAromeProvider({root,fetchImpl:async url=>{
        if(String(url).includes('data.gouv.fr'))return Response.json(dataset(groupNames,'2026-10-11T06:00:00Z'));
        objectRequests++;return new Response(validGrib());
    }});
    const {jobId}=provider.update(updateRequest(['07H12H'],'2026-10-11T03:00:00Z')),job=await waitJob(provider,jobId);
    assert.equal(job.state,'error');assert.equal(job.error.code,'RUN_CHANGED');assert.equal(objectRequests,0);
});

test('failed active-manifest switch preserves the prior usable dataset and removes only new staging',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-activation-fail-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const ar=path.join(root,'runtime','arome');
    const priorDirectory=path.join(ar,'cache','public-runs','known-good');await fs.mkdir(priorDirectory,{recursive:true});
    await fs.writeFile(path.join(priorDirectory,'00H06H.grib2'),validGrib());
    const activeFile=path.join(ar,'active-public-run.json');
    const prior={version:1,runTime:'2026-10-10T03:00:00.000Z',directory:path.relative(root,priorDirectory),packages:[{name:'00H06H',file:'00H06H.grib2',bytes:20}]};
    const priorText=JSON.stringify(prior);await fs.writeFile(activeFile,priorText);
    const renameImpl=async(source,destination)=>{
        if(destination===activeFile)throw Object.assign(new Error('simulated manifest activation failure'),{code:'EIO'});
        return fs.rename(source,destination);
    };
    const provider=createAromeProvider({root,renameImpl,runner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),
        fetchImpl:async url=>String(url).includes('data.gouv.fr')?Response.json(dataset()):new Response(validGrib(),{headers:{'content-length':'20'}})});
    const {jobId}=provider.update(updateRequest(['00H06H'])),job=await waitJob(provider,jobId);
    assert.equal(job.state,'error');assert.equal(await fs.readFile(activeFile,'utf8'),priorText);
    assert.equal((await provider.discover()).runTime,prior.runTime);
    const runs=await fs.readdir(path.join(ar,'cache','public-runs'));assert.deepEqual(runs,['known-good']);
});

test('opening the local AROME catalogue does not fetch or start a public download',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-open-local-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,validGrib());
    let networkCalls=0;
    const provider=createAromeProvider({root,fetchImpl:async()=>{networkCalls++;throw Error('unexpected fetch');},runner:async()=>inventoryFor('00H06H')});
    const info=await provider.discover();assert.deepEqual(info.forecastHours,[0,1,2,3,4,5,6]);assert.equal(networkCalls,0);
    const view=await fs.readFile(path.join(__dirname,'..','js','arome-view.mjs'),'utf8');
    const activePath=view.slice(view.indexOf('async function setActive'),view.indexOf("for(const id of ['aromeTime'"));
    assert.doesNotMatch(activePath,/loadDownloadOptions|download-options/);
    assert.match(view,/el\('aromeLoadPeriods'\)\.addEventListener\('click',loadDownloadOptions\)/);
    assert.match(view,/checkbox\.type='checkbox';checkbox\.value=group\.name/);
    assert.match(view,/filter\(input=>input\.checked\)\.map\(input=>input\.value\)/);
});

test('single-file progress uses a marked 600 MB estimate only when no size is available',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-estimate-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const catalog=dataset(['00H06H']);delete catalog.resources[0].filesize;catalog.resources[0].extras={};let observed;
    const provider=createAromeProvider({root,runner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),
        fetchImpl:async url=>String(url).includes('data.gouv.fr')?Response.json(catalog):new Response(new ReadableStream({start(controller){controller.enqueue(validGrib());setTimeout(()=>controller.close(),40);}}))});
    const {jobId}=provider.update(updateRequest(['00H06H']));
    for(let i=0;i<100;i++){const job=provider.job(jobId);if(job.state==='downloading'){observed=job;break;}await new Promise(resolve=>setTimeout(resolve,2));}
    assert.ok(observed);assert.equal(observed.fileTotalBytes,600_000_000);assert.equal(observed.fileTotalEstimated,true);
    assert.match(downloadProgressLabel(observed),/1\/1.*~600 MB/);
    assert.equal((await waitJob(provider,jobId)).state,'ready');
});

test('HTTP download-options endpoint exposes sanitized available groups and update accepts exact nonconsecutive selection',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-public-options-http-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const {createServer}=require('../server.js');const fetched=[];
    const server=createServer({root,aromeRunner:async(_root,args)=>inventoryFor(/([0-9]{2,3}H[0-9]{2,3}H)\.grib2/.exec(args[0])?.[1]),aromeFetchImpl:async(url,options)=>{
        fetched.push({url:String(url),options});
        if(String(url).includes('data.gouv.fr'))return Response.json(dataset());
        const name=new URL(url).pathname.match(/IP1__(\d+H\d+H)__/)?.[1];return new Response(validGrib(),{headers:{'content-length':'20'}});
    }});
    const provider=server;
    await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${provider.address().port}`;
    t.after(async()=>{await new Promise(resolve=>{provider.close(resolve);provider.closeAllConnections();});});
    const optionsResponse=await fetch(origin+'/api/arome/download-options?refresh=1');assert.equal(optionsResponse.status,200);
    const options=await optionsResponse.json();assert.equal(options.runTime,new Date(runTime).toISOString());assert.equal(options.groups.length,9);
    assert.equal(JSON.stringify(options).includes('meteofrance-pnt'),false);assert.equal(options.groups[0].name,'00H06H');
    const update=await fetch(origin+'/api/arome/update',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(updateRequest(['07H12H','19H24H']))});
    assert.equal(update.status,202);const {jobId}=await update.json();let job;
    for(let i=0;i<200;i++){job=await(await fetch(`${origin}/api/arome/jobs/${jobId}`)).json();if(['ready','error'].includes(job.state))break;await new Promise(resolve=>setTimeout(resolve,5));}
    assert.equal(job.state,'ready');assert.deepEqual(job.result.forecastHours,[7,8,9,10,11,12,19,20,21,22,23,24]);
    assert.deepEqual(fetched.filter(item=>item.url.includes(PUBLIC_GROUPS[1])||item.url.includes(PUBLIC_GROUPS[3])).map(item=>item.url.includes('data.gouv.fr')?'catalog':new URL(item.url).pathname.match(/IP1__(\d+H\d+H)__/)?.[1]).filter(Boolean),['07H12H','19H24H']);
    assert.ok(fetched.every(item=>item.options.headers?.Authorization===undefined));
});
