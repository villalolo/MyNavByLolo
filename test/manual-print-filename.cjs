// Real Chrome Save as PDF acceptance. Kiosk printing saves without a file picker.
// Run on Windows: node test/manual-print-filename.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('../server.js');

const expectedTitle = 'BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007';
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'mynavai-print-filename-'));
const profile = path.join(output, 'profile');
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
const appState = JSON.stringify({ version: 2, selectedDestinationId: 'Save as PDF',
    recentDestinations: [{ id: 'Save as PDF', origin: 'local', account: '' }] });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    download: { default_directory: output, prompt_for_download: false },
    savefile: { default_directory: output },
    printing: { print_preview_sticky_settings: { appState } }
}));
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
    '--kiosk-printing', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1000',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'
], { windowsHide: false, stdio: 'ignore' });
const server = createServer();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
    let ws;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const portFile = path.join(profile, 'DevToolsActivePort');
        for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await delay(100);
        const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
        let id = 0;
        const pending = new Map();
        ws.onmessage = ({ data }) => { const message = JSON.parse(data); if (!message.id) return;
            const item = pending.get(message.id); pending.delete(message.id);
            message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); };
        const send = (method, params = {}) => new Promise((resolve, reject) => {
            pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
        const evaluate = async expression => {
            const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
            return result.result.value;
        };
        const until = async (expression, attempts = 600) => {
            for (let i = 0; i < attempts; i++) { if (await evaluate(expression)) return; await delay(100); }
            const state = await evaluate(`({url:location.href,title:document.title,status:document.getElementById('status')?.textContent,zoom:document.getElementById('zoomIndicator')?.textContent,route:document.getElementById('routeName')?.value,printStatus:document.getElementById('printCompositionStatus')?.textContent,printErrors:document.getElementById('printCompositionErrors')?.textContent,sia:window.MyNavAISiaDiagnostics?.status(),body:document.body?.textContent.slice(0,200)})`);
            throw new Error(`Timed out: ${expression} / ${JSON.stringify(state)}`);
        };
        await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
        await send('Page.bringToFront');
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
        await until(`Boolean(window.MyNavAISiaDiagnostics) && Boolean(document.getElementById('loadRoute'))`, 300);

        const departure = JSON.parse(fs.readFileSync('nav/saved-routes/Bezier-Candi.json', 'utf8'));
        const arrival = JSON.parse(fs.readFileSync('nav/saved-routes/Candi-Mat-Aero.json', 'utf8'));
        const route = { ...departure, name: 'LFMU vers LFMT — contrôle nom PDF', reverseRoute: false,
            waypoints: [departure.waypoints[0], arrival.waypoints.find(point => point.name === 'LFMT')] };
        assert.deepEqual(route.waypoints.map(point => point.name), ['LFMU', 'LFMT']);
        await evaluate(`(() => {
            window.printFilenameFixture = ${JSON.stringify(route)};
            const originalFetch = window.fetch;
            window.fetch = (url, options) => String(url).endsWith('/api/routes/Map-print-check.json')
                ? Promise.resolve(Response.json(window.printFilenameFixture)) : originalFetch(url, options);
            savedRoutes.add(new Option('LFMU vers LFMT', 'Map-print-check.json'));
            savedRoutes.value = 'Map-print-check.json'; loadRoute.click();
        })()`);
        await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
        await evaluate(`aircraftRegistration.value='JF-BOL';aircraftRegistration.dispatchEvent(new Event('input',{bubbles:true}));
            window.realPrintDate=Date;window.Date=class extends realPrintDate {
                constructor(...args){super(...(args.length?args:[2026,9,7,12]));}
                static now(){return new realPrintDate(2026,9,7,12).getTime();}
            };document.querySelector('[data-domain="imprimer"]').click();
            const map=document.querySelector('[data-print-item="map"]');map.checked=false;map.dispatchEvent(new Event('change',{bubbles:true}));`);
        await until(`!printComposedDocuments.disabled`, 200);
        assert.equal(await evaluate(`document.title`), 'LoloNavLog');
        assert.equal(await evaluate(`printCompositionPreview.querySelector('iframe').contentDocument.title`), expectedTitle);

        await evaluate(`window.printFilenameEvents=[];(() => {
            const child=printCompositionPreview.querySelector('iframe').contentWindow;
            child.addEventListener('beforeprint',()=>printFilenameEvents.push({event:'beforeprint',main:document.title,iframe:child.document.title}));
            child.addEventListener('afterprint',()=>printFilenameEvents.push({event:'afterprint',main:document.title}));
            printComposedDocuments.click();
        })()`);
        const filename = `${expectedTitle}.pdf`;
        for (let i = 0; i < 120 && !fs.existsSync(path.join(output, filename)); i++) await delay(500);
        assert.ok(fs.existsSync(path.join(output, filename)), `Chrome did not save ${filename}`);
        await until(`document.title==='LoloNavLog' && printFilenameEvents.some(event=>event.event==='afterprint')`);
        const events = await evaluate(`printFilenameEvents`);
        assert.ok(events.some(event => event.event === 'beforeprint' && event.main === expectedTitle && event.iframe === expectedTitle), JSON.stringify(events));
        assert.equal(await evaluate(`document.title`), 'LoloNavLog');
        assert.ok(fs.statSync(path.join(output, filename)).size > 1000);
        assert.equal(fs.existsSync(path.join(output, 'LoloNavLog.pdf')), false);
        console.log(JSON.stringify({ output, filename, bytes: fs.statSync(path.join(output, filename)).size, events }));
    } finally {
        ws?.close(); chrome.kill();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(error => { console.error(error); chrome.kill(); process.exitCode = 1; });
