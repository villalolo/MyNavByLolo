// Browser-assisted visual check: real Chrome/PDF.js, no changes to saved routes.
// Run: node test/manual-map-print.cjs. Artifacts are written under the OS temp dir.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { createServer } = require('../server.js');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = event => {
        const data = JSON.parse(event.data);
        if (!data.id) return;
        const item = pending.get(data.id);
        pending.delete(data.id);
        data.error ? item.reject(new Error(JSON.stringify(data.error))) : item.resolve(data.result);
    };
    return { close: () => ws.close(), send(method, params = {}) {
        return new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
    } };
}

(async () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'mynavai-map-print-'));
    const server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
        '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
        '--remote-debugging-port=0', `--user-data-dir=${path.join(output, 'chrome')}`, 'about:blank'
    ], { windowsHide: true, stdio: 'ignore' });
    let browser;
    const clients = [];
    try {
        const portFile = path.join(output, 'chrome', 'DevToolsActivePort');
        for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(100);
        const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
        const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        browser = await connect(version.webSocketDebuggerUrl);
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = await connect(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
        clients.push(page);
        const evaluate = async expression => {
            const result = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
            return result.result.value;
        };
        const until = async expression => {
            for (let i = 0; i < 1200; i++) { if (await evaluate(expression)) return; await delay(100); }
            throw new Error('Timed out: ' + expression + ' / ' + await evaluate('document.getElementById("status")?.textContent'));
        };
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
        await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
        await until(`document.getElementById('zoomIndicator')?.textContent.includes('100%') && document.getElementById('status')?.textContent.includes('prête')`);
        await evaluate(`(() => {
            const route = { format:'mynavai-route',version:1,name:'Contrôle carte — Avignon',map:'marseille-2026.pdf',page:3,
                speedKt:90,fuelConsumptionLph:18,windDirectionTrueDeg:10,windSpeedKt:0,magneticDeclinationDeg:2,
                timerIntervalMinutes:1,timerStartWaypointId:'c',reverseRoute:true,
                waypoints:[{id:'a',name:'Départ',altitude:2500,altitudeReference:'QNH',x:850,y:1000},
                    {id:'b',name:'Milieu',altitude:65,altitudeReference:'FL',x:1100,y:700},
                    {id:'c',name:'Arrivée',altitude:800,altitudeReference:'QFE',x:1450,y:1050}] };
            const fetchOriginal = window.fetch;
            window.fetch = (url, options) => String(url).endsWith('/api/routes/Map-print-check.json')
                ? Promise.resolve(Response.json(route)) : fetchOriginal(url, options);
            const select = document.getElementById('savedRoutes');
            select.add(new Option(route.name,'Map-print-check.json'));
            select.value = 'Map-print-check.json';
            document.getElementById('loadRoute').click();
            // Capture the real print document before opening a native dialog.
            const append = document.body.appendChild.bind(document.body);
            document.body.appendChild = node => {
                const result = append(node);
                if (node.tagName === 'IFRAME') node.contentWindow.print = () => { window.printReady = true; };
                return result;
            };
        })()`);
        await until(`document.getElementById('status').textContent.includes('chargée') && !document.getElementById('loadRoute').disabled`);
        await evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
        console.log('Loaded test return route');
        const results = [];
        for (const [name, zoomClicks, x, y, filtersOff] of [
            ['normal', 0, 700, 500, false], ['zoom-pan-filtered', 2, 1700, 1000, true]
        ]) {
            if (!zoomClicks) {
                await evaluate(`document.getElementById('zoomReset').click()`);
                await evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
            }
            for (let n = 0; n < zoomClicks; n++) {
                await evaluate(`document.getElementById('zoomIn').click()`);
                await evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
            }
            await evaluate(`(() => { const viewer=document.getElementById('viewer'); viewer.scrollLeft=${x}; viewer.scrollTop=${y};
                ${filtersOff ? "document.getElementById('pdfFilterImages').click();" : ''} })()`);
            await delay(1200);
            await evaluate(`window.MyNavAIPdfDiagnostics.summarizePage3().then(() => true)`);
            console.log('Printing ' + name);
            const before = await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop],zoom:zoomIndicator.textContent,
                overlay:document.getElementById('waypointOverlay').outerHTML})`);
            await page.send('Page.captureScreenshot', { format: 'png' }).then(r => fs.writeFileSync(path.join(output, name + '-screen.png'), Buffer.from(r.data, 'base64')));
            await evaluate(`window.printReady=false; document.querySelector('[data-domain="imprimer"]').click();
                {const c=document.querySelector('[data-print-item="navlog"]');c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}));}`);
            await until(`!document.getElementById('printComposedDocuments').disabled || document.getElementById('printCompositionErrors').textContent.length>0`);
            await evaluate(`document.querySelector('.printCompositionFrame').contentWindow.print=()=>{window.printReady=true};document.getElementById('printComposedDocuments').click()`);
            await until(`window.printReady`);
            assert.equal(await evaluate('window.printReady'), true, await evaluate('document.getElementById("status").textContent'));
            await evaluate(`document.querySelector('[data-domain="carte"]').click()`);
            await delay(100);
            const after = await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop],zoom:zoomIndicator.textContent,
                overlay:document.getElementById('waypointOverlay').outerHTML})`);
            assert.deepEqual(after, before);
            const html = await evaluate(`document.querySelector('iframe').contentDocument.documentElement.outerHTML`);
            assert.ok(html.includes('ROUTE RETOUR'));
            assert.ok(!html.includes('contextPanel'));
            const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
            const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
            const preview = await connect(tabs.find(t => t.id === targetId).webSocketDebuggerUrl);
            clients.push(preview);
            await preview.send('Runtime.evaluate', { expression: `document.open();document.write(${JSON.stringify(html)});document.close();` });
            await preview.send('Runtime.evaluate', { expression: `document.querySelector('img').decode()`, awaitPromise: true });
            const pdf = await preview.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
            fs.writeFileSync(path.join(output, name + '.pdf'), Buffer.from(pdf.data, 'base64'));
            await preview.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false });
            await preview.send('Emulation.setEmulatedMedia', { media: 'print' });
            const screenshot = await preview.send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(path.join(output, name + '-preview.png'), Buffer.from(screenshot.data, 'base64'));
            results.push({ name, stateUnchanged: true, pdf: name + '.pdf' });
            console.log('Verified ' + name);
            await browser.send('Target.closeTarget', { targetId });
        }
        console.log(JSON.stringify({ output, results }));
    } finally {
        if (browser) { try { await browser.send('Browser.close'); } catch {} browser.close(); }
        for (const client of clients) client.close();
        chrome.kill();
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
