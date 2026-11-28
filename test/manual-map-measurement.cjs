// Real Marseille page 3; isolated Chrome profile, mocked route responses, no user-data writes.
const fs = require('node:fs');
const path = require('node:path');
let template = fs.readFileSync(path.join(__dirname, 'manual-map-print.cjs'), 'utf8');
template = template.replace("        await page.send('Page.navigate',", `
        await page.send('Page.enable');
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: \`
            window.browserErrors=[];
            addEventListener('error',e=>browserErrors.push(e.message));
            addEventListener('unhandledrejection',e=>browserErrors.push(String(e.reason)));
            const originalError=console.error;
            console.error=(...args)=>{ browserErrors.push(args.map(String).join(' ')); originalError(...args); };
        \` });
        await page.send('Page.navigate',`);
const body = async function () {
    await until(`window.MyNavAIPdfDiagnostics && parseInt(mapContainer.style.width)>0`);
    assert.deepEqual(await evaluate(`window.browserErrors`),[]);
    const idle = () => evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(()=>true)`);
    await idle();
    const mouse = (type,x,y,button='left',extra={}) => page.send('Input.dispatchMouseEvent', {
        type,x,y,button,buttons:type==='mouseReleased'?0:button==='right'?2:1,clickCount:1,...extra });
    const click = async (x,y,button='left') => {
        await mouse('mousePressed',x,y,button); await mouse('mouseReleased',x,y,button);
    };
    const escape = () => page.send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    const screenshot = async name => {
        const r=await page.send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(r.data,'base64'));
    };
    await evaluate(`(() => {
        const route={format:'mynavai-route',version:1,name:'Measurement check',map:'marseille-2026.pdf',page:3,
            speedKt:90,fuelConsumptionLph:18,timerIntervalMinutes:1,timerStartWaypointId:'a',
            waypoints:[{id:'a',name:'A',x:850,y:1100,altitude:2500,altitudeReference:'QNH'},
                {id:'b',name:'B',x:1450,y:800,altitude:65,altitudeReference:'FL'}]};
        const original=window.fetch;
        window.fetch=(url,options)=>String(url).endsWith('/api/routes/Measurement.json')
            ? Promise.resolve(Response.json(route)):original(url,options);
        savedRoutes.add(new Option(route.name,'Measurement.json'));savedRoutes.value='Measurement.json';loadRoute.click();
    })()`);
    await until(`!loadRoute.disabled && document.querySelectorAll('#waypointOverlay circle[data-waypoint-id]').length===2`);
    await idle(); await evaluate(`zoomReset.click()`); await idle();
    await evaluate(`viewer.scrollLeft=600;viewer.scrollTop=500`);await delay(350);await idle();
    const routeBefore=await evaluate(`waypointOverlay.outerHTML`);
    await click(900,450); assert.equal(await evaluate(`measurementOverlay.children.length`),0);
    await click(900,450,'right');
    const origin=await evaluate(`({x:900-mapContainer.getBoundingClientRect().left,y:450-mapContainer.getBoundingClientRect().top})`);
    await mouse('mouseMoved',1100,650,'none',{buttons:0}); await evaluate(`mapMeasure.click()`);
    assert.deepEqual(await evaluate(`Array.from(measurementOverlay.querySelectorAll('circle'),c=>({x:+c.getAttribute('cx'),y:+c.getAttribute('cy')}))`),[origin]);
    assert.equal(await evaluate(`measurementOverlay.querySelector('polyline')`),null);
    assert.equal(await evaluate(`measurementOverlay.querySelector('text')`),null);
    await click(1100,600); const firstTotal=await evaluate(`measurementOverlay.querySelector('text').textContent`);
    await click(800,700); const total=await evaluate(`measurementOverlay.querySelector('text').textContent`);
    assert.ok(parseFloat(total)>parseFloat(firstTotal));
    await evaluate(`window.measurementExpected=Array.from(measurementOverlay.querySelectorAll('circle'),c=>({x:+c.getAttribute('cx'),y:+c.getAttribute('cy')}))`);
    const expected=await evaluate(`(async()=>{const geo=await import('/js/geography.mjs');
        const transform=geo.parseCalibration(await (await fetch('/maps/marseille-2026.calibration.json')).json()).transform;
        const p=measurementExpected.map(p=>geo.pdfToGeographic(transform,p.x,p.y));
        return p.slice(1).reduce((sum,to,i)=>sum+geo.geographicDistanceNM(p[i],to),0);})()`);
    assert.equal(total,expected.toFixed(1)+' NM'); assert.equal(await evaluate(`waypointOverlay.outerHTML`),routeBefore);
    await screenshot('measurement-three-points');
    const verify = async zoom => {
        const result=await evaluate(`(() => {const circles=Array.from(measurementOverlay.querySelectorAll('circle'));
            return {points:circles.map(c=>({x:+c.getAttribute('cx')/${zoom},y:+c.getAttribute('cy')/${zoom}})),
                expected:measurementExpected,total:measurementOverlay.querySelector('text').textContent,
                line:measurementOverlay.querySelector('polyline').getAttribute('points')};})()`);
        for(let i=0;i<result.points.length;i++) {
            assert.ok(Math.abs(result.points[i].x-result.expected[i].x)<1e-8);
            assert.ok(Math.abs(result.points[i].y-result.expected[i].y)<1e-8);
        }
        assert.equal(result.line,result.expected.map(p=>`${p.x*zoom},${p.y*zoom}`).join(' '));
        assert.equal(result.total,total);
    };
    const scroll=await evaluate(`[viewer.scrollLeft,viewer.scrollTop]`);
    await mouse('mousePressed',900,450);await mouse('mouseMoved',1000,530);await mouse('mouseReleased',1000,530);
    assert.deepEqual(await evaluate(`[viewer.scrollLeft,viewer.scrollTop]`),[scroll[0]-100,scroll[1]-80]);await verify(1);
    await mouse('mouseWheel',900,450,'none',{buttons:0,deltaX:0,deltaY:-100});await delay(200);await idle();await verify(1.25);
    await evaluate(`zoomIn.click()`);await idle();await verify(1.5625);
    await evaluate(`zoomOut.click()`);await idle();await verify(1.25);
    for(let i=0;i<7;i++){await evaluate(`zoomIn.click()`);await idle();}await verify(5);
    const oldTile=await evaluate(`[pdfCanvas.style.left,pdfCanvas.style.top]`);
    await evaluate(`viewer.scrollLeft+=1200;viewer.scrollTop+=700`);await delay(350);await idle();await verify(5);
    assert.notDeepEqual(await evaluate(`[pdfCanvas.style.left,pdfCanvas.style.top]`),oldTile);
    await evaluate(`distanceUnit.value='km';distanceUnit.dispatchEvent(new Event('change'))`);
    assert.equal(await evaluate(`measurementOverlay.querySelector('text').textContent`),(expected*1.852).toFixed(1)+' km');
    await evaluate(`distanceUnit.value='NM';distanceUnit.dispatchEvent(new Event('change'))`);await verify(5);
    await evaluate(`zoomReset.click()`);await idle();
    await evaluate(`viewer.scrollLeft=600;viewer.scrollTop=500`);await delay(350);await idle();await verify(1);
    // Existing waypoint A is at screen 660,648. Its UUID/altitude survive; measurement and scroll stay fixed.
    const scrollBefore=await evaluate(`[viewer.scrollLeft,viewer.scrollTop]`);
    await mouse('mousePressed',660,648);await mouse('mouseMoved',710,678);await mouse('mouseReleased',710,678);
    assert.deepEqual(await evaluate(`[viewer.scrollLeft,viewer.scrollTop]`),scrollBefore);await verify(1);
    assert.equal(await evaluate(`+document.querySelector('circle[data-waypoint-id="a"]').getAttribute('cx')`),900);
    assert.ok(await evaluate(`waypointOverlay.textContent.includes('2500 ft QNH')`));
    await click(1000,500,'right');assert.equal(await evaluate(`mapMeasure.textContent`),'Fin mesure');await verify(1);
    await escape();assert.equal(await evaluate(`mapContextMenu.hidden`),true);await verify(1);
    // Creating a waypoint from the menu must not append a measurement point.
    await click(1000,500,'right');await evaluate(`mapCreateWaypoint.click()`);
    assert.equal(await evaluate(`waypointDialog.open`),true);
    await evaluate(`waypointName.value='Context waypoint';waypointForm.requestSubmit()`);await verify(1);
    assert.equal(await evaluate(`document.querySelectorAll('#waypointOverlay circle[data-waypoint-id]').length`),3);
    const routeGeometry=await evaluate(`(() => {const c=Array.from(waypointOverlay.querySelectorAll('circle[data-waypoint-id]'));
        return {line:waypointOverlay.querySelector('[data-waypoint-route]').getAttribute('points'),
            markers:c.map(c=>c.getAttribute('cx')+','+c.getAttribute('cy')).join(' '),timers:waypointOverlay.querySelectorAll('line').length};})()`);
    assert.equal(routeGeometry.line,routeGeometry.markers);assert.ok(routeGeometry.timers>0);
    await evaluate(`pdfFilterImages.click();pdfSubTextWarm.click()`);await idle();await verify(1);
    assert.equal(await evaluate(`mapCreatePOI.disabled`),true);
    assert.equal(await evaluate(`mapCopyGPS.disabled`),true);
    assert.equal(await evaluate(`mapOpenGoogleMaps.disabled`),true);
    // Print composition receives only the existing navigation SVG, never the measurement sibling.
    assert.equal(await evaluate(`(async()=>{const {printOverlayCopy,visibleMapPrintPlan}=await import('/js/map-print.mjs');
        const clone=printOverlayCopy(waypointOverlay,visibleMapPrintPlan(viewer,mapContainer,1));
        return clone.querySelectorAll('circle').length===waypointOverlay.querySelectorAll('circle').length
            && !clone.textContent.includes(${JSON.stringify(total)});})()`),true);
    await screenshot('measurement-filtered');
    await click(900,400,'right');await evaluate(`mapMeasure.click()`);
    assert.equal(await evaluate(`measurementOverlay.children.length`),0);
    await click(900,400,'right');assert.equal(await evaluate(`mapMeasure.textContent`),'Mesurer');await escape();
    await click(900,400);assert.equal(await evaluate(`measurementOverlay.children.length`),0);
    await click(900,400,'right');await evaluate(`mapMeasure.click()`);await click(1000,450);
    await evaluate(`loadRoute.click()`);await until(`!loadRoute.disabled && measurementOverlay.children.length===0`);await idle();
    assert.equal(await evaluate(`mapMeasure.textContent`),'Mesurer');
    assert.deepEqual(await evaluate(`browserErrors`),[]);
    console.log(JSON.stringify({output,result:'CODEX-024 page-3 workflow, geography, pan/zoom/tile, units, waypoint priority, context, filters, print exclusion and route reset passed',total}));
};
const source=template.slice(0,template.indexOf('        await until('))+
    'await ('+body.toString()+')();\n'+template.slice(template.indexOf('    } finally {'));
new Function('require','__dirname',source)(require,__dirname);
