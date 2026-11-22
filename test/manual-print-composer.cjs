// Isolated real Chrome acceptance; saved route/profile files are never written.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'manual-map-print.cjs'); let harness=fs.readFileSync(filename,'utf8');
const start=harness.indexOf("        console.log('Loaded test return route');"),end=harness.indexOf('    } finally {',start);
if(start<0||end<0) throw new Error('Browser harness changed');
const check=async function(){
    const saved=JSON.parse(fs.readFileSync('nav/saved-routes/Candi-Avigon-OL.json','utf8'));
    const longBody='OFFICIAL RESTRICTION DETAILS REMAIN UNCHANGED. '.repeat(260)+'END OF LONG OFFICIAL E FIELD.';
    const notamPayload={source:'SOFIA-Briefing',fetchedAt:'2026-10-07T10:00:00.000Z',mode:'raw',
        request:{requestedDepartureUtc:'2026-10-07T11:00:00.000Z',turningPoints:[],lowerFL:0,upperFL:999,radiusNm:30,halfCorridorNm:15},
        sofiaSummary:{departure:'LFNG',destination:'LFMV',turningPoints:'',lowerFL:0,upperFL:999,radiusNm:30,halfCorridorNm:15,rules:'Fixture'},
        reportedCount:3,parsedCount:3,complete:true,warnings:[],sections:[{heading:'EN-ROUTE',airport:'LFNG',categories:[{heading:'Avertissements',notams:[
            {officialId:'LFFA-A4367/26',rawText:'LFFA-A4367/26\nDU: 01/07/2026 00:00 AU: 08/07/2026 23:59\nA) LFML\nQ) LFMM / QWULW / IV / W / 000/115 / 4354N00513E005\nD) SR-SS\nE) MODIFICATION FREQ MARSEILLE PROVENCE — SUP AIP 208/26.\n'+longBody+'\nF) SFC\nG) FL115',a:'LFML'},
            {officialId:'LFFA-B1234/26',rawText:'LFFA-B1234/26\nDU: 01/07/2026 00:00 AU: 08/07/2026 23:59\nA) LFML\nQ) LFMM / QWULW / IV / W / 000/035 / 4354N00513E005\nE) SHORT VISIBLE NOTAM BODY.',a:'LFML'},
            {officialId:'LFFA-P5678/26',rawText:'LFFA-P5678/26\nDU: 01/07/2026 00:00 AU: PERM\nA) LFML\nQ) LFMM / QWULW / IV / W / 000/035 / 4354N00513E005\nE) PERMANENT NOTAM BODY.',a:'LFML'}
        ]}]}]};
    await evaluate(`window.composerRoute=${JSON.stringify(saved)}; window.weatherCalls=0;
        window.fixtureProfiles=[{filename:'Print-images.json',name:'Images masquées'},{filename:'Print-text.json',name:'Textes masqués'}];
        { const original=window.fetch; window.fetch=(url,options)=> {
            const u=String(url);
            if(u.endsWith('/api/routes/Map-print-check.json')) return Promise.resolve(Response.json(window.composerRoute));
            if(u==='/api/pdf-filter-profiles') return Promise.resolve(Response.json({profiles:window.fixtureProfiles}));
            if(u.startsWith('/api/pdf-filter-profiles/Print-')) return Promise.resolve(Response.json({filterState:{masters:{images:!u.includes('images'),vectors:true,text:!u.includes('text'),other:true}}}));
            if(u.startsWith('/api/weather')) {window.weatherCalls++;return Promise.resolve(Response.json({stations:['LFMT','LFMV','LFTW','LFME','LFMU'].map(id=>({id,
                metar:[{rawOb:id+' 041000Z 01010KT 9999 FEW020 18/12 Q1016',obsTime:'2026-10-04T10:00:00Z'}],
                taf:[{rawTAF:'TAF '+id+' 040800Z 0409/0515 01010KT 9999 SCT025 TEMPO 0410/0414 4000 SHRA',validTimeFrom:'2026-10-04T09:00:00Z'}]}))}));}
            return original(url,options);
        }; } loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`aircraftRegistration.value='F-JABC';aircraftRegistration.dispatchEvent(new Event('input',{bubbles:true}));`);
    await evaluate(`(() => {window.notamPayload=${JSON.stringify(notamPayload)};window.notamPayloadSnapshot=JSON.stringify(window.notamPayload);window.notamCalls=0;
        const original=window.fetch;window.fetch=(url,options)=>{if(String(url)==='/api/notam/sofia'){window.notamCalls++;return Promise.resolve(Response.json(window.notamPayload))}return original(url,options)};
        document.querySelector('[data-domain="notam"]').click();})()`);
    await until(`document.getElementById('notamStatus').textContent.includes('Terminé')`);
    await evaluate(`notamClearAllFilters.click();document.getElementById('notamPerm').checked=false;document.getElementById('notamPerm').dispatchEvent(new Event('change',{bubbles:true}));
        document.querySelectorAll('#notamView details').forEach(details=>details.open=false);`);
    assert.equal(await evaluate(`document.getElementById('notamPerm').checked`),false);
    assert.equal(await evaluate(`document.getElementById('notamVisibleCount').textContent`),'2');
    await evaluate(`document.querySelector('[data-domain="meteo"]').click()`);
    await until(`weatherCards.querySelector('pre') && !weatherStatus.textContent.includes('Chargement')`);
    const weatherText=await evaluate(`weatherCards.textContent`);
    await evaluate(`document.querySelector('[data-domain="carte"]').click();viewer.scrollLeft=300;viewer.scrollTop=450;`);await delay(500);
    const snapshot=()=>evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop],zoom:zoomIndicator.textContent,overlay:waypointOverlay.outerHTML,
        filters:[...document.querySelectorAll('.pdfFilterMenu input')].map(e=>[e.id,e.checked]),profile:savedPdfFilterProfiles.value,
        aircraft:[aircraftName.value,aircraftRegistration.value,aircraftSpeed.value,fuelConsumption.value],weather:weatherCards.textContent,
        route:[routeName.value,reverseRoute.checked],notamFilters:[notamPerm.checked,notamAllAltitudes.checked,notamAllDistances.checked],notamCalls,notamRaw:JSON.stringify(notamPayload)})`);
    const before=await snapshot();
    await evaluate(`window.composerPrintCalls=0;window.print=()=>{window.composerPrintCalls++};document.querySelector('[data-domain="imprimer"]').click()`);
    const ready=()=>until(`!printComposedDocuments.disabled || printCompositionErrors.textContent.length>0`);
    await ready(); assert.equal(await evaluate(`printCompositionErrors.textContent`),'');
    const documentTitle=await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.title`);
    assert.match(documentTitle,/^.+\(LFNG\)-.+\(LFMV\) F-JABC \d{8}$/);
    assert.equal(await evaluate(`document.title`),'LoloNavLog');
    assert.equal(await evaluate(`document.getElementById('navigationPrintSheet').textContent.includes('LoloNavLog')`),false);
    assert.equal(await evaluate(`document.querySelector('header strong').textContent`),'LoloNavLog');
    const docs=()=>evaluate(`[...printCompositionPreview.querySelector('iframe').contentDocument.querySelectorAll('[data-print-document]')].map(e=>e.dataset.printDocument)`);
    assert.deepEqual(await docs(),['navlog','map']);assert.equal(await evaluate(`window.composerPrintCalls`),0);
    const toggle=async(key,on)=>{await evaluate(`{const e=document.querySelector('[data-print-item="${key}"]');e.checked=${on};e.dispatchEvent(new Event('change',{bubbles:true}));}`);await ready();assert.equal(await evaluate(`printCompositionErrors.textContent`),'');};
    await toggle('notam',true);
    assert.deepEqual(await docs(),['navlog','notam','map']);
    const notamPreview=()=>evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.querySelector('.printNotam').textContent`);
    let printedNotam=await notamPreview();
    for(const value of ['LFFA-A4367/26','LFFA-B1234/26','DU: 01/07/2026 00:00','A) LFML','Q) LFMM','D) SR-SS','E) MODIFICATION FREQ MARSEILLE PROVENCE','F) SFC','G) FL115','SUP AIP 208/26','END OF LONG OFFICIAL E FIELD']) assert.ok(printedNotam.includes(value),value);
    assert.equal(printedNotam.includes('LFFA-P5678/26'),false);
    assert.equal(await evaluate(`[...notamView.querySelectorAll('details')].every(details=>!details.open)`),true);
    assert.equal(await evaluate(`notamCalls`),1);assert.equal(await evaluate(`JSON.stringify(notamPayload)===notamPayloadSnapshot`),true);
    await evaluate(`document.querySelector('[data-domain="notam"]').click();notamClearAllFilters.click();document.querySelectorAll('#notamView details').forEach(details=>details.open=false);document.querySelector('[data-domain="imprimer"]').click()`);
    await ready();printedNotam=await notamPreview();assert.ok(printedNotam.includes('LFFA-P5678/26'));
    assert.equal(await evaluate(`notamCalls`),1);assert.equal(await evaluate(`JSON.stringify(notamPayload)===notamPayloadSnapshot`),true);
    await evaluate(`document.querySelector('[data-domain="notam"]').click();document.getElementById('notamPerm').checked=false;document.getElementById('notamPerm').dispatchEvent(new Event('change',{bubbles:true}));
        document.querySelectorAll('#notamView details').forEach(details=>details.open=false);document.querySelector('[data-domain="imprimer"]').click()`);
    await ready();printedNotam=await notamPreview();assert.equal(printedNotam.includes('LFFA-P5678/26'),false);
    assert.equal(await evaluate(`notamCalls`),1);
    for(const key of ['weather','aircraft','profile:Print-images.json','profile:Print-text.json','navigationCalculations','fuelEstimate']) await toggle(key,true);
    const ordered=['navlog','weather','notam','aircraft','map','profile:Print-images.json','profile:Print-text.json','calculations'];assert.deepEqual(await docs(),ordered);
    assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.getElementById('navigationPrintSheet').textContent===document.getElementById('navigationPrintSheet').textContent`),true);
    assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.getElementById('calculationWorksheet').textContent===document.getElementById('calculationWorksheet').textContent`),true);
    assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.querySelector('.printWeather').textContent.includes(weatherCards.textContent)`),true);
    const images=await evaluate(`[...printCompositionPreview.querySelector('iframe').contentDocument.querySelectorAll('.mapPrintDocument img')].map(e=>({src:e.src,width:e.style.width,height:e.style.height}))`);
    assert.equal(images.length,3);assert.equal(images[0].width,images[1].width);assert.equal(images[0].height,images[2].height);
    assert.notEqual(images[0].src,images[1].src);assert.notEqual(images[0].src,images[2].src);
    await toggle('profile:Print-text.json',false);assert.deepEqual(await docs(),ordered.filter(k=>k!=='profile:Print-text.json'));
    await toggle('weather',false);assert.equal((await docs()).includes('weather'),false);await toggle('weather',true);
    assert.equal(await evaluate(`getComputedStyle(document.getElementById('toolbar')).display!=='none' && getComputedStyle(contextPanel).display!=='none' && printComposerView.scrollHeight>printComposerView.clientHeight`),true);
    const frameSize=await evaluate(`(()=>{const f=printCompositionPreview.querySelector('iframe');return {width:f.clientWidth,height:f.clientHeight,documentWidth:f.contentDocument.documentElement.scrollWidth,documentHeight:f.contentDocument.documentElement.scrollHeight}})()`);
    assert.ok(frameSize.documentHeight<=frameSize.height+1,JSON.stringify(frameSize));
    assert.ok(frameSize.documentWidth<=frameSize.width+1,JSON.stringify(frameSize));
    await page.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'composer-screen.png'),Buffer.from(r.data,'base64')));
    await evaluate(`printCompositionPreview.querySelector('iframe').contentWindow.print=()=>{window.composerPrintCalls++;window.composerFrameTitle=printCompositionPreview.querySelector('iframe').contentDocument.title;window.composerMainTitle=document.title};printComposedDocuments.click()`);await delay(100);
    assert.equal(await evaluate(`window.composerPrintCalls`),1);
    assert.equal(await evaluate(`window.composerFrameTitle`),documentTitle);
    assert.equal(await evaluate(`window.composerMainTitle`),documentTitle);
    assert.equal(await evaluate(`document.title`),documentTitle);
    await evaluate(`printCompositionPreview.querySelector('iframe').contentWindow.dispatchEvent(new Event('afterprint'))`);
    assert.equal(await evaluate(`document.title`),'LoloNavLog');
    const html=await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.documentElement.outerHTML`);
    assert.ok(!html.includes('contextPanel'));assert.ok(!html.includes('printDocumentSelection'));
    const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
    const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const preview=await connect(tabs.find(t=>t.id===targetId).webSocketDebuggerUrl);clients.push(preview);
    await preview.send('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(html)});document.close();Promise.all([...document.images].map(e=>e.decode())).then(()=>document.fonts.ready)`,awaitPromise:true});
    const pdf=await preview.send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
    const bytes=Buffer.from(pdf.data,'base64');fs.writeFileSync(path.join(output,'composed-documents.pdf'),bytes);
    const pdfjs=await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');const task=pdfjs.getDocument({data:new Uint8Array(bytes)}),documentPdf=await task.promise;
    const pages=[];for(let i=1;i<=documentPdf.numPages;i++){const p=await documentPdf.getPage(i);const text=(await p.getTextContent()).items.map(e=>e.str).join(' ');assert.ok(text.trim());pages.push({orientation:p.view[2]>p.view[3]?'landscape':'portrait',text});}
    assert.equal(pages[0].orientation,'landscape');assert.ok(pages.some(p=>p.orientation==='portrait'));assert.ok(documentPdf.numPages>6);
    assert.ok(!pages[0].text.includes('LoloNavLog'));
    const all=pages.map(p=>p.text).join(' ');for(const text of ['METAR','TAF','NOTAM','LFFA-A4367/26','END OF LONG OFFICIAL E FIELD','SUP AIP 208/26','DONNÉES APPAREIL','TOTAL NAVIGATION','DEVIS CARBURANT','Images masquées']) assert.ok(all.includes(text),text);
    assert.ok(!all.includes('Textes masqués'));assert.ok(!all.includes('Actualiser l’aperçu'));
    await preview.send('Emulation.setEmulatedMedia',{media:'print'});await preview.send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(output,'composer-print.png'),Buffer.from(r.data,'base64')));
    await task.destroy();
    await page.send('Page.bringToFront');
    await toggle('profile:Print-text.json',true);await evaluate(`window.fixtureProfiles=window.fixtureProfiles.slice(0,1);refreshPrintPreview.click()`);await ready();
    assert.equal((await docs()).includes('profile:Print-text.json'),false);
    const requests=await evaluate(`window.weatherCalls`);assert.ok(requests>0);assert.equal(await evaluate(`notamCalls`),1);
    await evaluate(`document.querySelector('[data-domain="carte"]').click()`);await delay(200);assert.deepEqual(await snapshot(),before);
    assert.equal(await evaluate(`window.weatherCalls`),requests);
    const beziers=JSON.parse(fs.readFileSync('nav/saved-routes/Bezier-Candi.json','utf8'));
    const montpellier=JSON.parse(fs.readFileSync('nav/saved-routes/Candi-Mat-Aero.json','utf8'));
    const acceptanceRoute={...beziers,name:'LFMU vers LFMT — contrôle titre',reverseRoute:false,
        waypoints:[beziers.waypoints[0],montpellier.waypoints.find(point=>point.name==='LFMT')]};
    assert.deepEqual(acceptanceRoute.waypoints.map(point=>point.name),['LFMU','LFMT']);
    await evaluate(`window.composerRoute=${JSON.stringify(acceptanceRoute)};savedRoutes.value='Map-print-check.json';loadRoute.click()`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`aircraftRegistration.value='JF-BOL';aircraftRegistration.dispatchEvent(new Event('input',{bubbles:true}));
        window.realPrintDate=Date;window.Date=class extends realPrintDate {
            constructor(...args){super(...(args.length?args:[2026,9,7,12]));}
            static now(){return new realPrintDate(2026,9,7,12).getTime();}
        };document.querySelector('[data-domain="imprimer"]').click()`);
    await ready();
    const acceptanceTitle='BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007';
    assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.title`),acceptanceTitle);
    assert.equal(await evaluate(`document.getElementById('navigationPrintSheet').textContent.includes('LoloNavLog')`),false);
    assert.equal(await evaluate(`document.querySelector('header strong').textContent`),'LoloNavLog');
    await evaluate(`printCompositionPreview.querySelector('iframe').contentWindow.print=()=>{window.acceptancePrintedTitles=[document.title,printCompositionPreview.querySelector('iframe').contentDocument.title]};printComposedDocuments.click()`);
    await until(`Array.isArray(window.acceptancePrintedTitles)`);
    assert.deepEqual(await evaluate(`window.acceptancePrintedTitles`),[acceptanceTitle,acceptanceTitle]);
    assert.equal(await evaluate(`document.title`),acceptanceTitle);
    await evaluate(`printCompositionPreview.querySelector('iframe').contentWindow.dispatchEvent(new Event('afterprint'))`);
    assert.equal(await evaluate(`document.title`),'LoloNavLog');
    await evaluate(`window.dispatchEvent(new Event('beforeprint'))`);
    assert.equal(await evaluate(`document.title`),acceptanceTitle);
    await evaluate(`window.dispatchEvent(new Event('afterprint'))`);
    assert.equal(await evaluate(`document.title`),'LoloNavLog');
    const acceptanceHtml=await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.documentElement.outerHTML`);
    await preview.send('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(acceptanceHtml)});document.close();Promise.all([...document.images].map(e=>e.decode())).then(()=>document.fonts.ready)`,awaitPromise:true});
    const acceptancePdf=await preview.send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
    const acceptanceFilename=acceptanceTitle+'.pdf';
    fs.writeFileSync(path.join(output,acceptanceFilename),Buffer.from(acceptancePdf.data,'base64'));
    const titlePdfTask=pdfjs.getDocument({data:new Uint8Array(Buffer.from(acceptancePdf.data,'base64'))}),titlePdf=await titlePdfTask.promise;
    const titlePage=(await (await titlePdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
    assert.ok(titlePage.trim());assert.ok(!titlePage.includes('LoloNavLog'));
    await titlePdfTask.destroy();
    await evaluate(`window.Date=window.realPrintDate;delete window.realPrintDate`);
    console.log(JSON.stringify({output,documentTitle,documents:ordered.filter(k=>k!=='profile:Print-text.json'),pdfPages:pages.length,pages:pages.map(p=>({orientation:p.orientation,start:p.text.slice(0,100)})),statePreserved:true,parity:true,weatherRequests:requests,acceptanceTitle,acceptanceFilename}));
};
harness=harness.slice(0,start)+check.toString().slice(check.toString().indexOf('{')+1,-1)+harness.slice(end);
const runner=new Module(filename,module);runner.filename=filename;runner.paths=module.paths;runner._compile(harness,filename);
