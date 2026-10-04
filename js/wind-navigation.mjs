export function normalize360(angle) {
    if (!Number.isFinite(angle)) return null;
    const normalized = angle % 360;
    return normalized < 0 ? normalized + 360 : normalized;
}

export function magneticHeading(trueHeadingDeg, magneticDeclinationDeg) {
    if (!Number.isFinite(trueHeadingDeg) || !Number.isFinite(magneticDeclinationDeg)) return null;
    return normalize360(trueHeadingDeg - magneticDeclinationDeg);
}

// Bearings use aviation convention: clockwise from true north. Wind input is
// meteorological FROM, so its velocity vector points 180 degrees opposite.
export function solveWindTriangle(trueCourseDeg, tasKt, windFromDeg, windSpeedKt) {
    if (![trueCourseDeg, tasKt, windFromDeg, windSpeedKt].every(Number.isFinite) ||
        tasKt <= 0 || windSpeedKt < 0) return { achievable: false };

    const course = normalize360(trueCourseDeg) * Math.PI / 180;
    const windTo = normalize360(windFromDeg + 180) * Math.PI / 180;
    const courseEast = Math.sin(course), courseNorth = Math.cos(course);
    const windEast = windSpeedKt * Math.sin(windTo);
    const windNorth = windSpeedKt * Math.cos(windTo);
    const alongWind = windEast * courseEast + windNorth * courseNorth;
    const crossWind = windEast * Math.cos(course) - windNorth * Math.sin(course);
    const remaining = tasKt * tasKt - crossWind * crossWind;
    const tolerance = 1e-10 * Math.max(1, tasKt * tasKt);
    if (remaining < -tolerance) return { achievable: false };

    const groundSpeedKt = alongWind + Math.sqrt(Math.max(0, remaining));
    if (!Number.isFinite(groundSpeedKt) || groundSpeedKt <= 0) return { achievable: false };
    const airEast = groundSpeedKt * courseEast - windEast;
    const airNorth = groundSpeedKt * courseNorth - windNorth;
    const trueHeadingDeg = normalize360(Math.atan2(airEast, airNorth) * 180 / Math.PI);
    return { achievable: true, trueHeadingDeg, groundSpeedKt,
        audit: { courseEast, courseNorth, windEast, windNorth, alongWind, crossWind,
            remaining, airEast, airNorth, windToDeg: normalize360(windFromDeg + 180),
            correctionDeg: ((trueHeadingDeg - trueCourseDeg + 540) % 360) - 180 } };
}

export function applyWindNavigation(waypoints, { tasKt, windDirectionTrueDeg,
    windSpeedKt, magneticDeclinationDeg }) {
    for (let index = 0; index < waypoints.length; index++) {
        const waypoint = waypoints[index];
        waypoint.windCalculation = null;
        if (index === waypoints.length - 1) {
            waypoint.trueHeading = null;
            waypoint.magneticHeading = null;
            waypoint.groundSpeedKt = null;
            waypoint.windTriangleAchievable = index === waypoints.length - 1 ? null : false;
            continue;
        }
        if (!Number.isFinite(waypoint.trueTrack)) {
            waypoint.trueHeading = null;
            waypoint.magneticHeading = null;
            waypoint.groundSpeedKt = windSpeedKt === 0 && Number.isFinite(tasKt) && tasKt > 0 ? tasKt : null;
            waypoint.windTriangleAchievable = windSpeedKt === 0 && waypoint.groundSpeedKt !== null;
            continue;
        }
        const result = solveWindTriangle(waypoint.trueTrack, tasKt,
            windDirectionTrueDeg, windSpeedKt);
        waypoint.windCalculation = result.audit ?? null;
        waypoint.windTriangleAchievable = result.achievable;
        waypoint.trueHeading = result.achievable ? result.trueHeadingDeg : null;
        waypoint.magneticHeading = result.achievable
            ? magneticHeading(result.trueHeadingDeg, magneticDeclinationDeg) : null;
        waypoint.groundSpeedKt = result.achievable ? result.groundSpeedKt : null;
    }

    let cumulativeTimeHours = 0;
    let timeAvailable = true;
    waypoints.forEach((waypoint, index) => {
        if (index === 0) {
            waypoint.legTimeHours = 0;
            waypoint.cumulativeTimeHours = 0;
            return;
        }
        const groundSpeedKt = waypoints[index - 1].groundSpeedKt;
        const valid = timeAvailable && Number.isFinite(waypoint.legDistance) &&
            waypoint.legDistance >= 0 && Number.isFinite(groundSpeedKt) && groundSpeedKt > 0;
        waypoint.legTimeHours = valid ? waypoint.legDistance / groundSpeedKt : null;
        if (valid) cumulativeTimeHours += waypoint.legTimeHours;
        else timeAvailable = false;
        waypoint.cumulativeTimeHours = timeAvailable ? cumulativeTimeHours : null;
    });
    return waypoints.length ? waypoints.at(-1).cumulativeTimeHours : null;
}
