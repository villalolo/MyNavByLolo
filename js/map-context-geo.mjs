import { pdfToGeographic } from "./geography.mjs";
import { mapPointToPdf } from "./map-interaction.mjs";

function validGeographic(point) {
    return point && point.extrapolated !== true && Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude) && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}

function validPdfPoint(point) {
    return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function resolvePdfMapContext(event, { rect, zoom, transform } = {}) {
    const point = mapPointToPdf(event, rect, zoom);
    const geographic = pdfToGeographic(transform, point.x, point.y);
    if (!validGeographic(geographic)) return { point, geographic: null,
        reason: "Position indisponible : calibration géographique absente ou hors de sa zone." };
    return { point, geographic: { latitude: geographic.latitude, longitude: geographic.longitude } };
}

export function resolveSatelliteMapContext(event, { rect, screenToGeo, transform, geographicToMap } = {}) {
    const geographic = typeof screenToGeo === "function"
        ? screenToGeo(event.clientX - rect.left, event.clientY - rect.top) : null;
    if (!validGeographic(geographic)) return { point: null, geographic: null,
        reason: "Position indisponible : le clic ne peut pas être converti en coordonnées WGS84." };
    const exact = { latitude: geographic.latitude, longitude: geographic.longitude };
    const point = typeof geographicToMap === "function" ? geographicToMap(transform, exact.latitude, exact.longitude) : null;
    const roundTrip = validPdfPoint(point) ? pdfToGeographic(transform, point.x, point.y) : null;
    const calibratedPoint = validGeographic(roundTrip) &&
        Math.abs(roundTrip.latitude - exact.latitude) <= 0.01 && Math.abs(roundTrip.longitude - exact.longitude) <= 0.01
        ? { x: point.x, y: point.y } : null;
    return { point: calibratedPoint, geographic: exact,
        ...(!calibratedPoint ? { waypointReason: "Waypoint indisponible hors de la zone PDF calibrée." } : {}) };
}
