"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server.js");

const jpeg = (fill = 7, size = 64) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]),
    Buffer.alloc(size, fill), Buffer.from([0xFF, 0xD9])]);
const KEY = "pdf1|4:f|10:3ff|28:fffffff|20:fffff|15:7fff";

async function fixture(t) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "mynavai-preview-test-"));
    fs.mkdirSync(path.join(root, "maps"));
    fs.writeFileSync(path.join(root, "maps", "marseille-2026.pdf"), "%PDF-1.7 fixture");
    const server = createServer({ root });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        fs.rmSync(root, { recursive: true, force: true });
    });
    const request = (url, options = {}) => fetch(base + url, { ...options, headers: { Connection: "close", ...options.headers } });
    const put = (body, { background = "pdf", key = KEY, type = "image/jpeg" } = {}) =>
        request(`/api/map-preview?background=${encodeURIComponent(background)}`, { method: "PUT",
            headers: { "Content-Type": type, "X-Map-Preview-Filter": key }, body });
    const get = (background = "pdf") => request(`/api/map-preview?background=${encodeURIComponent(background)}`);
    return { root, base, request, put, get, dir: path.join(root, "runtime", "map-preview") };
}

test("map preview: absent is a silent 204, then save/load round-trips bytes and filter signature", async t => {
    const f = await fixture(t);
    assert.equal((await f.get()).status, 204);
    const image = jpeg();
    const saved = await f.put(image);
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { saved: true, bytes: image.length });
    const loaded = await f.get();
    assert.equal(loaded.status, 200);
    assert.equal(loaded.headers.get("content-type"), "image/jpeg");
    assert.equal(loaded.headers.get("x-map-preview-filter"), KEY);
    assert.equal(loaded.headers.get("cache-control"), "no-store");
    assert.deepEqual(Buffer.from(await loaded.arrayBuffer()), image);
    const meta = JSON.parse(fs.readFileSync(path.join(f.dir, fs.readdirSync(f.dir).find(name => name.endsWith(".json"))), "utf8"));
    assert.equal(meta.page, 3);
    assert.equal(meta.scale, 1);
    assert.equal(meta.background, "pdf");
    assert.deepEqual(fs.readdirSync(f.dir).filter(name => name.endsWith(".tmp")), [], "atomic writes leave no temporary files");
});

test("map preview: each startup background has its own preview, never shared", async t => {
    const f = await fixture(t);
    await f.put(jpeg(1));
    await f.put(jpeg(2), { background: "pdf-profile:carte-sans-aero.json", key: "pdf1|other" });
    assert.deepEqual(Buffer.from(await (await f.get()).arrayBuffer()), jpeg(1));
    const profile = await f.get("pdf-profile:carte-sans-aero.json");
    assert.equal(profile.headers.get("x-map-preview-filter"), "pdf1|other");
    assert.deepEqual(Buffer.from(await profile.arrayBuffer()), jpeg(2));
    assert.equal((await f.get("pdf-profile:carte-SIA.json")).status, 204);
});

test("map preview: a replaced chart PDF (same filename) invalidates the stored preview", async t => {
    const f = await fixture(t);
    await f.put(jpeg());
    assert.equal((await f.get()).status, 200);
    fs.writeFileSync(path.join(f.root, "maps", "marseille-2026.pdf"), "%PDF-1.7 new AIRAC chart, other size");
    assert.equal((await f.get()).status, 204, "size change");
    await f.put(jpeg());
    const pdf = path.join(f.root, "maps", "marseille-2026.pdf");
    const later = new Date(fs.statSync(pdf).mtimeMs + 60_000);
    fs.utimesSync(pdf, later, later);
    assert.equal((await f.get()).status, 204, "same size, new modification time");
});

test("map preview: inconsistent image/metadata or another page/scale is treated as stale", async t => {
    const f = await fixture(t);
    await f.put(jpeg());
    const name = fs.readdirSync(f.dir).find(file => file.endsWith(".jpg"));
    fs.writeFileSync(path.join(f.dir, name), jpeg(9));
    assert.equal((await f.get()).status, 204, "image no longer matches its recorded hash");
    await f.put(jpeg());
    const metaPath = path.join(f.dir, name.replace(/\.jpg$/, ".json"));
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    fs.writeFileSync(metaPath, JSON.stringify({ ...meta, scale: 2 }));
    assert.equal((await f.get()).status, 204);
    fs.writeFileSync(metaPath, JSON.stringify({ ...meta, page: 2 }));
    assert.equal((await f.get()).status, 204);
    fs.writeFileSync(metaPath, "{ broken");
    assert.equal((await f.get()).status, 204);
});

test("map preview: endpoint validates type, JPEG bytes, size, identifiers and local origin", async t => {
    const f = await fixture(t);
    assert.equal((await f.put(jpeg(), { type: "application/json" })).status, 415);
    assert.equal((await f.put(Buffer.from("not a jpeg at all"))).status, 422);
    assert.equal((await f.put(Buffer.concat([jpeg().subarray(0, 40)]))).status, 422, "truncated JPEG");
    assert.equal((await f.put(jpeg(0, 8 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await f.put(jpeg(), { background: "../../server.js" })).status, 400);
    assert.equal((await f.put(jpeg(), { background: "pdf-profile:x.txt" })).status, 400);
    assert.equal((await f.put(jpeg(), { key: "<script>" })).status, 400);
    assert.equal((await f.request("/api/map-preview?background=pdf", { method: "DELETE" })).status, 405);
    assert.equal((await f.request("/api/map-preview?background=pdf", { method: "PUT",
        headers: { "Content-Type": "image/jpeg", "X-Map-Preview-Filter": KEY, Origin: "http://evil.example" },
        body: jpeg() })).status, 403);
    assert.equal(fs.existsSync(f.dir) ? fs.readdirSync(f.dir).length : 0, 0, "rejected writes store nothing");
});

// ---------- browser module ----------

function fakeDom() {
    const children = [];
    const host = { prepend(node) { children.unshift(node); node.parentNode = host; }, children };
    const documentRef = { createElement() {
        const node = { hidden: false, attributes: {}, naturalWidth: 2863, naturalHeight: 1871,
            setAttribute(name, value) { this.attributes[name] = value; },
            remove() { const i = children.indexOf(this); if (i >= 0) children.splice(i, 1); },
            decode: async () => {} };
        return node;
    } };
    let next = 0;
    const revoked = [];
    const url = { createObjectURL: () => `blob:${++next}`, revokeObjectURL: value => revoked.push(value) };
    return { host, documentRef, url, revoked };
}

const response = (status, key, body = new Blob([jpeg()])) => ({ status, ok: status >= 200 && status < 300,
    headers: { get: name => name.toLowerCase() === "x-map-preview-filter" ? key : null }, blob: async () => body });

test("startup preview module shows the stored image and hides it whenever the live filter differs", async () => {
    const { createMapStartupPreview, mapPreviewBackgroundKey } = await import("../js/map-startup-preview.mjs");
    assert.equal(mapPreviewBackgroundKey(null), "pdf");
    assert.equal(mapPreviewBackgroundKey("carte-sans-aero.json"), "pdf-profile:carte-sans-aero.json");
    const dom = fakeDom();
    const requested = [];
    const preview = createMapStartupPreview({ ...dom, fetchImpl: async url => { requested.push(url); return response(200, KEY); } });
    assert.deepEqual(await preview.load("pdf"), { width: 2863, height: 1871 });
    assert.deepEqual(requested, ["/api/map-preview?background=pdf"]);
    const image = preview.element();
    assert.equal(dom.host.children[0], image, "prepended beneath the PDF.js tiles");
    assert.equal(image.draggable, false);
    assert.equal(image.hidden, false, "shown before the PDF analysis provides a signature");
    preview.setFilterKey("pdf1|texts-off");
    assert.equal(image.hidden, true);
    assert.equal(preview.matches("pdf1|texts-off"), false);
    preview.setFilterKey(KEY);
    assert.equal(image.hidden, false);
    assert.equal(preview.matches(KEY), true);
});

test("startup preview module tolerates absent previews and network errors", async () => {
    const { createMapStartupPreview } = await import("../js/map-startup-preview.mjs");
    for (const fetchImpl of [async () => response(204, null), async () => { throw new Error("offline"); },
        async () => response(200, null)]) {
        const dom = fakeDom();
        const preview = createMapStartupPreview({ ...dom, fetchImpl });
        assert.equal(await preview.load("pdf"), null);
        assert.equal(preview.element(), null);
        assert.equal(dom.host.children.length, 0);
        assert.equal(preview.matches(KEY), false);
    }
});

test("startup preview module stores a rendered page as JPEG and replaces the backdrop", async () => {
    const { createMapStartupPreview, MAP_PREVIEW_QUALITY } = await import("../js/map-startup-preview.mjs");
    const dom = fakeDom();
    const calls = [];
    const preview = createMapStartupPreview({ ...dom, fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return options?.method === "PUT" ? response(200) : response(200, "pdf1|old");
    } });
    await preview.load("pdf");
    const old = preview.element();
    const canvas = { toBlob(callback, type, quality) { calls.push({ type, quality }); callback(new Blob([jpeg()], { type })); } };
    await preview.store({ background: "pdf", key: KEY, canvas });
    assert.deepEqual(calls[1], { type: "image/jpeg", quality: MAP_PREVIEW_QUALITY });
    assert.equal(calls[2].options.method, "PUT");
    assert.equal(calls[2].options.headers["Content-Type"], "image/jpeg");
    assert.equal(calls[2].options.headers["X-Map-Preview-Filter"], KEY);
    assert.equal(dom.host.children.length, 1, "previous image removed");
    assert.notEqual(preview.element(), old);
    assert.deepEqual(dom.revoked, ["blob:1"], "previous object URL released");
    assert.equal(preview.matches(KEY), true);

    const failing = createMapStartupPreview({ ...fakeDom(), fetchImpl: async () => response(500) });
    await assert.rejects(failing.store({ background: "pdf", key: KEY, canvas }), /HTTP 500/);
    assert.equal(failing.element(), null, "a failed save does not install an unsaved backdrop");
});
