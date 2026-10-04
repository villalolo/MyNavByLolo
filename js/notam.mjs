const ICAO = /^[A-Z0-9]{4,6}$/;

export function nextFullUtcHour(now = new Date()) {
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error("Date UTC invalide");
    const next = new Date(now.getTime());
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
    return next;
}

export function formatSofiaCoordinate(value, axis) {
    const latitude = axis === "latitude";
    const limit = latitude ? 90 : 180;
    if (!Number.isFinite(value) || Math.abs(value) > limit) return null;
    // SOFIA documents degrees and whole minutes: round, carrying 60' into degrees.
    const totalMinutes = Math.round(Math.abs(value) * 60);
    const degrees = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (degrees > limit || (degrees === limit && minutes !== 0)) return null;
    const hemisphere = latitude ? (value < 0 || Object.is(value, -0) ? "S" : "N") :
        (value < 0 || Object.is(value, -0) ? "W" : "E");
    return String(degrees).padStart(latitude ? 2 : 3, "0") + String(minutes).padStart(2, "0") + hemisphere;
}

export function sofiaTurningPoint(waypoint) {
    const name = String(waypoint?.name ?? "").trim().toUpperCase();
    if (/^[A-Z]{5}$/.test(name)) return name;
    const latitude = formatSofiaCoordinate(waypoint?.latitude, "latitude");
    const longitude = formatSofiaCoordinate(waypoint?.longitude, "longitude");
    if (!latitude || !longitude) return null;
    return latitude + longitude;
}

export function buildSofiaRouteRequest(waypoints, {
    resolveEndpoint = waypoint => String(waypoint?.name ?? "").trim().toUpperCase(),
    now = new Date(), extraAerodromes = []
} = {}) {
    if (!Array.isArray(waypoints) || waypoints.length < 2) throw new Error("Au moins un départ et une destination sont requis pour SOFIA");
    const departure = String(resolveEndpoint(waypoints[0]) ?? "").trim().toUpperCase();
    const destination = String(resolveEndpoint(waypoints.at(-1)) ?? "").trim().toUpperCase();
    if (!ICAO.test(departure)) throw new Error("Départ non représentable dans SOFIA : code OACI exact requis");
    if (!ICAO.test(destination)) throw new Error("Destination non représentable dans SOFIA : code OACI exact requis");
    const turningPoints = waypoints.slice(1, -1).map((waypoint, index) => {
        const point = sofiaTurningPoint(waypoint);
        if (!point) throw new Error("Point tournant " + (index + 1) + " non représentable dans SOFIA");
        return point;
    });
    const alternates = extraAerodromes.map(value => String(value).trim().toUpperCase());
    if (alternates.some(value => !ICAO.test(value))) throw new Error("Aérodrome complémentaire SOFIA invalide");
    return {
        departure, destination, turningPoints, extraAerodromes: alternates,
        requestedDepartureUtc: nextFullUtcHour(now).toISOString(),
        lowerFL: 0, upperFL: 999, radiusNm: 30, halfCorridorNm: 15
    };
}

export function notamRouteKey(waypoints, reverseRoute) {
    return JSON.stringify({ reverseRoute: Boolean(reverseRoute), waypoints: (waypoints ?? []).map(waypoint => [
        waypoint.id ?? "", waypoint.name ?? "", waypoint.x ?? null, waypoint.y ?? null,
        waypoint.latitude ?? null, waypoint.longitude ?? null
    ]) });
}

export function isNotamRouteStale(resultKey, currentKey) {
    return Boolean(resultKey && currentKey && resultKey !== currentKey);
}

export function retainNotamAfterRefreshFailure(previousResult) {
    return { result: previousResult ?? null, stale: Boolean(previousResult), keepVisible: Boolean(previousResult) };
}
