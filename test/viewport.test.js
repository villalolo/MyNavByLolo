"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const renderMath = require("../js/viewport-render.mjs");

function fixture() {
    const handlers = {};
    const viewer = { clientWidth: 800, clientHeight: 600, scrollLeft: 900, scrollTop: 700,
        addEventListener(type, handler) { handlers.viewerScroll = handler; } };
    let context;
    context = vm.createContext({
        document: { getElementById: id => id === "viewer" ? viewer : { addEventListener: (_, fn) => { handlers[id] = fn; } } },
        zoom: 3, MIN_ZOOM: 0.5, MAX_ZOOM: 5, ZOOM_FACTOR: 1.25,
        ...renderMath, window: { addEventListener() {} }, clearTimeout() {}, setTimeout(handler) { handler(); }, queueMicrotask,
        pdfPage: { getViewport: ({ scale }) => ({ width: 2863 * scale, height: 1871 * scale }) },
        viewer, rendering: false, renderAfterCurrent: false, renderIdleWaiters: [], mapLoadPromise: null,
        scrollRenderTimer: null,
        waypoints: [], canvas: {}, mapContainer: { style: {} }, status: {}, renderCalls: 0,
        waitForRenderIdle() {
            if (!context.rendering && !context.renderAfterCurrent) return Promise.resolve();
            return new Promise(resolve => context.renderIdleWaiters.push(resolve));
        },
        resolveRenderIdleWaiters() {
            for (const resolve of context.renderIdleWaiters.splice(0)) resolve();
        },
        scheduleVisibleRegionRender() {},
        async changeZoom(value) { context.zoom = value; },
        renderMap: async ({ centerPdf = null } = {}) => {
            context.renderCalls++;
            context.mapContainer.style.width = `${Math.floor(2863 * context.zoom)}px`;
            context.mapContainer.style.height = `${Math.floor(1871 * context.zoom)}px`;
            if (centerPdf) {
                viewer.scrollLeft = Math.max(0, Math.min(2863 * context.zoom - viewer.clientWidth,
                    centerPdf.x * context.zoom - viewer.clientWidth / 2));
                viewer.scrollTop = Math.max(0, Math.min(1871 * context.zoom - viewer.clientHeight,
                    centerPdf.y * context.zoom - viewer.clientHeight / 2));
            }
        }
    });
    const start = source.lastIndexOf("document", source.indexOf('.getElementById("zoomIn")'));
    vm.runInContext(source.slice(start, source.indexOf("// ADD WAYPOINT MODE")), context);
    return { context, viewer, handlers, fit: (points, w = 800, h = 600) => context.routeViewportFit(points, w, h, 0.5, 5) };
}

test("route bounds include all PDF points, add 10% each side and do not mutate points", () => {
    const { fit } = fixture();
    const points = [{ x: 300, y: 400 }, { x: 100, y: 200 }, { x: 500, y: 250 }];
    const original = structuredClone(points);
    const result = fit(points);
    assert.equal(result.left, 60); assert.equal(result.right, 540);
    assert.equal(result.top, 180); assert.equal(result.bottom, 420);
    assert.equal(result.centerX, 300); assert.equal(result.centerY, 300);
    assert.equal(result.zoom, 800 / 480);
    assert.deepEqual(points, original);
});

test("wide and tall routes fit the limiting viewport axis without distortion", () => {
    const { fit } = fixture();
    for (const [points, expected] of [
        [[{ x: 0, y: 0 }, { x: 1000, y: 100 }], 800 / 1200],
        [[{ x: 0, y: 0 }, { x: 100, y: 800 }], 600 / 960]
    ]) {
        const result = fit(points);
        assert.equal(result.zoom, expected);
        assert.ok((result.right - result.left) * result.zoom <= 800);
        assert.ok((result.bottom - result.top) * result.zoom <= 600);
    }
});

test("one or coincident waypoints use 100% and zero-width/height routes stay finite", () => {
    const { fit } = fixture();
    assert.equal(fit([{ x: 50, y: 60 }]).zoom, 1);
    assert.equal(fit([{ x: 50, y: 60 }, { x: 50, y: 60 }]).zoom, 1);
    assert.equal(fit([{ x: 0, y: 0 }, { x: 0, y: 800 }]).zoom, 600 / 960);
    assert.equal(fit([{ x: 0, y: 0 }, { x: 1000, y: 0 }]).zoom, 800 / 1200);
});

test("empty/invalid points or unavailable viewport return no fit", () => {
    const { fit } = fixture();
    assert.equal(fit([]), null);
    assert.equal(fit([{ x: NaN, y: 1 }]), null);
    assert.equal(fit([{ x: 1, y: 1 }], 0, 600), null);
});

test("very short and oversized routes respect existing maximum/minimum zoom", () => {
    const { fit } = fixture();
    assert.equal(fit([{ x: 10, y: 10 }, { x: 10.001, y: 10 }]).zoom, 5);
    const result = fit([{ x: 0, y: 0 }, { x: 2863, y: 1871 }]);
    assert.equal(result.zoom, 0.5);
    assert.equal(result.limited, true);
});

test("centering is independent of previous zoom/scroll and manual zoom still works", async () => {
    const { context, viewer, handlers } = fixture();
    context.waypoints = [{ x: 1000, y: 600 }, { x: 1400, y: 800 }];
    const original = structuredClone(context.waypoints);
    await handlers.centerRoute();
    const first = [context.zoom, viewer.scrollLeft, viewer.scrollTop];
    assert.equal(first[0], 800 / 480);
    assert.equal(first[1], 1200 * first[0] - 400);
    assert.equal(first[2], 700 * first[0] - 300);
    context.zoom = 0.5; viewer.scrollLeft = 0; viewer.scrollTop = 0;
    await handlers.centerRoute();
    assert.deepEqual([context.zoom, viewer.scrollLeft, viewer.scrollTop], first);
    assert.deepEqual(context.waypoints, original);
    await handlers.zoomIn(); assert.equal(context.zoom, first[0] * 1.25);
    await handlers.zoomOut(); assert.equal(context.zoom, first[0]);
    await handlers.zoomReset(); assert.equal(context.zoom, 1);
});

test("automatic centering is scoped to successful route loading", () => {
    assert.equal((source.match(/centerRouteViewport\(/g) || []).length, 3);
    const loadHandler = source.slice(source.indexOf('loadRouteButton.addEventListener("click"'),
        source.indexOf('deleteRouteButton.addEventListener("click"'));
    assert.match(loadHandler, /drawOverlay\(\);\s*await centerRouteViewport\(\{ waitForMap: true \}\);/);
});

test("scroll positions clamp at PDF edges and when map is smaller than viewport", () => {
    const { context } = fixture();
    const scroll = (x, y, w = 1000, h = 800) => context.routeViewportScroll({ centerX: x, centerY: y }, 1, 800, 600, w, h);
    assert.equal(scroll(1, 1).left, 0); assert.equal(scroll(1, 1).top, 0);
    assert.equal(scroll(999, 799).left, 200); assert.equal(scroll(999, 799).top, 200);
    assert.equal(scroll(50, 50, 100, 100).left, 0);
});

test("click remeasures scrollbars and safely ignores empty, unloaded or rendering states", async () => {
    const { context, viewer, handlers } = fixture();
    await handlers.centerRoute(); assert.equal(context.renderCalls, 0);
    context.waypoints = [{ x: 1000, y: 500 }, { x: 1400, y: 700 }];
    context.pdfPage = null;
    await handlers.centerRoute(); assert.equal(context.renderCalls, 0);
    context.pdfPage = {}; context.rendering = true;
    const pendingCenter = handlers.centerRoute();
    await Promise.resolve();
    assert.equal(context.renderCalls, 0);
    context.rendering = false;
    context.resolveRenderIdleWaiters();
    await pendingCenter;
    assert.equal(context.renderCalls, 1);
    const render = context.renderMap;
    context.renderMap = async () => { await render(); viewer.clientWidth = 785; viewer.clientHeight = 585; };
    await handlers.centerRoute();
    assert.equal(context.renderCalls, 3);
    assert.equal(context.zoom, 785 / 480);
    context.waypoints = [{ x: 0, y: 0 }, { x: 2863, y: 1871 }];
    await handlers.centerRoute();
    assert.match(context.status.textContent, /Zoom minimal atteint/);
});

test("render region is viewport plus overscan, clipped to the logical page", () => {
    assert.deepEqual(renderMath.calculateRenderRegion({ scrollLeft: 1000, scrollTop: 500,
        clientWidth: 800, clientHeight: 600, mapWidth: 14315, mapHeight: 9355 }),
    { left: 600, top: 200, right: 2200, bottom: 1400, width: 1600, height: 1200,
        mapWidth: 14315, mapHeight: 9355 });
    assert.deepEqual(renderMath.calculateRenderRegion({ scrollLeft: 0, scrollTop: 0,
        clientWidth: 800, clientHeight: 600, mapWidth: 1000, mapHeight: 700 }),
    { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700,
        mapWidth: 1000, mapHeight: 700 });
});

test("overscan prevents rerender until the visible viewport leaves the tile", () => {
    const region = renderMath.calculateRenderRegion({ scrollLeft: 1000, scrollTop: 500,
        clientWidth: 800, clientHeight: 600, mapWidth: 14315, mapHeight: 9355 });
    assert.equal(renderMath.regionContainsViewport(region, 1200, 700, 800, 600), true);
    assert.equal(renderMath.regionContainsViewport(region, 1401, 700, 800, 600), false);
    assert.equal(renderMath.regionContainsViewport(null, 0, 0, 800, 600), false);
});

test("zoom center preservation scales the visual center and clamps at page edges", () => {
    assert.deepEqual(renderMath.zoomCenterPosition({ scrollLeft: 1000, scrollTop: 500,
        clientWidth: 800, clientHeight: 600, oldZoom: 2, newZoom: 4,
        mapWidth: 11452, mapHeight: 7484 }), { left: 2400, top: 1300 });
    assert.deepEqual(renderMath.zoomCenterPosition({ scrollLeft: 0, scrollTop: 0,
        clientWidth: 800, clientHeight: 600, oldZoom: 1, newZoom: 0.5,
        mapWidth: 500, mapHeight: 400 }), { left: 0, top: 0 });
});

test("render-region helpers reject invalid dimensions", () => {
    assert.equal(renderMath.calculateRenderRegion({ scrollLeft: 0, scrollTop: 0,
        clientWidth: 0, clientHeight: 600, mapWidth: 1000, mapHeight: 700 }), null);
    assert.equal(renderMath.zoomCenterPosition({ scrollLeft: 0, scrollTop: 0,
        clientWidth: 800, clientHeight: 600, oldZoom: 0, newZoom: 1,
        mapWidth: 1000, mapHeight: 700 }), null);
});

test("canvas tile clicks map back to canonical scale-1 PDF coordinates", () => {
    const region = { left: 2400, top: 1200 };
    assert.deepEqual(renderMath.canvasPointToPdf(100, 200, region, 5), { x: 500, y: 280 });
    assert.deepEqual(renderMath.canvasPointToPdf(1000, 560, { left: 0, top: 0 }, 0.5),
        { x: 2000, y: 1120 });
    assert.equal(renderMath.canvasPointToPdf(10, 20, region, 0), null);
});

test("PDF filter toggle rerenders the tile without changing viewport or waypoint state", async () => {
    const controls = Object.fromEntries(["images", "vectors", "text", "other"].map(family =>
        [family, { checked: false, handlers: {}, addEventListener(type, handler) { this.handlers[type] = handler; } }]));
    const waypoints = [{ x: 208, y: 1277 }];
    const subgroupIds = ["image-tiles", "image-large", "vector-neutral", "vector-blue", "vector-red",
        "vector-green", "vector-other", "text-neutral", "text-blue-green", "text-warm"];
    const subcontrols = Object.fromEntries(subgroupIds.map(group =>
        [group, { checked: false, disabled: false, handlers: {}, addEventListener(type, handler) { this.handlers[type] = handler; } }]));
    const context = vm.createContext({
        pdfFilterControls: controls,
        pdfSubfilterControls: subcontrols,
        pdfSubgroupsByFamily: { images: ["image-tiles", "image-large"], vectors: subgroupIds.slice(2, 7),
            text: subgroupIds.slice(7), other: [] },
        DEFAULT_PDF_FILTERS: { images: true, vectors: true, text: true, other: true },
        DEFAULT_PDF_SUBGROUPS: Object.fromEntries(subgroupIds.map(group => [group, true])),
        renderedRegion: { left: 1 }, scrollRenderTimer: 1, rendering: false, renderAfterCurrent: false,
        clearTimeout() {}, renderCalls: 0, renderMap() { context.renderCalls++; },
        zoom: 4.5, viewer: { scrollLeft: 321, scrollTop: 654 }, waypoints
    });
    const start = source.indexOf("function rerenderPdfFilters");
    const end = source.indexOf("// ==================================================", start);
    vm.runInContext(source.slice(start, end), context);
    assert.ok(Object.values(controls).every(control => control.checked));
    assert.ok(Object.values(subcontrols).every(control => control.checked));
    controls.images.checked = false;
    controls.images.handlers.change();
    assert.equal(subcontrols["image-tiles"].disabled, true);
    assert.equal(context.renderedRegion, null);
    assert.equal(context.renderCalls, 1);
    assert.equal(context.zoom, 4.5);
    assert.deepEqual(context.viewer, { scrollLeft: 321, scrollTop: 654 });
    assert.deepEqual(context.waypoints, waypoints);
    context.rendering = true;
    controls.text.handlers.change();
    assert.equal(context.renderCalls, 1);
    assert.equal(context.renderAfterCurrent, true);
    controls.images.checked = true;
    context.rendering = false;
    controls.images.handlers.change();
    assert.equal(subcontrols["image-tiles"].checked, true);
    assert.equal(subcontrols["image-tiles"].disabled, false);
});
