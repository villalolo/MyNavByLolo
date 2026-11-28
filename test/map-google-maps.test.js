"use strict";

// CODEX-097: « Ouvrir dans Google Maps » in the map context menu.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { googleMapsUrl, GOOGLE_MAPS_SEARCH_URL, formatGpsCoordinates, installMapInteraction } =
    require("../js/map-interaction.mjs");

test("googleMapsUrl builds Google's pin URL with 6-decimal lat,lon and no space", () => {
    assert.equal(GOOGLE_MAPS_SEARCH_URL, "https://www.google.com/maps/search/?api=1&query=");
    assert.equal(googleMapsUrl({ latitude: 43.5609, longitude: 3.96578 }),
        "https://www.google.com/maps/search/?api=1&query=43.560900%2C3.965780");
    assert.equal(googleMapsUrl({ latitude: -43.6123456789, longitude: -3.923456789 }),
        "https://www.google.com/maps/search/?api=1&query=-43.612346%2C-3.923457");
    assert.equal(googleMapsUrl({ latitude: 90, longitude: -180 }),
        "https://www.google.com/maps/search/?api=1&query=90.000000%2C-180.000000");
    // Same numbers as Copier GPS for the same point.
    const point = { latitude: 43.61234567, longitude: 3.87654321 };
    const [lat, lon] = formatGpsCoordinates(point).split(", ");
    assert.equal(googleMapsUrl(point), `${GOOGLE_MAPS_SEARCH_URL}${lat}%2C${lon}`);
});

test("googleMapsUrl returns null for invalid, out-of-range or missing coordinates", () => {
    for (const point of [null, undefined, {}, { latitude: NaN, longitude: 3 }, { latitude: 43, longitude: Infinity },
        { latitude: 90.1, longitude: 3 }, { latitude: 43, longitude: -180.5 }, { latitude: "43", longitude: "3" }]) {
        assert.equal(googleMapsUrl(point), null, JSON.stringify(point));
    }
});

function fixture({ resolve, open = null }) {
    // Buttons start disabled, as in index.html.
    const node = () => ({ handlers: {}, style: {}, hidden: true, disabled: true, offsetWidth: 180, offsetHeight: 80,
        addEventListener(n, fn) { (this.handlers[n] ??= []).push(fn); }, contains(target) { return target === this; }, focus() {},
        setPointerCapture() {}, hasPointerCapture() { return false; }, releasePointerCapture() {} });
    const surface = node(), viewer = node(), menu = node(), createButton = node(), poiButton = node(), gpsButton = node(),
        mapsButton = node(), contextStatus = node(), host = node();
    const opened = [];
    Object.assign(host, { innerWidth: 1000, innerHeight: 700, open: (...args) => { opened.push(args); return null; } });
    viewer.scrollLeft = 100; viewer.scrollTop = 100;
    const route = [{ id: "a", x: 10, y: 20 }], created = [], createdPois = [];
    installMapInteraction({ surface, viewer, menu, createButton, poiButton, gpsButton, mapsButton, contextStatus, host,
        waypointDrag: { isActive: () => false, hit: () => false }, enabled: () => true, toPdf: () => ({ x: 0, y: 0 }),
        zoomWheel() {}, createWaypoint: p => created.push(p), createPOI: p => createdPois.push(p), resolveContext: resolve,
        ...(open ? { openMaps: open } : {}) });
    const send = (name, target, extra = {}) => {
        const event = { clientX: 300, clientY: 200, pointerId: 1, button: 0, target,
            preventDefault() { this.defaultPrevented = true; }, ...extra };
        for (const fn of target.handlers[name] ?? []) fn(event);
        return event;
    };
    return { surface, viewer, menu, mapsButton, gpsButton, contextStatus, host, opened, route, created, createdPois, send };
}

test("the item opens exactly one tab at the point captured on right-click, then closes the menu", () => {
    let current = { point: { x: 80, y: 90 }, geographic: { latitude: 43.5609, longitude: 3.96578 } };
    const f = fixture({ resolve: () => structuredClone(current) });
    const routeBefore = structuredClone(f.route);
    assert.equal(f.mapsButton.disabled, true, "disabled until a right-click");
    f.send("contextmenu", f.surface);
    assert.equal(f.menu.hidden, false);
    assert.equal(f.mapsButton.disabled, false);
    assert.equal(f.gpsButton.disabled, false, "same availability as Copier GPS");
    // The map moves (pan/zoom) before the click: the captured point must still be used.
    current = { point: { x: 500, y: 700 }, geographic: { latitude: 44, longitude: 4 } };
    f.viewer.scrollLeft = 900;
    f.send("click", f.mapsButton);
    assert.deepEqual(f.opened, [["https://www.google.com/maps/search/?api=1&query=43.560900%2C3.965780",
        "_blank", "noopener,noreferrer"]]);
    assert.equal(f.menu.hidden, true);
    assert.equal(f.mapsButton.disabled, true);
    assert.deepEqual(f.route, routeBefore);
    assert.deepEqual(f.created, []);
    assert.deepEqual(f.createdPois, []);
    f.send("click", f.mapsButton);
    assert.equal(f.opened.length, 1, "a second click on the closed menu opens nothing");
});

test("CODEX-098: an extrapolated position keeps GPS, Maps and POI enabled and shows the approximate hint", () => {
    const f = fixture({ resolve: () => ({ point: { x: 1, y: 2 }, geographic: { latitude: 43.34, longitude: 3.2, extrapolated: true } }) });
    f.send("contextmenu", f.surface);
    assert.equal(f.mapsButton.disabled, false);
    assert.equal(f.gpsButton.disabled, false);
    assert.equal(f.contextStatus.textContent, "≈ position extrapolée (hors zone calibrée)");
    assert.equal(f.contextStatus.hidden, false);
    f.send("click", f.mapsButton);
    assert.deepEqual(f.opened.map(args => args[0]), ["https://www.google.com/maps/search/?api=1&query=43.340000%2C3.200000"]);
    // Inside the calibration: no hint.
    const inside = fixture({ resolve: () => ({ point: { x: 1, y: 2 }, geographic: { latitude: 43.5, longitude: 3.8 } }) });
    inside.send("contextmenu", inside.surface);
    assert.equal(inside.contextStatus.textContent, "");
    assert.equal(inside.contextStatus.hidden, true);
});

test("the item is disabled and opens nothing without valid coordinates", () => {
    for (const resolved of [
        { point: { x: 1, y: 2 }, geographic: null, reason: "Calibration géographique requise." },
        { point: { x: 1, y: 2 }, geographic: { latitude: 95, longitude: 3, extrapolated: true } },
        { point: null, geographic: { latitude: NaN, longitude: 3 } }]) {
        const f = fixture({ resolve: () => resolved });
        f.send("contextmenu", f.surface);
        assert.equal(f.mapsButton.disabled, true);
        assert.equal(f.gpsButton.disabled, true);
        f.send("click", f.mapsButton);
        assert.deepEqual(f.opened, []);
    }
});

test("an injected opener receives only the URL", () => {
    const urls = [];
    const f = fixture({ resolve: () => ({ point: { x: 1, y: 2 }, geographic: { latitude: 43.7, longitude: 4.1 } }),
        open: url => urls.push(url) });
    f.send("contextmenu", f.surface);
    f.send("click", f.mapsButton);
    assert.deepEqual(urls, ["https://www.google.com/maps/search/?api=1&query=43.700000%2C4.100000"]);
    assert.deepEqual(f.opened, [], "window.open is not called when an opener is injected");
});

test("index.html places the disabled item directly under Copier GPS and app.js wires it", () => {
    const root = path.join(__dirname, "..");
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    assert.match(html, /id="mapCopyGPS"[^>]*>Copier GPS<\/button>\s*<button id="mapOpenGoogleMaps" type="button" role="menuitem" disabled title="Position géographique indisponible">Ouvrir dans Google Maps<\/button>/);
    const app = fs.readFileSync(path.join(root, "js", "app.js"), "utf8");
    assert.match(app, /mapsButton: document\.getElementById\('mapOpenGoogleMaps'\)/);
});
