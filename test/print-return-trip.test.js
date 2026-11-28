"use strict";
// CODEX-106: « Imprimer l'aller et le retour » prints the NavLog and every selected map twice,
// outbound (stored order) then return (reversed order). Weather, aircraft, NOTAM and calculations
// are printed once.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PrintCompositionState, orderedPrintDocuments, isViewportMapDocument, printBaseKey, printAnnotationKey,
    PRINT_RETURN_TRIP, RETURN_TRIP_MIN_WAYPOINTS } = require("../js/print-composer.mjs");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("js/app.js");
const PROFILES = [{ filename: "carte-sans-aero.json", name: "sans aéro" }];
const ALL = ["navlog", "weather", "notam", "aircraft", "map", "satelliteMap", "profile:carte-sans-aero.json", "calculations"];

function composer(keys = ALL) {
    const state = new PrintCompositionState();
    state.reconcileProfiles(PROFILES);
    state.selection.clear();
    for (const key of keys) state.select(key, true);
    const built = [];
    const builder = item => { built.push(`${item.key}${item.reverse === undefined ? "" : item.reverse ? "@R" : "@N"}`);
        return { key: item.key, reverse: item.reverse }; };
    const builders = { navlog: builder, weather: builder, notam: builder, aircraft: builder, map: builder,
        satelliteMap: builder, calculations: builder, profile: builder };
    const trip = { available: true, liveReverse: false };
    let mapKey = "view-1";
    const generate = () => state.generate(builders, () => "context",
        { getMapKey: () => mapKey, getReturnTrip: () => ({ ...trip }) });
    return { state, built, generate, trip, setMapKey: value => { mapKey = value; } };
}
const keysOf = result => result.documents.map(document => document.key);

test("box unchecked: exactly today's documents, order and builder items", () => {
    const selection = new Set(ALL);
    const today = orderedPrintDocuments(selection, PROFILES);
    assert.deepEqual(today.map(item => item.key), ALL);
    assert.ok(today.every(item => item.reverse === undefined && item.baseKey === undefined && item.cacheKey === undefined));
    assert.deepEqual(orderedPrintDocuments(selection, PROFILES, { returnTrip: false, liveReverse: true }), today);
});

test("box checked: NavLog and each map are paired outbound then return; the others print once", () => {
    const selection = new Set([...ALL, PRINT_RETURN_TRIP]);
    const items = orderedPrintDocuments(selection, PROFILES);
    assert.deepEqual(items.map(item => item.key), ["navlog", "navlog:return", "weather", "notam", "aircraft",
        "map", "map:return", "satelliteMap", "satelliteMap:return",
        "profile:carte-sans-aero.json", "profile:carte-sans-aero.json:return", "calculations"]);
    for (const item of items.filter(item => item.direction)) {
        assert.equal(item.reverse, item.direction === "return");
        assert.equal(item.baseKey, printBaseKey(item.key));
    }
    assert.equal(items[1].title, "Fiche de navigation / NavLog — retour");
    assert.equal(items[10].profile.filename, "carte-sans-aero.json");
    assert.deepEqual(["map:return", "profile:x.json:return", "navlog:return", "satelliteMap:return"]
        .map(isViewportMapDocument), [true, true, false, false]);
});

test("ticking the box builds only the return copies, unticking drops them without rebuilding", async () => {
    const { state, built, generate } = composer();
    assert.deepEqual(keysOf(await generate()), ALL);
    assert.deepEqual(built.sort(), [...ALL].sort(), "box off: built in the live direction, as today");
    built.length = 0;
    state.select(PRINT_RETURN_TRIP, true);
    const both = await generate();
    assert.deepEqual(built.sort(), ["map:return@R", "navlog:return@R", "profile:carte-sans-aero.json:return@R",
        "satelliteMap:return@R"]);
    assert.deepEqual(both.documents.filter(document => document.key.endsWith(":return")).map(document => document.node.reverse),
        [true, true, true, true]);
    built.length = 0;
    state.select(PRINT_RETURN_TRIP, false);
    assert.deepEqual(keysOf(await generate()), ALL);
    assert.deepEqual(built, []);
});

test("with « Route inverse » shown, the outbound copies are forced to the stored order and the return reuses the live documents", async () => {
    const { state, built, generate, trip } = composer(["navlog", "map"]);
    trip.liveReverse = true;
    await generate();
    built.length = 0;
    state.select(PRINT_RETURN_TRIP, true);
    const result = await generate();
    assert.deepEqual(keysOf(result), ["navlog", "navlog:return", "map", "map:return"]);
    assert.deepEqual(built.sort(), ["map@N", "navlog@N"], "only the stored-order copies are new");
    assert.deepEqual(result.documents.map(document => document.node.reverse), [false, undefined, false, undefined],
        "the return copies are the documents already built in the live (reversed) direction");
});

test("fewer than two waypoints: the return copies are not printed even when the box is ticked", async () => {
    const { state, generate, trip } = composer(["navlog", "map", PRINT_RETURN_TRIP]);
    trip.available = false;
    assert.deepEqual(keysOf(await generate()), ["navlog", "map"]);
    assert.equal(RETURN_TRIP_MIN_WAYPOINTS, 2);
    trip.available = true;
    assert.deepEqual(keysOf(await generate()), ["navlog", "navlog:return", "map", "map:return"]);
    assert.ok(state.selection.has(PRINT_RETURN_TRIP));
});

test("a new map view rebuilds both copies of Carte SIA and profile maps only; annotations rebuild both copies of their map", async () => {
    const { state, built, generate, setMapKey } = composer([...ALL, PRINT_RETURN_TRIP]);
    await generate();
    built.length = 0;
    setMapKey("view-2");
    await generate();
    assert.deepEqual(built.sort(), ["map", "map:return@R", "profile:carte-sans-aero.json",
        "profile:carte-sans-aero.json:return@R"].map(key => key.replace(/^(map|profile:carte-sans-aero\.json)$/, "$1@N")).sort());
    built.length = 0;
    state.select(printAnnotationKey("map", "cm"), true);
    await generate();
    assert.deepEqual(built.sort(), ["map:return@R", "map@N"]);
    built.length = 0;
    state.select(printAnnotationKey("satelliteMap", "pois"), true);
    await generate();
    assert.deepEqual(built.sort(), ["satelliteMap:return@R", "satelliteMap@N"]);
});

test("a deleted profile is removed once, with both of its copies", async () => {
    const state = new PrintCompositionState();
    state.reconcileProfiles(PROFILES);
    state.selection.clear();
    for (const key of ["navlog", "profile:carte-sans-aero.json", PRINT_RETURN_TRIP]) state.select(key, true);
    const missing = () => { const error = new Error("gone"); error.missingProfile = true; throw error; };
    const result = await state.generate({ navlog: item => ({ key: item.key }), profile: missing }, () => "c");
    assert.deepEqual(keysOf(result), ["navlog", "navlog:return"]);
    assert.deepEqual(result.removed, ["Carte — sans aéro"]);
    assert.deepEqual(result.errors, []);
    assert.equal(state.selection.has("profile:carte-sans-aero.json"), false);
});

test("HTML: the checkbox has the exact label, is unchecked by default and has a hint for short routes", () => {
    const html = read("index.html");
    assert.match(html, /<label class="printReturnTrip"><input type="checkbox" data-print-item="returnTrip"> Imprimer l'aller et le retour<\/label>/);
    assert.doesNotMatch(html, /data-print-item="returnTrip" checked/);
    assert.match(html, /<p id="printReturnTripHint" class="printReturnTripHint" hidden>/);
    assert.equal(new PrintCompositionState().selection.has(PRINT_RETURN_TRIP), false);
});

test("app.js wiring: availability, live direction and direction-parameterised builders", () => {
    assert.match(app, /getReturnTrip: \(\) => \(\{ available: waypoints\.length >= RETURN_TRIP_MIN_WAYPOINTS, liveReverse: reverseRoute\.checked \}\)/);
    const builders = app.slice(app.indexOf("async function buildComposedSatelliteMap"), app.indexOf("document.getElementById(\"refreshPrintWeather\")"));
    assert.equal(builders.match(/withPrintDirection\(item\.reverse \?\? reverseRoute\.checked, \(\) => \{/g).length, 2, "PDF and IGN maps");
    assert.match(builders, /const node = withPrintDirection\(reverse, \(\) => \{\s*prepareNavigationSheet\(\);/);
    assert.equal(builders.match(/const annotationOwner = item\.baseKey \?\? item\.key;/g).length, 2);
    // The switch is never held across an await.
    const lines = builders.split(/\r?\n/);
    let checked = 0;
    lines.forEach((line, index) => {
        const open = line.match(/^( *).*withPrintDirection\(.*\(\) => \{$/);
        if (!open) return;
        const end = lines.findIndex((other, at) => at > index && other === `${open[1]}});`);
        assert.ok(end > index);
        assert.doesNotMatch(lines.slice(index + 1, end).join("\n"), /\bawait\b/);
        checked++;
    });
    assert.equal(checked, 3);
});

test("Route inverse on and box off: one copy of each document, built in the live (return) direction", async () => {
    const { built, generate, trip } = composer(["navlog", "map", "satelliteMap", "profile:carte-sans-aero.json"]);
    trip.liveReverse = true;
    const result = await generate();
    assert.deepEqual(keysOf(result), ["navlog", "map", "satelliteMap", "profile:carte-sans-aero.json"]);
    assert.deepEqual(built.sort(), ["map", "navlog", "profile:carte-sans-aero.json", "satelliteMap"],
        "no direction on the items: the builders follow « Route inverse »");
});
