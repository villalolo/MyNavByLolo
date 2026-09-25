"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateFuelPlan, formatFuelPlan, FUEL_DENSITY_KG_PER_L,
    calculateAvailablePassengerWeightKg, formatAvailablePassengerWeightKg } = require("../js/fuel-plan.mjs");

test("one-way fuel plan adds reserves and margin without requiring return", () => {
    const plan = calculateFuelPlan({ outboundTimeHours: 1.25, returnTimeHours: null,
        fuelConsumptionLph: 16, fuelReserveL: 10, taxiFuelReserveL: 2, includeReturnFuel: false });
    assert.equal(plan.outboundFuelL, 20);
    assert.equal(plan.returnFuelL, 0);
    assert.equal(plan.fuelDepartureL, (20 + 10 + 2) * 1.05);
    assert.equal(plan.fuelMassKg, plan.fuelDepartureL * FUEL_DENSITY_KG_PER_L);
    assert.equal(formatFuelPlan(plan), "33.6 L — 23.5 kg");
});

test("return fuel plan uses independent wind-corrected times instead of doubling outbound", () => {
    const plan = calculateFuelPlan({ outboundTimeHours: 1, returnTimeHours: 1.5,
        fuelConsumptionLph: 20, fuelReserveL: 8, taxiFuelReserveL: 2, includeReturnFuel: true });
    assert.equal(plan.outboundFuelL, 20);
    assert.equal(plan.returnFuelL, 30);
    assert.ok(Math.abs(plan.fuelDepartureL - 63) < 1e-12);
    assert.ok(Math.abs(plan.fuelMassKg - 44.1) < 1e-12);
});

test("missing data is mode-sensitive and never returns a partial plan", () => {
    const base = { outboundTimeHours: 1, returnTimeHours: null,
        fuelConsumptionLph: 18, fuelReserveL: 10, taxiFuelReserveL: 2 };
    assert.ok(calculateFuelPlan({ ...base, includeReturnFuel: false }));
    assert.equal(calculateFuelPlan({ ...base, includeReturnFuel: true }), null);
    for (const key of ["outboundTimeHours", "fuelConsumptionLph", "fuelReserveL", "taxiFuelReserveL"])
        assert.equal(calculateFuelPlan({ ...base, [key]: NaN, includeReturnFuel: false }), null);
});

test("available passenger weight uses the authoritative full-precision fuel mass", () => {
    const fuelPlan = { fuelMassKg: 29.4 };
    assert.equal(calculateAvailablePassengerWeightKg({ aircraftSelected: true,
        maxTakeoffWeightKg: 525, emptyWeightKg: 310, fuelPlan }), 185.6);

    const preciseFuelPlan = { fuelMassKg: 29.37459 };
    const result = calculateAvailablePassengerWeightKg({ aircraftSelected: true,
        maxTakeoffWeightKg: 525, emptyWeightKg: 310, fuelPlan: preciseFuelPlan });
    assert.equal(result, 525 - 310 - preciseFuelPlan.fuelMassKg);
    assert.equal(formatAvailablePassengerWeightKg(result), "185.6 kg");
});

test("available passenger weight requires complete data while preserving zero and negatives", () => {
    const complete = { aircraftSelected: true, maxTakeoffWeightKg: 525,
        emptyWeightKg: 310, fuelPlan: { fuelMassKg: 29.4 } };
    for (const change of [
        { aircraftSelected: false }, { maxTakeoffWeightKg: NaN },
        { emptyWeightKg: NaN }, { fuelPlan: null }, { fuelPlan: { fuelMassKg: NaN } }
    ]) assert.equal(calculateAvailablePassengerWeightKg({ ...complete, ...change }), null);
    const zero = calculateAvailablePassengerWeightKg({ ...complete, maxTakeoffWeightKg: 339.4 });
    assert.ok(Math.abs(zero) < 1e-12);
    assert.equal(formatAvailablePassengerWeightKg(zero), "0.0 kg");
    assert.equal(calculateAvailablePassengerWeightKg({ ...complete,
        maxTakeoffWeightKg: 300 }), -39.4);
    assert.equal(formatAvailablePassengerWeightKg(-39.4), "-39.4 kg");
});
