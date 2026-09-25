// Reuse the isolated Chrome/server/route setup and cleanup of the map-print check.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const filename = path.join(__dirname, 'manual-map-print.cjs');
const harness = fs.readFileSync(filename, 'utf8');
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf('    } finally {', start);
const check = async function () {
    await evaluate(`window.print=()=>{};
        windSpeed.value='15'; windSpeed.dispatchEvent(new Event('input'));
        timerStart.value='b'; timerStart.dispatchEvent(new Event('change'));
        reverseRoute.click();`);
    const snapshots = [];
    for (const reverse of [false, true]) {
        if (reverse) await evaluate(`reverseRoute.click()`);
        const snapshot = await evaluate(`(() => {
            printNavigation.click();
            return { ticks:document.querySelectorAll('.routeTimerTick').length,
                labels:[...document.querySelectorAll('.routeTimerLabel')].map(e=>e.textContent),
                fv:printAverageWindFactor.textContent, banner:!printReturnRoute.hidden,
                start:timerStart.value, time:printTime.textContent };
        })()`);
        assert.ok(snapshot.ticks > 0);
        assert.ok(snapshot.labels.includes('t=5'));
        assert.equal(snapshot.start, 'b');
        assert.equal(snapshot.banner, reverse);
        snapshots.push(snapshot);
        await page.send('Page.captureScreenshot', {format:'png'}).then(r =>
            fs.writeFileSync(path.join(output, `${reverse ? 'return' : 'forward'}-screen.png`), Buffer.from(r.data,'base64')));
    }
    assert.notEqual(snapshots[0].fv, snapshots[1].fv);
    const km = await evaluate(`(() => {
        distanceUnit.value='km'; distanceUnit.dispatchEvent(new Event('change')); printNavigation.click();
        return {fv:printAverageWindFactor.textContent,time:printTime.textContent};
    })()`);
    assert.ok(km.fv.endsWith('min/km'));
    assert.equal(km.time, snapshots[1].time);
    assert.ok(Math.abs(parseFloat(km.fv) - parseFloat(snapshots[1].fv) / 1.852) < 0.001);
    await page.send('Emulation.setEmulatedMedia', {media:'print'});
    await page.send('Page.captureScreenshot', {format:'png'}).then(r =>
        fs.writeFileSync(path.join(output, 'navigation-preview.png'), Buffer.from(r.data,'base64')));
    await page.send('Page.printToPDF', {preferCSSPageSize:true, printBackground:true}).then(r =>
        fs.writeFileSync(path.join(output, 'navigation.pdf'), Buffer.from(r.data,'base64')));
    console.log(JSON.stringify({output,snapshots,km}));
};
const body = check.toString().slice(check.toString().indexOf('{') + 1, -1);
const runner = new Module(filename, module);
runner.filename = filename;
runner.paths = module.paths;
runner._compile(harness.slice(0, start) + body + harness.slice(end), filename);
