import { formatTrueBearing } from "./geography.mjs";
import { formatWaypointAltitude } from "./waypoint-altitude.mjs";

export const NM_TO_KM = 1.852;

export function distanceFromNM(distanceNM, unit = "NM") {
    return unit === "km" ? distanceNM * NM_TO_KM : distanceNM;
}

export function speedFromKt(speedKt, unit = "kt") {
    if (!Number.isFinite(speedKt)) return null;
    return unit === "km/h" ? speedKt * NM_TO_KM : speedKt;
}

export function speedToKt(speed, unit = "kt") {
    if (!Number.isFinite(speed)) return null;
    return unit === "km/h" ? speed / NM_TO_KM : speed;
}

// Shared display-only FROM text / TO arrow convention for screen and print.
export function formatWindIndicator(windFrom, windSpeedKt, speedUnit = "kt") {
    const from = Number(windFrom);
    const validSpeed = Number.isFinite(windSpeedKt) && windSpeedKt >= 0;
    if (validSpeed && windSpeedKt === 0)
        return { text: "CALME", toward: null, label: "Vent calme" };
    if (!validSpeed || windFrom == null || String(windFrom).trim() === "" ||
        !Number.isFinite(from) || from < 0 || from >= 360)
        return { text: "Vent —", toward: null, label: "Vent indisponible" };
    const toward = (from + 180) % 360;
    const direction = String(Math.round(from) % 360).padStart(3, "0");
    const speed = Math.round(speedFromKt(windSpeedKt, speedUnit));
    return { text: `${direction}°  ${speed} ${speedUnit}`, toward,
        label: `Vent du ${direction}°, ${speed} ${speedUnit} ; flèche vers ${toward}°` };
}

export function baseFactorFromSpeed(speed) {
    return Number.isFinite(speed) && speed > 0 ? 60 / speed : null;
}

export function speedFromBaseFactor(baseFactor) {
    return Number.isFinite(baseFactor) && baseFactor > 0 ? 60 / baseFactor : null;
}

export function navigationBaseFactors(waypoints, { includeReturn = false,
    outboundTimeHours = null, returnTimeHours = null } = {}) {
    if (!Array.isArray(waypoints) || waypoints.length < 2) return { minPerNm: null, minPerKm: null };
    const legs = waypoints.slice(1);
    const validLegs = legs.every((wp, index) => Number.isFinite(wp.legDistance) && wp.legDistance >= 0 &&
        Number.isFinite(wp.legTimeHours) && wp.legTimeHours >= 0 &&
        Number.isFinite(waypoints[index].groundSpeedKt) && waypoints[index].groundSpeedKt > 0);
    if (!validLegs) return { minPerNm: null, minPerKm: null };

    const outboundDistanceNm = legs.reduce((sum, wp) => sum + wp.legDistance, 0);
    const distanceNm = outboundDistanceNm * (includeReturn ? 2 : 1);
    const timeHours = includeReturn
        ? outboundTimeHours + returnTimeHours
        : legs.reduce((sum, wp) => sum + wp.legTimeHours, 0);
    if (!Number.isFinite(distanceNm) || distanceNm <= 0 || !Number.isFinite(timeHours) || timeHours <= 0 ||
        (includeReturn && (![outboundTimeHours, returnTimeHours].every(Number.isFinite) ||
            outboundTimeHours <= 0 || returnTimeHours <= 0)))
        return { minPerNm: null, minPerKm: null };

    const minutes = timeHours * 60;
    const minPerNm = minutes / distanceNm;
    const minPerKm = minutes / (distanceNm * NM_TO_KM);
    return Number.isFinite(minPerNm) && Number.isFinite(minPerKm)
        ? { minPerNm, minPerKm } : { minPerNm: null, minPerKm: null };
}

export function formatEditableNumber(value, maximumDecimals = 6) {
    if (!Number.isFinite(value)) return "";
    return value.toFixed(maximumDecimals).replace(/\.?0+$/, "");
}

export function isValidFuelConsumption(value) {
    return Number.isFinite(value) && value > 0;
}

export function formatFuelLiters(value) {
    return Number.isFinite(value) ? `${value.toFixed(1)} L` : "-- L";
}

// Uses existing calibrated distances; never changes navigation or geographic math.
export function updateFuelConsumption(waypoints, speedKt, consumptionLph) {
    const validSpeed = Number.isFinite(speedKt) && speedKt > 0;
    const validConsumption = isValidFuelConsumption(consumptionLph);
    const hours = distance => validSpeed && Number.isFinite(distance) && distance >= 0 &&
        Number.isFinite(distance / speedKt) ? distance / speedKt : null;
    const liters = time => validConsumption && time !== null && Number.isFinite(time * consumptionLph)
        ? time * consumptionLph : null;
    waypoints.forEach((wp, index) => {
        wp.legTimeHours = index === 0 ? 0 : hours(wp.legDistance);
        wp.cumulativeTimeHours = index === 0 ? 0 : hours(wp.cumulativeDistance);
        wp.legFuelLiters = index === 0 ? 0 : liters(wp.legTimeHours);
        wp.cumulativeFuelLiters = index === 0 ? 0 : liters(wp.cumulativeTimeHours);
    });
    return waypoints.length ? waypoints[waypoints.length - 1].cumulativeFuelLiters : null;
}

export function updateFuelConsumptionFromTimes(waypoints, consumptionLph) {
    const validConsumption = isValidFuelConsumption(consumptionLph);
    const liters = time => validConsumption && Number.isFinite(time) && time >= 0
        ? time * consumptionLph : null;
    waypoints.forEach((wp, index) => {
        wp.legFuelLiters = index === 0 ? 0 : liters(wp.legTimeHours);
        wp.cumulativeFuelLiters = index === 0 ? 0 : liters(wp.cumulativeTimeHours);
    });
    return waypoints.length ? waypoints.at(-1).cumulativeFuelLiters : null;
}

// Produce a display snapshot in the existing waypoint order. Bearing is formatted,
// not recomputed. The caller supplies MyNavAI's existing time formatter and totals.
export function buildNavigationSheet({ name, speedKt, fuelConsumptionLph, windDirectionTrueDeg = 0,
    windSpeedKt = 0, magneticDeclinationDeg = 0, speedUnit = "kt", waypoints,
    totalDistance, totalTime, totalFuel }, formatFlightTime) {
    const decimal = value => Number.isFinite(value) ? value.toFixed(1) : "—";
    const heading = (value, suffix) => {
        if (!Number.isFinite(value)) return "—";
        const rounded = Math.round(value) % 360;
        return `${String(rounded).padStart(3, "0")}°${suffix}`;
    };
    const windIndicator = formatWindIndicator(windDirectionTrueDeg, windSpeedKt, speedUnit);
    return {
        name: name.trim() || "Route sans nom",
        speed: Number.isFinite(speedKt) && speedKt > 0 ? `${speedKt} kt` : "— kt",
        consumption: isValidFuelConsumption(fuelConsumptionLph) ? `${fuelConsumptionLph} L/h` : "— L/h",
        wind: windIndicator.text,
        windIndicator,
        magneticDeclination: Number.isFinite(magneticDeclinationDeg)
            ? `${magneticDeclinationDeg >= 0 ? "+" : ""}${formatEditableNumber(magneticDeclinationDeg, 1)}°` : "—",
        totalDistance, totalTime, totalFuel,
        rows: waypoints.map((wp, index) => [
            String(index + 1), wp.name,
            formatWaypointAltitude(wp.altitude, wp.altitudeReference),
            formatTrueBearing(wp.trueTrack),
            heading(wp.trueHeading, "T"),
            heading(wp.magneticHeading, "M"),
            Number.isFinite(wp.groundSpeedKt)
                ? `${Math.round(speedFromKt(wp.groundSpeedKt, speedUnit))} ${speedUnit}` : "—",
            index === 0 ? "—" : decimal(wp.legDistance),
            index === 0 ? "0.0" : decimal(wp.cumulativeDistance),
            index === 0 || !Number.isFinite(wp.legTimeHours) || !Number.isFinite(wp.legTimeHours * 3600)
                ? "—" : formatFlightTime(wp.legTimeHours * 3600).replace(/^\+/, ""),
            index === 0 ? "+00:00" : wp.time,
            index === 0 ? "0.0" : decimal(wp.cumulativeFuelLiters)
        ]),
        note: "Vent météorologique venant de la direction indiquée. DM positive = Est, négative = Ouest. Carburant consommé cumulé depuis le départ. — : donnée indisponible ou route non tenable." +
            (waypoints.some(wp => wp.geographicExtrapolated) ? " Route vraie : certains points sont extrapolés hors de la zone de calibration." : "")
    };
}

export function buildNavigationSheetWithUnits(options, formatFlightTime) {
    const { distanceUnit = "NM", speedUnit = "kt", speedKt, waypoints, includeReturn = false,
        outboundTimeHours = null, returnTimeHours = null } = options;
    const sheet = buildNavigationSheet(options, formatFlightTime);
    const displayedSpeed = speedFromKt(speedKt, speedUnit);
    const baseFactor = baseFactorFromSpeed(displayedSpeed);
    const baseUnit = speedUnit === "kt" ? "min/NM" : "min/km";
    sheet.speed = Number.isFinite(displayedSpeed) && displayedSpeed > 0
        ? `${formatEditableNumber(displayedSpeed)} ${speedUnit}` : `-- ${speedUnit}`;
    sheet.baseFactor = baseFactor === null ? `-- ${baseUnit}` : `${baseFactor.toFixed(3)} ${baseUnit}`;
    // Full effective route, independent of the timer start and rounded VS display.
    const legs = waypoints.slice(1);
    const validLegs = legs.length > 0 && legs.every(wp =>
        Number.isFinite(wp.legDistance) && wp.legDistance >= 0 &&
        Number.isFinite(wp.legTimeHours) && wp.legTimeHours >= 0);
    const distance = distanceFromNM(legs.reduce((sum, wp) => sum + wp.legDistance, 0), distanceUnit);
    const minutes = legs.reduce((sum, wp) => sum + wp.legTimeHours * 60, 0);
    const factor = validLegs && distance > 0 ? minutes / distance : NaN;
    sheet.averageWindFactor = `${Number.isFinite(factor) ? factor.toFixed(3) : "--"} min/${distanceUnit}`;
    const navigationFb = navigationBaseFactors(waypoints, { includeReturn, outboundTimeHours, returnTimeHours });
    sheet.baseFactorMinNm = navigationFb.minPerNm === null ? "—" : navigationFb.minPerNm.toFixed(3);
    sheet.baseFactorMinKm = navigationFb.minPerKm === null ? "—" : navigationFb.minPerKm.toFixed(3);
    sheet.distanceUnit = distanceUnit;
    sheet.rows.forEach((row, index) => {
        if (index > 0) row[7] = Number.isFinite(waypoints[index].legDistance)
            ? distanceFromNM(waypoints[index].legDistance, distanceUnit).toFixed(1) : row[7];
        row[8] = Number.isFinite(waypoints[index].cumulativeDistance)
            ? distanceFromNM(waypoints[index].cumulativeDistance, distanceUnit).toFixed(1) : row[8];
    });
    // Outbound bearings belong to the origin; inbound distance/time to the destination.
    // Reuse formatted snapshot values, including the full-precision time formatter.
    sheet.legRows = sheet.rows.slice(0, -1).map((row, index) => [
        `${row[5].replace(/M$/, "")}/${row[3].replace(/T$/, "")}`,
        sheet.rows[index + 1][7],
        sheet.rows[index + 1][9]
    ]);
    return sheet;
}
