"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { POI_CATEGORIES, createPoi, filterPois, validatePoi, validatePoiCollection } = require("../js/poi-model.mjs");
const { createPoiStore } = require("../js/poi-store.cjs");
const { createPoiApiRouter, registerPoiApi } = require("../js/server/poi-api.cjs");
const { distanceToRouteSegmentKm, filterPoisNearRoute } = require("../js/poi-corridor.mjs");
const { createPoiOverlay } = require("../js/poi-overlay.mjs");
const { createPdfPoiProjection } = require("../js/poi-projection.mjs");

const instant = "2026-11-21T10:00:00.000Z";
const makePoi = (name = "Cathédrale", overrides = {}) => createPoi({ name, category: "cathedral", latitude: 43.6, longitude: 3.88, description: "Centre ville", visible: true, ...overrides }, { id: overrides.id || "poi-1", now: instant });
function temporaryRoot(t) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "mynavai-poi-test-"));
    t.after(() => { assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir())); assert.match(path.basename(root), /^mynavai-poi-test-/); fs.rmSync(root, { recursive: true, force: true }); });
    return root;
}
async function apiFixture(t, options = {}) {
    const root = temporaryRoot(t), router = createPoiApiRouter({ root, ...options });
    const server = http.createServer((req, res) => { void router.handle(req, res).then(handled => { if (!handled) { res.writeHead(404); res.end(); } }); });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (url, options = {}) => {
        const response = await fetch(base + url, { ...options, headers: { Connection: "close", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers } });
        return { status: response.status, data: await response.json() };
    };
    return { root, router, server, request };
}

test("POI records validate identity, required text, categories, WGS84 boundary values and timestamps", () => {
    assert.equal(POI_CATEGORIES.length, 18);
    assert.equal(makePoi("Silo", { category: "silo", latitude: -90, longitude: -180 }).latitude, -90);
    assert.equal(makePoi("Pont", { category: "bridge", latitude: 90, longitude: 180 }).longitude, 180);
    for (const changes of [{ name: " " }, { category: "airport" }, { latitude: -90.01 }, { latitude: 90.01 },
        { longitude: -180.01 }, { longitude: 180.01 }, { latitude: "43.6" }, { description: "x".repeat(1001) }]) {
        assert.throws(() => validatePoi({ ...makePoi(), ...changes }), /invalide|inconnue|caractères|nombre entre/);
    }
    assert.throws(() => validatePoi({ ...makePoi(), id: "../path" }), /Identifiant/);
    assert.throws(() => validatePoi({ ...makePoi(), name: undefined }), /Nom/);
    assert.throws(() => validatePoi({ ...makePoi(), category: undefined }), /Catégorie/);
});

test("category and name filters preserve individual, category and global visibility rules", () => {
    const visible = makePoi("Cathédrale de Montpellier"), hidden = makePoi("Église", { id: "poi-2", category: "church", visible: false });
    assert.deepEqual(filterPois([visible, hidden], { query: "MONTPELLIER" }).map(poi => poi.id), ["poi-1"]);
    assert.deepEqual(filterPois([visible, hidden], { category: "church" }).map(poi => poi.id), ["poi-2"]);
    assert.deepEqual(filterPois([visible, hidden], { visibleOnly: true }), [visible]);
    assert.deepEqual(filterPois([visible], { visibleOnly: true, globalVisible: false }), []);
    assert.deepEqual(filterPois([visible], { visibleOnly: true, categoryVisibility: { cathedral: false } }), []);
});

test("POI store CRUD keeps IDs stable and persists across store reloads", async t => {
    const root = temporaryRoot(t), store = createPoiStore({ root, now: () => instant, idFactory: () => "poi-stable" });
    const created = await store.create({ name: "Église", category: "church", latitude: 43, longitude: 4, visible: true });
    assert.equal(created.id, "poi-stable");
    const loaded = createPoiStore({ root });
    assert.deepEqual(loaded.get(created.id), created);
    const updated = await loaded.update(created.id, { name: "Église rénovée", visible: false });
    assert.equal(updated.id, created.id); assert.equal(updated.createdAt, created.createdAt); assert.equal(updated.visible, false);
    assert.equal(loaded.list({ category: "church", visible: false }).length, 1);
    assert.equal(await loaded.delete(created.id).then(value => value.id), created.id);
    assert.equal(loaded.get(created.id), null);
});

test("atomic storage leaves one valid catalogue under concurrent creates and validates before write", async t => {
    const root = temporaryRoot(t), first = createPoiStore({ root, idFactory: () => "poi-a" }), second = createPoiStore({ root, idFactory: () => "poi-b" });
    await Promise.all([first.create({ name: "Pont", category: "bridge", latitude: 42, longitude: 3 }),
        second.create({ name: "Lac", category: "lake", latitude: 42.1, longitude: 3.1 })]);
    assert.equal(first.export().pois.length, 2);
    assert.deepEqual(fs.readdirSync(path.dirname(first.filePath)).filter(name => name.endsWith(".tmp")), []);
    await assert.rejects(first.create({ name: "", category: "bridge", latitude: 42, longitude: 3 }), /Nom/);
    assert.equal(first.export().pois.length, 2);
});

test("a competing writer lock times out without replacing the catalogue", async t => {
    const root = temporaryRoot(t), store = createPoiStore({ root, lockTimeoutMs: 35, lockRetryMs: 5 });
    fs.mkdirSync(path.dirname(store.filePath), { recursive: true });
    fs.writeFileSync(`${store.filePath}.lock`, "another writer\n");
    await assert.rejects(store.create({ name: "Pont", category: "bridge", latitude: 42, longitude: 3 }), /verrouillage dépassé/);
    assert.equal(fs.existsSync(store.filePath), false);
});

test("bounding box handles ordinary and antimeridian ranges", async t => {
    const root = temporaryRoot(t), store = createPoiStore({ root });
    await store.create({ name: "Ouest", category: "bridge", latitude: 0, longitude: 179, visible: true });
    await store.create({ name: "Est", category: "bridge", latitude: 0, longitude: -179, visible: true });
    await store.create({ name: "Loin", category: "bridge", latitude: 0, longitude: 0, visible: true });
    assert.deepEqual(store.list({ bounds: { south: -1, north: 1, west: 170, east: -170 } }).map(poi => poi.name).sort(), ["Est", "Ouest"]);
    assert.throws(() => store.list({ bounds: { south: 2, north: 1, west: 0, east: 1 } }), /invalide/);
});

test("JSON import/export validates the schema and reports duplicate IDs without overwriting", async t => {
    const root = temporaryRoot(t), store = createPoiStore({ root }), original = await store.create({ name: "Barrage", category: "dam", latitude: 43, longitude: 3, visible: true });
    const exported = store.export(); assert.equal(exported.format, "mynavai-pois");
    const incoming = { ...original, name: "Autre nom" };
    assert.deepEqual(await store.import({ format: "mynavai-pois", version: 1, pois: [incoming] }), { imported: 0, skipped: [{ id: original.id, reason: "Identifiant déjà présent" }] });
    const newPoi = makePoi("Château", { id: "poi-new", category: "castle" });
    assert.equal((await store.import({ ...exported, pois: [newPoi] })).imported, 1);
    assert.equal(store.get(newPoi.id).name, newPoi.name);
    assert.throws(() => validatePoiCollection({ ...exported, pois: [newPoi, newPoi] }), /dupliqué/);
    await assert.rejects(store.import({ format: "wrong", version: 1, pois: [] }), /Format/);
});

test("corrupt storage is reported and never silently replaced", async t => {
    const root = temporaryRoot(t), store = createPoiStore({ root });
    fs.mkdirSync(path.dirname(store.filePath), { recursive: true }); fs.writeFileSync(store.filePath, "{bad json");
    assert.throws(() => store.list(), /corrompu/);
    assert.equal(fs.readFileSync(store.filePath, "utf8"), "{bad json");
});

test("route corridor includes intermediate legs and endpoints, excludes remote POIs, and safely breaks on invalid legs", () => {
    const route = [{ latitude: 43.6, longitude: 3.5 }, { latitude: 43.6, longitude: 4.2 }];
    const nearMid = makePoi("Milieu", { id: "mid", category: "bridge", latitude: 43.68, longitude: 3.85 });
    const nearStart = makePoi("Départ", { id: "start", category: "castle", latitude: 43.6, longitude: 3.5 });
    const far = makePoi("Loin", { id: "far", latitude: 44, longitude: 3.85 });
    assert.ok(distanceToRouteSegmentKm(nearMid, ...route) < 10);
    assert.deepEqual(filterPoisNearRoute([nearMid, nearStart, far], route).map(poi => poi.id), ["mid", "start"]);
    assert.deepEqual(filterPoisNearRoute([nearStart, far], [route[0]]).map(poi => poi.id), ["start"]);
    assert.deepEqual(filterPoisNearRoute([nearStart, far], [route[0], null, route[1]]).map(poi => poi.id), ["start"]);
    assert.deepEqual(filterPoisNearRoute([nearStart], [{ latitude: 91, longitude: 0 }, route[0]]).map(poi => poi.id), ["start"]);
    const bendPoi = makePoi("Coude", { id: "bend", category: "bridge", latitude: 43.5, longitude: 4.01 });
    assert.deepEqual(filterPoisNearRoute([bendPoi, far], [route[0], { latitude: 43.6, longitude: 4.2 }, { latitude: 43.5, longitude: 4 }]).map(poi => poi.id), ["bend"]);
    assert.deepEqual(filterPoisNearRoute([nearStart], [route[0], route[0]]).map(poi => poi.id), ["start"]);
    assert.throws(() => filterPoisNearRoute([], route, { corridorKm: -1 }), /corridor/);
});

test("PDF projection round-trips calibrated coordinates and rejects extrapolated or mismatched points", () => {
    const transform = {};
    const projection = createPdfPoiProjection({ transform, zoom: 2,
        inverse: (_transform, latitude, longitude) => ({ x: longitude * 10, y: latitude * 10 }),
        forward: (_transform, x, y) => ({ latitude: y / 10, longitude: x / 10, extrapolated: false }) });
    assert.deepEqual(projection(43.6, 3.88), { x: 77.6, y: 872 });
    const outside = createPdfPoiProjection({ transform, inverse: () => ({ x: 5, y: 5 }),
        forward: () => ({ latitude: 50, longitude: 10, extrapolated: true }) });
    assert.equal(outside(43.6, 3.88), null);
});

class FakeClassList { constructor() { this.values = new Set(); } add(value) { this.values.add(value); } remove(value) { this.values.delete(value); } toggle(value, force) { if (force === undefined) force = !this.values.has(value); if (force) this.values.add(value); else this.values.delete(value); return force; } }
class FakeElement {
    constructor(tag) { this.tagName = tag; this.classList = new FakeClassList(); this.children = []; this.style = {}; this.dataset = {}; this.attributes = {}; this.parent = null; this.textContent = ""; this.events = {}; }
    set className(value) { this.classList.values = new Set(String(value).split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.values].join(" "); }
    append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    addEventListener(type, handler) { this.events[type] = handler; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelector(selector) { const cls = selector.slice(1); return this.children.find(node => node.classList.values.has(cls)) || null; }
}

test("overlay projects geographic markers, clips viewport, respects visibility filters and disposes", () => {
    global.document = { createElement: tag => new FakeElement(tag) };
    try {
        const root = new FakeElement("div"); let selected = null;
        const overlay = createPoiOverlay({ element: root, onSelect: id => { selected = id; } });
        const pois = [makePoi("Visible"), makePoi("Hidden", { id: "hidden", category: "church", visible: false }), makePoi("Outside", { id: "outside", longitude: 10 })];
        overlay.setPOIs(pois); overlay.setViewport(100, 100); overlay.setProjection((lat, lon) => ({ x: lon === 10 ? 120 : 25, y: 40 }));
        assert.equal(root.children.length, 1); assert.equal(root.children[0].style.transform, "translate(25px, 40px)");
        root.children[0].events.click(); assert.equal(selected, "poi-1");
        overlay.setCategoryVisibility({ cathedral: false }); assert.equal(root.children.length, 0);
        overlay.setCategoryVisibility({ cathedral: true }); overlay.setVisible(false); assert.equal(root.children.length, 0);
        overlay.setVisible(true); assert.equal(root.children.length, 1);
        overlay.dispose(); assert.equal(root.children.length, 0);
    } finally { delete global.document; }
});

test("API router provides local CRUD, category/visibility/bounds filters, export/import and input errors", async t => {
    const f = await apiFixture(t);
    const outside = await f.router.handle({ url: "/api/nope", method: "GET" }, { writeHead() {}, end() {} }); assert.equal(outside, false);
    const created = await f.request("/api/pois", { method: "POST", body: JSON.stringify({ name: "Rond-point", category: "roundabout", latitude: 43.6, longitude: 3.88, visible: true }) });
    assert.equal(created.status, 201); const id = created.data.id;
    assert.equal((await f.request(`/api/pois/${id}`)).data.name, "Rond-point");
    assert.equal((await f.request("/api/pois?category=roundabout&visible=true&south=43&west=3&north=44&east=4")).data.pois.length, 1);
    assert.equal((await f.request("/api/pois?category=unknown")).status, 400);
    assert.equal((await f.request("/api/pois?south=0")).status, 400);
    assert.equal((await f.request("/api/pois/%ZZ")).status, 400);
    assert.equal((await f.request("/api/pois", { method: "POST", body: JSON.stringify({ name: "", category: "roundabout", latitude: 0, longitude: 0, visible: true }) })).status, 422);
    assert.equal((await f.request("/api/pois", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await f.request(`/api/pois/${id}`, { method: "PUT", body: JSON.stringify({ name: "Giratoire", visible: false }) })).data.id, id);
    assert.equal((await f.request("/api/pois?visible=false")).data.pois[0].name, "Giratoire");
    assert.equal((await f.request("/api/pois/export")).data.pois.length, 1);
    assert.equal((await f.request("/api/pois/import", { method: "POST", body: JSON.stringify({ format: "bad", version: 1, pois: [] }) })).status, 422);
    assert.equal((await f.request(`/api/pois/${id}`, { method: "DELETE" })).status, 200);
    assert.equal((await f.request(`/api/pois/${id}`)).status, 404);
    assert.equal((await f.request("/api/pois", { method: "POST", body: "{" })).status, 400);
});

test("API registration exposes a mountable handler and reports storage failures clearly", async t => {
    let registration = null;
    const root = temporaryRoot(t), router = registerPoiApi({ root, register: (...args) => { registration = args; } });
    assert.equal(registration[0], router.handle); assert.equal(registration[1], "/api/pois");
    fs.mkdirSync(path.join(root, "nav", "poi", "pois.json"), { recursive: true });
    const f = await apiFixture(t, { store: createPoiStore({ root }) });
    assert.equal((await f.request("/api/pois")).status, 500);
    const failure = (await f.request("/api/pois" )).data;
    assert.match(failure.error, /catalogue POI/i); assert.equal(failure.code, "POI_STORAGE_ERROR");
});

test("F2: the « Terrain panne moteur » category has a stable id, its own group and a distinct glyph", async () => {
    const category = POI_CATEGORIES.find(item => item.id === "engine-failure-field");
    assert.ok(category);
    assert.equal(category.label, "Terrain panne moteur");
    assert.equal(category.group, "Sécurité");
    assert.equal(POI_CATEGORIES.filter(item => item.group === "Sécurité").length, 1, "its own group");
    assert.equal(POI_CATEGORIES.filter(item => item.symbol === category.symbol).length, 1, "distinct glyph");
    // Existing categories keep their ids and order; "other" stays last.
    assert.deepEqual(POI_CATEGORIES.filter(item => item.id !== "engine-failure-field").map(item => item.id), [
        "cathedral", "church", "castle", "historic-monument", "factory", "industrial-complex", "chimney", "silo",
        "roundabout", "interchange", "bridge", "railway-junction", "lake", "reservoir", "dam", "terrain-feature", "other"]);
    assert.equal(POI_CATEGORIES.at(-1).id, "other");

    const field = makePoi("Champ de secours", { id: "field-1", category: "engine-failure-field" });
    assert.equal(validatePoi(field).category, "engine-failure-field");
    const church = makePoi("Église", { id: "church-1", category: "church" });
    assert.deepEqual(filterPois([field, church], { category: "engine-failure-field" }).map(poi => poi.id), ["field-1"]);
    assert.deepEqual(filterPois([field, church], { visibleOnly: true, categoryVisibility: { "engine-failure-field": false } })
        .map(poi => poi.id), ["church-1"]);
    const { POI_CATEGORY_IDS } = require("../js/poi-model.mjs");
    assert.ok(POI_CATEGORY_IDS.includes("engine-failure-field"), "the API category allowlist accepts it");

    const { visiblePoiMarkers } = require("../js/poi-overlay.mjs");
    const project = () => ({ x: 10, y: 10 });
    assert.equal(visiblePoiMarkers({ pois: [field], project, width: 100, height: 100 }).length, 1);
    assert.equal(visiblePoiMarkers({ pois: [field], project, width: 100, height: 100,
        categoryVisibility: { "engine-failure-field": false } }).length, 0);

    const { appendPoiPrintMarkers } = await import("../js/map-print.mjs");
    const node = () => ({ attributes: {}, children: [], textContent: "",
        setAttribute(key, value) { this.attributes[key] = value; }, append(...items) { this.children.push(...items); } });
    const svg = node();
    appendPoiPrintMarkers(svg, [{ poi: field, point: { x: 5, y: 6 } }], { createElementNS: () => node() });
    const texts = svg.children[0].children.filter(child => child.textContent);
    assert.equal(texts[0].textContent, category.symbol, "print uses the category glyph");
    assert.equal(texts[1].textContent, "Champ de secours");
});
