"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { navLogMetarFields, navLogEndpointWeather, WEATHER_CACHE_MS } = require("../js/weather.mjs");
const { atisMetadataForAerodrome } = require("../js/sia-navlog.mjs");
const app = fs.readFileSync("js/app.js", "utf8");
const departure = "METAR LFMT 031900Z AUTO 02008KT 330V030 9999 BKN030 BKN035 19/17 Q1026 NOSIG";
const arrival = "METAR LFMV 031900Z AUTO 00000KT CAVOK 20/18 Q1026 NOSIG";
const locations = [{ identifier: "LFNG", latitude: 43.61, longitude: 4.07 },
    { identifier: "LFMT", latitude: 43.58, longitude: 3.96 },
    { identifier: "LFMV", latitude: 43.91, longitude: 4.9 }];
const snapshot = () => ({ fetchedAt: new Date().toISOString(), stations: [
    { id: "LFMT", metar: [{ rawOb: departure }] }, { id: "LFMV", metar: [{ rawOb: arrival }] }] });
test("METAR observation time, temperature, dew point, wind, visibility and QNH", () => {
    assert.deepEqual(navLogMetarFields(departure), { time: "19:00", temperature: "19", dewPoint: "17", wind: "020 / 08", visibility: "10 km+", qnh: "1026" });
});
for (const [token, expected] of [["00000KT", "000 / 00"], ["VRB03KT", "VRB / 03"], ["16020G30KT", "160 / 20 G30"], ["02005MPS", "020 / 10"]])
    test(`surface wind ${token}`, () => assert.equal(navLogMetarFields(token).wind, expected));
for (const [token, expected] of [["9999", "10 km+"], ["4000", "4 km"], ["2000", "2 km"], ["CAVOK", "10 km+"]])
    test(`visibility ${token}`, () => assert.equal(navLogMetarFields(token).visibility, expected));
test("negative and individually missing temperature/dew point", () => {
    assert.equal(navLogMetarFields("M02/M05").temperature, "-2");
    assert.equal(navLogMetarFields("M02/M05").dewPoint, "-5");
    assert.equal(navLogMetarFields("19///").dewPoint, "");
    assert.equal(navLogMetarFields("///M05").temperature, "");
});
test("missing observations stay blank; TAF, trends, remarks and inHg cannot supply values", () => {
    const blank = navLogMetarFields(null);
    for (const raw of ["METAR LFMT AUTO //// A3020", "TAF LFMT 031900Z 02008KT 4000 19/17 Q1026", "METAR LFMT TEMPO 02008KT 4000 19/17 Q1026", "METAR LFMT RMK 19/17 Q1026", "METAR LFMT NIL"])
        assert.deepEqual(navLogMetarFields(raw), blank);
});
test("LFNG resolves generically to LFMT; LFMV uses its direct reporting station", () => {
    assert.equal(navLogEndpointWeather(locations, snapshot(), " lfng ").station, "LFMT");
    const result = navLogEndpointWeather(locations, snapshot(), "LFMV");
    assert.equal(result.station, "LFMV");
    assert.deepEqual(result.fields, { time: "19:00", dewPoint: "18", wind: "000 / 00", visibility: "10 km+", temperature: "20", qnh: "1026" });
    assert.deepEqual(navLogEndpointWeather(locations, snapshot(), "unknown").fields, navLogMetarFields(null));
});
test("a direct TAF-only station retains resolution but never supplies observation cells", () => {
    const current = snapshot();
    current.stations.push({ id: "LFNG", taf: [{ rawTAF: "TAF LFNG 031900Z 02008KT 4000" }] });
    const result = navLogEndpointWeather(locations, current, "LFNG");
    assert.equal(result.station, "LFNG");
    assert.deepEqual(result.fields, navLogMetarFields(null));
});
function rendererContext() {
    const rows = Object.fromEntries([".printAtisDeparture", ".printAtisArrival"].map(key => [key, { cells: Array.from({ length: 12 }, () => ({ textContent: "manual" })) }]));
    const context = vm.createContext({ navLogEndpointWeather, weatherSnapshot: snapshot(), routeWeatherLocations: () => locations,
        siaModel: {}, atisMetadataForAerodrome: (_, station) => ({ phone: station === "LFMT" ? "04 67 13 11 70" : station === "LFMV" ? "04 90 84 32 84" : "" }),
        getEffectiveWaypoints: () => [{ name: "LFNG" }, { name: "LFMV" }], document: { querySelector: selector => rows[selector.split(" ")[0]] } });
    vm.runInContext(app.slice(app.indexOf("function prefillNavLogWeather()"), app.indexOf("function prepareNavigationSheet()")), context);
    return { rows, context };
}
test("reversed effective endpoints exchange the departure and arrival sources", () => {
    const { rows, context } = rendererContext();
    context.getEffectiveWaypoints = () => [{ name: "LFMV" }, { name: "LFNG" }];
    vm.runInContext("prefillNavLogWeather()", context);
    assert.equal(rows[".printAtisDeparture"].cells[6].textContent, "18");
    assert.equal(rows[".printAtisArrival"].cells[6].textContent, "17");
});
test("shared renderer updates only six cells and uses latest refreshed state, clearing missing fields", () => {
    const { rows, context } = rendererContext();
    vm.runInContext("prefillNavLogWeather()", context);
    assert.equal(rows[".printAtisDeparture"].cells[0].textContent.replaceAll(" ", " "), "ATIS (LFMT)\n☎ 04 67 13 11 70");
    assert.equal(rows[".printAtisArrival"].cells[0].textContent.replaceAll(" ", " "), "ATIS (LFMV)\n☎ 04 90 84 32 84");
    assert.equal(rows[".printAtisDeparture"].cells[2].textContent, "19:00");
    assert.equal(rows[".printAtisDeparture"].cells[7].title, "METAR LFMT");
    for (const row of Object.values(rows)) for (const index of [1, 3, 4, 5, 11]) assert.equal(row.cells[index].textContent, "manual");
    context.weatherSnapshot.stations[0].metar[0].rawOb = "METAR LFMT 032000Z VRB03KT 4000 M02/M05";
    vm.runInContext("prefillNavLogWeather()", context);
    const cells = rows[".printAtisDeparture"].cells;
    assert.equal(cells[2].textContent, "20:00"); assert.equal(cells[6].textContent, "-5");
    assert.equal(cells[7].textContent, "VRB / 03"); assert.equal(cells[8].textContent, "4 km");
    assert.equal(cells[9].textContent, "-2"); assert.equal(cells[10].textContent, "");
});
test("a resolved station without published ATIS retains its source label but has no phone", () => {
    const { rows, context } = rendererContext();
    context.atisMetadataForAerodrome = atisMetadataForAerodrome;
    context.siaModel = { aerodromes: new Map(), aerodromesByIdentifier: new Map(), services: new Map() };
    vm.runInContext("prefillNavLogWeather()", context);
    assert.equal(rows[".printAtisDeparture"].cells[0].textContent, "ATIS (LFMT)");
    assert.equal(rows[".printAtisArrival"].cells[0].textContent, "ATIS (LFMV)");
});
test("NavLog reuses cached weather without fetching; initial and concurrent loading share existing path", async () => {
    let requests = 0;
    const context = vm.createContext({ weatherPending: null, weatherLoading: false, weatherLastRouteKey: "LFMT,LFMV,LFNG", weatherSnapshot: snapshot(), WEATHER_CACHE_MS,
        Date, routeWeatherLocations: () => locations, renderRouteWeather: () => {}, selectedSidebarDomain: "route",
        fetch: async () => { requests++; return { ok: true, json: async () => snapshot() }; } });
    context.weatherLastRouteKey = locations.map(a => a.identifier).sort().join(",");
    const start = app.indexOf("function loadRouteWeather(force)");
    vm.runInContext(app.slice(start, app.indexOf('document.getElementById("weatherRefresh")', start)), context);
    await vm.runInContext("loadRouteWeather(false)", context);
    assert.equal(requests, 0);
    context.weatherSnapshot = null;
    await vm.runInContext("Promise.all([loadRouteWeather(false), loadRouteWeather(false)])", context);
    assert.equal(requests, 1);
    await vm.runInContext("loadRouteWeather(true)", context);
    assert.equal(requests, 2);
    await vm.runInContext("Promise.all([loadRouteWeather(false), loadRouteWeather(true)])", context);
    assert.equal(requests, 3, "explicit refresh is not swallowed by pending cache reuse");
});
test("preview and beforeprint use same renderer without writing navigation wind or calculations", () => {
    assert.match(app, /beforeprint", \(\) => \{\s*prepareNavigationSheet\(\)/);
    assert.match(app, /if \(weatherPending\) await weatherPending/);
    const renderer = app.slice(app.indexOf("function prefillNavLogWeather()"), app.indexOf("function prepareNavigationSheet()"));
    assert.doesNotMatch(renderer, /fetch\(|canonicalWind|applyWindNavigation|recalculateNavLog|calculateNavigation|\.qnh\s*=/);
    const { context } = rendererContext();
    context.canonicalWindSpeedKt = 15; context.windDirection = { value: "010" };
    vm.runInContext("prefillNavLogWeather()", context);
    assert.equal(context.canonicalWindSpeedKt, 15); assert.equal(context.windDirection.value, "010");
});
