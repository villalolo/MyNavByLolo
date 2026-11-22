import { geographicToMap } from "./arome.mjs";
import { pdfToGeographic } from "./geography.mjs";

const wrapLongitude = value => ((value + 180) % 360 + 360) % 360 - 180;

// Returns map-content CSS pixels for a page-sized POI layer. The calibrated inverse
// must map the POI back inside the surveyed quadrilateral before it is displayed.
export function createPdfPoiProjection({ transform, zoom = 1, inverse = geographicToMap, forward = pdfToGeographic } = {}) {
    if (!transform || !Number.isFinite(zoom) || zoom <= 0) return () => null;
    return (latitude, longitude) => {
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
        const point = inverse(transform, latitude, longitude);
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
        const checked = forward(transform, point.x, point.y);
        if (!checked || checked.extrapolated || Math.abs(checked.latitude - latitude) > 1e-5 ||
            Math.abs(wrapLongitude(checked.longitude - longitude)) > 1e-5) return null;
        return { x: point.x * zoom, y: point.y * zoom };
    };
}
