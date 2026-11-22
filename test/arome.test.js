const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PRESSURE_LEVELS, validatePressure, windFromUV, WIND_BARB_SPACING_PX, screenSamplingGrid, samplingRequestIsCurrent,
    createWindGrid, sampleWindGrid, mergeWindCoverage, routeBounds, geographicToMap, barbParts, windColor } = require('../js/arome.mjs');
const { buildLocalGeoTransform, pdfToGeographic } = require('../js/geography.mjs');
const { createAromeProvider, parseRuns, parseBlocks, selectBlock, blockHours, cacheKey, validateGrib, decodeCsv, safeError } = require('../js/server/arome-provider.cjs');
const { installAromeView } = require('../js/arome-view.mjs');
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
test('screen-space barb sampling keeps 52 CSS-pixel spacing from 50% through higher zoom',()=>{
    const viewports=[];
    for(const zoom of [.5,1,2,4]) {
        const grid=screenSamplingGrid({scrollLeft:104*zoom,scrollTop:104*zoom,clientWidth:728,clientHeight:624,
            mapWidth:2863*zoom,mapHeight:1871*zoom,zoom});
        viewports.push(grid);
        assert.equal(grid.length,15*13);
        assert.equal(new Set(grid.map(point=>`${point.screenX},${point.screenY}`)).size,grid.length);
        assert.ok(grid.every(p=>p.mapX*zoom===p.screenX+104*zoom&&p.mapY*zoom===p.screenY+104*zoom));
        for(const row of [...new Set(grid.map(p=>p.screenY))]) {
            const xs=grid.filter(p=>p.screenY===row).map(p=>p.screenX);
            for(let i=1;i<xs.length;i++)assert.equal(xs[i]-xs[i-1],WIND_BARB_SPACING_PX);
        }
    }
    assert.deepEqual(viewports.map(grid=>grid.length),[195,195,195,195]);
});
test('screen-space sample count scales with CSS viewport area and is independent of device pixel ratio',()=>{
    const sample=clientWidth=>screenSamplingGrid({scrollLeft:0,scrollTop:0,clientWidth,clientHeight:520,
        mapWidth:4000,mapHeight:3000,zoom:1});
    const small=sample(520),wide=sample(1040);
    assert.ok(Math.abs(wide.length/small.length-2)<.15);
    assert.doesNotMatch(screenSamplingGrid.toString(),/devicePixelRatio/);
    assert.equal(WIND_BARB_SPACING_PX,52);
});
test('viewport sample coordinates honor PDF scale, pan offsets, and all visible corners',()=>{
    const transform=buildLocalGeoTransform([{x:600,y:1200,latitude:43.5,longitude:3.5},
        {x:590,y:600,latitude:44,longitude:3.5},{x:1500,y:590,latitude:44,longitude:4.5},{x:1510,y:1190,latitude:43.5,longitude:4.5}]);
    for(const zoom of [.5,1,2,4]) {
        const scrollLeft=208*zoom,scrollTop=104*zoom,clientWidth=416,clientHeight=312;
        const corners=[[0,0],[clientWidth,0],[0,clientHeight],[clientWidth,clientHeight]];
        const cornerGeo=corners.map(([x,y])=>pdfToGeographic(transform,(scrollLeft+x)/zoom,(scrollTop+y)/zoom));
        assert.ok(cornerGeo.every(point=>point&&Number.isFinite(point.latitude)&&Number.isFinite(point.longitude)));
        const grid=screenSamplingGrid({scrollLeft,scrollTop,clientWidth,clientHeight,mapWidth:2863*zoom,mapHeight:1871*zoom,zoom});
        const sample=grid.find(point=>point.screenX>0&&point.screenY>0);
        assert.ok(sample);
        const expected=pdfToGeographic(transform,sample.mapX,sample.mapY);
        assert.ok(expected);
        const back=geographicToMap(transform,expected.latitude,expected.longitude);
        assert.ok(Math.abs(back.x-sample.mapX)<1e-6&&Math.abs(back.y-sample.mapY)<1e-6);
    }
});
test('screen sampler clips to map edges and wind interpolation never extrapolates or crosses missing grid cells',()=>{
    const points=[];
    for(const lat of [43.5,43.525])for(const lon of [3.5,3.525])points.push({lat,lon,uMs:lat===43.5?2:4,vMs:lon===3.5?6:8});
    const grid=createWindGrid(points),middle=sampleWindGrid(grid,43.5125,3.5125);
    assert.ok(Math.abs(middle.uMs-3)<1e-9);assert.ok(Math.abs(middle.vMs-7)<1e-9);
    assert.equal(sampleWindGrid(grid,43.6,3.5125),null);
    assert.equal(sampleWindGrid(grid,43.5125,3.6),null);
    const missing=createWindGrid(points.slice(0,3));
    assert.equal(sampleWindGrid(missing,43.5125,3.5125),null);
    const screen=screenSamplingGrid({scrollLeft:0,scrollTop:0,clientWidth:500,clientHeight:500,
        mapWidth:104,mapHeight:104,zoom:1});
    assert.ok(screen.every(point=>point.mapX>=0&&point.mapX<=104&&point.mapY>=0&&point.mapY<=104));
});
test('viewport and selection revisions reject outdated async samples while same-selection coverage merges without duplicate nodes',()=>{
    const current={selectionRevision:4,viewportRevision:9};
    assert.equal(samplingRequestIsCurrent(current,current),true);
    assert.equal(samplingRequestIsCurrent({selectionRevision:3,viewportRevision:9},current),false);
    assert.equal(samplingRequestIsCurrent({selectionRevision:4,viewportRevision:8},current),false);
    const previous={sourceId:'local',runTime:run,forecastHour:3,pressureHpa:850,bounds:{west:3,east:4,south:43,north:44},
        points:[{lat:43.5,lon:3.5,uMs:1,vMs:2}]};
    const next={...previous,bounds:{west:3.5,east:4.5,south:43.25,north:44.25},
        points:[previous.points[0],{lat:43.5,lon:4,uMs:2,vMs:3}]};
    const merged=mergeWindCoverage(previous,next);
    assert.equal(merged.points.length,2);assert.deepEqual(merged.bounds,{west:3,east:4.5,south:43,north:44.25});
    assert.deepEqual(merged.coverageBounds,[previous.bounds,next.bounds]);
    assert.equal(mergeWindCoverage(previous,{...next,forecastHour:4}).points.length,2);
});
test('AROME viewport redraws on scroll, zoom, forecast and level changes while route/barb styling stays intact',async()=>{
    const view=await fs.readFile(path.join(__dirname,'..','js','arome-view.mjs'),'utf8');
    const css=await fs.readFile(path.join(__dirname,'..','css','arome.css'),'utf8');
    assert.match(view,/viewport\.addEventListener\('scroll',\(\)=>\{recordScrollChange\(\);\s*if\(viewport\.scrollLeft!==renderedScrollLeft\|\|viewport\.scrollTop!==renderedScrollTop\)scheduleRender\(\);\s*scheduleCoverageCheck\(\);\}/);
    assert.match(view,/renderBaseMap\(\{documentId:context\.documentId/);
    assert.match(view,/function scheduleRender\(\)/);
    assert.match(view,/geographicToMap\(context\.transform,point\.lat,point\.lon\)/);
    assert.match(view,/new ResizeObserver\(\(\)=>\{viewportRevision\+\+;render\(\);if\(data\)scheduleCoverageCheck\(\);\}\)\.observe\(viewport\)/);
    assert.match(view,/for\(const id of \['aromeTime','aromePressure'\]\)el\(id\)\.addEventListener\('input',schedule\)/);
    assert.match(view,/const coverage=visibleCoverage\(\)\?\.route\|\|null/);
    assert.match(view,/await api\('\/api\/arome\/cleanup',\{method:'POST'\}\)/);
    assert.match(view,/await loadCatalog\(true\);if\(!active\)return/);
    assert.match(view,/function scheduleForecastExpiry\(\)/);
    assert.match(view,/3600000-\(Date\.now\(\)%3600000\)\+10/);
    assert.match(view,/await load\(false,visibleCoverage\(\)\?\.route\|\|null\)/);
    assert.match(view,/samplingRequestIsCurrent\(requestRevision/);
    assert.match(view,/async function load\(force=false,coverageRoute=null,requestViewportRevision=viewportRevision\)/);
    assert.match(view,/timer=setTimeout\(\(\)=>load\(false,coverage,revision\),250\)/);
    assert.match(view,/Array\.isArray\(loaded\?\.coverageBounds\)\?loaded\.coverageBounds:\[loaded\]/);
    assert.match(view,/regions\.some\(region=>region&&region\.west<=needed\.west/);
    assert.match(view,/overlay\.replaceChildren\(\)/);
    assert.match(view,/routeOverlay\.replaceChildren\(\)/);
    assert.match(view,/class:'aromeRouteHighlight'/);
    assert.match(view,/stroke:color,'stroke-width':1\.8,'stroke-linecap':'round'/);
    assert.match(view,/svgNode\('circle',\{r:19,fill:'transparent'/);
    assert.match(css,/#aromeBarbs \{ overflow:hidden; pointer-events:none; \}/);
    assert.match(css,/#aromeRoute path \{ fill:none; stroke:rgba\(118,83,32,\.78\); stroke-width:4;/);
});
test('installed AROME view draws SVG barbs from a valid viewport sample',async()=>{
    class Element {
        constructor(id='') { this.id=id;this.children=[];this.listeners={};this.attributes={};this.dataset={};this.style={};this.textContent='';this.value='';this.disabled=false;this.hidden=false; }
        addEventListener(type,handler) { (this.listeners[type] ||= []).push(handler); }
        dispatch(type,event={}) { for(const handler of this.listeners[type]||[])handler({preventDefault(){},stopPropagation(){},...event}); }
        setAttribute(name,value) { this.attributes[name]=String(value); }
        append(...nodes) { this.children.push(...nodes); }
        replaceChildren(...nodes) { this.children=[...nodes]; }
        remove() { this.removed=true; }
        getContext() { return {}; }
        querySelectorAll() { return []; }
        getBoundingClientRect() { return {left:0,top:0,width:this.clientWidth||0,height:this.clientHeight||0}; }
        setPointerCapture() {}
        hasPointerCapture() { return false; }
        releasePointerCapture() {}
    }
    const ids=['aromeMapViewport','aromeMap','aromeBarbs','aromeRoute','aromeStatus','aromeMapStatus','aromeSatelliteMap','aromeSatelliteSurface','aromeSatelliteOverlays','aromePressure','aromeTime',
        'aromePressureLabel','aromeTimeLabel','aromeDataAge','aromeInspection','aromeRun','aromeMapCaption','aromeTiles','aromeMapSelect',
        'aromeProfileSelect','aromeProfileStatus',
        'aromeRefresh','aromeSelectionSummary','aromePeriodList','aromeLoadPeriods','aromeDownloadOptions','aromeDownloadOptionsStatus',
        'aromeDownloadModel','aromeZoomIn','aromeZoomOut','aromeCenter'];
    const elements=new Map(ids.map(id=>[id,new Element(id)])), old={document:global.document,window:global.window,ResizeObserver:global.ResizeObserver,fetch:global.fetch,localStorage:global.localStorage,
        requestAnimationFrame:global.requestAnimationFrame,cancelAnimationFrame:global.cancelAnimationFrame};
    const viewport=elements.get('aromeMapViewport');viewport.clientWidth=120;viewport.clientHeight=120;
    const satelliteSurface=elements.get('aromeSatelliteSurface');satelliteSurface.clientWidth=120;satelliteSurface.clientHeight=120;satelliteSurface.classList={add(){},remove(){}};
    const mapSelect=elements.get('aromeMapSelect');
    Object.defineProperty(mapSelect,'value',{configurable:true,get(){return this.children.some(option=>option.value===this._selectedValue)?this._selectedValue:'';},
        set(value){this._selectedValue=this.children.some(option=>option.value===String(value))?String(value):'';}});
    const pdfOption=new Element('option');pdfOption.value='/maps/marseille-2026.pdf';
    const satelliteOption=new Element('option');satelliteOption.value='ign-satellite';mapSelect.append(pdfOption,satelliteOption);mapSelect.value=pdfOption.value;
    global.document={getElementById:id=>elements.get(id)||null,createElement:tag=>new Element(tag),createElementNS:(_ns)=>new Element()};
    global.window={addEventListener(){}};global.ResizeObserver=class { observe(){} disconnect(){} };
    global.requestAnimationFrame=callback=>setTimeout(callback,0);global.cancelAnimationFrame=id=>clearTimeout(id);
    const stored=new Map();global.localStorage={getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,String(value)),removeItem:key=>stored.delete(key)};
    const transform=buildLocalGeoTransform([{x:100,y:1800,latitude:43.5,longitude:3.5},{x:100,y:100,latitude:44,longitude:3.5},
        {x:2700,y:100,latitude:44,longitude:4.5},{x:2700,y:1800,latitude:43.5,longitude:4.5}]);
    const point=(lat,lon)=>geographicToMap(transform,lat,lon);
    const route=[{lat:43.7,lon:3.85,...point(43.7,3.85)},{lat:43.82,lon:4.05,...point(43.82,4.05)}];
    const requests=[],paths=[],routeFilterState={masters:{images:true,vectors:true,text:true,other:true}};
    const profileStates={
        'carte-SIA.json':{masters:{images:true,vectors:true,text:true,other:true},subgroups:{'vector-neutral':true},fills:{'#FFFFFF':true},strokes:{'#FFFFFF':true},text:{'#FFFFFF':true}},
        'carte-sans-aero.json':{masters:{images:true,vectors:true,text:true,other:false},subgroups:{'vector-neutral':true},fills:{'#FFFFFF':true},strokes:{'#FFFFFF':true},text:{'#FFFFFF':true}}
    };
    const profiles=[{filename:'carte-SIA.json',name:'carte SIA'},{filename:'carte-sans-aero.json',name:'carte sans aero'}];
    global.fetch=async(url,options={})=>{
        paths.push(url);
        if(url==='/api/maps')return {ok:true,json:async()=>({maps:[{id:'/maps/marseille-2026.pdf',name:'marseille-2026',page:3,calibrated:true}]})};
        if(url==='/api/pdf-filter-profiles')return {ok:true,json:async()=>({profiles})};
        if(url.startsWith('/api/pdf-filter-profiles/')) {
            const filename=decodeURIComponent(url.slice('/api/pdf-filter-profiles/'.length));
            if(filename==='malformed.json')return {ok:true,json:async()=>({format:'unexpected',version:1,name:'malformed',filterState:{}})};
            return profileStates[filename]?{ok:true,json:async()=>({format:'mynavai-pdf-filter-profile',version:1,name:profiles.find(p=>p.filename===filename).name,filterState:profileStates[filename]})}:
                {ok:false,json:async()=>({error:'Profile not found'})};
        }
        if(url==='/api/arome/cleanup')return {ok:true,json:async()=>({removed:0,busy:0})};
        if(url.startsWith('/api/arome/catalog'))return {ok:true,json:async()=>({sourceId:'fixture',sourceLabel:'locale',runTime:run,forecastHours:[3,4],pressureLevels:[850,900]})};
        if(url==='/api/arome/wind') {
            requests.push(JSON.parse(options.body));
            return {ok:true,json:async()=>({jobId:'fixture-job'})};
        }
        if(url==='/api/arome/jobs/fixture-job') {
            const body=requests.at(-1),bounds=routeBounds(body.route),points=[];
            const startLat=Math.floor(bounds.south/.025)*.025,startLon=Math.floor(bounds.west/.025)*.025;
            for(let lat=startLat;lat<=bounds.north+1e-8;lat+=.025)for(let lon=startLon;lon<=bounds.east+1e-8;lon+=.025)
                if(lat>=bounds.south-1e-8)points.push({lat:Number(lat.toFixed(6)),lon:Number(lon.toFixed(6)),uMs:8,vMs:-5});
            return {ok:true,json:async()=>({state:'ready',result:{runTime:run,validTime:new Date(Date.parse(run)+body.forecastHour*3600000).toISOString(),
                forecastHour:body.forecastHour,pressureHpa:body.pressureHpa,bounds,points}})};
        }
        throw new Error(`Unexpected request ${url}`);
    };
    const page={pageNumber:3,getViewport:({scale})=>({width:2863*scale,height:1871*scale}),render:()=>({promise:Promise.resolve(),cancel(){}})};
    const mapViews=[],contexts=[];
    const makeMapContext=(mapId,filterState)=>{contexts.push(filterState);return {mapId,documentId:mapId,page,transform,
        operationsFilter:filterState?filterState:null,filterKey:filterState?JSON.stringify(filterState):'complete-default'};};
    let finishReady;const readyGate=new Promise(resolve=>{finishReady=resolve;});
    const view=installAromeView({getMapContext:makeMapContext,getRoute:()=>route,ready:()=>readyGate,
        renderBaseMap:spec=>mapViews.push(spec),waitForBaseMap:async()=>{}});
    try {
        // Reproduce the reported reset: the shared map selector changes while
        // AROME is inactive, before its catalogue/context has been loaded.
        assert.equal(mapSelect.value,'/maps/marseille-2026.pdf','PDF must be the valid initial selection');
        mapSelect.addEventListener('change',()=>stored.set('lolonavlog.map-background.v1',mapSelect.value));
        mapSelect.value='ign-satellite';mapSelect.dispatch('change');
        assert.equal(mapSelect.value,'ign-satellite','inactive AROME must not clear the shared Satellite option');
        assert.equal(stored.get('lolonavlog.map-background.v1'),'ign-satellite','the app-level listener must persist the selected background');
        const activation=view.setActive(true);
        await Promise.resolve();
        mapSelect.value='ign-satellite';mapSelect.dispatch('change');
        assert.equal(mapSelect.value,'ign-satellite','selection during asynchronous AROME initialization must remain selected');
        finishReady();await activation;
        const appPaths=paths.filter(url=>!url.startsWith('/api/ign/tiles/'));
        assert.equal(appPaths[0],'/api/maps','map selection must use the local ROUTE map catalogue');
        assert.equal(appPaths[1],'/api/pdf-filter-profiles','AROME must use the saved CARTE profile catalogue');
        assert.equal(appPaths[2],'/api/pdf-filter-profiles/carte-SIA.json','carte SIA is the preferred valid initial profile');
        assert.equal(appPaths[3],'/api/arome/cleanup','panel entry must run local expiry cleanup before reading the weather catalogue');
        assert.equal(elements.get('aromeMapSelect').children.length,2);
        assert.equal(elements.get('aromeMapSelect').children[1].value,'ign-satellite');
        assert.equal(mapSelect.value,'ign-satellite','catalog initialization must retain the selected background');
        assert.ok(view.satelliteMap,'the pending selection must activate the geographic renderer after AROME initializes');
        mapSelect.value='/maps/marseille-2026.pdf';mapSelect.dispatch('change');
        assert.equal(mapSelect.value,'/maps/marseille-2026.pdf','switching back must select the PDF map');
        assert.equal(view.satelliteMap,null,'switching back must restore the PDF renderer');
        assert.equal(elements.get('aromeProfileSelect').children[1].textContent,'carte SIA');
        assert.equal(elements.get('aromeProfileSelect').children[2].textContent,'carte sans aero');
        assert.equal(elements.get('aromeProfileSelect').value,'carte-SIA.json');
        assert.equal(mapViews[0].layer,'arome');assert.equal(mapViews[0].documentId,'/maps/marseille-2026.pdf');
        assert.equal(mapViews[0].filterKey,JSON.stringify(profileStates['carte-SIA.json']));
        assert.equal(contexts.at(-1).masters.vectors,true,'AROME receives the selected saved filter without forcing raster-only state');
        const groups=elements.get('aromeBarbs').children.filter(node=>node.attributes.role==='img');
        assert.ok(groups.length>0,'the installed view should append visible SVG barb groups for valid extracted samples');
        assert.ok(requests.length>0);assert.equal(requests[0].forecastHour,3);assert.equal(requests[0].pressureHpa,850);
        assert.match(groups[0].attributes['aria-label'],/850 hPa.*H\+3/);
        assert.match(groups[0].attributes['aria-label'],/Vent : 302° \/ 18 kt/);
        assert.ok(elements.get('aromeRoute').children.length>0,'wind drawing must leave the independent route SVG intact');
        const barbNodes=[...elements.get('aromeBarbs').children],routeOverlayNodes=[...elements.get('aromeRoute').children];
        const weatherRequestsBeforeProfile=requests.length,tileViewsBeforeProfile=mapViews.length;
        const profileSelect=elements.get('aromeProfileSelect');profileSelect.value='carte-sans-aero.json';profileSelect.dispatch('change');
        for(let i=0;i<50&&mapViews.length===tileViewsBeforeProfile;i++)await new Promise(resolve=>setTimeout(resolve,2));
        assert.equal(mapViews.length,tileViewsBeforeProfile+1,'profile selection should render immediately without an extra load button');
        assert.equal(mapViews.at(-1).filterKey,JSON.stringify(profileStates['carte-sans-aero.json']));
        assert.equal(requests.length,weatherRequestsBeforeProfile,'profile selection must not request wind or GRIB work');
        assert.deepEqual(elements.get('aromeBarbs').children,barbNodes,'profile change should keep in-memory wind-barb SVG');
        assert.deepEqual(elements.get('aromeRoute').children,routeOverlayNodes,'profile change should keep route SVG');
        assert.equal(stored.get('lolonavlog.arome.pdf-filter-profile.v1'),'carte-sans-aero.json','only the selected profile identifier is persisted');
        assert.equal(routeFilterState.masters.vectors,true,'AROME selection must not modify CARTE/ROUTE filter state');
        const renderedBeforeInvalidProfile=mapViews.length;
        profileSelect.value='malformed.json';profileSelect.dispatch('change');
        for(let i=0;i<50&&!elements.get('aromeProfileStatus').textContent.includes('non chargé');i++)await new Promise(resolve=>setTimeout(resolve,2));
        assert.match(elements.get('aromeProfileStatus').textContent,/Profil de carte non chargé/);
        assert.equal(profileSelect.value,'carte-sans-aero.json','invalid profile leaves the last valid choice selected');
        assert.equal(stored.get('lolonavlog.arome.pdf-filter-profile.v1'),'carte-sans-aero.json');
        assert.equal(mapViews.length,renderedBeforeInvalidProfile,'invalid profile cannot replace the active PDF filter');
        const tileUpdatesBeforeSelection=mapViews.length;
        const routeNodes=[...elements.get('aromeRoute').children],initialRequests=requests.length;
        viewport.scrollLeft+=80;viewport.dispatch('scroll');
        await new Promise(resolve=>setTimeout(resolve,550));
        assert.ok(requests.length>initialRequests,'panning outside extracted coverage must request the newly visible region');
        assert.deepEqual(elements.get('aromeRoute').children,routeNodes,'wind coverage refresh must leave route SVG nodes intact');
        const beforeCoalescedScroll=mapViews.length;viewport.scrollLeft+=5;
        viewport.dispatch('scroll');viewport.dispatch('scroll');viewport.dispatch('scroll');
        await new Promise(resolve=>setTimeout(resolve,20));
        assert.equal(mapViews.length,beforeCoalescedScroll+1,'multiple scroll events in one frame should update the shared base renderer once');
        const tileUpdatesAfterPan=mapViews.length;
        const time=elements.get('aromeTime');time.value='1';time.dispatch('input');
        await new Promise(resolve=>setTimeout(resolve,300));assert.equal(requests.at(-1).forecastHour,4);
        const level=elements.get('aromePressure');level.value='1';level.dispatch('input');
        await new Promise(resolve=>setTimeout(resolve,300));assert.equal(requests.at(-1).pressureHpa,900);
        assert.equal(mapViews.length,tileUpdatesAfterPan,'forecast and pressure changes must not repaint PDF tiles');
        assert.ok(tileUpdatesAfterPan>=tileUpdatesBeforeSelection);
        assert.ok(elements.get('aromeBarbs').children.some(node=>node.attributes['aria-label']?.includes('900 hPa')&&node.attributes['aria-label']?.includes('H+4')));
        const requestsBeforeMapSwitch=requests.length, routeBeforeMapSwitch=[...elements.get('aromeRoute').children],barbsBeforeMapSwitch=[...elements.get('aromeBarbs').children];
        mapSelect.value='ign-satellite';mapSelect.dispatch('change');
        assert.equal(mapSelect.value,'ign-satellite','Satellite selection must persist after the change event');
        assert.ok(view.satelliteMap,'Satellite selection must activate the geographic renderer');
        assert.ok(elements.get('aromeRoute').children.length>0,'the route overlay remains mounted in satellite mode');
        assert.ok(elements.get('aromeBarbs').children.length>0,'wind barbs remain mounted in satellite mode');
        assert.equal(requests.length,requestsBeforeMapSwitch,'map selection must not trigger extra GRIB work');
        mapSelect.value='/maps/marseille-2026.pdf';mapSelect.dispatch('change');
        assert.equal(mapSelect.value,'/maps/marseille-2026.pdf','switching back must select the PDF option');
        assert.equal(view.satelliteMap,null,'switching back must dispose the satellite renderer');
        assert.ok(elements.get('aromeRoute').children.length>0&&elements.get('aromeBarbs').children.length>0,'route and wind overlays remain after returning to PDF');
        assert.equal(requests.length,requestsBeforeMapSwitch,'switching maps does not request more GRIB data');
        assert.ok(routeBeforeMapSwitch.length>0&&barbsBeforeMapSwitch.length>0,'the overlays were present before switching');
        const requestsBeforeDomainRoundTrip=requests.length,pathsBeforeDomainRoundTrip=paths.length;
        const retainedWindNodes=[...elements.get('aromeBarbs').children];
        await view.setActive(false);await view.setActive(true);
        assert.equal(requests.length,requestsBeforeDomainRoundTrip,'returning to cached AROME after POI does not reload GRIB wind data');
        assert.equal(paths.length,pathsBeforeDomainRoundTrip,'returning to cached AROME does not repeat cleanup or catalogue requests');
        assert.deepEqual(elements.get('aromeBarbs').children,retainedWindNodes,'the cached AROME wind overlay remains mounted across the domain switch');
        assert.ok(paths.every(url=>url==='/api/maps'||url==='/api/pdf-filter-profiles'||url.startsWith('/api/pdf-filter-profiles/')||url.startsWith('/api/arome/')||url.startsWith('/api/ign/tiles/')));
        assert.ok(!paths.includes('/api/arome/update'));
        view.setActive(false);await new Promise(resolve=>setImmediate(resolve));
        const restoredContexts=[],restoredView=installAromeView({getMapContext:(mapId,state)=>{restoredContexts.push(state);return makeMapContext(mapId,state);},
            getRoute:()=>route,ready:async()=>{},renderBaseMap:spec=>mapViews.push(spec),waitForBaseMap:async()=>{}});
        await restoredView.setActive(true);
        assert.equal(elements.get('aromeProfileSelect').value,'carte-sans-aero.json','the selected profile identifier should restore on a new view instance');
        assert.equal(restoredContexts[0].masters.other,false);
        restoredView.setActive(false);
    } finally {
        view.setActive(false);
        await new Promise(resolve=>setImmediate(resolve));
        for(const [name,value] of Object.entries(old))if(value===undefined)delete global[name];else global[name]=value;
    }
});
test('local map catalogue exposes only route-whitelisted PDFs with their own calibration metadata',async t=>{
    const {createServer}=require('../server.js'),root=path.join(__dirname,'..'),server=createServer({root});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/maps`),body=await response.json();
    assert.equal(response.status,200);assert.deepEqual(body.maps.map(({id,name,page,calibrated})=>({id,name,page,calibrated})),[
        {id:'/maps/marseille-2026.pdf',name:'marseille-2026',page:3,calibrated:true}]);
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
test('CSV extraction retains every paired native grid point across a wide viewport crop',async t=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arome-full-grid-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    const file=path.join(dir,'wind.csv'),lines=[];
    for(let latIndex=0;latIndex<10;latIndex++)for(let lonIndex=0;lonIndex<10;lonIndex++)for(const field of ['UGRD','VGRD'])
        lines.push(`"2026-10-08 12:00:00","2026-10-08 15:00:00","${field}","850 mb",${3+lonIndex*.025},${43.5+latIndex*.025},${field==='UGRD'?latIndex:lonIndex}`);
    await fs.writeFile(file,lines.join('\n'));
    const result=await decodeCsv(file,{...request,bounds:{west:2.9,east:3.5,south:43.4,north:43.8}});
    assert.equal(result.points.length,100);assert.equal(Object.hasOwn(result,'sampleStride'),false);
});
test('local fallback derives hours and levels from inventory and loads without token or network',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-local-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,grib());
    const inventory=Array.from({length:7},(_,h)=>[850,900].flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=2026100812:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const p=createAromeProvider({root,now:()=>Date.parse(run),authenticator:{beginOperation:()=>({getToken:async()=>{throw Object.assign(new Error('Local credentials are unavailable.'),{code:'MANUAL_AUTH_REQUIRED',status:503});}})},fetchImpl:async()=>{throw Error('network should not be used');},runner:async(_r,args)=>{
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
    const p=createAromeProvider({root,now:()=>Date.parse('2026-10-07T12:00:00Z'),runner:async(_r,args)=>invFor(args[0]===cached?'2026100712':'2026100812')});
    const info=await p.discover();assert.equal(info.sourceLabel,'cache');assert.equal(info.runTime,'2026-10-07T12:00:00.000Z');
});
test('local wind jobs coalesce identical requests and serialize different fields without network access',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'arome-job-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const fallback=path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');await fs.mkdir(path.dirname(fallback),{recursive:true});await fs.writeFile(fallback,grib());
    const stages=[],sourceInventory=Array.from({length:13},(_,h)=>PRESSURE_LEVELS.flatMap(p=>['UGRD','VGRD'].map(f=>`1:0:d=2026100812:${f}:${p} mb:${h===0?'anl':h+' hour fcst'}:`))).flat().join('\n');
    const fields=new Map();
    const p=createAromeProvider({root,now:()=>Date.parse(run),fetchImpl:async()=>{throw Error('local wind extraction must not use the network');},runner:async(_root,args)=>{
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
    const p=createAromeProvider({root,now:()=>Date.parse(run),fetchImpl:async()=>new Response('',{status:404}),runner:async(_r,args)=>args.includes('-s')?inventory:''});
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
