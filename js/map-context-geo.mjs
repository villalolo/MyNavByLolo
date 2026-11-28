import { pdfToGeographic } from "./geography.mjs";
import { mapPointToPdf } from "./map-interaction.mjs";

// CODEX-098 policy: an extrapolated position (outside the calibration quadrilateral but inside the
// transform's validity) is valid and approximate. Only null, non-finite or out-of-range values are
// unavailable.
function validGeographic(point) {
    return point && Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude) && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}

function validPdfPoint(point, pageSize = null) {
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) && (!pageSize ||
        (point.x >= 0 && point.y >= 0 && point.x <= pageSize.width && point.y <= pageSize.height));
}

export function resolvePdfMapContext(event, { rect, zoom, transform } = {}) {
    const point = mapPointToPdf(event, rect, zoom);
    const geographic = pdfToGeographic(transform, point.x, point.y);
    if (!validGeographic(geographic)) return { point, geographic: null,
        reason: "Position indisponible : calibration géographique absente ou position trop éloignée." };
    return { point, geographic: { latitude: geographic.latitude, longitude: geographic.longitude,
        ...(geographic.extrapolated === true ? { extrapolated: true } : {}) } };
}

// The satellite renderer gives exact WGS84. Its PDF point (for « Créer un waypoint ») must fall on
// the PDF page; the PDF round trip may be extrapolated but must still agree within 0.01°.
export function resolveSatelliteMapContext(event, { rect, screenToGeo, transform, geographicToMap, pageSize = null } = {}) {
    const geographic = typeof screenToGeo === "function"
        ? screenToGeo(event.clientX - rect.left, event.clientY - rect.top) : null;
    if (!validGeographic(geographic)) return { point: null, geographic: null,
        reason: "Position indisponible : le clic ne peut pas être converti en coordonnées WGS84." };
    const exact = { latitude: geographic.latitude, longitude: geographic.longitude };
    const point = typeof geographicToMap === "function" ? geographicToMap(transform, exact.latitude, exact.longitude) : null;
    const roundTrip = validPdfPoint(point, pageSize) ? pdfToGeographic(transform, point.x, point.y) : null;
    const calibratedPoint = validGeographic(roundTrip) &&
        Math.abs(roundTrip.latitude - exact.latitude) <= 0.01 && Math.abs(roundTrip.longitude - exact.longitude) <= 0.01
        ? { x: point.x, y: point.y } : null;
    return { point: calibratedPoint, geographic: exact,
        ...(!calibratedPoint ? { waypointReason: "Waypoint indisponible hors de la carte PDF." } : {}) };
}
