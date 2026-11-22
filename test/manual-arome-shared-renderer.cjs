// Browser-only regression harness for the real PDF tile + AROME SVG pipeline.
// Mocks weather HTTP responses and the cleanup endpoint; it never opens or writes the GRIB cache.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('../server.js');
const {routeBounds}=require('../js/arome.mjs');

(async()=>{
    const root=path.resolve(__dirname,'..'),output=await fs.mkdtemp(path.join(os.tmpdir(),'lolonavlog-arome-render-'));
    const saved=JSON.parse(await fs.readFile(path.join(root,'nav/saved-routes/Bezier-Candi.json'),'utf8'));
    const runTime=new Date(Math.floor((Date.now()-3600000)/3600000)*3600000).toISOString();
    const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let browser;
    try {
        browser=await chromium.launch({executablePath:path.join(root,'runtime/chromium/chrome-win64/chrome.exe'),headless:true});
        const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],windRequests=[],weatherRequests=[];
        page.setDefaultTimeout(60000);page.on('pageerror',error=>errors.push(error.message));
        page.on('request',request=>{if(request.url().includes('/api/arome/'))weatherRequests.push(request.url());});
        await page.route('**/api/arome/cleanup',route=>route.fulfill({json:{removed:0,busy:0}}));
        await page.route('**/api/arome/catalog**',route=>route.fulfill({json:{sourceId:'browser-fixture',sourceLabel:'locale',runTime,
            forecastHours:[0,1,2,3,4,5,6],pressureLevels:[850,900]}}));
        await page.route('**/api/arome/wind',async route=>{windRequests.push(route.request().postDataJSON());await route.fulfill({status:202,json:{jobId:'browser-fixture-job'}});});
        await page.route('**/api/arome/jobs/browser-fixture-job',async route=>{
            const request=windRequests.at(-1),bounds=routeBounds(request.route),points=[];
            const south=Math.floor(bounds.south/.025)*.025,west=Math.floor(bounds.west/.025)*.025;
            const north=Math.ceil(bounds.north/.025)*.025,east=Math.ceil(bounds.east/.025)*.025;
            for(let lat=south;lat<=north+1e-8;lat+=.025)for(let lon=west;lon<=east+1e-8;lon+=.025)
                points.push({lat:Number(lat.toFixed(6)),lon:Number(lon.toFixed(6)),uMs:8,vMs:-5});
            await route.fulfill({json:{state:'ready',result:{sourceId:'browser-fixture',runTime,
                validTime:new Date(Date.parse(runTime)+request.forecastHour*3600000).toISOString(),forecastHour:request.forecastHour,
                pressureHpa:request.pressureHpa,bounds,points}}});
        });
        await page.route('**/api/routes/Arome-render-fixture.json',route=>route.fulfill({json:saved}));
        await page.route('**/api/weather?**',route=>route.fulfill({json:{stations:[]}}));
        const origin=`http://127.0.0.1:${server.address().port}`;
        const routeStart=performance.now();
        await page.goto(origin);await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Carte prête'),null,{timeout:120000});
        const routeReadyMs=performance.now()-routeStart;
        const routeCanvasCount=await page.locator('#pdfCanvas canvas').count();assert.ok(routeCanvasCount>0,'ROUTE renders PDF tiles');
        await page.evaluate(()=>{savedRoutes.add(new Option('Fixture AROME','Arome-render-fixture.json'));savedRoutes.value='Arome-render-fixture.json';loadRoute.click();});
        await page.waitForFunction(()=>!document.getElementById('loadRoute').disabled&&document.getElementById('status').textContent.includes('chargée'));
        const routeSnapshot=await page.evaluate(()=>({left:viewer.scrollLeft,top:viewer.scrollTop,overlay:waypointOverlay.innerHTML}));
        const aromeStart=performance.now();
        await page.locator('[data-domain="meteo"]').click();await page.locator('#aromeSubtab').click();
        await page.waitForFunction(()=>document.getElementById('aromeStatus').textContent.includes('points natifs disponibles'),null,{timeout:120000});
        const aromeReadyMs=performance.now()-aromeStart;
        assert.equal(await page.locator('#aromeMapSelect option').count(),1,'selector reflects the single ROUTE-whitelisted map');
        await page.waitForFunction(()=>document.getElementById('aromeMapViewport').getAttribute('aria-busy')==='false',null,{timeout:120000});
        const aromeTilesReadyMs=performance.now()-aromeStart;
        const profileSelect=page.locator('#aromeProfileSelect');
        assert.equal(await profileSelect.locator('option').count(),3,'AROME lists the default plus the saved CARTE profiles');
        const profileNames=await profileSelect.locator('option').allTextContents();
        assert.equal(profileNames.shift(),'Carte complète (par défaut)');
        assert.deepEqual(profileNames.sort(),['carte SIA','carte sans aero']);
        assert.equal(await profileSelect.inputValue(),'carte-SIA.json','AROME starts with the existing saved CARTE profile');
        console.log('AROME tile debug',await page.evaluate(()=>({arome:aromeTiles.childElementCount,route:pdfCanvas.childElementCount,
            status:document.getElementById('status').textContent,mapStatus:document.getElementById('aromeMapStatus').textContent,
            busy:document.getElementById('aromeMapViewport').getAttribute('aria-busy'),map:[aromeMap.style.width,aromeMap.style.height]})));
        assert.ok(await page.locator('#aromeTiles canvas').count()>0,'AROME mounts tiles from the shared PDF renderer');
        assert.equal(await page.locator('#pdfCanvas canvas').count(),0,'the shared renderer unmounts the hidden ROUTE layer');
        const firstBars=await page.locator('#aromeBarbs > g').count();assert.ok(firstBars>0,'actual SVG wind barbs reach the browser DOM');
        assert.ok(await page.locator('#aromeRoute circle').count()>0,'geographic route points remain visible in the AROME layer');
        const originalRouteNodes=await page.locator('#aromeRoute').evaluate(element=>element.innerHTML);
        const originalBarbCount=firstBars,beforeProfileWindRequests=windRequests.length;
        const carteSiaTiles=await page.locator('#aromeTiles canvas').evaluateAll(canvases=>canvases.map(canvas=>canvas.toDataURL()));
        await profileSelect.selectOption('carte-sans-aero.json');
        await page.waitForFunction(()=>document.getElementById('aromeProfileStatus').textContent.includes('carte sans aero'));
        await page.waitForFunction(()=>document.getElementById('aromeMapViewport').getAttribute('aria-busy')==='false',null,{timeout:120000});
        assert.ok(await page.locator('#aromeTiles canvas').count()>0,'the selected saved profile renders PDF tiles in AROME');
        const sansAeroTiles=await page.locator('#aromeTiles canvas').evaluateAll(canvases=>canvases.map(canvas=>canvas.toDataURL()));
        assert.notDeepEqual(sansAeroTiles,carteSiaTiles,'different saved PDF filters produce different tile appearances');
        assert.equal(await page.locator('#aromeRoute').evaluate(element=>element.innerHTML),originalRouteNodes,'profile changes preserve route and waypoint overlays');
        assert.equal(await page.locator('#aromeBarbs > g').count(),originalBarbCount,'profile changes preserve wind-barb appearance and visibility');
        assert.equal(windRequests.length,beforeProfileWindRequests,'changing the PDF profile does not request wind or GRIB data');
        await profileSelect.selectOption('carte-SIA.json');
        await page.waitForFunction(()=>document.getElementById('aromeProfileStatus').textContent.includes('carte SIA'));
        await page.waitForFunction(()=>document.getElementById('aromeMapViewport').getAttribute('aria-busy')==='false',null,{timeout:120000});
        const zoomMeasurements=[];
        for(const factor of [.8,1.25,1.25]) {
            const before=await page.evaluate(()=>Number.parseFloat(aromeMap.style.width));
            if(factor<1)await page.locator('#aromeZoomOut').click();else await page.locator('#aromeZoomIn').click();
            await page.waitForFunction(()=>document.getElementById('aromeMapViewport').getAttribute('aria-busy')==='false');
            const result=await page.evaluate(()=>({width:Number.parseFloat(aromeMap.style.width),height:Number.parseFloat(aromeMap.style.height),bars:aromeBarbs.querySelectorAll(':scope > g').length,
                area:aromeMapViewport.clientWidth*aromeMapViewport.clientHeight}));
            assert.ok(result.bars>0);zoomMeasurements.push({zoom:result.width/before,bars:result.bars,area:result.area,density:result.bars/result.area});
        }
        const densities=zoomMeasurements.map(item=>item.density);
        assert.ok(Math.max(...densities)/Math.min(...densities)<1.15,'visible barb density remains approximately constant as zoom changes');
        const beforePanRequests=windRequests.length;
        await page.evaluate(()=>{aromeMapViewport.scrollLeft=aromeMap.scrollWidth-aromeMapViewport.clientWidth;aromeMapViewport.scrollTop=aromeMap.scrollHeight-aromeMapViewport.clientHeight;});
        await page.waitForTimeout(650);assert.ok(windRequests.length>beforePanRequests,'pan beyond cached geographic coverage requests newly visible winds');
        const beforeSelectionRequests=windRequests.length;
        await page.locator('#aromeTime').evaluate(element=>{element.value='4';element.dispatchEvent(new Event('input',{bubbles:true}));});
            await page.waitForFunction(()=>document.getElementById('aromeMapCaption').textContent.includes('H+4'));
        await page.locator('#aromePressure').evaluate(element=>{element.value='1';element.dispatchEvent(new Event('input',{bubbles:true}));});
        await page.waitForFunction(()=>document.getElementById('aromeMapCaption').textContent.includes('900 hPa'));
        assert.ok(windRequests.length>=beforeSelectionRequests+2,'forecast and level changes refresh weather only');
        assert.ok(!weatherRequests.some(url=>/download-options|\/update|api-key|auth/i.test(url)),'map and overlay interaction must not start downloads or authentication');
        const aromeTileCount=await page.locator('#aromeTiles canvas').count();
        await page.screenshot({path:path.join(output,'arome-shared-renderer.png')});
        await page.locator('[data-domain="route"]').click();await page.waitForFunction(()=>document.querySelectorAll('#pdfCanvas canvas').length>0);
        assert.deepEqual(await page.evaluate(()=>({left:viewer.scrollLeft,top:viewer.scrollTop,overlay:waypointOverlay.innerHTML})),routeSnapshot,
            'switching back restores the ROUTE viewport and route overlay');
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({routeReadyMs,aromeReadyMs,aromeTilesReadyMs,routeTileCount:routeCanvasCount,aromeTileCount,
            initialBarbs:firstBars,zoomMeasurements,windRequests:windRequests.length,browserErrors:errors,output},null,2));
    } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
