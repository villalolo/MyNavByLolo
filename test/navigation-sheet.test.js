"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { isValidFuelConsumption, updateFuelConsumption, buildNavigationSheet } = require("../js/navigation-sheet.mjs");
const units = require("../js/navigation-sheet.mjs");
const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const timeContext = vm.createContext({});
vm.runInContext(source.slice(source.indexOf("function formatFlightTime("), source.indexOf("// SPEED CHANGE")), timeContext);
const formatTime = timeContext.formatFlightTime;

test('Fv moyen handles unavailable routes and full precision without displayed VS', () => {
    const sheet = waypoints => units.buildNavigationSheetWithUnits({ name: '', speedKt: 80, waypoints }, formatTime);
    for (const points of [[], [{}], [{}, {legDistance: 0, legTimeHours: 0}],
        [{}, {legDistance: 10, legTimeHours: null}]]) {
        assert.equal(sheet(points).averageWindFactor, '-- min/NM');
    }
    assert.equal(sheet([{}, {legDistance: 10, legTimeHours: 10 / 73.456789, groundSpeedKt: 73}]).averageWindFactor,
        `${(60 / 73.456789).toFixed(3)} min/NM`);
    const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    assert.doesNotMatch(html, /id="printAverageWindFactor"/);
    assert.doesNotMatch(html.match(/<thead>[\s\S]*?<\/thead>/)[0], /Fv moyen/);
});

test("print CSS uses A4 landscape without exposing dark application chrome", () => {
    const css = fs.readFileSync(path.join(__dirname, "../css/style.css"), "utf8");
    assert.match(css, /@page\s*{[^}]*size:\s*A4 landscape;/s);
    assert.match(css, /@media print\s*{[\s\S]*body > :not\(#navLogPreview\)[\s\S]*display:\s*none !important;/);
    assert.match(css, /#navigationPrintSheet\s*{[^}]*background:\s*white;[^}]*color:\s*black;/s);
    assert.match(css, /\.navigationPrintTable\s*{[^}]*width:\s*100%;/s);
    assert.match(css, /\.navigationPrintTable tr\s*{[^}]*break-inside:\s*avoid;[^}]*page-break-inside:\s*avoid;/s);
});

test("NavLog action opens the shared in-app preview and only its toolbar prints", () => {
    const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
    const app = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const css = fs.readFileSync(path.join(__dirname, "../css/style.css"), "utf8");
    assert.match(html, /id="navLogPreview"[\s\S]*id="navLogPreviewBack"[^>]*>← Retour[\s\S]*id="navLogPreviewPrint"[^>]*>Imprimer/);
    assert.match(html, /<div id="navLogPreviewContent">\s*<section id="navigationPrintSheet" class="navLogPreviewPage"/);
    assert.match(app, /function showNavLogPreview\(\)/);
    assert.match(app, /function hideNavLogPreview\(\)/);
    assert.match(app, /navLogPreviewPrint"\)\.addEventListener\("click", \(\) => window\.print\(\)\)/);
    assert.match(app, /prepareNavigationSheet\(\);\s*showNavLogPreview\(\);/);
    assert.doesNotMatch(app, /prepareNavigationSheet\(\);\s*window\.print\(\);/);
    assert.match(app, /event\.key === "Escape" && navLogPreviewActive/);
    assert.match(css, /#navLogPreviewToolbar[\s\S]*position:\s*sticky/);
    const printCss = css.slice(css.indexOf("@media print"));
    assert.match(printCss, /body > :not\(#navLogPreview\)[\s\S]*display:\s*none !important;/);
    assert.match(printCss, /#navLogPreview\s*\{[^}]*display:\s*block !important;/);
    assert.match(printCss, /#navLogPreviewToolbar\s*\{[^}]*display:\s*none !important;/);
    assert.match(printCss, /#navigationPrintSheet\s*\{[^}]*transform:\s*none !important;/);
    assert.match(css, /#navLogPreview #navigationPrintSheet\s*\{[^}]*width:\s*273mm;/);
    assert.match(css, /#navLogPreviewContent\s*\{[^}]*overflow:\s*auto;[^}]*flex-direction:\s*column;/s);
    assert.match(css, /#navLogPreviewContent\s*\{[^}]*gap:\s*24px;/s);
    const fit = app.slice(app.indexOf("function fitNavLogPreviewPage()"), app.indexOf("function hideNavLogPreview()"));
    assert.match(fit, /navLogPreview\.clientWidth - 48/);
    assert.doesNotMatch(fit, /availableHeight/);
    assert.match(fit, /querySelectorAll\("\.navLogPreviewPage"\)/);
});

test('leg presentation uses individual full precision times, not rounded VS or cumulative time', () => {
    const points = [{ magneticHeading: 43, trueTrack: 50 },
        { magneticHeading: 90, trueTrack: 95, legDistance: 12.4, legTimeHours: 558 / 3600,
            groundSpeedKt: 80, cumulativeTimeHours: 99 },
        { legDistance: 10, legTimeHours: 10 / 73.456789, groundSpeedKt: 73, cumulativeTimeHours: 100 }];
    const sheet = units.buildNavigationSheetWithUnits({ name: '', waypoints: points }, formatTime);
    assert.deepEqual(sheet.legRows[0], ['043°/050°', '12.4', '09:18']);
    assert.equal(sheet.legRows[1][2], formatTime(10 / 73.456789 * 3600).replace(/^\+/, ''));
    assert.equal(sheet.legRows.length, 2);
    for (const waypoints of [[], [{}]]) {
        assert.deepEqual(units.buildNavigationSheetWithUnits({ name: '', waypoints }, formatTime).legRows, []);
    }
});

test('print totals retain existing full-precision route results instead of summing rounded leg strings', () => {
    const legHours = 60.49 / 3600;
    const points = [{ magneticHeading: 43, trueTrack: 50 },
        { magneticHeading: 43, trueTrack: 50, legDistance: 1, legTimeHours: legHours },
        { legDistance: 1, legTimeHours: legHours }];
    const sheet = units.buildNavigationSheetWithUnits({ name: '', waypoints: points,
        totalDistance: '3.7 km', totalTime: '02:01', distanceUnit: 'km' }, formatTime);
    assert.deepEqual(sheet.legRows.map(row => row[2]), ['01:00', '01:00']);
    assert.equal(sheet.totalDistance, '3.7 km');
    assert.equal(sheet.totalTime, '02:01');
});

test("one leg uses unrounded time in hours and starts at zero fuel", () => {
    const waypoints = [{ legDistance: 0, cumulativeDistance: 0 }, { legDistance: 30, cumulativeDistance: 30 }];
    assert.equal(updateFuelConsumption(waypoints, 90, 18), 6);
    assert.equal(waypoints[0].legFuelLiters, 0);
    assert.equal(waypoints[0].cumulativeFuelLiters, 0);
    assert.equal(waypoints[1].legTimeHours, 1 / 3);
    assert.equal(waypoints[1].legFuelLiters, 6);
});

test("cumulative fuel across multiple legs recalculates after speed and consumption changes", () => {
    const waypoints = [{ legDistance: 0, cumulativeDistance: 0 },
        { legDistance: 30, cumulativeDistance: 30 }, { legDistance: 15, cumulativeDistance: 45 }];
    updateFuelConsumption(waypoints, 90, 18);
    assert.deepEqual(waypoints.map(wp => wp.cumulativeFuelLiters), [0, 6, 9]);
    assert.deepEqual(waypoints.map(wp => wp.legFuelLiters), [0, 6, 3]);
    updateFuelConsumption(waypoints, 180, 18);
    assert.deepEqual(waypoints.map(wp => wp.cumulativeFuelLiters), [0, 3, 4.5]);
    updateFuelConsumption(waypoints, 180, 36);
    assert.deepEqual(waypoints.map(wp => wp.cumulativeFuelLiters), [0, 6, 9]);
});

test("invalid consumption/speed or unavailable distance cannot leave stale fuel values", () => {
    for (const value of [0, -1, Infinity, NaN, null, undefined, "18"]) assert.equal(isValidFuelConsumption(value), false);
    assert.equal(isValidFuelConsumption(0.001), true);
    for (const speed of [0, Infinity, NaN]) {
        const waypoints = [{ legDistance: 0, cumulativeDistance: 0 }, { legDistance: 30, cumulativeDistance: 30 }];
        updateFuelConsumption(waypoints, 90, 18);
        assert.equal(updateFuelConsumption(waypoints, speed, 18), null);
        assert.equal(waypoints[0].cumulativeFuelLiters, 0);
        assert.equal(waypoints[1].legFuelLiters, null);
    }
    const unknown = [{}, { legDistance: null, cumulativeDistance: null }];
    assert.equal(updateFuelConsumption(unknown, 90, 18), null);
    assert.equal(updateFuelConsumption([], 90, 18), null);
});

test("print snapshot uses outbound bearings while preserving inbound leg/time conventions", () => {
    const waypoints = [
        { name: "Zulu", altitude: 2000.4, altitudeReference: "QNH", legDistance: 0, cumulativeDistance: 0, time: "+00:00", trueTrack: 359.9,
            trueHeading: 2.2, magneticHeading: 0.2, groundSpeedKt: 90 },
        { name: "Alpha <test>", altitude: 2500.6, altitudeReference: "AMSL", legDistance: 30, cumulativeDistance: 30, time: "+20:00", trueTrack: 71.6,
            trueHeading: 70.4, magneticHeading: 68.4, groundSpeedKt: 85 },
        { name: "Bravo", altitude: 65, altitudeReference: "FL", legDistance: 15, cumulativeDistance: 45, time: "+30:00", trueTrack: null }
    ];
    updateFuelConsumption(waypoints, 90, 18);
    const before = structuredClone(waypoints);
    const sheet = buildNavigationSheet({ name: "  Tour test  ", speedKt: 90, fuelConsumptionLph: 18,
        waypoints, totalDistance: "45.0 NM", totalTime: "30:00", totalFuel: "9.0 L" }, formatTime);
    assert.deepEqual(sheet.rows.map(row => row[1]), ["Zulu", "Alpha <test>", "Bravo"]);
    assert.equal(sheet.rows[0][2], "2000 ft QNH");
    assert.equal(sheet.rows[1][2], "2501 ft AMSL");
    assert.equal(sheet.rows[2][2], "FL065");
    assert.deepEqual(sheet.rows[0], ["1", "Zulu", "2000 ft QNH", "000°T", "002°T", "000°M", "90 kt", "—", "0.0", "—", "+00:00", "0.0"]);
    assert.deepEqual(sheet.rows[1], ["2", "Alpha <test>", "2501 ft AMSL", "072°T", "070°T", "068°M", "85 kt", "30.0", "30.0", "20:00", "+20:00", "6.0"]);
    assert.equal(sheet.rows[2][3], "—");
    assert.deepEqual(sheet.rows[2].slice(3, 7), ["—", "—", "—", "—"]);
    assert.equal(sheet.rows[2][9], "10:00");
    assert.equal(sheet.rows[2][11], "9.0");
    assert.equal(sheet.name, "Tour test");
    assert.equal(sheet.consumption, "18 L/h");
    assert.equal(sheet.totalFuel, "9.0 L");
    assert.deepEqual(waypoints, before);
});

test("legacy missing consumption prints unavailable fuel, not an invented rate", () => {
    const waypoints = [{ name: "A", altitude: 0 }, { name: "B", altitude: 0, legDistance: 30, cumulativeDistance: 30, time: "+20:00" }];
    updateFuelConsumption(waypoints, 90, undefined);
    const sheet = buildNavigationSheet({ name: "", speedKt: 90, waypoints }, formatTime);
    assert.equal(sheet.name, "Route sans nom");
    assert.equal(sheet.consumption, "— L/h");
    assert.equal(sheet.rows[0][11], "0.0");
    assert.equal(sheet.rows[1][11], "—");
    assert.equal(sheet.rows[1][9], "20:00");
});

test("distance and speed conversions use exact aviation factor with independent units", () => {
    assert.equal(units.NM_TO_KM, 1.852);
    assert.equal(units.distanceFromNM(10, "NM"), 10);
    assert.equal(units.distanceFromNM(10, "km"), 18.52);
    assert.ok(Math.abs(units.speedFromKt(100, "km/h") - 185.2) < 1e-12);
    assert.ok(Math.abs(units.speedToKt(185.2, "km/h") - 100) < 1e-12);
    let canonical = 100;
    for (let index = 0; index < 100; index++) {
        canonical = units.speedToKt(units.speedFromKt(canonical, "km/h"), "km/h");
    }
    assert.ok(Math.abs(canonical - 100) < 1e-12);
});

test("base factor converts bidirectionally without using rounded display values", () => {
    assert.equal(units.baseFactorFromSpeed(120), 0.5);
    assert.equal(units.speedFromBaseFactor(0.5), 120);
    assert.equal(units.baseFactorFromSpeed(180), 1 / 3);
    assert.equal(units.speedFromBaseFactor(0.4), 150);
    for (const invalid of [0, -1, Infinity, NaN]) {
        assert.equal(units.baseFactorFromSpeed(invalid), null);
        assert.equal(units.speedFromBaseFactor(invalid), null);
    }
});

test("unit-aware print converts distance while keeping canonical time and fuel", () => {
    const waypoints = [{ name: "A", altitude: 1000, legDistance: 0, cumulativeDistance: 0,
        time: "+00:00", trueTrack: 90 }, { name: "B", altitude: 2000, legDistance: 30,
        cumulativeDistance: 30, time: "+20:00", trueTrack: null }];
    updateFuelConsumption(waypoints, 90, 18);
    const sheet = units.buildNavigationSheetWithUnits({ name: "Mixte", speedKt: 90,
        fuelConsumptionLph: 18, waypoints, distanceUnit: "km", speedUnit: "km/h",
        totalDistance: "55.6 km", totalTime: "20:00", totalFuel: "6.0 L" }, formatTime);
    assert.equal(sheet.speed, "166.68 km/h");
    assert.equal(sheet.baseFactor, "0.360 min/km");
    assert.equal(sheet.distanceUnit, "km");
    assert.equal(sheet.rows[1][7], "55.6");
    assert.equal(sheet.rows[1][8], "55.6");
    assert.equal(sheet.rows[1][9], "20:00");
    assert.equal(sheet.rows[1][11], "6.0");
});
