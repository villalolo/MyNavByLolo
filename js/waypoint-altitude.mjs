export const ALTITUDE_REFERENCES = Object.freeze(["QNH", "QFE", "FL", "AMSL", "ASFC"]);
export const DEFAULT_WAYPOINT_QNH_HPA = 1013.25;
export function isValidWaypointQnh(value) { return Number.isFinite(value) && value >= 800 && value <= 1100; }
export function waypointQnh(value) { return value === undefined || value === null ? DEFAULT_WAYPOINT_QNH_HPA : value; }
export function formatWaypointQnh(value) { return `QNH = ${waypointQnh(value)} hPa`; }

export function isValidAltitude(value) {
    return value === null || Number.isFinite(value);
}

export function isValidAltitudeReference(value, { allowNull = false } = {}) {
    return (allowNull && value === null) || ALTITUDE_REFERENCES.includes(value);
}

export function formatWaypointAltitude(altitude, altitudeReference) {
    if (!Number.isFinite(altitude) || !ALTITUDE_REFERENCES.includes(altitudeReference)) return "—";
    if (altitudeReference === "FL") {
        return `FL${String(Math.round(altitude)).padStart(3, "0")}`;
    }
    return `${Math.round(altitude)} ft ${altitudeReference}`;
}

export function parseWaypointAltitude(value, altitudeReference) {
    const text = String(value ?? "").trim();
    if (!isValidAltitudeReference(altitudeReference)) {
        throw new TypeError("Référence d'altitude invalide");
    }
    if (!text) return { altitude: null, altitudeReference };
    const altitude = Number(text);
    if (!Number.isFinite(altitude)) throw new TypeError("Altitude invalide");
    return { altitude, altitudeReference };
}

export function updateWaypointAltitude(waypoint, altitude, altitudeReference) {
    if (!waypoint || !isValidAltitude(altitude) || !isValidAltitudeReference(altitudeReference)) {
        throw new TypeError("Altitude de waypoint invalide");
    }
    waypoint.altitude = altitude;
    waypoint.altitudeReference = altitudeReference;
    return waypoint;
}

export function moveWaypointPosition(waypoint, x, y) {
    if (!waypoint || !Number.isFinite(x) || !Number.isFinite(y)) {
        throw new TypeError("Position de waypoint invalide");
    }
    waypoint.x = x;
    waypoint.y = y;
    return waypoint;
}
