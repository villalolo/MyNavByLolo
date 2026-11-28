"use strict";
// CODEX-090: POST /api/shutdown and the toolbar "Quitter" client flow.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server.js");

const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(predicate, timeoutMs = 2000) {
    const start = Date.now();
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for condition");
        await new Promise(resolve => setTimeout(resolve, 10));
    }
}

async function startServer(t, options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mynavai-shutdown-"));
    const calls = [];
    const server = createServer({ root, ignCachePath: path.join(root, "ign.mbtiles"), onShutdown: () => calls.push(Date.now()),
        meteoFranceAuthenticator: { getApiKeyStatus: async () => ({ status: "missing" }), close: async () => { calls.authClosed = true; } },
        ...options });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        if (server.listening) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        fs.rmSync(root, { recursive: true, force: true });
    });
    return { server, base, calls };
}

const post = (base, body, headers = {}) => fetch(`${base}/api/shutdown`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
});

test("shutdown endpoint rejects GET and foreign origins without stopping", async t => {
    const { server, base, calls } = await startServer(t);
    const get = await fetch(`${base}/api/shutdown`);
    assert.equal(get.status, 405);
    const foreign = await post(base, {}, { Origin: "http://evil.example" });
    assert.equal(foreign.status, 403);
    const crossSite = await post(base, {}, { "Sec-Fetch-Site": "cross-site" });
    assert.equal(crossSite.status, 403);
    const invalid = await post(base, { force: "yes" });
    assert.equal(invalid.status, 422);
    const plain = await fetch(`${base}/api/shutdown`, { method: "POST", body: "{}" });
    assert.equal(plain.status, 415);
    await tick();
    assert.equal(calls.length, 0);
    assert.equal(server.listening, true);
});

test("POST responds 202, then closes resources and calls onShutdown exactly once", async t => {
    const { server, base, calls } = await startServer(t);
    const response = await post(base, {});
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { shuttingDown: true });
    await waitFor(() => calls.length === 1);
    assert.equal(server.listening, false);
    assert.equal(calls.authClosed, true);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(calls.length, 1);
    await assert.rejects(fetch(`${base}/api/routes`));
});

test("a second POST during shutdown does not call onShutdown twice", async t => {
    let releaseAuth;
    const authClosing = new Promise(resolve => { releaseAuth = resolve; });
    const { server, base, calls } = await startServer(t, {
        meteoFranceAuthenticator: { getApiKeyStatus: async () => ({}), close: () => authClosing }
    });
    const first = post(base, {});
    const second = post(base, {});
    const statuses = await Promise.allSettled([first, second]);
    const fulfilled = statuses.filter(result => result.status === "fulfilled").map(result => result.value.status);
    assert.ok(fulfilled.includes(202));
    for (const status of fulfilled) assert.equal(status, 202);
    releaseAuth();
    await waitFor(() => calls.length >= 1);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(calls.length, 1);
    assert.equal(server.listening, false);
});

test("hard fallback calls onShutdown when a resource hangs", async t => {
    const { base, calls } = await startServer(t, {
        shutdownTimeoutMs: 100,
        meteoFranceAuthenticator: { getApiKeyStatus: async () => ({}), close: () => new Promise(() => {}) }
    });
    assert.equal((await post(base, {})).status, 202);
    await waitFor(() => calls.length === 1);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(calls.length, 1);
});

test("an active IGN offline download returns 409 unless forced; a paused job does not block", async t => {
    const pending = [];
    const { base, calls, server } = await startServer(t, {
        ignFetchImpl: () => new Promise((resolve, reject) => pending.push(reject))
    });
    t.after(() => { for (const reject of pending) reject(new Error("released")); });
    const body = { route: [{ latitude: 43.6, longitude: 3.9 }], corridorKm: 1, zooms: [6] };
    const start = await fetch(`${base}/api/ign/offline/start`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    assert.equal(start.status, 202);
    assert.equal((await start.json()).state, "running");

    const blocked = await post(base, {});
    assert.equal(blocked.status, 409);
    const blockedBody = await blocked.json();
    assert.deepEqual(blockedBody.activeJobs, ["Téléchargement satellite IGN hors connexion"]);
    assert.equal(typeof blockedBody.error, "string");
    await tick();
    assert.equal(calls.length, 0);
    assert.equal(server.listening, true);

    const paused = await fetch(`${base}/api/ign/offline/pause`, { method: "POST" });
    assert.equal((await paused.json()).state, "paused");
    const afterPause = await post(base, {});
    assert.equal(afterPause.status, 202);
    await waitFor(() => calls.length === 1);
});

test("force:true stops despite an active IGN offline download", async t => {
    const pending = [];
    const { base, calls } = await startServer(t, {
        ignFetchImpl: () => new Promise((resolve, reject) => pending.push(reject))
    });
    t.after(() => { for (const reject of pending) reject(new Error("released")); });
    await fetch(`${base}/api/ign/offline/start`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route: [{ latitude: 43.6, longitude: 3.9 }], corridorKm: 1, zooms: [6] }) });
    assert.equal((await post(base, {})).status, 409);
    const forced = await post(base, { force: true });
    assert.equal(forced.status, 202);
    await waitFor(() => calls.length === 1);
});

test("an active AROME GRIB update returns 409 with its label until forced", async t => {
    const pending = [];
    const { base, calls } = await startServer(t, {
        aromeFetchImpl: () => new Promise((resolve, reject) => pending.push(reject))
    });
    t.after(() => { for (const reject of pending) reject(new Error("released")); });
    const update = await fetch(`${base}/api/arome/update`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runTime: "2026-11-28T03:00:00Z", groups: ["00H06H"] }) });
    assert.equal(update.status, 202);
    const blocked = await post(base, {});
    assert.equal(blocked.status, 409);
    assert.deepEqual((await blocked.json()).activeJobs, ["Mise à jour GRIB AROME"]);
    assert.equal((await post(base, { force: true })).status, 202);
    await waitFor(() => calls.length === 1);
});

// ---------- client (DOM stub) ----------

function clientStub({ confirms = [], responses = [] } = {}) {
    const asked = [], requests = [];
    const elements = new Map();
    const element = tag => {
        const node = { tagName: tag, children: [], attributes: {}, textContent: "", id: "", handlers: {},
            append(...nodes) { this.children.push(...nodes); },
            replaceChildren(...nodes) { this.children = [...nodes]; },
            setAttribute(name, value) { this.attributes[name] = value; },
            addEventListener(type, handler) { this.handlers[type] = handler; } };
        return node;
    };
    const body = element("body");
    body.children.push(element("main"));
    for (const id of ["quitApp", "status"]) { const node = element(id === "quitApp" ? "button" : "span"); node.id = id; elements.set(id, node); }
    elements.get("status").textContent = "Prêt";
    const document = { body, createElement: element, getElementById: id => elements.get(id) || null };
    let closed = 0;
    const window = {
        confirm: message => { asked.push(message); return confirms.length ? confirms.shift() : true; },
        close: () => { closed++; },
        fetch: async (url, options) => {
            requests.push({ url, options, body: JSON.parse(options.body) });
            const next = responses.shift();
            if (next instanceof Error) throw next;
            return { status: next.status, ok: next.status >= 200 && next.status < 300, json: async () => next.body };
        }
    };
    return { window, document, asked, requests, elements, get closed() { return closed; } };
}

test("client: cancel does nothing", async () => {
    const { installQuitButton, QUIT_CONFIRM_MESSAGE } = await import("../js/app-quit.mjs");
    const ui = clientStub({ confirms: [false] });
    installQuitButton({ window: ui.window, document: ui.document });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "cancelled");
    assert.deepEqual(ui.asked, [QUIT_CONFIRM_MESSAGE]);
    assert.equal(ui.requests.length, 0);
    assert.equal(ui.closed, 0);
    assert.equal(ui.document.body.children[0].tagName, "main");
});

test("client: 202 replaces the page with the stopped message and closes the tab", async () => {
    const { installQuitButton, STOPPED_MESSAGE } = await import("../js/app-quit.mjs");
    const ui = clientStub({ responses: [{ status: 202, body: { shuttingDown: true } }] });
    installQuitButton({ window: ui.window, document: ui.document });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "stopped");
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.requests[0].url, "/api/shutdown");
    assert.equal(ui.requests[0].options.method, "POST");
    assert.equal(ui.requests[0].options.headers["Content-Type"], "application/json");
    assert.deepEqual(ui.requests[0].body, {});
    assert.equal(ui.document.body.children.length, 1);
    assert.equal(ui.document.body.children[0].textContent, STOPPED_MESSAGE);
    assert.equal(ui.closed, 1);
});

test("client: 409 lists active jobs and resends with force when confirmed", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const ui = clientStub({ confirms: [true, true], responses: [
        { status: 409, body: { error: "busy", activeJobs: ["Mise à jour GRIB AROME"] } },
        { status: 202, body: { shuttingDown: true } }] });
    installQuitButton({ window: ui.window, document: ui.document });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "stopped");
    assert.equal(ui.asked.length, 2);
    assert.match(ui.asked[1], /Mise à jour GRIB AROME/);
    assert.deepEqual(ui.requests.map(r => r.body), [{}, { force: true }]);
    assert.equal(ui.closed, 1);
});

test("client: declining the job warning keeps the app", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const ui = clientStub({ confirms: [true, false], responses: [
        { status: 409, body: { error: "busy", activeJobs: ["Téléchargement satellite IGN hors connexion"] } }] });
    installQuitButton({ window: ui.window, document: ui.document });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "cancelled");
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.closed, 0);
    assert.equal(ui.document.body.children[0].tagName, "main");
});

test("client: HTTP and network errors are shown in #status and keep the app", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const ui = clientStub({ responses: [{ status: 403, body: { error: "Origine interdite" } }] });
    installQuitButton({ window: ui.window, document: ui.document });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "error");
    assert.match(ui.elements.get("status").textContent, /HTTP 403.*Origine interdite/);
    assert.equal(ui.closed, 0);
    assert.equal(ui.document.body.children[0].tagName, "main");

    const offline = clientStub({ responses: [new TypeError("Failed to fetch")] });
    installQuitButton({ window: offline.window, document: offline.document });
    assert.equal(await offline.elements.get("quitApp").handlers.click(), "error");
    assert.match(offline.elements.get("status").textContent, /Failed to fetch/);
    assert.equal(offline.closed, 0);
});
