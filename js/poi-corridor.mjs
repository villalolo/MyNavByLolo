const RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0088;
const validPoint = point => point && Number.isFinite(point.latitude) && point.latitude >= -90 && point.latitude <= 90 &&
    Number.isFinite(point.longitude) && point.longitude >= -180 && point.longitude <= 180;
const wrapRadians = value => ((value + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;

function angularDistance(a, b) {
    const p1 = a.latitude * RAD, p2 = b.latitude * RAD;
    const dLat = (b.latitude - a.latitude) * RAD, dLon = wrapRadians((b.longitude - a.longitude) * RAD);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
    return 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}
function initialBearingRadians(a, b) {
    const p1 = a.latitude * RAD, p2 = b.latitude * RAD, dl = wrapRadians((b.longitude - a.longitude) * RAD);
    return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
}
export function distanceToRouteSegmentKm(point, start, end) {
    if (![point, start, end].every(validPoint)) return null;
    const segment = angularDistance(start, end);
    if (segment < 1e-12) return angularDistance(point, start) * EARTH_RADIUS_KM;
    const fromStart = angularDistance(start, point);
    if (fromStart < 1e-12) return 0;
    const deltaBearing = initialBearingRadians(start, point) - initialBearingRadians(start, end);
    const crossTrack = Math.asin(Math.max(-1, Math.min(1, Math.sin(fromStart) * Math.sin(deltaBearing))));
    const alongTrack = Math.atan2(Math.sin(fromStart) * Math.cos(deltaBearing), Math.cos(fromStart));
    if (alongTrack <= 0) return fromStart * EARTH_RADIUS_KM;
    if (alongTrack >= segment) return angularDistance(point, end) * EARTH_RADIUS_KM;
    return Math.abs(crossTrack) * EARTH_RADIUS_KM;
}

// CODEX-095: corridor eligibility rules shared by the ROUTE/PDF, satellite, print and AROME consumers.
export const DEFAULT_POI_CORRIDOR_KM = 5;
export const CORRIDOR_UNAVAILABLE_MESSAGE = "Couloir indisponible : route ou calibration géographique complète introuvable. Tous les POI restent enregistrés.";
export const CORRIDOR_APPROXIMATE_MESSAGE = "Couloir : distances approximatives hors zone calibrée.";

// positions: one pdfToGeographic() result per effective waypoint. Extrapolated positions are
// accepted for the corridor filter (approximate distances); a missing/invalid position (no
// transform, beyond the calibration validity) makes the corridor unavailable.
export function corridorRoute(positions) {
    if (!Array.isArray(positions) || !positions.length || !positions.every(validPoint)) return null;
    return { points: positions.map(({ latitude, longitude }) => ({ latitude, longitude })),
        extrapolated: positions.some(position => position.extrapolated === true) };
}

// Returns the eligible POIs plus the panel message and « N POI affichés sur M » count text.
export function selectCorridorPois(pois, { enabled = false, corridorKm = DEFAULT_POI_CORRIDOR_KM } = {}, route = null) {
    const all = Array.isArray(pois) ? pois : [];
    if (!enabled) return { pois: all, message: "", countText: "" };
    if (!route) return { pois: [], message: CORRIDOR_UNAVAILABLE_MESSAGE, countText: corridorCountText(0, all.length) };
    const kept = filterPoisNearRoute(all, route.points, { corridorKm });
    return { pois: kept, message: route.extrapolated ? CORRIDOR_APPROXIMATE_MESSAGE : "", countText: corridorCountText(kept.length, all.length) };
}
export const corridorCountText = (shown, total) => `${shown} POI affichés sur ${total}`;

// Only adjacent valid waypoint pairs form legs. An invalid coordinate breaks the route
// so missing points cannot create an artificial straight leg across a gap.
export function filterPoisNearRoute(pois, route, { corridorKm = 20 } = {}) {
    if (!Number.isFinite(corridorKm) || corridorKm < 0 || corridorKm > Math.PI * EARTH_RADIUS_KM)
        throw new RangeError("Distance de corridor invalide");
    if (!Array.isArray(route) || !Array.isArray(pois)) return [];
    const results = [];
    for (const poi of pois) {
        if (!validPoint(poi)) continue;
        let included = false;
        for (let index = 0; index < route.length; index += 1) {
            if (!validPoint(route[index])) continue;
            if (angularDistance(poi, route[index]) * EARTH_RADIUS_KM <= corridorKm) { included = true; break; }
            const start = route[index], end = route[index + 1];
            if (validPoint(end) && distanceToRouteSegmentKm(poi, start, end) <= corridorKm) { included = true; break; }
        }
        if (included) results.push(poi);
    }
    return results;
}
