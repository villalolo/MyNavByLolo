// Reuse the isolated Chrome lifecycle; never save route changes.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const filename = path.join(__dirname, 'manual-map-print.cjs');
let harness = fs.readFileSync(filename, 'utf8');
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf('    } finally {', start);
const check = async function () {
    const saved = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'nav/saved-routes/Candi-Avigon-OL.json'), 'utf8'));
    await evaluate(`window.printFixture=${JSON.stringify(saved)};
        window.printFixture.reverseRoute=true;
        { const original=window.fetch; window.fetch=(url,options)=>String(url).endsWith('/api/routes/Map-print-check.json') ? Promise.resolve(Response.json(window.printFixture)) : original(url,options); }
        loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`window.print=()=>{}; windSpeed.value='15'; windSpeed.dispatchEvent(new Event('input'));
        emptyWeightKg.value='310'; emptyWeightKg.dispatchEvent(new Event('input'));
        maxTakeoffWeightKg.value='525'; maxTakeoffWeightKg.dispatchEvent(new Event('input'));
        fuelReserveL.value='10'; fuelReserveL.dispatchEvent(new Event('input'));
        taxiFuelReserveL.value='2'; taxiFuelReserveL.dispatchEvent(new Event('input'));
        includeReturnFuel.checked=true; includeReturnFuel.dispatchEvent(new Event('change'));`);
    const sharedFuelPlans = new Map();
    for (const [direction, planned] of [['return', false], ['return', true], ['forward', false], ['forward', true]]) {
        await evaluate(`reverseRoute.checked=${direction === 'return'}; reverseRoute.dispatchEvent(new Event('change'));
            includeReturnFuel.checked=${planned}; includeReturnFuel.dispatchEvent(new Event('change'));`);
        await evaluate('printNavigation.click()');
        await page.send('Emulation.setEmulatedMedia', {media:'print'});
        await page.send('Emulation.setDeviceMetricsOverride', {width:1032,height:740,deviceScaleFactor:1,mobile:false});
        const layout = await evaluate(`(() => {
            const measure=()=>[...document.querySelectorAll('.navigationPrintTable thead th')]
                .map(e=>({x:e.getBoundingClientRect().x,width:e.getBoundingClientRect().width}));
            const compact=measure();
            const nav=document.querySelector('.navigationPrintTable').getBoundingClientRect();
            const atis=[...document.querySelectorAll('.printAtis')].map(e=>{
                const r=e.getBoundingClientRect();
                return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,
                    blank:[...e.querySelectorAll('td')].every(c=>c.textContent === '')};
            });
            const style=document.createElement('style');
            // Reconstruct FIX1 widths without altering any live navigation data.
            style.textContent='.printRadio {width:0 !important}.printAltitude {width:26% !important}';
            document.head.appendChild(style);
            const original=measure();
            style.remove();
            const clipped=[...document.querySelectorAll('.navigationCompactCell, .printAtis th')].filter(e=>{
                const range=document.createRange(); range.selectNodeContents(e);
                const text=range.getBoundingClientRect(), cell=e.getBoundingClientRect();
                return text.left<cell.left || text.right>cell.right;
            }).map(e=>e.textContent);
            return {compact,original,clipped,atis,nav:{left:nav.left,top:nav.top,bottom:nav.bottom}};
        })()`);
        for (let i=0;i<6;i++) {
            assert.ok(Math.abs(layout.compact[i].width-layout.original[i].width)<0.2);
            assert.ok(Math.abs(layout.compact[i].x-layout.original[i].x)<0.2);
        }
        for (const i of [8,9]) {
            assert.ok(Math.abs(layout.compact[i].width-layout.original[i].width)<0.2);
            assert.ok(Math.abs(layout.compact[i].x-layout.original[i].x)<0.2);
        }
        assert.ok(layout.compact[6].width > layout.compact[5].width * 3);
        assert.ok(Math.abs(layout.compact[6].width + layout.compact[7].width - layout.original[7].width)<0.2);
        assert.deepEqual(layout.clipped, []);
        assert.equal(layout.atis.length, 2);
        for (const block of layout.atis) {
            assert.equal(block.blank, true);
            assert.ok(Math.abs(block.left-layout.nav.left)<0.1);
            assert.ok(Math.abs(block.right-(layout.compact[6].x+layout.compact[6].width))<0.2);
        }
        assert.ok(Math.abs(layout.atis[0].width-layout.atis[1].width)<0.1);
        assert.ok(Math.abs(layout.atis[0].height-layout.atis[1].height)<0.1);
        assert.ok(Math.abs(layout.nav.top-layout.atis[0].bottom-3*96/25.4)<0.2);
        assert.ok(Math.abs(layout.atis[1].top-layout.nav.bottom-3*96/25.4)<0.2);
        const snapshot = await evaluate(`({
            waypoints:document.querySelectorAll('.navigationWaypointRow').length,
            legs:document.querySelectorAll('.navigationLegRow').length,
            heading:[...document.querySelectorAll('.navigationPrintTable thead th')].slice(0,8).map(e=>e.textContent.trim()),
            rightHeading:[...document.querySelectorAll('.navigationPrintTable thead th')].slice(8).map(e=>e.textContent.trim()),
            total:[...document.querySelector('.navigationTotalRow').cells].map(e=>e.textContent),
            headerTotal:[totalDistance.textContent,totalTime.textContent],
            navigationType:printNavigationType.textContent,
            headerLabels:[...document.querySelectorAll('.printSummary dt')].map(e=>e.textContent),
            tables:document.querySelectorAll('.navigationPrintTable').length,
            columns:document.querySelectorAll('.navigationPrintTable col').length,
            note:document.getElementById('printNavigationNote'),
            radio:[...document.querySelectorAll('.navigationRadioCell')].map(e=>({text:e.textContent,height:e.getBoundingClientRect().height})),
            passageFuel:[...document.querySelectorAll('.navigationWaypointRow')].map(row=>[row.cells[6].textContent,row.cells[7].textContent]),
            values:[...document.querySelectorAll('.navigationLegRow')].map(row=>[...row.cells].map(e=>e.textContent)),
            waypointSpans:[...document.querySelectorAll('.navigationWaypointName')].map(e=>e.colSpan),
            waypointAlign:[...document.querySelectorAll('.navigationWaypointName')].map(e=>getComputedStyle(e).textAlign),
            handwriting:[...document.querySelectorAll('.navigationWaypointRow')].map(row=>({
                f:row.querySelector('.navigationFtaCell')?.textContent,
                a:row.querySelector('.navigationAtaCell')?.textContent,
                fAlign:getComputedStyle(row.querySelector('.navigationFtaCell')).textAlign,
                aAlign:getComputedStyle(row.querySelector('.navigationAtaCell')).textAlign
            })),
            distanceUnit:distanceUnit.value,
            fuelPlan:fuelPlanDisplay.textContent,
            printFuelPlan:printFuelPlan.textContent,
            printFuelPlanVisible:!printFuelPlanBlock.hidden,
            passengerWeight:passengerWeightDisplay.textContent,
            printPassengerWeight:printPassengerWeight.textContent,
            printPassengerWeightVisible:!printPassengerWeightBlock.hidden,
            banner:!printReturnRoute.hidden
        })`);
        assert.equal(snapshot.legs, snapshot.waypoints - 1);
        assert.deepEqual(snapshot.heading, ['', 'CM/RV', `DISTANCE(${snapshot.distanceUnit})`, 'ETE', 'FTA', 'ATA', 'RADIO', 'Altitude planifiée']);
        assert.equal(snapshot.radio.length, snapshot.waypoints);
        assert.ok(snapshot.radio.every(cell=>cell.text === '' && cell.height >= 9 * 96 / 25.4 - 1));
        assert.deepEqual(snapshot.rightHeading, ['Passage', 'E95(l)']);
        assert.deepEqual(snapshot.headerLabels, ['Immatriculation','TAS','Navigation :','Vent :','Dm',
            'Carburant total consommé','Devis carburant','Poids dispo']);
        assert.equal(snapshot.note, null);
        assert.deepEqual(snapshot.passageFuel, direction === 'forward'
            ? [['+00:00','0.0'],['+05:42','1.4'],['+12:58','3.2'],['+21:35','5.4'],['+26:12','6.6'],['+30:54','7.7']]
            : [['+00:00','0.0'],['+04:18','1.1'],['+08:31','2.1'],['+16:24','4.1'],['+23:03','5.8'],['+28:15','7.1']]);
        assert.equal(snapshot.navigationType, planned ? 'ALLER-RETOUR' : 'ALLER SIMPLE');
        assert.equal(snapshot.tables, 1);
        assert.equal(snapshot.columns, 10);
        for (const removed of ['Fb', 'Fv moyen', 'Consommation', 'Distance totale'])
            assert.ok(!snapshot.headerLabels.includes(removed));
        assert.deepEqual(snapshot.total.slice(0,4), ['', 'TOTAL', ...snapshot.headerTotal]);
        assert.ok(snapshot.waypointSpans.every(value => value === 3));
        assert.ok(snapshot.waypointAlign.every(value => value === 'center'));
        assert.ok(snapshot.values.every(values => values.length === 8 && values[0] === '' && values.slice(4).every(value => value === '')));
        assert.ok(snapshot.handwriting.every(value => value.f === 'F' && value.a === 'A' &&
            value.fAlign === 'left' && value.aAlign === 'left'));
        assert.equal(snapshot.printFuelPlanVisible, true);
        assert.equal(snapshot.printFuelPlan, snapshot.fuelPlan.replace(/^Devis carburant : /, ''));
        assert.equal(snapshot.printPassengerWeightVisible, true);
        assert.equal(snapshot.printPassengerWeight,
            snapshot.passengerWeight.replace(/^Poids disponible passagers : /, ''));
        if (!sharedFuelPlans.has(planned)) sharedFuelPlans.set(planned, snapshot.fuelPlan);
        else assert.equal(snapshot.fuelPlan, sharedFuelPlans.get(planned));
        assert.equal(snapshot.banner, direction === 'return');
        await page.send('Page.captureScreenshot', {format:'png'}).then(r =>
            fs.writeFileSync(path.join(output, direction + '-' + planned + '-navigation.png'), Buffer.from(r.data,'base64')));
        const pdf = await page.send('Page.printToPDF', {preferCSSPageSize:true, printBackground:true});
        const bytes = Buffer.from(pdf.data, 'base64');
        fs.writeFileSync(path.join(output, direction + '-' + planned + '-navigation.pdf'), bytes);
        const pdfjs = await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
        const loadingTask = pdfjs.getDocument({data:new Uint8Array(bytes)});
        const document = await loadingTask.promise;
        assert.equal(document.numPages, 1);
        await loadingTask.destroy();
        console.log(JSON.stringify({direction,planned,pages:1,layout,...snapshot}));
    }
    await evaluate(`maxTakeoffWeightKg.value='300'; maxTakeoffWeightKg.dispatchEvent(new Event('input'));
        printNavigation.click()`);
    const negative = await evaluate(`({screen:passengerWeightDisplay.textContent,
        screenClass:passengerWeightDisplay.className, print:printPassengerWeight.textContent,
        printClass:printPassengerWeight.className, printVisible:!printPassengerWeightBlock.hidden})`);
    assert.match(negative.screen, /-\d+\.\d kg$/);
    assert.equal(negative.screenClass, 'danger');
    assert.equal(negative.printClass, 'danger');
    assert.equal(negative.printVisible, true);
    await page.send('Page.captureScreenshot', {format:'png'}).then(r =>
        fs.writeFileSync(path.join(output, 'negative-passenger-weight.png'), Buffer.from(r.data,'base64')));
    // Longer in-memory route goes through the application's existing calculation pipeline.
    await evaluate(`(() => {
        const originals=printFixture.waypoints;
        printFixture.waypoints=Array.from({length:60},(_,i)=>({...originals[i%originals.length],id:'print-'+i,name:'Point '+(i+1)}));
        printFixture.reverseRoute=false;
        loadRoute.click();
    })()`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate('printNavigation.click()');
    await page.send('Page.printToPDF', {preferCSSPageSize:true, printBackground:true}).then(r =>
        fs.writeFileSync(path.join(output, 'multipage-navigation.pdf'), Buffer.from(r.data,'base64')));
    console.log(JSON.stringify({output}));
};
const body = check.toString().slice(check.toString().indexOf('{') + 1, -1);
harness = harness.slice(0,start) + body + harness.slice(end);
const runner = new Module(filename, module);
runner.filename = filename;
runner.paths = module.paths;
runner._compile(harness, filename);
