// Uses the existing isolated Chrome lifecycle; loads a saved route read-only.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const filename = path.join(__dirname, 'manual-map-print.cjs');
const harness = fs.readFileSync(filename, 'utf8');
const start = harness.indexOf('        await evaluate(`(() => {');
const end = harness.indexOf('    } finally {', start);
const check = async function () {
    await until(`savedRoutes.options.length > 1`);
    await evaluate(`savedRoutes.value='Candi-Avigon-OL.json'; loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
    if (process.env.TIMER_START_MODE === 'middle') {
        await evaluate(`timerStart.selectedIndex=2; timerStart.dispatchEvent(new Event('change'))`);
    }
    const results = [];
    for (const direction of ['normal', 'reverse', 'restored']) {
        if (direction !== 'normal') await evaluate(`reverseRoute.click()`);
        await delay(300);
        results.push(await evaluate(`({direction:${JSON.stringify(direction)}, count:timerStart.options.length,
            startIndex:timerStart.selectedIndex,
            start:timerStart.value, startName:timerStart.selectedOptions[0].textContent,
            svgTicks:document.querySelectorAll('.routeTimerTick').length,
            labels:[...document.querySelectorAll('.routeTimerLabel')].map(e=>e.textContent)})`));
        await page.send('Page.captureScreenshot', {format:'png'}).then(r =>
            fs.writeFileSync(path.join(output, direction + '.png'), Buffer.from(r.data,'base64')));
    }
    assert.ok(results.every(r => r.svgTicks > 0 && r.labels.includes('t=5')));
    assert.equal(results[0].svgTicks, results[2].svgTicks);
    assert.equal(results[0].start, results[2].start);
    if (process.env.TIMER_START_MODE === 'middle') {
        assert.equal(results[0].start, results[1].start);
    } else {
        assert.ok(results.every(r => r.startIndex === 0));
        assert.notEqual(results[0].start, results[1].start);
    }
    console.log(JSON.stringify({output,results}));
};
const body = check.toString().slice(check.toString().indexOf('{') + 1, -1);
const runner = new Module(filename, module);
runner.filename = filename;
runner.paths = module.paths;
runner._compile(harness.slice(0, start) + body + harness.slice(end), filename);
