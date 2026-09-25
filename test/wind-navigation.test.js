"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const wind = require("../js/wind-navigation.mjs");
const navigation = require("../js/navigation-sheet.mjs");

const near = (actual, expected, tolerance = 1e-10) =>
    assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);

function reconstruct(result, tasKt, windFromDeg, windSpeedKt) {
    const radians = degrees => degrees * Math.PI / 180;
    const air = { east: tasKt * Math.sin(radians(result.trueHeadingDeg)),
        north: tasKt * Math.cos(radians(result.trueHeadingDeg)) };
    const windTo = radians(wind.normalize360(windFromDeg + 180));
    return { east: air.east + windSpeedKt * Math.sin(windTo),
        north: air.north + windSpeedKt * Math.cos(windTo) };
}

test("zero wind, pure headwind and pure tailwind", () => {
    for (const [from, speed, expectedVs] of [[0, 0, 80], [50, 10, 70], [230, 10, 90]]) {
        const result = wind.solveWindTriangle(50, 80, from, speed);
        assert.equal(result.achievable, true);
        near(result.trueHeadingDeg, 50);
        near(result.groundSpeedKt, expectedVs);
    }
});

test("crosswind heading points into wind and reconstructs the requested ground track", () => {
    const result = wind.solveWindTriangle(0, 80, 90, 20);
    assert.equal(result.achievable, true);
    assert.ok(result.trueHeadingDeg > 0 && result.trueHeadingDeg < 90);
    near(result.groundSpeedKt, Math.sqrt(80 ** 2 - 20 ** 2));
    const vector = reconstruct(result, 80, 90, 20);
    near(Math.atan2(vector.east, vector.north), 0);
    near(Math.hypot(vector.east, vector.north), result.groundSpeedKt);
});

test("user example reconstructs RV 050 with full-precision CV and VS", () => {
    const result = wind.solveWindTriangle(50, 80, 10, 10);
    const vector = reconstruct(result, 80, 10, 10);
    near(wind.normalize360(Math.atan2(vector.east, vector.north) * 180 / Math.PI), 50);
    near(result.trueHeadingDeg, 45.39140500347743);
    near(result.groundSpeedKt, 72.08090249048786);
});

test("magnetic declination and angle normalization follow east-positive convention", () => {
    assert.equal(wind.magneticHeading(45, 2), 43);
    assert.equal(wind.magneticHeading(45, -3), 48);
    assert.equal(wind.normalize360(360), 0);
    assert.equal(wind.normalize360(-1), 359);
    assert.equal(wind.normalize360(361), 1);
});

test("impossible crosswind returns a finite-safe invalid result", () => {
    const result = wind.solveWindTriangle(0, 50, 90, 60);
    assert.deepEqual(result, { achievable: false });
    assert.equal(Object.values(result).some(value => Number.isNaN(value) || value === Infinity), false);
});

test("display conversion applies equally to TAS, wind and VS", () => {
    for (const kt of [1, 10, 80]) near(navigation.speedFromKt(kt, "km/h"), kt * 1.852);
});

test("per-leg ground speed controls timing and fuel for multiple courses", () => {
    const points = [
        { trueTrack: 0 },
        { trueTrack: 90, legDistance: 80 },
        { trueTrack: 180, legDistance: 80 },
        { trueTrack: null, legDistance: 80 }
    ];
    wind.applyWindNavigation(points, { tasKt: 80, windDirectionTrueDeg: 0,
        windSpeedKt: 10, magneticDeclinationDeg: 2 });
    assert.equal(points[0].groundSpeedKt, 70);
    near(points[1].groundSpeedKt, Math.sqrt(80 ** 2 - 10 ** 2));
    assert.equal(points[2].groundSpeedKt, 90);
    assert.notEqual(points[0].trueHeading, points[1].trueHeading);
    assert.ok(points[1].cumulativeTimeHours > 80 / 80);
    const fuel = navigation.updateFuelConsumptionFromTimes(points, 18);
    near(fuel, points.at(-1).cumulativeTimeHours * 18);
    assert.equal(points[0].legFuelLiters, 0);
    assert.equal(points.at(-1).trueHeading, null);
    assert.equal(points.at(-1).magneticHeading, null);
    assert.equal(points.at(-1).groundSpeedKt, null);
});

test("declination changes only magnetic headings", () => {
    const make = () => [{ trueTrack: 50 }, { trueTrack: null, legDistance: 30 }];
    const east = make(), west = make();
    wind.applyWindNavigation(east, { tasKt: 80, windDirectionTrueDeg: 10,
        windSpeedKt: 10, magneticDeclinationDeg: 2 });
    wind.applyWindNavigation(west, { tasKt: 80, windDirectionTrueDeg: 10,
        windSpeedKt: 10, magneticDeclinationDeg: -3 });
    near(east[0].trueHeading, west[0].trueHeading);
    near(east[0].groundSpeedKt, west[0].groundSpeedKt);
    near(east[1].cumulativeTimeHours, west[1].cumulativeTimeHours);
    near(east[0].magneticHeading, wind.magneticHeading(east[0].trueHeading, 2));
    near(west[0].magneticHeading, wind.magneticHeading(west[0].trueHeading, -3));
});
