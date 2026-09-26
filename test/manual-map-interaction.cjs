// Reuse the isolated real-Chrome lifecycle; never write saved routes/calibration.
const fs = require('node:fs');
const path = require('node:path');
const template = fs.readFileSync(path.join(__dirname, 'manual-map-print.cjs'), 'utf8');
const body = async function () {
    await until(`window.MyNavAIPdfDiagnostics && parseInt(document.getElementById('mapContainer').style.width) > 0`);
    const idle = () => evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
    await idle();
    const mouse = (type, x, y, button = 'left', extra = {}) => page.send('Input.dispatchMouseEvent', {
        type, x, y, button, buttons: type === 'mouseReleased' ? 0 : button === 'right' ? 2 : 1,
        clickCount: 1, ...extra
    });
    const state = () => evaluate(`(() => { const m=mapContainer.getBoundingClientRect();
        const z=parseFloat(mapContainer.style.width)/2863;
        return {left:viewer.scrollLeft,top:viewer.scrollTop,z,
            point:[(900-m.left)/z,(450-m.top)/z],tile:[pdfCanvas.style.left,pdfCanvas.style.top],
            count:document.querySelectorAll('#waypointOverlay circle[data-waypoint-id]').length}; })()`);
    await evaluate(`viewer.scrollLeft=700; viewer.scrollTop=500`);
    await delay(300); await idle();
    let before = await state();
    await mouse('mousePressed', 900, 450); await mouse('mouseMoved', 1000, 530); await mouse('mouseReleased', 1000, 530);
    let after = await state();
    assert.equal(after.left, before.left - 100); assert.equal(after.top, before.top - 80);
    await mouse('mousePressed', 900, 450); await mouse('mouseReleased', 900, 450);
    assert.equal(await evaluate('waypointDialog.open'), false);
    for (let i = 0; i < 9; i++) {
        before = await state();
        await mouse('mouseWheel', 900, 450, 'none', { buttons: 0, deltaX: 0, deltaY: -100 });
        await delay(150); await idle(); after = await state();
        assert.ok(Math.abs(before.point[0] - after.point[0]) < 1);
        assert.ok(Math.abs(before.point[1] - after.point[1]) < 1);
    }
    assert.equal(after.z, 5);
    before = await state();
    await mouse('mousePressed', 900, 450); await mouse('mouseMoved', 600, 250); await mouse('mouseReleased', 600, 250);
    after = await state(); assert.equal(after.left, before.left + 300); assert.equal(after.top, before.top + 200);
    // Cross overscan and verify replacement tile and matching SVG/page dimensions.
    await evaluate(`viewer.scrollLeft += 1300; viewer.scrollTop += 800`);
    await delay(350); await idle();
    assert.notDeepEqual((await state()).tile, before.tile);
    assert.equal(await evaluate(`waypointOverlay.getAttribute('width') === String(parseInt(mapContainer.style.width))`), true);
    // Create at original context position through the existing form (including insertion).
    before = await state();
    await mouse('mousePressed', 900, 450, 'right'); await mouse('mouseReleased', 900, 450, 'right');
    assert.equal(await evaluate('mapContextMenu.hidden'), false);
    await mouse('mouseMoved', 1100, 650, 'none', { buttons: 0 });
    await evaluate(`mapCreateWaypoint.click()`);
    assert.equal(await evaluate('waypointDialog.open'), true);
    await evaluate(`waypointName.value='Interaction check'; waypointAltitude.value='2500'; waypointForm.requestSubmit()`);
    const marker = await evaluate(`(() => { const c=document.querySelector('#waypointOverlay circle[data-waypoint-id]');
        return {x:+c.getAttribute('cx')/5,y:+c.getAttribute('cy')/5,id:c.getAttribute('data-waypoint-id')}; })()`);
    assert.ok(Math.abs(marker.x - before.point[0]) < 0.01); assert.ok(Math.abs(marker.y - before.point[1]) < 0.01);
    before = await state();
    await mouse('mousePressed', 900, 450); await mouse('mouseMoved', 960, 500); await mouse('mouseReleased', 960, 500);
    after = await state(); assert.equal(after.left, before.left); assert.equal(after.top, before.top);
    const moved = await evaluate(`(() => { const c=document.querySelector('#waypointOverlay circle[data-waypoint-id]');
        return {x:+c.getAttribute('cx')/5,y:+c.getAttribute('cy')/5,id:c.getAttribute('data-waypoint-id')}; })()`);
    assert.equal(moved.id, marker.id); assert.equal(moved.x, marker.x + 12); assert.equal(moved.y, marker.y + 10);
    await mouse('mousePressed', 800, 400, 'right'); await mouse('mouseReleased', 800, 400, 'right');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await evaluate('mapContextMenu.hidden'), true);
    await mouse('mousePressed', 800, 400, 'right'); await mouse('mouseReleased', 800, 400, 'right');
    await mouse('mousePressed', 1100, 700); await mouse('mouseReleased', 1100, 700);
    assert.equal(await evaluate('mapContextMenu.hidden'), true);
    await evaluate(`pdfFilterImages.click(); pdfSubTextWarm.click()`); await idle();
    await mouse('mouseWheel', 900, 450, 'none', { buttons: 0, deltaX: 0, deltaY: 100 });
    await delay(150); await idle();
    assert.deepEqual(await evaluate(`[pdfFilterImages.checked,pdfSubTextWarm.checked]`), [false, false]);
    await evaluate('zoomReset.click()'); await idle(); assert.equal((await state()).z, 1);
    await evaluate('zoomIn.click()'); await idle(); await evaluate('zoomOut.click()'); await idle();
    assert.equal((await state()).z, 1);
    await evaluate(`(() => {
        const route={format:'mynavai-route',version:1,name:'Interaction route',map:'marseille-2026.pdf',page:3,
            speedKt:90,fuelConsumptionLph:18,timerIntervalMinutes:1,timerStartWaypointId:'a',
            waypoints:[{id:'a',name:'A',x:850,y:1100,altitude:2500,altitudeReference:'QNH'},
                {id:'b',name:'B',x:1450,y:800,altitude:65,altitudeReference:'FL'}]};
        const original=window.fetch;
        window.fetch=(url,options)=>String(url).endsWith('/api/routes/Interaction.json')
            ? Promise.resolve(Response.json(route)) : original(url,options);
        savedRoutes.add(new Option(route.name,'Interaction.json')); savedRoutes.value='Interaction.json'; loadRoute.click();
    })()`);
    await until(`!document.getElementById('loadRoute').disabled && document.querySelectorAll('#waypointOverlay circle[data-waypoint-id]').length===2`);
    await idle();
    const geometry = () => evaluate(`(() => { const svg=waypointOverlay;
        return {circles:[...svg.querySelectorAll('circle[data-waypoint-id]')].map(c=>[+c.getAttribute('cx'),+c.getAttribute('cy')]),
            line:svg.querySelector('[data-waypoint-route]').getAttribute('points'),
            timers:svg.querySelectorAll('line').length}; })()`);
    let routeGeometry=await geometry();
    assert.equal(routeGeometry.line,routeGeometry.circles.map(p=>p.join(',')).join(' '));
    assert.ok(routeGeometry.timers > 0);
    const originalGeometry=routeGeometry;
    await evaluate(`reverseRoute.click()`); routeGeometry=await geometry();
    assert.ok(routeGeometry.timers > 0);
    assert.equal(routeGeometry.line,routeGeometry.circles.toReversed().map(p=>p.join(',')).join(' '));
    await evaluate(`reverseRoute.click()`); assert.deepEqual(await geometry(),originalGeometry);
    // A wheel burst queues/coalesces while PDF.js is busy, without overlapping renders.
    await evaluate(`(() => { for(let i=0;i<6;i++) mapContainer.dispatchEvent(new WheelEvent('wheel',
        {clientX:900,clientY:450,deltaY:-100,bubbles:true,cancelable:true})); })()`);
    await delay(350); await idle();
    assert.equal(await evaluate(`pdfFilterImages.checked`),false);
    await mouse('mousePressed', 800, 400, 'right'); await mouse('mouseReleased', 800, 400, 'right');
    await page.send('Page.captureScreenshot', { format: 'png' }).then(r => fs.writeFileSync(path.join(output, 'interaction.png'), Buffer.from(r.data, 'base64')));
    console.log(JSON.stringify({ output, result: 'Real Chrome page-3 pan, click, zoom, tile, context, waypoint drag and filter checks passed' }));
};
const source = template.slice(0, template.indexOf('        await until(')) +
    '(' + body.toString() + ')();\n' + template.slice(template.indexOf('    } finally {'));
// Await the injected body before the existing browser cleanup.
new Function('require', '__dirname', source.replace('(' + body.toString() + ')();', 'await (' + body.toString() + ')();'))(require, __dirname);
