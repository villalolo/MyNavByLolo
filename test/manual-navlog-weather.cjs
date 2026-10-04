// Real browser acceptance with mocked METAR; saved route is read only.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const filename = path.join(__dirname, "manual-map-print.cjs");
let harness = fs.readFileSync(filename, "utf8");
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf("    } finally {", start);
if (start < 0 || end < 0) throw new Error("Print harness changed");
const check = async function () {
    const saved = JSON.parse(fs.readFileSync(path.join(process.cwd(), "nav/saved-routes/Candi-Avigon-OL.json"), "utf8"));
    saved.reverseRoute = false;
    saved.waypoints[0].name = "LFNG"; saved.waypoints.at(-1).name = "LFMV";
    await evaluate(`window.weatherRoute=${JSON.stringify(saved)}; window.weatherRequests=0; window.weatherRevision=0;
        { const original=window.fetch; window.fetch=(url,options)=> {
            if (String(url).includes('/api/weather?')) {
                weatherRequests++;
                return Promise.resolve(Response.json({stations:[
                    {id:'LFMT',metar:[{rawOb: weatherRevision ? 'METAR LFMT 032000Z 16020G30KT 4000 M02/M05 Q1020' : 'METAR LFMT 031900Z AUTO 02008KT 330V030 9999 BKN030 19/17 Q1026 NOSIG'}]},
                    {id:'LFMV',metar:[{rawOb:'METAR LFMV 031900Z AUTO 00000KT CAVOK 20/18 Q1026 NOSIG'}]}]}));
            }
            return String(url).endsWith('/api/routes/Navlog-weather.json') ? Promise.resolve(Response.json(weatherRoute)) : original(url,options);
        }; }
        savedRoutes.add(new Option(weatherRoute.name,'Navlog-weather.json'));
        savedRoutes.value='Navlog-weather.json'; loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await until(`window.MyNavAISiaDiagnostics.status().effectiveDate === '2026-09-03'`);
    const wind = await evaluate(`JSON.stringify([windDirection.value,windSpeed.value,printWindText.textContent])`);
    await evaluate(`printNavigation.click()`);
    await until(`!navLogPreview.hidden`);
    const inspect = `(() => {
        const rows=[...document.querySelectorAll('.printAtis .atisWriting:first-of-type')];
        const cells=[...document.querySelectorAll('.printAtis .atisWriting')].filter(row=>row.cells.length===12);
        return {labels:cells.map(row=>row.cells[0].textContent.replaceAll(' ',' ')), labelLines:cells.map(row=>{
                const range=document.createRange(); range.selectNodeContents(row.cells[0]); return range.getClientRects().length;
            }), values:cells.map(row=>[2,6,7,8,9,10].map(i=>row.cells[i].textContent)),
            manual:cells.map(row=>[1,3,4,5,11].map(i=>row.cells[i].textContent)),
            overflow:cells.flatMap(row=>[...row.cells]).filter(cell=>cell.textContent).filter(cell=>{
                const r=cell.getBoundingClientRect(), range=document.createRange(); range.selectNodeContents(cell);
                const t=range.getBoundingClientRect(); return t.left<r.left-1 || t.right>r.right+1 || t.bottom>r.bottom+1;
            }).map(cell=>cell.textContent), requests:weatherRequests}; })()`;
    const preview = await evaluate(inspect);
    assert.deepEqual(preview.labels,["ATIS (LFMT)\n☎ 04 67 13 11 70","ATIS (LFMV)\n☎ 04 90 84 32 84"]);
    assert.deepEqual(preview.labelLines,[3,3]);
    assert.deepEqual(preview.values, [["19:00","17","020 / 08","10 km+","19","1026"],["19:00","18","000 / 00","10 km+","20","1026"]]);
    assert.deepEqual(preview.overflow, []);
    assert.ok(preview.manual.flat().every(value=>value===""));
    await page.send("Emulation.setEmulatedMedia", {media:"print"});
    await evaluate(`dispatchEvent(new Event('beforeprint'))`);
    const printed = await evaluate(inspect);
    assert.deepEqual(printed.labels, preview.labels); assert.deepEqual(printed.labelLines, [3,3]); assert.deepEqual(printed.values, preview.values); assert.deepEqual(printed.overflow, []);
    const pdf = await page.send("Page.printToPDF", {preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
    const bytes=Buffer.from(pdf.data,"base64"); fs.writeFileSync(path.join(output,"navlog-weather.pdf"),bytes);
    assert.equal((bytes.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length,1);
    const shot=await page.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true});
    fs.writeFileSync(path.join(output,"navlog-weather.png"),Buffer.from(shot.data,"base64"));
    await page.send("Emulation.setEmulatedMedia", {media:"screen"});
    await evaluate(`navLogPreviewBack.click(); printNavigation.click()`); await until(`!navLogPreview.hidden`);
    assert.equal(await evaluate(`weatherRequests`),preview.requests);
    await evaluate(`navLogPreviewBack.click(); document.querySelector('[data-domain="meteo"]').click(); weatherRevision=1; weatherRefresh.click()`);
    await until(`weatherCards.textContent.includes('032000Z')`);
    await evaluate(`printNavigation.click()`); await until(`!navLogPreview.hidden`);
    assert.deepEqual((await evaluate(inspect)).values[0],["20:00","-5","160 / 20 G30","4 km","-2","1020"]);
    const finalWind=await evaluate(`JSON.stringify([windDirection.value,windSpeed.value])`);
    assert.deepEqual(JSON.parse(finalWind),JSON.parse(wind).slice(0,2));
    console.log(JSON.stringify({output,preview,printed,refresh:"passed",cache:"passed",wind:"unchanged"}));
};
const body=check.toString().slice(check.toString().indexOf("{")+1,-1);
harness=harness.slice(0,start)+body+harness.slice(end);
const runner=new Module(filename,module); runner.filename=filename; runner.paths=module.paths; runner._compile(harness,filename);
