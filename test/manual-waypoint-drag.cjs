// Real Chrome pointer input on the actual chart; intercept saves in memory only.
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const filename=path.join(__dirname,'manual-map-print.cjs');
let harness=fs.readFileSync(filename,'utf8');
const start=harness.indexOf("        console.log('Loaded test return route');");
const end=harness.indexOf('    } finally {',start);
const check=async function(){
    const calibration=fs.readFileSync('maps/marseille-2026.calibration.json','utf8');
    await evaluate(`window.dragSaves=[]; {const original=window.fetch; window.fetch=(url,options)=>{
        if(String(url)==='/api/routes' && options?.method==='POST') {
            const data=JSON.parse(options.body); dragSaves.push(data.route);
            return Promise.resolve(Response.json({filename:'Drag-check.json',name:data.route.name}));
        } return original(url,options);
    }}; timerStart.value='b'; timerStart.dispatchEvent(new Event('change'));`);
    const snapshot=async()=>{
        const count=await evaluate('dragSaves.length');
        await evaluate('saveRoute.click()');
        await until(`dragSaves.length>${count} && !saveRoute.disabled`);
        return evaluate('dragSaves.at(-1)');
    };
    const mouse=(type,x,y)=>page.send('Input.dispatchMouseEvent',{type,x,y,
        button:type==='mouseMoved'?'none':'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
    for(const [scale,reverse] of [[1,false],[0.5,false],[5,false],[1,true],[5,true]]) {
        await evaluate(`reverseRoute.checked=${reverse};reverseRoute.dispatchEvent(new Event('change'));zoomReset.click()`);
        await until(`zoomIndicator.textContent==='100%' && !zoomReset.disabled`);
        const button=scale<1?'zoomOut':'zoomIn';
        while(await evaluate('zoomIndicator.textContent')!==`${scale*100}%`) {
            if(scale===1) break;
            await evaluate(`${button}.click()`);
            await until(`!${button}.disabled`);
        }
        await evaluate(`{const marker=document.querySelector('circle[data-waypoint-id="b"]');
            viewer.scrollLeft=Number(marker.getAttribute('cx'))-viewer.clientWidth/2;
            viewer.scrollTop=Number(marker.getAttribute('cy'))-viewer.clientHeight/2;}`);
        await delay(1200);
        const before=await snapshot();
        const origin=before.waypoints.find(p=>p.id==='b');
        const screen=await evaluate(`(()=>{const c=document.querySelector('circle[data-waypoint-id="b"]').getBoundingClientRect();
            return {x:c.x+c.width/2,y:c.y+c.height/2,total:totalDistance.textContent,line:document.querySelector('[data-waypoint-route]').getAttribute('points')};})()`);
        // Click near the visible marker edge without moving, while creation is armed.
        await evaluate('addWaypoint.click()');
        await mouse('mousePressed',screen.x+5,screen.y);
        await mouse('mouseReleased',screen.x+5,screen.y);
        assert.equal(await evaluate('waypointDialog.open'),false);
        assert.deepEqual((await snapshot()).waypoints,before.waypoints);
        await mouse('mousePressed',screen.x+5,screen.y);
        await mouse('mouseMoved',screen.x+7,screen.y);
        await evaluate('new Promise(r=>requestAnimationFrame(r))');
        assert.equal(await evaluate(`document.querySelector('[data-waypoint-route]').getAttribute('points')`),screen.line);
        await mouse('mouseMoved',screen.x+45,screen.y+30);
        await evaluate('new Promise(r=>requestAnimationFrame(r))');
        const preview=await evaluate(`(()=>{const c=document.querySelector('circle[data-waypoint-id="b"]').getBoundingClientRect();
            return {x:c.x+c.width/2,y:c.y+c.height/2,total:totalDistance.textContent,line:document.querySelector('[data-waypoint-route]').getAttribute('points')};})()`);
        assert.ok(Math.abs(preview.x-screen.x-40)<0.1);
        assert.ok(Math.abs(preview.y-screen.y-30)<0.1);
        assert.notEqual(preview.line,screen.line);
        assert.equal(preview.total,screen.total);
        await page.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,`drag-${scale}-${reverse}.png`),Buffer.from(r.data,'base64')));
        await mouse('mouseReleased',screen.x+55,screen.y+35);
        const after=await snapshot(),moved=after.waypoints.find(p=>p.id==='b');
        assert.ok(Math.abs(moved.x-origin.x-50/scale)<0.01);
        assert.ok(Math.abs(moved.y-origin.y-35/scale)<0.01);
        for(const key of ['id','name','altitude','altitudeReference']) assert.equal(moved[key],origin[key]);
        assert.deepEqual(after.waypoints.map(p=>p.id),before.waypoints.map(p=>p.id));
        assert.equal(after.timerStartWaypointId,'b');
        assert.equal(await evaluate('waypointDialog.open'),false);
        assert.notEqual(await evaluate('totalDistance.textContent'),screen.total);
        if(reverse){
            await evaluate('reverseRoute.click()');
            assert.deepEqual((await snapshot()).waypoints,after.waypoints);
        }
        // An empty-map click still opens the existing creation dialog.
        await mouse('mousePressed',screen.x+110,screen.y+90);
        await mouse('mouseReleased',screen.x+110,screen.y+90);
        assert.equal(await evaluate('waypointDialog.open'),true);
        await evaluate('cancelWaypoint.click()');
        console.log(JSON.stringify({scale,reverse,position:[moved.x,moved.y],metadataPreserved:true,preview:true,emptyClick:true}));
    }
    assert.equal(fs.readFileSync('maps/marseille-2026.calibration.json','utf8'),calibration);
    console.log(JSON.stringify({output}));
};
harness=harness.slice(0,start)+check.toString().slice(check.toString().indexOf('{')+1,-1)+harness.slice(end);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(harness,filename);
