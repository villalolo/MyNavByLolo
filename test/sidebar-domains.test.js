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
    assert.deepEqual(Object.values(ui.panels).map(panel => panel.hidden), [false, true, true, true, true, true, true]);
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
