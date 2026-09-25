"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const order = require("../js/waypoint-order.mjs");
const navigation = require("../js/navigation-sheet.mjs");
const windNavigation = require("../js/wind-navigation.mjs");
const fuelPlan = require("../js/fuel-plan.mjs");
const { updateWaypointGeography } = require("../js/geography.mjs");
const { canvasPointToPdf } = require("../js/viewport-render.mjs");

const waypoint = (id, name, x = 0, y = 0) => ({ id, name, altitude: 2000, x, y,
    legDistance: null, cumulativeDistance: null, time: "--:--" });

function navigationContext(waypoints) {
    const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const context = vm.createContext({
        ...navigation, ...windNavigation, ...fuelPlan, ...order, reverseRoute: { checked: false }, returnWaypoints: [],
        document: { getElementById(id) { return {
            includeReturnFuel: { checked: false }, fuelReserveL: { value: "" },
            taxiFuelReserveL: { value: "" }, fuelPlanDisplay: { hidden: true, textContent: "" },
            savedAircraft: { value: "" }, emptyWeightKg: { value: "" }, maxTakeoffWeightKg: { value: "" },
            passengerWeightDisplay: { hidden: true, textContent: "", className: "" }
        }[id]; } },
        updateWaypointGeography, waypoints, geographicTransform: null,
        refreshTimerMarkers() {},
        updateWindIndicator() {},
        nmPerPdfUnit: 0.1, aircraftSpeed: { value: "100" }, canonicalSpeedKt: 100,
        distanceUnit: { value: "NM" }, displayedDistance: value => value,
        fuelConsumption: { value: "20", setCustomValidity() {} },
        fuelConsumptionError: { textContent: "" }, totalDistanceElement: { textContent: "" },
        totalTimeElement: { textContent: "" }, totalFuelElement: { textContent: "" }
        , windDirection: { value: "0", setCustomValidity() {} }, windSpeed: { value: "0", setCustomValidity() {} },
        magneticDeclination: { value: "0", setCustomValidity() {} }, windError: { textContent: "" },
        magneticDeclinationError: { textContent: "" },
        canonicalWindSpeedKt: 0
    });
    vm.runInContext(source.slice(source.indexOf("function calculateNavigation()"), source.indexOf("// SPEED CHANGE")), context);
    return context;
}

test("empty route offers only append and appends exactly as before", () => {
    const points = [];
    assert.deepEqual(order.waypointInsertionChoices(points),
        [{ value: "", label: "À la fin de la route" }]);
    assert.equal(order.insertWaypoint(points, waypoint("new", "WP1"), order.APPEND_WAYPOINT), true);
    assert.deepEqual(points.map(point => point.id), ["new"]);
});

test("effective return order preserves frozen authoritative points and arbitrary metadata", () => {
    const points = Object.freeze(["a", "b", "c"].map(id => Object.freeze({
        ...waypoint(id, id), altitudeReference: "QNH", custom: { note: id }
    })));
    const original = structuredClone(points);
    for (const reverse of [false, true, false, true, false]) {
        const effective = order.effectiveRouteOrder(points, reverse);
        assert.deepEqual(effective.map(wp => wp.id), reverse ? ["c", "b", "a"] : ["a", "b", "c"]);
        if (reverse) {
            effective[0].trueHeading = 270;
            assert.equal(effective[0].custom.note, "c");
        }
        assert.deepEqual(points, original);
    }
    assert.deepEqual(order.effectiveRouteOrder([], true), []);
    assert.equal(order.effectiveRouteOrder([points[0]], true)[0].id, "a");
});

test("reverse insertion maps before-UUID and append to the authoritative order", () => {
    for (const [target, expected] of [
        ["", ["c", "b", "a", "x"]], ["c", ["x", "c", "b", "a"]],
        ["b", ["c", "x", "b", "a"]], ["a", ["c", "b", "x", "a"]]
    ]) {
        const points = [waypoint("a", "Same"), waypoint("b", "Same"), waypoint("c", "Same")];
        assert.equal(order.insertWaypoint(points, waypoint("x", "New"), target, true), true);
        assert.deepEqual(order.effectiveRouteOrder(points, true).map(wp => wp.id), expected);
        assert.deepEqual(points.filter(wp => wp.id !== "x").map(wp => wp.id), ["a", "b", "c"]);
        const before = structuredClone(points);
        assert.equal(order.insertWaypoint(points, waypoint("lost", "Lost"), "missing", true), false);
        assert.deepEqual(points, before);
    }
});

test("choices contain append then every current waypoint in route order", () => {
    const points = [waypoint("a", "Départ"), waypoint("b", "WP1"),
        waypoint("c", "WP2"), waypoint("d", "Arrivée")];
    assert.deepEqual(order.waypointInsertionChoices(points), [
        { value: "", label: "À la fin de la route" },
        { value: "a", label: "Avant Départ" }, { value: "b", label: "Avant WP1" },
        { value: "c", label: "Avant WP2" }, { value: "d", label: "Avant Arrivée" }
    ]);
});

test("dialog population uses the current array and defaults the actual select to append", () => {
    const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
    const select = { value: "stale", options: [], replaceChildren(...options) { this.options = options; } };
    const context = vm.createContext({
        waypointInsertion: select, ...order, reverseRoute: { checked: false },
        APPEND_WAYPOINT: order.APPEND_WAYPOINT,
        Option: function(label, value) { return { label, value }; },
        waypoints: [waypoint("a", "Départ"), waypoint("b", "Même nom")]
    });
    vm.runInContext(source.slice(source.indexOf("function populateWaypointInsertion()"),
        source.indexOf("canvas.addEventListener(")), context);
    vm.runInContext("populateWaypointInsertion()", context);
    assert.deepEqual(select.options, [
        { label: "À la fin de la route", value: "" },
        { label: "Avant Départ", value: "a" }, { label: "Avant Même nom", value: "b" }
    ]);
    assert.equal(select.value, "");
    context.waypoints.push(waypoint("c", "Arrivée"));
    vm.runInContext("populateWaypointInsertion()", context);
    assert.equal(select.options.at(-1).value, "c");
    assert.equal(select.options.at(-1).label, "Avant Arrivée");
});

test("default, first, middle and last insertions produce the selected array order", () => {
    const base = () => [waypoint("a", "A"), waypoint("b", "B"), waypoint("c", "C")];
    for (const [target, expected] of [
        ["", ["a", "b", "c", "x"]], ["a", ["x", "a", "b", "c"]],
        ["b", ["a", "x", "b", "c"]], ["c", ["a", "b", "x", "c"]]
    ]) {
        const points = base();
        assert.equal(order.insertWaypoint(points, waypoint("x", "X"), target), true);
        assert.deepEqual(points.map(point => point.id), expected);
    }
});

test("duplicate names still insert by UUID and a missing target leaves route unchanged", () => {
    const points = [waypoint("first", "Même nom"), waypoint("second", "Même nom")];
    assert.equal(order.insertWaypoint(points, waypoint("x", "X"), "second"), true);
    assert.deepEqual(points.map(point => point.id), ["first", "x", "second"]);
    const before = [...points];
    assert.equal(order.insertWaypoint(points, waypoint("lost", "Lost"), "deleted-id"), false);
    assert.deepEqual(points, before);
});

test("existing navigation recalculates legs, cumulative time and fuel from inserted order", () => {
    const points = [waypoint("a", "A", 0, 0), waypoint("b", "B", 100, 0), waypoint("c", "C", 200, 0)];
    assert.equal(order.insertWaypoint(points, waypoint("x", "X", 50, 0), "b"), true);
    const context = navigationContext(points);
    vm.runInContext("calculateNavigation()", context);
    assert.deepEqual(points.map(point => point.name), ["A", "X", "B", "C"]);
    assert.deepEqual(points.map(point => point.legDistance), [0, 5, 5, 10]);
    assert.deepEqual(points.map(point => point.cumulativeDistance), [0, 5, 10, 20]);
    assert.deepEqual(points.map(point => point.time), ["+00:00", "+03:00", "+06:00", "+12:00"]);
    assert.deepEqual(points.map(point => point.cumulativeFuelLiters), [0, 1, 2, 4]);
    assert.equal(context.totalDistanceElement.textContent, "20.0 NM");
    assert.equal(context.totalTimeElement.textContent, "12:00");
    assert.equal(context.totalFuelElement.textContent, "4.0 L");
});

test("panned CODEX-001 tile click remains scale-1 before middle insertion", () => {
    const points = [waypoint("a", "A", 100, 100), waypoint("b", "B", 900, 600)];
    const pdf = canvasPointToPdf(500, 300, { left: 2500, top: 1000 }, 5);
    assert.deepEqual(pdf, { x: 600, y: 260 });
    assert.equal(order.insertWaypoint(points, waypoint("x", "X", pdf.x, pdf.y), "b"), true);
    assert.deepEqual(points.map(point => [point.id, point.x, point.y]),
        [["a", 100, 100], ["x", 600, 260], ["b", 900, 600]]);
});
