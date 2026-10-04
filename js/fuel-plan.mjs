export const FUEL_DENSITY_KG_PER_L = 0.7;
export const FUEL_MARGIN_FACTOR = 1.05;
export const RETURN_TAXI_FUEL_L = 3;

export function calculateFuelPlan({ outboundTimeHours, returnTimeHours,
    fuelConsumptionLph, fuelReserveL, taxiFuelReserveL, includeReturnFuel = false }) {
    const required = [outboundTimeHours, fuelConsumptionLph, fuelReserveL, taxiFuelReserveL];
    if (!required.every(Number.isFinite) || outboundTimeHours < 0 || fuelConsumptionLph <= 0 ||
        fuelReserveL < 0 || taxiFuelReserveL < 0) return null;
    if (includeReturnFuel && (!Number.isFinite(returnTimeHours) || returnTimeHours < 0)) return null;
    const outboundFuelL = outboundTimeHours * fuelConsumptionLph;
    const returnFuelL = includeReturnFuel ? returnTimeHours * fuelConsumptionLph : 0;
    const returnTaxiFuelL = includeReturnFuel ? RETURN_TAXI_FUEL_L : 0;
    const fuelWithMarginL = (outboundFuelL + returnFuelL + fuelReserveL + taxiFuelReserveL) * FUEL_MARGIN_FACTOR;
    // Keep the existing margin unchanged; the new rule adds exactly 3 L to the prior plan.
    const fuelDepartureL = fuelWithMarginL + returnTaxiFuelL;
    if (!Number.isFinite(fuelDepartureL)) return null;
    return { outboundFuelL, returnFuelL, returnTaxiFuelL, fuelWithMarginL, fuelDepartureL,
        fuelMassKg: fuelDepartureL * FUEL_DENSITY_KG_PER_L };
}

export function formatFuelPlan(plan) {
    return plan ? `${plan.fuelDepartureL.toFixed(1)} L — ${plan.fuelMassKg.toFixed(1)} kg` : "";
}

export function calculateAvailablePassengerWeightKg({ aircraftSelected, maxTakeoffWeightKg,
    emptyWeightKg, fuelPlan }) {
    if (!aircraftSelected || !Number.isFinite(maxTakeoffWeightKg) || maxTakeoffWeightKg < 0 ||
        !Number.isFinite(emptyWeightKg) || emptyWeightKg < 0 ||
        !fuelPlan || !Number.isFinite(fuelPlan.fuelMassKg)) return null;
    const availableWeightKg = maxTakeoffWeightKg - emptyWeightKg - fuelPlan.fuelMassKg;
    return Number.isFinite(availableWeightKg) ? availableWeightKg : null;
}

export function formatAvailablePassengerWeightKg(value) {
    if (!Number.isFinite(value)) return "";
    const rounded = Number(value.toFixed(1));
    return `${rounded.toFixed(1)} kg`;
}
