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
