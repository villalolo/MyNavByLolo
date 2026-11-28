"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_SIDEBAR_DOMAIN, SIDEBAR_DOMAINS, selectSidebarDomain } =
    require("../js/sidebar-domains.mjs");

function controls() {
    const buttons = {}, panels = {};
    for (const domain of SIDEBAR_DOMAINS) {
        const classes = new Set();
        buttons[domain] = {
            attributes: {}, classList: { toggle(name, enabled) {
                if (enabled) classes.add(name); else classes.delete(name);
            } }, setAttribute(name, value) { this.attributes[name] = value; }, classes
        };
        panels[domain] = { hidden: false };
    }
    return { buttons, panels };
}

test("ROUTE is the default and exactly one domain is visible", () => {
    const ui = controls();
    assert.equal(selectSidebarDomain(DEFAULT_SIDEBAR_DOMAIN, ui.buttons, ui.panels), "route");
    assert.deepEqual(Object.values(ui.panels).map(panel => panel.hidden), [false, true, true, true, true, true, true, true]);
    assert.equal(ui.buttons.route.attributes["aria-selected"], "true");
    assert.equal(ui.buttons.route.classes.has("selected"), true);
});

test("ROUTE AIRCRAFT METEO CARTE switching only changes presentation state", () => {
    const ui = controls();
    const navigationState = { zoom: 4, scrollLeft: 900, scrollTop: 600,
        tasKt: 80, fuelConsumptionLph: 18, windDirectionTrueDeg: 10,
        windSpeedKt: 10, magneticDeclinationDeg: 2, waypointIds: ["a", "b"] };
    const before = structuredClone(navigationState);
    for (const domain of SIDEBAR_DOMAINS) {
        assert.equal(selectSidebarDomain(domain, ui.buttons, ui.panels), domain);
        assert.equal(ui.panels[domain].hidden, false);
        assert.equal(Object.values(ui.panels).filter(panel => !panel.hidden).length, 1);
        assert.equal(ui.buttons[domain].attributes["aria-selected"], "true");
        assert.deepEqual(navigationState, before);
    }
    assert.equal(selectSidebarDomain("unknown", ui.buttons, ui.panels), "route");
});

test("POI domain transitions select the real POI panel without switching to ROUTE or changing navigation", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const domainsInHtml = [...html.matchAll(/data-domain="([^"]+)"/g)].map(match => match[1]);
    const panelsInHtml = [...html.matchAll(/data-domain-panel="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(domainsInHtml, [...SIDEBAR_DOMAINS]);
    assert.deepEqual(panelsInHtml, [...SIDEBAR_DOMAINS]);
    assert.match(html, /data-domain="poi"[^>]*>POI/);
    assert.match(html, /id="poiPanel"[^>]*data-domain-panel="poi"[^>]*>[\s\S]*?id="poiManager"/);
    const poiView = fs.readFileSync(path.join(__dirname, "../js/poi-view.mjs"), "utf8");
    assert.match(poiView, /data-action="add"/);
    assert.match(poiView, /data-role="list"/);
    assert.match(poiView, /data-role="category-toggles"/);
    assert.match(poiView, /center\.dataset\.action = "center"/);
    assert.equal((app.match(/mountPoiView\(/g) || []).length, 1, "the POI manager mounts once and does not select tabs during refresh");

    const ui = controls();
    const navigation = { routeId: "loaded-route", waypointIds: ["wp-a", "wp-b"], zoom: 2.5, scrollLeft: 321, scrollTop: 654 };
    const originalNavigation = structuredClone(navigation);
    let weatherSubmode = "tafMetar";
    const activate = domain => selectSidebarDomain(domain, ui.buttons, ui.panels);
    const selectArome = () => { weatherSubmode = "arome"; return activate("meteo"); };
    const assertSelected = domain => {
        assert.equal(activate(domain), domain);
        assert.equal(ui.panels[domain].hidden, false);
        assert.equal(Object.values(ui.panels).filter(panel => !panel.hidden).length, 1);
        assert.equal(ui.buttons[domain].attributes["aria-selected"], "true");
        assert.equal(ui.buttons[domain].classes.has("selected"), true);
        for (const name of SIDEBAR_DOMAINS.filter(name => name !== domain)) {
            assert.equal(ui.panels[name].hidden, true);
            assert.equal(ui.buttons[name].attributes["aria-selected"], "false");
            assert.equal(ui.buttons[name].classes.has("selected"), false);
        }
        assert.deepEqual(navigation, originalNavigation);
    };

    assertSelected("route"); assertSelected("poi"); // ROUTE → POI
    assertSelected("carte"); assertSelected("poi"); // CARTE → POI
    assert.equal(selectArome(), "meteo"); assert.equal(weatherSubmode, "arome");
    assertSelected("poi"); // AROME → POI
    assert.match(app, /setWeatherMode\(domain === "meteo"\)/);
    assert.match(app, /const documentActive = active \|\| notamActive \|\| worksheetActive \|\| printActive/);
    assert.match(app, /map\.hidden = documentActive;/);
    // Route visibility depends only on the selected domain. It must not read mapContainer.hidden:
    // satellite mode hides the PDF container while the route domain is still visible (6a04291).
    assert.match(app, /const routeVisible = !\["meteo", "notam", "calculs", "imprimer"\]\.includes\(selectedSidebarDomain\)/);
    assert.doesNotMatch(app, /routeVisible = !mapContainer\.hidden/);
    assert.doesNotMatch(app, /\["meteo", "notam", "calculs", "imprimer", "poi"\]/);
    assertSelected("route"); assertSelected("carte");
    assert.equal(activate("meteo"), "meteo"); assert.equal(weatherSubmode, "arome"); // POI → AROME
    assertSelected("poi"); assertSelected("poi"); // repeated POI selection is stable

    // Domain choice is not persisted; a fresh app selects its documented default.
    assert.doesNotMatch(app, /localStorage\.(?:getItem|setItem)\([^\n]*(?:domain|sidebar)/i);
    const reloaded = controls();
    assert.equal(selectSidebarDomain(DEFAULT_SIDEBAR_DOMAIN, reloaded.buttons, reloaded.panels), "route");
    assert.equal(reloaded.panels.poi.hidden, true);
});

test("domain panels own the existing single controls", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const route = html.slice(html.indexOf('id="routePanel"'), html.indexOf('id="aircraftPanel"'));
    const aircraft = html.slice(html.indexOf('id="aircraftPanel"'), html.indexOf('id="meteoPanel"'));
    const meteo = html.slice(html.indexOf('id="meteoPanel"'), html.indexOf('id="cartePanel"'));
    const carte = html.slice(html.indexOf('id="cartePanel"'), html.indexOf('<main id="viewer"'));
    for (const id of ["routeName", "waypointList", "magneticDeclination", "totalTime"])
        assert.ok(route.includes(`id="${id}"`), id);
    for (const id of ["savedAircraft", "aircraftSpeed", "fuelConsumption"])
        assert.ok(aircraft.includes(`id="${id}"`), id);
    for (const id of ["windDirection", "windSpeed"])
        assert.ok(meteo.includes(`id="${id}"`), id);
    for (const id of ["pdfFilterProfiles", "pdfFilterProfileName", "savedPdfFilterProfiles"])
        assert.ok(carte.includes(`id="${id}"`), id);
    for (const id of ["aircraftSpeed", "fuelConsumption", "windDirection", "windSpeed", "magneticDeclination"])
        assert.equal((html.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, id);
    assert.ok(html.indexOf('id="viewer"') > html.indexOf('id="contextPanel"'));
});

test("CARTE follows METEO and only METEO activates the central weather view", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    assert.ok(html.indexOf('data-domain="carte"') > html.indexOf('data-domain="meteo"'));
    assert.match(app, /setWeatherMode\(domain === "meteo"\)/);
    assert.match(app, /cartePanel\.prepend\(calibrateBtn, document\.getElementById\("pdfDisplayFilters"\)\)/);
    assert.ok(html.indexOf('id="centerRoute"') < html.indexOf('id="domainSelector"'));
});

test("NOTAM follows METEO and precedes CARTE", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    assert.ok(html.indexOf('data-domain="notam"') > html.indexOf('data-domain="meteo"'));
    assert.ok(html.indexOf('data-domain="notam"') < html.indexOf('data-domain="carte"'));
    assert.match(html, /id="notamView"/);
    assert.match(html, /Donn[ée]es brutes SOFIA[^<]*filtrage LoloNavLog/);
    const panel = html.slice(html.indexOf('id="notamPanel"'), html.indexOf('id="cartePanel"'));
    assert.ok(panel.indexOf('id="notamFilterPanel"') >= 0);
    assert.ok(panel.indexOf('id="notamAltitudeMin"') >= 0);
    assert.ok(panel.indexOf('id="notamResetFilters"') >= 0);
    assert.ok(html.indexOf('id="notamFilterPanel"') < html.indexOf('id="notamView"'));
    const view = html.slice(html.indexOf('id="notamView"'));
    assert.ok(view.indexOf('id="notamContent"') >= 0);
    assert.equal(view.indexOf('id="notamFilterPanel"'), -1);
});

test("NOTAM contains internal NOTAM and SUP AIP views without a new main domain", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const panel = html.slice(html.indexOf('id="notamPanel"'), html.indexOf('id="cartePanel"'));
    assert.match(panel, /id="notamSubNavigation"/);
    assert.match(panel, /id="notamSubtab"[^>]*>NOTAM/);
    assert.match(panel, /id="supAipSubtab"[^>]*>SUP AIP/);
    assert.match(html, /id="supAipView"/);
    assert.doesNotMatch(html, /data-domain="supAip"/);
    assert.match(app, /setNotamSubtab\("supAip"\)/);
    assert.match(app, /notamViewMode === "notam"/);
});

test("SUP AIP switching stays local, preserves the briefing, and carries stale state", () => {
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const subtabBody = app.slice(app.indexOf("function setNotamSubtab"), app.indexOf("function renderNotamResult"));
    assert.doesNotMatch(subtabBody, /loadNotam\s*\(/);
    assert.match(subtabBody, /renderSupAipView\(\)/);
    assert.match(app, /aggregateLocalSiaPublications\(notamResult, \{ evaluations: notamFilterResult\?\.evaluations \|\| \[\] \}\)/);
    assert.match(app, /notamResultStale/);
    assert.match(app, /Trajet modifi.{0,8}actualisation NOTAM n.{0,5}cessaire/);
    assert.match(app, /Aucun briefing NOTAM charg.{0,3}/);
    assert.match(app, /Aucun SUP AIP r.{0,8} dans les NOTAM du briefing courant/);
});

test("NOTAM filter buttons expose default and fully permissive local profiles", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const panel = html.slice(html.indexOf('id="notamFilterPanel"'), html.indexOf('id="supAipSidebarSummary"'));
    assert.match(panel, /id="notamResetFilters"[^>]*>Filtres par d(?:&eacute;|é)faut/);
    assert.match(panel, /id="notamClearAllFilters"[^>]*>Supprimer tous les filtres/);
    assert.doesNotMatch(app, /Afficher les NOTAM masqu/);
    const handlerStart = app.indexOf('document.getElementById("notamResetFilters")');
    const handlers = app.slice(handlerStart, app.indexOf('document.getElementById("notamSubtab")', handlerStart));
    assert.match(handlers, /setNotamFilterProfile\(createLocalNotamFilters\)/);
    assert.match(handlers, /setNotamFilterProfile\(createPermissiveLocalNotamFilters\)/);
    assert.doesNotMatch(handlers, /loadNotam|fetch\s*\(/);
});
