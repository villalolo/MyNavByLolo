"use strict";

// Task G (CODEX-093): zoom and pan respond during startup/in-progress renders, the startup JPEG
// retires once the visible tiles are done, and the one-time JPEG generation waits for quiet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const renderMath = require("../js/viewport-render.mjs");
const { mapPointToPdf } = require("../js/map-interaction.mjs");

const PAGE = { width: 2863, height: 1871 };
const slice = (from, to) => {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `app.js slice ${from}`);
    return source.slice(start, end);
};

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
}

function fixture({ pdfLoaded = true, preview = true } = {}) {
    const handlers = {};
    const container = { style: {}, getBoundingClientRect() {
        return { left: 100 + viewer.clientLeft - viewer.scrollLeft, top: 50 + viewer.clientTop - viewer.scrollTop };
    } };
    // Browser-like viewer: scroll offsets clamp to the current logical map size.
    let left = 0, top = 0;
    const maxLeft = () => Math.max(0, (parseFloat(container.style.width) || 0) - viewer.clientWidth);
    const maxTop = () => Math.max(0, (parseFloat(container.style.height) || 0) - viewer.clientHeight);
    const viewer = { clientWidth: 800, clientHeight: 600, clientLeft: 0, clientTop: 0,
        get scrollLeft() { return left; }, set scrollLeft(v) { left = Math.max(0, Math.min(maxLeft(), v)); },
        get scrollTop() { return top; }, set scrollTop(v) { top = Math.max(0, Math.min(maxTop(), v)); },
        getBoundingClientRect: () => ({ left: 100, top: 50 }) };
    const init = deferred();
    const tileUpdates = [];
    const retired = [];
    const previewElement = preview ? { naturalWidth: PAGE.width, naturalHeight: PAGE.height } : null;
    let context;
    context = vm.createContext({
        ...renderMath, mapPointToPdf,
        document: { getElementById: id => ({ addEventListener: (_, fn) => { handlers[id] = fn; } }) },
        zoom: 1, MIN_ZOOM: 0.5, MAX_ZOOM: 5, ZOOM_FACTOR: 1.25,
        pdfPage: pdfLoaded ? { getViewport: ({ scale }) => ({ width: PAGE.width * scale, height: PAGE.height * scale }) } : null,
        startupPreview: { element: () => previewElement, retire: () => retired.push(context.zoom) },
        satelliteBackground: false, routeSatelliteMap: null, routeSatelliteElement: { hidden: true },
        viewer, mapContainer: container, overlay: { setAttribute() {} },
        zoomIndicator: { textContent: "" }, status: { textContent: "" }, nmPerPdfUnit: 0.05,
        rendering: false, renderVersion: 0, interactions: 0,
        noteMapInteraction() { context.interactions++; },
        waypointDrag: { isActive: () => false },
        drawOverlay() {}, console,
        initializePdfRendering: () => init.promise,
        updatePdfTiles() { tileUpdates.push({ zoom: context.zoom, left: viewer.scrollLeft, top: viewer.scrollTop }); },
        getTileRenderer: () => ({ waitForVisible: () => Promise.resolve() })
    });
    vm.runInContext([
        slice("function mapBaseSize", "function currentPdfFilters"),
        slice("async function changeZoom", "function routeViewportFit"),
        slice("async function zoomMapWheel", "installMapInteraction(")
    ].join("\n"), context);
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    return { context, viewer, handlers, container, init, tileUpdates, retired, settle };
}

const pdfPointAtCursor = (f, clientX, clientY) =>
    mapPointToPdf({ clientX, clientY }, f.container.getBoundingClientRect(), f.context.zoom);

test("+, - and 100% apply immediately while the first render is still in progress", async () => {
    const f = fixture();
    f.context.renderMap();              // startup render: waiting for PDF analysis
    await f.settle();
    assert.equal(f.context.rendering, true);
    f.viewer.scrollLeft = 400; f.viewer.scrollTop = 300;
    const center = { x: (400 + 400) / 1, y: (300 + 300) / 1 };   // scale-1 point at viewer center

    f.handlers.zoomIn(); f.handlers.zoomIn(); f.handlers.zoomIn();
    assert.equal(f.context.zoom, 1.25 ** 3);
    assert.equal(f.context.zoomIndicator.textContent, "Zoom : 195%");
    assert.equal(f.container.style.width, `${Math.floor(PAGE.width * 1.25 ** 3)}px`);
    const centerAfter = { x: (f.viewer.scrollLeft + 400) / f.context.zoom, y: (f.viewer.scrollTop + 300) / f.context.zoom };
    assert.ok(Math.abs(centerAfter.x - center.x) < 1 && Math.abs(centerAfter.y - center.y) < 1, "buttons keep the view center");

    f.handlers.zoomOut();
    assert.equal(f.context.zoom, 1.25 ** 2);
    f.handlers.zoomReset();
    assert.equal(f.context.zoom, 1);
    f.handlers.zoomIn();
    assert.equal(f.context.zoom, 1.25);
    assert.equal(f.context.interactions, 6);
    assert.deepEqual(f.tileUpdates, [], "no tile work before the PDF analysis");

    f.init.resolve();
    await f.settle();
    assert.equal(f.tileUpdates.length, 1, "exactly one tile request, for the final zoom");
    assert.equal(f.tileUpdates[0].zoom, 1.25);
    assert.equal(f.context.rendering, false);
    assert.deepEqual(f.retired, [1.25], "preview retired once, after the final zoom's visible tiles");
});

test("a wheel burst during a render zooms at once, stays under the cursor and renders once", async () => {
    const f = fixture();
    f.context.renderMap();
    await f.settle();
    f.viewer.scrollLeft = 900; f.viewer.scrollTop = 700;
    const cursor = { clientX: 100 + 300, clientY: 50 + 250 };
    const anchor = pdfPointAtCursor(f, cursor.clientX, cursor.clientY);
    for (let i = 0; i < 4; i++) f.context.zoomMapWheel({ deltaY: -100, ...cursor });
    assert.equal(f.context.zoom, 1.25 ** 4);
    const after = pdfPointAtCursor(f, cursor.clientX, cursor.clientY);
    assert.ok(Math.abs(after.x - anchor.x) < 1e-9 && Math.abs(after.y - anchor.y) < 1e-9, "cursor anchor preserved");
    f.context.zoomMapWheel({ deltaY: 100, ...cursor });
    assert.equal(f.context.zoom, 1.25 ** 3);
    f.init.resolve();
    await f.settle();
    assert.equal(f.tileUpdates.length, 1);
    assert.equal(f.tileUpdates[0].zoom, 1.25 ** 3);
});

test("zoom limits hold and no request is dropped while rendering", async () => {
    const f = fixture();
    f.context.zoom = 4.5;
    f.context.renderMap();
    await f.settle();
    f.handlers.zoomIn();
    assert.equal(f.context.zoom, 5);
    f.handlers.zoomIn();
    assert.equal(f.context.zoom, 5);
    f.context.zoom = 0.55;
    f.handlers.zoomOut();
    assert.equal(f.context.zoom, 0.5);
    f.context.zoomMapWheel({ deltaY: 100, clientX: 400, clientY: 300 });
    assert.equal(f.context.zoom, 0.5);
});

test("before the PDF page exists, zoom sizes the map from the startup JPEG and keeps its center", async () => {
    const f = fixture({ pdfLoaded: false });
    f.context.renderMap();
    assert.equal(f.container.style.width, `${PAGE.width}px`);
    f.viewer.scrollLeft = 500; f.viewer.scrollTop = 200;
    f.handlers.zoomIn();
    assert.equal(f.context.zoom, 1.25);
    assert.equal(f.container.style.width, `${Math.floor(PAGE.width * 1.25)}px`);
    assert.equal(f.viewer.scrollLeft, Math.round((500 + 400) * 1.25 - 400));
    assert.equal(f.context.rendering, false, "no PDF render is started without the page");
    // The PDF arrives: the render keeps the current zoom and scroll (no reset to 100%).
    f.context.pdfPage = { getViewport: ({ scale }) => ({ width: PAGE.width * scale, height: PAGE.height * scale }) };
    const scroll = [f.viewer.scrollLeft, f.viewer.scrollTop];
    f.context.renderMap();
    f.init.resolve();
    await f.settle();
    assert.deepEqual(f.tileUpdates, [{ zoom: 1.25, left: scroll[0], top: scroll[1] }]);
});

test("without the PDF or a preview, zoom only records the value", () => {
    const f = fixture({ pdfLoaded: false, preview: false });
    f.handlers.zoomIn();
    assert.equal(f.context.zoom, 1.25);
    f.context.zoomMapWheel({ deltaY: -100, clientX: 400, clientY: 300 });
    assert.equal(f.context.zoom, 1.25, "wheel needs a map to anchor on");
});

test("the zoom controls no longer check the rendering flag", () => {
    const controls = slice("async function changeZoom", "function routeViewportFit");
    assert.doesNotMatch(controls, /if \(rendering/);
    assert.doesNotMatch(slice("async function zoomMapWheel", "installMapInteraction("), /waitForRenderIdle/);
});

// ---------- startup JPEG lifecycle ----------

function previewDom() {
    const children = [];
    const host = { prepend(node) { children.unshift(node); }, children };
    const documentRef = { createElement() {
        const classes = new Set();
        return { hidden: false, naturalWidth: 2863, naturalHeight: 1871, classList: { add: c => classes.add(c), has: c => classes.has(c) },
            setAttribute() {}, decode: async () => {}, remove() { const i = children.indexOf(this); if (i >= 0) children.splice(i, 1); } };
    } };
    const revoked = [];
    let n = 0;
    const timers = [];
    return { host, documentRef, revoked, timers, url: { createObjectURL: () => `blob:${++n}`, revokeObjectURL: u => revoked.push(u) },
        setTimeoutImpl: (fn, ms) => timers.push({ fn, ms }) };
}
const okResponse = key => ({ status: 200, ok: true, headers: { get: () => key }, blob: async () => new Blob(["x"]) });

test("the startup JPEG fades out once, then is removed and its URL released", async () => {
    const { createMapStartupPreview, MAP_PREVIEW_FADE_MS } = await import("../js/map-startup-preview.mjs");
    const dom = previewDom();
    const preview = createMapStartupPreview({ ...dom, fetchImpl: async () => okResponse("pdf1|a") });
    await preview.load("pdf");
    const image = preview.element();
    preview.retire();
    assert.equal(image.classList.has("mapStartupPreviewRetiring"), true, "fade class applied");
    assert.equal(dom.host.children.length, 1, "still present during the fade");
    assert.equal(preview.element(), null);
    assert.equal(dom.timers.length, 1);
    assert.equal(dom.timers[0].ms, MAP_PREVIEW_FADE_MS);
    dom.timers[0].fn();
    assert.equal(dom.host.children.length, 0);
    assert.deepEqual(dom.revoked, ["blob:1"]);
    preview.retire();
    assert.equal(dom.timers.length, 1, "retire is idempotent");
    assert.equal(preview.matches("pdf1|a"), true, "stored JPEG still known, so it is not regenerated");
    preview.setFilterKey("pdf1|b");           // filter changes after retirement are harmless
});

test("a JPEG saved after retirement is persisted but never shown again", async () => {
    const { createMapStartupPreview } = await import("../js/map-startup-preview.mjs");
    const dom = previewDom();
    const puts = [];
    const preview = createMapStartupPreview({ ...dom, fetchImpl: async (url, options) => {
        if (options?.method === "PUT") { puts.push(options.headers["X-Map-Preview-Filter"]); return { ok: true, status: 200 }; }
        return { status: 204, ok: true, headers: { get: () => null } };
    } });
    assert.equal(await preview.load("pdf"), null);   // cold start
    preview.retire();
    const canvas = { toBlob: callback => callback(new Blob(["jpeg"])) };
    await preview.store({ background: "pdf", key: "pdf1|k", canvas });
    assert.deepEqual(puts, ["pdf1|k"]);
    assert.equal(dom.host.children.length, 0);
    assert.equal(preview.element(), null);
    assert.equal(preview.matches("pdf1|k"), true);
});

test("JPEG generation waits for idle tiles and 2 s without interaction, postponed by each interaction", async () => {
    const { waitForQuietIdle, MAP_PREVIEW_QUIET_MS } = await import("../js/map-startup-preview.mjs");
    assert.equal(MAP_PREVIEW_QUIET_MS, 2000);
    let clock = 10_000, lastInteraction = 9_500, idleCalls = 0;
    const sleeps = [];
    const sleep = async ms => {
        sleeps.push(ms);
        clock += ms;
        if (sleeps.length === 1) lastInteraction = clock - 100;   // the user zoomed during the wait
    };
    await waitForQuietIdle({ waitForIdle: async () => { idleCalls++; }, lastInteraction: () => lastInteraction,
        now: () => clock, sleep });
    assert.deepEqual(sleeps, [1500, 1900], "first wait, then a full new quiet period after the interaction");
    assert.equal(idleCalls, 3, "tile idleness is re-checked after every wait");
    assert.ok(clock - lastInteraction >= 2000);

    const immediate = [];
    await waitForQuietIdle({ waitForIdle: async () => {}, lastInteraction: () => -Infinity, now: () => 0,
        sleep: async ms => immediate.push(ms) });
    assert.deepEqual(immediate, [], "no wait when the map has not been touched");
});

test("app wiring: interactions cancel the generation render, which retries after the next quiet period", () => {
    const wiring = slice("let lastMapInteraction", "// Scale-1 page size");
    assert.match(wiring, /previewGenerationTask\?\.cancel\(\)/);
    assert.match(wiring, /viewer\.addEventListener\("scroll", noteMapInteraction/);
    assert.match(wiring, /viewer\.addEventListener\("pointerdown", noteMapInteraction/);
    assert.match(wiring, /for \(;;\) \{\s*await waitForQuietIdle\(/);
    assert.match(wiring, /RenderingCancelledException/);
    assert.match(slice("async function renderMap", "function currentPdfFilters"),
        /waitForVisible\(\);\s*if \(version !== renderVersion\) return;[\s\S]*startupPreview\?\.retire\(\)/);
});
