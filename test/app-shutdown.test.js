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

// ---------- CODEX-091: quit dialog actions (injected callbacks) ----------

function actionClient(action, { saveResult = true, responses = [{ status: 202, body: { shuttingDown: true } }] } = {}) {
    const ui = clientStub({ responses });
    ui.saveCalls = 0;
    ui.options = { chooseQuitAction: async () => action, saveSession: async () => { ui.saveCalls++; return saveResult; } };
    return ui;
}

test("client dialog: dirty → Sauver et quitter saves, then shuts down", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const ui = actionClient("save");
    installQuitButton({ window: ui.window, document: ui.document, ...ui.options });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "stopped");
    assert.equal(ui.saveCalls, 1);
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.closed, 1);
    assert.equal(ui.asked.length, 0, "no window.confirm when the dialog is supplied");
});

test("client dialog: failed save or declined overwrite does not shut down", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    // saveSession() returns false both for validation errors and for a declined overwrite confirm.
    for (const label of ["validation error", "overwrite declined"]) {
        const ui = actionClient("save", { saveResult: false });
        installQuitButton({ window: ui.window, document: ui.document, ...ui.options });
        assert.equal(await ui.elements.get("quitApp").handlers.click(), "save-failed", label);
        assert.equal(ui.saveCalls, 1);
        assert.equal(ui.requests.length, 0, label);
        assert.equal(ui.closed, 0);
        assert.equal(ui.document.body.children[0].tagName, "main");
    }
});

test("client dialog: Quitter sans sauver shuts down without saving; Annuler does nothing", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const discard = actionClient("discard");
    installQuitButton({ window: discard.window, document: discard.document, ...discard.options });
    assert.equal(await discard.elements.get("quitApp").handlers.click(), "stopped");
    assert.equal(discard.saveCalls, 0);
    assert.equal(discard.requests.length, 1);

    for (const action of ["cancel", undefined, "unexpected"]) {
        const cancel = actionClient(action);
        installQuitButton({ window: cancel.window, document: cancel.document, ...cancel.options });
        assert.equal(await cancel.elements.get("quitApp").handlers.click(), "cancelled");
        assert.equal(cancel.saveCalls, 0);
        assert.equal(cancel.requests.length, 0);
        assert.equal(cancel.closed, 0);
    }
});

test("client dialog: save succeeds, then the 409 job confirm still applies", async () => {
    const { installQuitButton } = await import("../js/app-quit.mjs");
    const ui = actionClient("save", { responses: [{ status: 409, body: { activeJobs: ["Mise à jour GRIB AROME"] } }] });
    ui.window.confirm = message => { ui.asked.push(message); return false; };
    installQuitButton({ window: ui.window, document: ui.document, ...ui.options });
    assert.equal(await ui.elements.get("quitApp").handlers.click(), "cancelled");
    assert.equal(ui.saveCalls, 1);
    assert.match(ui.asked[0], /Mise à jour GRIB AROME/);
    assert.equal(ui.closed, 0);
});

function dialogStub() {
    const parts = {};
    for (const name of ["unsaved", "route", "clean", "save", "discard", "cancel"])
        parts[name] = { hidden: false, textContent: "", focused: false, focus() { this.focused = true; } };
    parts.discard.textContent = "Quitter sans sauver";
    const dialog = { returnValue: "x", open: false, listeners: {},
        querySelector: selector => parts[selector.match(/data-quit="(\w+)"/)[1]],
        addEventListener(type, handler) { this.listeners[type] = handler; },
        showModal() { this.open = true; },
        close(value = "") { this.returnValue = value; this.open = false; this.listeners.close?.(); } };
    return { dialog, parts };
}

test("quit dialog: dirty variant shows the warning, route name and three buttons", async () => {
    const { openQuitDialog } = await import("../js/app-quit.mjs");
    const { dialog, parts } = dialogStub();
    const choice = openQuitDialog({ dialog, dirty: true, routeName: "" });
    assert.equal(dialog.open, true);
    assert.equal(dialog.returnValue, "");
    assert.equal(parts.unsaved.hidden, false);
    assert.equal(parts.route.hidden, false);
    assert.equal(parts.route.textContent, "Route : Route sans nom");
    assert.equal(parts.clean.hidden, true);
    assert.equal(parts.save.hidden, false);
    assert.equal(parts.discard.textContent, "Quitter sans sauver");
    assert.equal(parts.cancel.focused, true, "safe default focus");
    dialog.close("save");
    assert.equal(await choice, "save");
});

test("quit dialog: clean variant has Quitter + Annuler; Escape means cancel", async () => {
    const { openQuitDialog } = await import("../js/app-quit.mjs");
    const { dialog, parts } = dialogStub();
    const choice = openQuitDialog({ dialog, dirty: false, routeName: "Candi" });
    assert.equal(parts.unsaved.hidden, true);
    assert.equal(parts.route.hidden, true);
    assert.equal(parts.clean.hidden, false);
    assert.equal(parts.save.hidden, true);
    assert.equal(parts.discard.textContent, "Quitter");
    dialog.close("discard");
    assert.equal(await choice, "discard");

    const escaped = openQuitDialog({ dialog, dirty: true, routeName: "Candi" });
    assert.equal(parts.route.textContent, "Route : Candi");
    dialog.close(""); // Escape closes a modal dialog with an empty returnValue
    assert.equal(await escaped, "cancel");
    const cancelled = openQuitDialog({ dialog, dirty: true, routeName: "Candi" });
    dialog.close("cancel");
    assert.equal(await cancelled, "cancel");
});
