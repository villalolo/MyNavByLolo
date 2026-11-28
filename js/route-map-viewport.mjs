import { pdfToGeographic } from "./geography.mjs";
import { geographicToMap } from "./arome.mjs";
import { webMercatorProject, webMercatorUnproject } from "./satellite-map.mjs";

const METERS_PER_DEGREE = 111195;
const MERCATOR_METERS_AT_EQUATOR = 156543.03392;

function metersPerPdfUnit(transform, latitude) {
    if (!transform || !Number.isFinite(latitude)) return null;
    const cos = Math.cos(latitude * Math.PI / 180);
    const dLatX = transform.north[0] / transform.scale, dLatY = transform.north[1] / transform.scale;
    const dLonX = transform.east[0] / (transform.scale * transform.cosLatitude);
    const dLonY = transform.east[1] / (transform.scale * transform.cosLatitude);
    const value = (Math.hypot(dLatX, cos * dLonX) + Math.hypot(dLatY, cos * dLonY)) * METERS_PER_DEGREE / 2;
    return Number.isFinite(value) && value > 0 ? value : null;
}

// CODEX-103: the PDF position of a geographic centre (raw) and the same point clamped to the page.
// Null only when there is no PDF position at all (no transform, beyond the
// transform's 10° validity, or a failed round trip).
function pagePdfCenter(transform, center, pageWidth, pageHeight) {
    const point = center && geographicToMap(transform, center.latitude, center.longitude);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const roundTrip = pdfToGeographic(transform, point.x, point.y);
    if (!roundTrip || Math.abs(roundTrip.latitude - center.latitude) > 1e-5 ||
        Math.abs(roundTrip.longitude - center.longitude) > 1e-5) return null;
    const clamped = { x: Math.max(0, Math.min(pageWidth, point.x)), y: Math.max(0, Math.min(pageHeight, point.y)) };
    return { point: clamped, raw: point };
}

// Informational only (CODEX-098): an extrapolated corner makes the view approximate, not invalid.
function viewportCoverageIsCalibrated(transform, left, top, width, height, zoom) {
    return [[left, top], [left + width, top], [left, top + height], [left + width, top + height]]
        .every(([x, y]) => {
            const point = pdfToGeographic(transform, x / zoom, y / zoom);
            return point && !point.extrapolated;
        });
}

export function readPdfGeographicViewport({ transform, scrollLeft, scrollTop, width, height, zoom,
    pageWidth, pageHeight }) {
    if (!transform || ![scrollLeft, scrollTop, width, height, zoom, pageWidth, pageHeight].every(Number.isFinite) ||
        width <= 0 || height <= 0 || zoom <= 0) return { ok: false, reason: "invalid-pdf-viewport" };
    // CODEX-104: the actual viewport centre is used even beyond the page (map smaller than the viewer);
    // it is extrapolated like any position outside the controls. Only an unavailable position is refused.
    const pdfCenter = { x: (scrollLeft + width / 2) / zoom, y: (scrollTop + height / 2) / zoom };
    const center = pdfToGeographic(transform, pdfCenter.x, pdfCenter.y);
    // CODEX-098: an extrapolated centre is valid; only an unavailable one is refused.
    if (!center) return { ok: false, reason: "outside-calibration" };
    const meters = metersPerPdfUnit(transform, center.latitude);
    if (!meters) return { ok: false, reason: "invalid-calibration-scale" };
    return { ok: true, center: { latitude: center.latitude, longitude: center.longitude }, pdfCenter,
        pdfZoom: zoom, metersPerPixel: meters / zoom, centerExtrapolated: center.extrapolated === true,
        coverageCalibrated: viewportCoverageIsCalibrated(transform, scrollLeft, scrollTop, width, height, zoom) };
}

export function geographicZoomForPdfViewport(transform, center, pdfZoom, minZoom = 6, maxZoom = 19) {
    const meters = metersPerPdfUnit(transform, center?.latitude);
    if (!meters || !Number.isFinite(pdfZoom) || pdfZoom <= 0) return null;
    const cos = Math.cos(center.latitude * Math.PI / 180);
    const value = Math.log2(MERCATOR_METERS_AT_EQUATOR * cos * pdfZoom / meters);
    return Number.isFinite(value) ? Math.max(minZoom, Math.min(maxZoom, value)) : null;
}

export function fitPdfViewportToGeographicView({ transform, center, satelliteZoom, width, height,
    pageWidth, pageHeight, minZoom = 0.5, maxZoom = 5 }) {
    if (![width, height, pageWidth, pageHeight, satelliteZoom, minZoom, maxZoom].every(Number.isFinite) ||
        width <= 0 || height <= 0 || pageWidth <= 0 || pageHeight <= 0 || minZoom <= 0 || maxZoom < minZoom)
        return { ok: false, reason: "invalid-viewport-dimensions" };
    const located = pagePdfCenter(transform, center, pageWidth, pageHeight);
    if (!located) return { ok: false, reason: "outside-calibration" };
    const pdfCenter = located.point;
    const meters = metersPerPdfUnit(transform, center.latitude);
    if (!meters) return { ok: false, reason: "invalid-calibration-scale" };
    const cos = Math.cos(center.latitude * Math.PI / 180);
    const desiredZoom = meters * 2 ** satelliteZoom / (MERCATOR_METERS_AT_EQUATOR * cos);
    if (!Number.isFinite(desiredZoom) || desiredZoom <= 0) return { ok: false, reason: "invalid-satellite-scale" };
    const zoom = Math.max(minZoom, Math.min(maxZoom, desiredZoom));
    const mapWidth = pageWidth * zoom, mapHeight = pageHeight * zoom;
    const left = Math.max(0, Math.min(Math.max(0, mapWidth - width), pdfCenter.x * zoom - width / 2));
    const top = Math.max(0, Math.min(Math.max(0, mapHeight - height), pdfCenter.y * zoom - height / 2));
    // "Adjusted" (CODEX-103/104) when the visible centre ends up more than a quarter of the viewport away
    // from the requested one. A scrollbar-width difference or a map smaller than the viewer is not.
    const adjusted = Math.abs(located.raw.x * zoom - (left + width / 2)) > width / 4 ||
        Math.abs(located.raw.y * zoom - (top + height / 2)) > height / 4;
    // The scroll is clamped to the page like any PDF view; a centre close to the edge (or a viewer that is
    // a scrollbar wider in IGN mode) no longer refuses the switch. renderMap() re-clamps with the real size.
    const actualCenter = pdfToGeographic(transform, (left + width / 2) / zoom, (top + height / 2) / zoom);
    return { ok: true, centerPdf: pdfCenter, zoom, left, top, adjusted,
        centerExtrapolated: actualCenter?.extrapolated === true,
        metersPerPixel: meters / zoom,
        coverageCalibrated: viewportCoverageIsCalibrated(transform, left, top, width, height, zoom),
        scaleLimited: Math.abs(zoom - desiredZoom) > 1e-9 };
}

// CODEX-100: « Centrer sur la route » on the IGN satellite background. Same framing rule as the PDF
// routeViewportFit(): the route bounding box (Web Mercator) plus 10 % of its span on each side,
// centred on the bounding-box centre, zoom clamped to the IGN PM_6_19 range. Longitudes are
// unwrapped around the first point so a route across the antimeridian stays contiguous.
export function fitSatelliteRouteView(points, width, height,
    { margin = 0.10, minZoom = 6, maxZoom = 19, singlePointZoom = 13 } = {}) {
    if (!Array.isArray(points) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
    const valid = points.filter(point => point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    if (!valid.length) return null;
    const projected = valid.map(point => webMercatorProject(point.latitude, point.longitude, 0));
    if (projected.some(point => !point)) return null;
    const firstX = projected[0].x;
    const xs = projected.map(({ x }) => { while (x - firstX > 128) x -= 256; while (x - firstX < -128) x += 256; return x; });
    const ys = projected.map(({ y }) => y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = (maxX - minX) * (1 + 2 * margin), spanY = (maxY - minY) * (1 + 2 * margin);
    // A single location (or coincident points) keeps the supplied zoom; a flat axis imposes no constraint.
    const single = spanX === 0 && spanY === 0;
    const required = single ? singlePointZoom : Math.log2(Math.min(
        spanX > 0 ? width / spanX : Infinity, spanY > 0 ? height / spanY : Infinity));
    const world = single ? valid[0] : webMercatorUnproject((minX + maxX) / 2, (minY + maxY) / 2, 0);
    return { center: { latitude: world.latitude, longitude: single ? world.longitude : ((world.longitude + 540) % 360) - 180 },
        zoom: Math.max(minZoom, Math.min(maxZoom, required)), limited: required < minZoom };
}
