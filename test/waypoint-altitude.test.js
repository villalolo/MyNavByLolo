"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const altitude = require("../js/waypoint-altitude.mjs");
const { buildNavigationSheet } = require("../js/navigation-sheet.mjs");

test("formats every supported vertical reference and an unspecified altitude", () => {
    assert.equal(altitude.formatWaypointAltitude(2500, "QNH"), "2500 ft QNH");
    assert.equal(altitude.formatWaypointAltitude(800, "QFE"), "800 ft QFE");
    assert.equal(altitude.formatWaypointAltitude(65, "FL"), "FL065");
    assert.equal(altitude.formatWaypointAltitude(115, "FL"), "FL115");
    assert.equal(altitude.formatWaypointAltitude(3500, "AMSL"), "3500 ft AMSL");
    assert.equal(altitude.formatWaypointAltitude(1500, "ASFC"), "1500 ft ASFC");
    assert.equal(altitude.formatWaypointAltitude(null, "QNH"), "—");
    assert.equal(altitude.formatWaypointAltitude(2500, null), "—");
});

test("parses optional finite altitude and rejects invalid altitude or reference", () => {
    assert.deepEqual(altitude.parseWaypointAltitude("2500", "QNH"),
        { altitude: 2500, altitudeReference: "QNH" });
    assert.deepEqual(altitude.parseWaypointAltitude("", "QNH"),
        { altitude: null, altitudeReference: "QNH" });
    for (const value of ["text", "Infinity", "NaN"]) {
        assert.throws(() => altitude.parseWaypointAltitude(value, "QNH"));
    }
    for (const reference of ["", "STD", null, undefined]) {
        assert.throws(() => altitude.parseWaypointAltitude("2500", reference));
    }
});

test("editing altitude and moving a waypoint preserve unrelated route data", () => {
    const waypoint = { id: "uuid", name: "WP1", altitude: 1000, altitudeReference: "QFE",
        x: 12, y: 34, orderMarker: 2, trueTrack: 90, legDistance: 4 };
    const route = [{ id: "before" }, waypoint, { id: "after" }];
    altitude.updateWaypointAltitude(waypoint, 65, "FL");
    assert.deepEqual(waypoint, { id: "uuid", name: "WP1", altitude: 65, altitudeReference: "FL",
        x: 12, y: 34, orderMarker: 2, trueTrack: 90, legDistance: 4 });
    assert.deepEqual(route.map(point => point.id), ["before", "uuid", "after"]);
    altitude.moveWaypointPosition(waypoint, 56, 78);
    assert.equal(waypoint.altitude, 65);
    assert.equal(waypoint.altitudeReference, "FL");
    assert.equal(waypoint.id, "uuid");
    assert.deepEqual([waypoint.x, waypoint.y], [56, 78]);
});

test("navigation sheet uses the shared altitude formatter and preserves order", () => {
    const points = [
        { name: "A", altitude: 2500, altitudeReference: "QNH" },
        { name: "B", altitude: 65, altitudeReference: "FL" },
        { name: "C", altitude: null, altitudeReference: "ASFC" }
    ];
    const sheet = buildNavigationSheet({ name: "Test", speedKt: 90, waypoints: points }, () => "");
    assert.deepEqual(sheet.rows.map(row => [row[1], row[2]]),
        [["A", "2500 ft QNH"], ["B", "FL065"], ["C", "—"]]);
});
