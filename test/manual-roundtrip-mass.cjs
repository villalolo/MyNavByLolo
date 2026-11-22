// Actual Chrome acceptance with a read-only route and an in-memory aircraft fixture.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'manual-map-print.cjs');let harness=fs.readFileSync(filename,'utf8');
const start=harness.indexOf("        console.log('Loaded test return route');"),end=harness.indexOf('    } finally {',start);
if(start<0||end<0)throw new Error('Browser harness changed');
const check=async function(){
    const saved=JSON.parse(fs.readFileSync('nav/saved-routes/Candi-Avigon-OL.json','utf8'));
    const aircraft={format:'MyNavAI-aircraft',version:1,name:'Contrôle masse',registration:'F-TEST',speedKt:80,fuelConsumptionLph:15,
        maxTakeoffWeightKg:472.5,emptyWeightKg:285,fuelReserveL:15,taxiFuelReserveL:2.5};
    await evaluate(`window.massRoute=${JSON.stringify({...saved,includeReturnFuel:false,reverseRoute:false,selectedAircraftId:'OL.json'})};window.massAircraft=${JSON.stringify(aircraft)};
        {const original=window.fetch;window.fetch=(url,options)=>String(url).endsWith('/api/routes/Map-print-check.json')?Promise.resolve(Response.json(window.massRoute)):
            String(url).endsWith('/api/aircraft/OL.json')?Promise.resolve(Response.json(window.massAircraft)):
            String(url).startsWith('/api/weather')?Promise.resolve(Response.json({stations:[]})):original(url,options);}loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`document.querySelector('[data-domain="calculs"]').click()`);
    const snapshot=()=>evaluate(`(()=>{window.dispatchEvent(new Event('beforeprint'));const rows=Object.fromEntries([...document.getElementById('calculationWorksheet').querySelectorAll('tbody tr')].map(r=>[r.cells[0].textContent,{method:r.cells[1].textContent,value:r.cells[2].textContent}]));return {
        rows,navFuel:document.getElementById('printFuelPlan').textContent,navPayload:document.getElementById('printPassengerWeight').textContent,
        appFuel:fuelPlanDisplay.textContent,appPayload:passengerWeightDisplay.textContent,auditError:!!document.getElementById('calculationWorksheet').querySelector('.calculationError'),
        values:[fuelReserveL.value,taxiFuelReserveL.value,emptyWeightKg.value,maxTakeoffWeightKg.value]}})()`);
    const compare=result=>{
        assert.equal(result.auditError,false);assert.ok(result.navFuel.startsWith(result.rows['TOTAL CARBURANT REQUIS'].value+' — '));
        assert.equal(result.navPayload,result.rows['Disponible équipage + bagages'].value);
        assert.equal(result.appFuel,'Devis carburant : '+result.navFuel);assert.equal(result.appPayload,'Poids disponible passagers : '+result.navPayload);
        assert.deepEqual(result.values,['15','2.5','285','472.5']);assert.equal(result.rows['Réserve sécurité'].value,'15.0 L');assert.equal(result.rows['Roulage départ'].value,'2.5 L');
        assert.equal(result.rows['Masse maxi au décollage'].value,'472.5 kg');assert.equal(result.rows['Poids à vide de l’avion'].value,'285.0 kg');
        assert.equal(result.rows['Carburant retenu'].value,result.rows['TOTAL CARBURANT REQUIS'].value);
        assert.ok(result.navFuel.endsWith(result.rows['Masse du carburant'].value));
    };
    const one=await snapshot();compare(one);assert.equal(one.rows['Roulage retour'].value,'0.0 L');
    await evaluate(`includeReturnFuel.checked=true;includeReturnFuel.dispatchEvent(new Event('change'))`);
    const round=await snapshot();compare(round);assert.equal(round.rows['Roulage retour'].value,'3.0 L');
    const outgoing=Number(round.rows['Carburant aller'].method.match(/= ([\d.]+) h/)[1]),incoming=Number(round.rows['Retour'].method.match(/= ([\d.]+) h/)[1]);
    const {calculateFuelPlan,calculateAvailablePassengerWeightKg}=require('../js/fuel-plan.mjs');
    const expected=calculateFuelPlan({outboundTimeHours:outgoing,returnTimeHours:incoming,...aircraft,includeReturnFuel:true});
    assert.equal(round.rows['TOTAL CARBURANT REQUIS'].value,expected.fuelDepartureL.toFixed(1)+' L');
    const previous=(outgoing*15+incoming*15+15+2.5)*1.05;assert.ok(Math.abs(expected.fuelDepartureL-previous-3)<1e-10);
    assert.equal(round.navPayload,calculateAvailablePassengerWeightKg({aircraftSelected:true,...aircraft,fuelPlan:expected}).toFixed(1)+' kg');
    await page.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'roundtrip-mass-screen.png'),Buffer.from(r.data,'base64')));
    await evaluate(`document.querySelector('h2').scrollIntoView()`);
    await evaluate(`{const h=[...document.getElementById('calculationWorksheet').querySelectorAll('h2')].find(e=>e.textContent==='DEVIS CARBURANT');h.scrollIntoView();}`);
    await page.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'roundtrip-fuel-breakdown.png'),Buffer.from(r.data,'base64')));
    await evaluate(`{const h=[...document.getElementById('calculationWorksheet').querySelectorAll('h2')].find(e=>e.textContent==='MASSE AU DÉCOLLAGE');h.scrollIntoView();}`);
    await page.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'roundtrip-mass-breakdown.png'),Buffer.from(r.data,'base64')));
    await evaluate(`reverseRoute.checked=true;reverseRoute.dispatchEvent(new Event('change'))`);const reverse=await snapshot();compare(reverse);assert.equal(reverse.navFuel,round.navFuel);assert.equal(reverse.navPayload,round.navPayload);
    await evaluate(`reverseRoute.checked=false;reverseRoute.dispatchEvent(new Event('change'));includeReturnFuel.checked=false;includeReturnFuel.dispatchEvent(new Event('change'))`);
    const restored=await snapshot();compare(restored);
    assert.equal(restored.navFuel,one.navFuel);assert.equal(restored.navPayload,one.navPayload);
    assert.deepEqual(Object.fromEntries(Object.entries(restored.rows).map(([key,row])=>[key,row.value])),
        Object.fromEntries(Object.entries(one.rows).map(([key,row])=>[key,row.value])));
    await evaluate(`includeReturnFuel.checked=true;includeReturnFuel.dispatchEvent(new Event('change'));openPrintComposer.click();
        for(const e of document.querySelectorAll('[data-print-item]')){e.checked=['navlog','navigationCalculations','fuelEstimate'].includes(e.dataset.printItem);e.dispatchEvent(new Event('change',{bubbles:true}));}`);
    await until(`!printComposedDocuments.disabled || printCompositionErrors.textContent.length>0`);assert.equal(await evaluate(`printCompositionErrors.textContent`),'');
    assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.getElementById('calculationWorksheet').textContent===document.getElementById('calculationWorksheet').textContent`),true);
    const html=await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.documentElement.outerHTML`);
    const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();const preview=await connect(tabs.find(t=>t.id===targetId).webSocketDebuggerUrl);clients.push(preview);
    await preview.send('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(html)});document.close();document.fonts.ready`,awaitPromise:true});
    const pdf=await preview.send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});const bytes=Buffer.from(pdf.data,'base64');fs.writeFileSync(path.join(output,'roundtrip-navlog-calculations.pdf'),bytes);
    const pdfjs=await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');const task=pdfjs.getDocument({data:new Uint8Array(bytes)}),pdfDoc=await task.promise;let text='';
    for(let i=1;i<=pdfDoc.numPages;i++){const p=await pdfDoc.getPage(i);const t=(await p.getTextContent()).items.map(e=>e.str).join(' ');assert.ok(t.trim());text+=t;}
    assert.ok(text.includes('MASSE AU DÉCOLLAGE'));assert.ok(text.includes('Roulage retour'));assert.ok(text.includes(round.navPayload));
    console.log(JSON.stringify({output,oneWay:{fuel:one.navFuel,payload:one.navPayload},roundTrip:{fuel:round.navFuel,payload:round.navPayload},aircraft,returnTaxiAddedL:3,fuelMassAddedKg:2.1,restoredExactly:true,printParity:true,pdfPages:pdfDoc.numPages}));await task.destroy();
};
harness=harness.slice(0,start)+check.toString().slice(check.toString().indexOf('{')+1,-1)+harness.slice(end);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(harness,filename);
