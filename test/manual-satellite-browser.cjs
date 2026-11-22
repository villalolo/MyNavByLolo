// Browser acceptance harness for IGN tile caching and the shared ROUTE/AROME background selector.
// Weather calls are fixture-only; imagery requests use the fixed IGN BD ORTHO WMTS source.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('../server.js');
const {routeBounds}=require('../js/arome.mjs');

(async()=>{
    const root=path.resolve(__dirname,'..'),route=JSON.parse(await fs.readFile(path.join(root,'nav/saved-routes/tour-de-CTR.json'),'utf8'));
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'ign-browser-')),cachePath=path.join(temp,'test.mbtiles');
    const runTime=new Date(Math.floor((Date.now()-3600000)/3600000)*3600000).toISOString();
    let failIgn=false,ignFetches=0;
    const server=createServer({ignCachePath:cachePath,ignFetchImpl:async url=>{ignFetches++;if(failIgn)throw new Error('fixture offline');return fetch(url);}});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let browser;
    try {
        browser=await chromium.launch({executablePath:path.join(root,'runtime/chromium/chrome-win64/chrome.exe'),headless:true});
        const page=await browser.newPage({viewport:{width:1440,height:900}}),pageErrors=[],weatherRequests=[];
        page.setDefaultTimeout(30000);page.on('pageerror',error=>pageErrors.push(error.message));
        page.on('request',request=>{if(request.url().includes('/api/arome/'))weatherRequests.push(request.url());});
        await page.route('**/api/routes',route=>route.fulfill({json:{routes:[{filename:'browser-route.json',name:route.name}],warnings:[]}}));
        await page.route('**/api/routes/browser-route.json',route=>route.fulfill({json:route}));
        await page.route('**/api/arome/cleanup',route=>route.fulfill({json:{removed:0,busy:0}}));
        await page.route('**/api/arome/catalog**',route=>route.fulfill({json:{sourceId:'browser-fixture',sourceLabel:'local',runTime,forecastHours:[0,1,2],pressureLevels:[850]}}));
        let windRequest;
        await page.route('**/api/arome/wind',async route=>{windRequest=route.request().postDataJSON();await route.fulfill({status:202,json:{jobId:'browser-wind'}});});
        await page.route('**/api/arome/jobs/browser-wind',async route=>{
            const bounds=routeBounds(windRequest.route),points=[];
            const south=Math.floor(bounds.south/.025)*.025,north=Math.ceil(bounds.north/.025)*.025;
            const west=Math.floor(bounds.west/.025)*.025,east=Math.ceil(bounds.east/.025)*.025;
            for(let lat=south;lat<=north+1e-8;lat+=.025)for(let lon=west;lon<=east+1e-8;lon+=.025)points.push({lat:Number(lat.toFixed(6)),lon:Number(lon.toFixed(6)),uMs:8,vMs:-5});
            await route.fulfill({json:{state:'ready',result:{sourceId:'browser-fixture',runTime,validTime:new Date(Date.parse(runTime)+windRequest.forecastHour*3600000).toISOString(),forecastHour:windRequest.forecastHour,pressureHpa:windRequest.pressureHpa,bounds,points}}});
        });
        const origin=`http://127.0.0.1:${server.address().port}`;
        await page.goto(origin);await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Carte prÃªte'),null,{timeout:120000});
        await page.locator('#savedRoutes').selectOption('browser-route.json');await page.locator('#loadRoute').click();
        await page.waitForFunction(()=>document.getElementById('status').textContent.includes('chargÃ©e'));
        assert.ok(await page.locator('#pdfCanvas canvas').count()>0,'PDF.js remains active in PDF mode');
        await page.locator('#aromeMapSelect').selectOption('ign-satellite');
        await page.waitForFunction(()=>document.querySelector('#routeSatelliteSurface img')?.naturalWidth===256,{},{timeout:60000});
        assert.ok(await page.locator('#routeSatelliteOverlay circle').count()>0,'calibrated route waypoints appear on IGN imagery');
        const initialFetches=ignFetches,initialImages=await page.locator('#routeSatelliteSurface img').count();
        assert.ok(initialFetches>0&&initialImages>0,'visible tiles were retrieved and rendered');
        await page.locator('#ignOfflinePanel > summary').click();
        assert.equal(await page.locator('#ignZoomMin').inputValue(),'10');assert.equal(await page.locator('#ignZoomMax').inputValue(),'12');
        assert.equal(await page.locator('#ignCorridorPreset').inputValue(),'km20');
        const fetchesBeforeEstimate=ignFetches;await page.locator('#ignOfflineEstimate').click();
        await page.waitForFunction(()=>document.getElementById('ignOfflineEstimateResult').textContent.includes('tuiles requises'));
        assert.equal(ignFetches,fetchesBeforeEstimate,'estimation must not request imagery');
        assert.equal((await (await fetch(`${origin}/api/ign/offline/status`)).json()).state,'idle','estimate must not start a corridor job');
        await page.locator('#aromeMapSelect').selectOption('/maps/marseille-2026.pdf');
        assert.ok(await page.locator('#pdfCanvas canvas').count()>0,'switching back restores PDF tiles');
        failIgn=true;
        await page.locator('#aromeMapSelect').selectOption('ign-satellite');
        await page.waitForFunction(()=>document.querySelector('#routeSatelliteSurface img')?.naturalWidth===256);
        assert.equal(ignFetches,initialFetches,'returning to the same location uses persistent MBTiles without IGN requests');
        await page.locator('#ignRefreshVisible').click();
        await page.waitForFunction(()=>document.getElementById('ignCacheStatus').textContent.includes('échec(s)'));
        assert.ok(await page.locator('#routeSatelliteSurface img').evaluateAll(images=>images.some(image=>image.naturalWidth===256)),'failed refresh keeps old imagery visible');
        failIgn=false;
        await page.locator('[data-domain="meteo"]').click();await page.locator('#aromeSubtab').click();
        await page.waitForFunction(()=>document.getElementById('aromeStatus').textContent.includes('points natifs disponibles'));
        await page.locator('#aromeMapSelect').selectOption('/maps/marseille-2026.pdf');
        await page.waitForFunction(()=>document.getElementById('aromeMapViewport').getAttribute('aria-busy')==='false');
        const windAfterLoad=weatherRequests.length;
        assert.equal(pageErrors.length,0,`browser JavaScript errors: ${pageErrors.join('; ')}`);
        const pdfProfile=await page.evaluate(()=>localStorage.getItem('lolonavlog.arome.pdf-filter-profile.v1'));
        await page.locator('#aromeMapSelect').selectOption('ign-satellite');
        await page.waitForFunction(()=>document.querySelector('#aromeSatelliteSurface img')?.naturalWidth===256);
        assert.ok(await page.locator('#aromeSatelliteOverlays #aromeRoute circle').count()>0,'AROME route remains projected over imagery');
        assert.ok(await page.locator('#aromeSatelliteOverlays #aromeBarbs > g').count()>0,'AROME wind barbs remain visible');
        assert.equal(weatherRequests.length,windAfterLoad,'background selection makes no AROME request');
        assert.equal(await page.evaluate(()=>localStorage.getItem('lolonavlog.arome.pdf-filter-profile.v1')),pdfProfile,'PDF filter-profile preference remains intact');
        await page.screenshot({path:path.join(temp,'ign-satellite-browser.png')});
        console.log(JSON.stringify({route:'passed',arome:'passed',ignFetches,initialVisibleImages:initialImages,cacheStatus:await page.locator('#ignCacheStatus').textContent()}));
    } finally { await browser?.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await fs.rm(temp,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
