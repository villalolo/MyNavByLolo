"use strict";
// CODEX-101: every startup shows « Carte aviation PDF », whatever background the previous session stored,
// and the shared Fond selector always matches the background actually displayed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { installAromeView } = require("../js/arome-view.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const PDF = "/maps/marseille-2026.pdf";

function option(value) { return { value }; }

// Runs the real app.js startup background code: the satelliteBackground declaration and the Fond block.
function startApp(storedValue) {
    const app = read("js/app.js");
    const declaration = app.match(/^let satelliteBackground = .*$/m)[0].replace(/^let /, "var ");
    const block = app.slice(app.indexOf('const BACKGROUND_PROFILE_PREFIX = "pdf-profile:";'), app.indexOf("const offlineEls="))
        .replace(/^let activeBackgroundProfile/m, "var activeBackgroundProfile");
    const reads = [], writes = [], profilesApplied = [], listeners = {};
    const select = { value: storedValue === "ign-satellite" ? "ign-satellite" : PDF, // a value the browser might restore
        options: [option(PDF), option("pdf-profile:carte-sans-aero.json"), option("ign-satellite")],
        listeners: {}, addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); } };
    const context = vm.createContext({
        localStorage: { getItem: key => { reads.push(key); return storedValue; }, setItem: (key, value) => writes.push([key, value]) },
        window: { addEventListener: (type, handler) => { listeners[type] = handler; } },
        mapBackgroundSelect: select, status: { textContent: "" }, selectedSidebarDomain: "meteo",
        pdfPage: null, geographicTransform: null, viewer: {}, zoom: 1,
        pdfFilterProfileRequest: async url => { profilesApplied.push(url); return { filterState: {} }; },
        applyPdfFilterState: () => {}, updateSatelliteVisibility: () => { context.visibilityUpdates++; }, visibilityUpdates: 0
    });
    vm.runInContext(`${declaration}\n${block}`, context);
    return { context, select, reads, writes, profilesApplied, listeners,
        change(value) { select.value = value; for (const handler of select.listeners.change) handler(); } };
}

test("a stored ign-satellite background starts on Carte aviation PDF with satellite hidden", () => {
    const app = startApp("ign-satellite");
    assert.equal(app.select.value, PDF);
    assert.equal(app.context.satelliteBackground, false, "satellite is not shown at startup");
    assert.deepEqual(app.reads, [], "the former stored background is not read");
});

test("a stored Carte sans aéro background also starts on Carte aviation PDF without applying that profile", () => {
    const app = startApp("pdf-profile:carte-sans-aero.json");
    assert.equal(app.select.value, PDF);
    assert.equal(app.context.activeBackgroundProfile, null);
    assert.deepEqual(app.profilesApplied, []);
    assert.deepEqual(app.reads, []);
});

test("in-session IGN and back still work, the old key is neither read nor written, pageshow resynchronises", () => {
    const app = startApp("ign-satellite");
    app.change("ign-satellite");
    assert.equal(app.context.satelliteBackground, true);
    assert.equal(app.context.visibilityUpdates, 1);
    app.change(PDF);
    assert.equal(app.context.satelliteBackground, false);
    assert.equal(app.select.value, PDF);
    app.change("pdf-profile:carte-sans-aero.json");
    assert.equal(app.context.activeBackgroundProfile, "carte-sans-aero.json");
    assert.deepEqual(app.profilesApplied, ["/api/pdf-filter-profiles/carte-sans-aero.json"]);
    assert.deepEqual(app.writes, [], "the stored value is left as the user had it");
    assert.deepEqual(app.reads, []);
    app.select.value = "ign-satellite"; // e.g. a stale restored form value
    app.listeners.pageshow({ persisted: true });
    assert.equal(app.select.value, "pdf-profile:carte-sans-aero.json", "pageshow puts back the displayed background");
});

test("index.html keeps the Fond selector on PDF and opts out of browser form restoration", () => {
    const html = read("index.html");
    assert.match(html, /<select id="aromeMapSelect" aria-label="Fond de carte" autocomplete="off">\s*<option value="\/maps\/marseille-2026\.pdf" selected>Carte aviation PDF/);
    assert.doesNotMatch(read("js/app.js"), /lolonavlog\.map-background\.v1/);
    assert.doesNotMatch(read("js/arome-view.mjs"), /lolonavlog\.map-background\.v1/);
    assert.match(read("js/app.js"), /getBackgroundValue: \(\) => backgroundSelectValue\(\)/);
});

// The AROME catalogue rebuild of the shared selector, through the real installAromeView().
class Element {
    constructor(id = "") { this.id = id; this.children = []; this.listeners = {}; this.attributes = {}; this.dataset = {}; this.style = {};
        this.textContent = ""; this.value = ""; this.disabled = false; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {} }; }
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
    dispatch(type) { for (const handler of this.listeners[type] || []) handler({ preventDefault() {}, stopPropagation() {} }); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
    remove() {}
    getContext() { return {}; }
    querySelectorAll() { return []; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 120 }; }
}

async function rebuildSelector(appValue) {
    const ids = ["aromeMapViewport", "aromeMap", "aromeBarbs", "aromeRoute", "aromeStatus", "aromeMapStatus", "aromeSatelliteMap",
        "aromeSatelliteSurface", "aromeSatelliteOverlays", "aromePressure", "aromeTime", "aromePressureLabel", "aromeTimeLabel",
        "aromeDataAge", "aromeInspection", "aromeRun", "aromeMapCaption", "aromeTiles", "aromeMapSelect", "aromeProfileSelect",
        "aromeProfileStatus", "aromeRefresh", "aromeSelectionSummary", "aromePeriodList", "aromeLoadPeriods", "aromeDownloadOptions",
        "aromeDownloadOptionsStatus", "aromeDownloadModel", "aromeZoomIn", "aromeZoomOut", "aromeCenter"];
    const elements = new Map(ids.map(id => [id, new Element(id)]));
    for (const id of ["aromeMapViewport", "aromeSatelliteSurface"]) { elements.get(id).clientWidth = 120; elements.get(id).clientHeight = 120; }
    const select = elements.get("aromeMapSelect");
    Object.defineProperty(select, "value", { configurable: true,
        get() { return this.children.some(item => item.value === this._selected) ? this._selected : ""; },
        set(value) { this._selected = this.children.some(item => item.value === String(value)) ? String(value) : ""; } });
    const sansAero = new Element("option"); sansAero.value = "pdf-profile:carte-sans-aero.json"; sansAero.dataset.globalBackground = "";
    const pdf = new Element("option"); pdf.value = PDF;
    const ign = new Element("option"); ign.value = "ign-satellite";
    select.append(pdf, sansAero, ign); select.value = appValue;
    const old = { document: global.document, window: global.window, ResizeObserver: global.ResizeObserver, fetch: global.fetch,
        localStorage: global.localStorage, requestAnimationFrame: global.requestAnimationFrame, cancelAnimationFrame: global.cancelAnimationFrame };
    global.document = { getElementById: id => elements.get(id) || null, createElement: tag => new Element(tag), createElementNS: () => new Element() };
    global.window = { addEventListener() {} }; global.ResizeObserver = class { observe() {} disconnect() {} };
    global.requestAnimationFrame = callback => setTimeout(callback, 0); global.cancelAnimationFrame = id => clearTimeout(id);
    global.localStorage = { getItem: key => key === "lolonavlog.map-background.v1" ? "ign-satellite" : null, setItem() {}, removeItem() {} };
    global.fetch = async url => {
        if (url === "/api/maps") return { ok: true, json: async () => ({ maps: [{ id: PDF, name: "marseille-2026", page: 3, calibrated: true }] }) };
        if (url === "/api/pdf-filter-profiles") return { ok: true, json: async () => ({ profiles: [] }) };
        return { ok: false, json: async () => ({ error: "not needed" }) };
    };
    const page = { pageNumber: 3, getViewport: ({ scale }) => ({ width: 2863 * scale, height: 1871 * scale }) };
    try {
        const view = installAromeView({ getMapContext: mapId => ({ mapId, documentId: mapId, page, transform: null, operationsFilter: null, filterKey: "x" }),
            getRoute: () => [], ready: async () => {}, renderBaseMap: () => {}, waitForBaseMap: async () => {},
            getBackgroundValue: () => appValue });
        await view.setActive(true);
        const result = { value: select.value, satellite: Boolean(view.satelliteMap), options: select.children.map(item => item.value) };
        view.setActive(false);
        return result;
    } finally { Object.assign(global, old); }
}

test("the AROME selector rebuild keeps the app's PDF background and never switches to IGN from storage", async () => {
    const result = await rebuildSelector(PDF);
    assert.equal(result.value, PDF);
    assert.equal(result.satellite, false);
    assert.ok(result.options.includes("ign-satellite") && result.options.includes("pdf-profile:carte-sans-aero.json"));
});

test("the AROME selector rebuild keeps Carte sans aéro when that is the displayed background", async () => {
    assert.equal((await rebuildSelector("pdf-profile:carte-sans-aero.json")).value, "pdf-profile:carte-sans-aero.json");
});
