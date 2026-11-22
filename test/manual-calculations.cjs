// Real Chrome acceptance, using the saved route read only and fixture weather.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const filename = path.join(__dirname, "manual-map-print.cjs");
let harness = fs.readFileSync(filename, "utf8");
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf("    } finally {", start);
if (start < 0 || end < 0) throw new Error("Browser harness changed");
const check = async function () {
    const saved = JSON.parse(fs.readFileSync(path.join(process.cwd(), "nav/saved-routes/Candi-Avigon-OL.json"), "utf8"));
    await evaluate(`window.calculationFixture=${JSON.stringify(saved)};
        { const original=window.fetch; window.fetch=(url,options)=>String(url).endsWith('/api/routes/Map-print-check.json')
          ? Promise.resolve(Response.json(window.calculationFixture)) : String(url).startsWith('/api/weather')
          ? Promise.resolve(Response.json({metars:[],tafs:[]})) : original(url,options); }
        loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`fuelReserveL.value='10';fuelReserveL.dispatchEvent(new Event('input'));
        taxiFuelReserveL.value='2';taxiFuelReserveL.dispatchEvent(new Event('input'));
        viewer.scrollLeft=300; viewer.scrollTop=450;`);
    await delay(300);
    const mapState = await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop],zoom:zoomIndicator.textContent,overlay:waypointOverlay.outerHTML})`);
    await evaluate(`document.querySelector('[data-domain="calculs"]').click()`);
    const screen = await evaluate(`({mapHidden:mapContainer.hidden, worksheet:!calculationsView.hidden,
        toolbar:getComputedStyle(document.getElementById('toolbar')).display!=='none',sidebar:getComputedStyle(contextPanel).display!=='none',
        scrollable:calculationsView.scrollHeight>calculationsView.clientHeight,
        legs:[...calculationWorksheet.querySelectorAll('[data-leg-index] h2')].map(e=>e.textContent)})`);
    assert.equal(screen.mapHidden, true); assert.equal(screen.worksheet, true);
    assert.equal(screen.toolbar, true); assert.equal(screen.sidebar, true); assert.equal(screen.scrollable, true);
    assert.equal(screen.legs.length, saved.waypoints.length - 1);
    assert.ok(screen.legs[0].includes(saved.waypoints[0].name));
    await page.send('Page.captureScreenshot', {format:'png'}).then(r=>fs.writeFileSync(path.join(output,'calculations-screen.png'),Buffer.from(r.data,'base64')));
    const compare = async () => {
        await evaluate(`window.dispatchEvent(new Event('beforeprint'))`);
        return evaluate(`(() => {
            const blocks=[...calculationWorksheet.querySelectorAll('[data-leg-index]')];
            const get=(block,label)=>[...block.querySelectorAll('tbody tr')].find(r=>r.cells[0].textContent===label)?.cells[2].textContent;
            const legs=[...document.querySelectorAll('.navigationLegRow')].map((r,i)=>({
                nav:[r.cells[1].textContent,r.cells[2].textContent,r.cells[3].textContent],
                worksheet:[get(blocks[i],'Cap magnétique CM').replace(/M$/,'')+'/'+get(blocks[i],'Route vraie RV').replace(/T$/,''),
                    get(blocks[i],'Distance').replace(' '+distanceUnit.value,''),get(blocks[i],'Temps ETE')]}));
            const totals=[...calculationWorksheet.querySelectorAll('.calculationBlock')].find(b=>b.querySelector('h2').textContent==='TOTAL NAVIGATION');
            return {legs,totals:[get(totals,'Distance totale'),get(totals,'Temps total'),get(totals,'Carburant navigation')],
                app:[totalDistance.textContent,totalTime.textContent,totalFuel.textContent],
                print:[printFuelPlan.textContent,printFuel.textContent],auditError:!!calculationWorksheet.querySelector('.calculationError'),
                fuel: fuelPlanDisplay.textContent, sheetText:calculationWorksheet.textContent};
        })()`);
    };
    const comparisons = [];
    for (const reverse of [false,true]) {
        await evaluate(`reverseRoute.checked=${reverse};reverseRoute.dispatchEvent(new Event('change'))`);
        const result = await compare();
        for (const leg of result.legs) assert.deepEqual(leg.worksheet,leg.nav);
        assert.deepEqual(result.totals,result.app); assert.equal(result.auditError,false);
        assert.equal(result.print[1], result.app[2]);
        assert.ok(result.sheetText.includes('Profil avion'));
        comparisons.push({reverse,totals:result.totals,fuel:result.fuel});
    }
    await evaluate(`document.querySelector('[data-domain="carte"]').click()`);
    await delay(100);
    // Route reversal changed the overlay, so compare scroll/zoom and restore forward first.
    assert.deepEqual(await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop],zoom:zoomIndicator.textContent})`), {scroll:mapState.scroll,zoom:mapState.zoom});
    await evaluate(`reverseRoute.checked=false;reverseRoute.dispatchEvent(new Event('change'));
        document.querySelector('[data-domain="calculs"]').click()`);
    const old = await compare();
    await evaluate(`windSpeed.value='20';windSpeed.dispatchEvent(new Event('input'));
        includeReturnFuel.checked=true;includeReturnFuel.dispatchEvent(new Event('change'))`);
    const changed = await compare();
    assert.notEqual(changed.app[1],old.app[1]); assert.equal(changed.auditError,false);
    assert.ok(changed.sheetText.includes('Valeur saisie / modifiée'));
    await evaluate(`fuelConsumption.value='22';fuelConsumption.dispatchEvent(new Event('input'))`);
    const aircraftChanged = await compare();
    assert.notEqual(aircraftChanged.app[2],changed.app[2]); assert.equal(aircraftChanged.auditError,false);
    await evaluate(`savedAircraft.value='KR2S.json';savedAircraft.dispatchEvent(new Event('change'))`);
    await until(`!savedAircraft.disabled`);
    const profileChanged = await compare();
    assert.notEqual(profileChanged.app[1],aircraftChanged.app[1]);
    assert.equal(profileChanged.auditError,false); assert.ok(profileChanged.sheetText.includes('Profil avion : KR2S'));
    await evaluate(`window.printReady=false;openPrintComposer.click();
        for(const e of document.querySelectorAll('[data-print-item]')){e.checked=['navigationCalculations','fuelEstimate'].includes(e.dataset.printItem);e.dispatchEvent(new Event('change',{bubbles:true}));}`);
    await until(`!printComposedDocuments.disabled || printCompositionErrors.textContent.length>0`);
    await evaluate(`document.querySelector('.printCompositionFrame').contentWindow.print=()=>{window.printReady=true};printComposedDocuments.click()`);
    await until(`window.printReady`);
    assert.equal(await evaluate(`window.printReady`),true,await evaluate(`document.getElementById('status').textContent`));
    const html = await evaluate(`document.querySelector('iframe').contentDocument.documentElement.outerHTML`);
    assert.ok(html.includes('calculationWorksheet')); assert.ok(!html.includes('contextPanel')); assert.ok(!html.includes('id="toolbar"'));
    assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.getElementById('calculationWorksheet').textContent===document.getElementById('calculationWorksheet').textContent`),true);
    const printStyle = await evaluate(`(() => {const f=document.querySelector('iframe'),e=f.contentDocument.getElementById('calculationWorksheet');return {font:f.contentWindow.getComputedStyle(e).fontFamily,table:f.contentWindow.getComputedStyle(e.querySelector('table')).tableLayout};})()`);
    assert.ok(printStyle.font.includes('Arial'));assert.equal(printStyle.table,'fixed');
    const cssText = await evaluate(`[...document.querySelector('iframe').contentDocument.styleSheets[0].cssRules].map(r=>r.cssText).join(' ')`);
    const previewHtml = html.replace(/<link[^>]*>/, `<style>${cssText}</style>`);
    const {targetId} = await browser.send('Target.createTarget',{url:'about:blank'});
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const preview = await connect(tabs.find(t=>t.id===targetId).webSocketDebuggerUrl); clients.push(preview);
    await preview.send('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(previewHtml)});document.close()`});
    await preview.send('Runtime.evaluate',{expression:`document.fonts.ready`,awaitPromise:true});
    const pdf = await preview.send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
    const pdfBytes = Buffer.from(pdf.data,'base64');fs.writeFileSync(path.join(output,'calculations.pdf'),pdfBytes);
    const pdfjs = await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
    const pdfTask = pdfjs.getDocument({data:new Uint8Array(pdfBytes)});
    const pdfDoc = await pdfTask.promise;
    assert.ok(pdfDoc.numPages>1);
    const pages = [];
    for(let i=1;i<=pdfDoc.numPages;i++) {
        const p=await pdfDoc.getPage(i); const text=(await p.getTextContent()).items.map(item=>item.str).join(' ');
        assert.ok(p.view[3]>p.view[2]); assert.ok(text.trim().length>0);pages.push(text);
    }
    const all=pages.join(' ');assert.ok(all.includes('DEVIS CARBURANT'));assert.ok(all.includes('TOTAL CARBURANT REQUIS'));
    await preview.send('Emulation.setDeviceMetricsOverride',{width:703,height:1000,deviceScaleFactor:1,mobile:false});
    await preview.send('Emulation.setEmulatedMedia',{media:'print'});
    const clipped = await preview.send('Runtime.evaluate',{expression:`[...document.querySelectorAll('td,th,h1,h2')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)`,returnByValue:true});
    assert.deepEqual(clipped.result.value,[]);
    await preview.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'calculations-print.png'),Buffer.from(r.data,'base64')));
    console.log(JSON.stringify({output,screen,comparisons,pdfPages:pdfDoc.numPages,clipped:[],printParity:true}));
    await pdfTask.destroy();
    await evaluate(`document.querySelector('iframe').contentWindow.dispatchEvent(new Event('afterprint'))`);
    assert.equal(await evaluate(`document.querySelectorAll('.printCompositionFrame').length`),1);
};
harness = harness.slice(0,start) + check.toString().slice(check.toString().indexOf('{')+1,-1) + harness.slice(end);
const runner = new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(harness,filename);
