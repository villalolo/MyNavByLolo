// Local geographic approximation, deliberately separate from PDF distance/time math.
export const CONTROL_NAMES = ["A", "B", "C", "D"];
const RAD = Math.PI / 180;
const EARTH_RADIUS_NM = 6371008.8 / 1852; // Mean spherical Earth, validation only.
const wrapLongitude = value => ((value + 180) % 360 + 360) % 360 - 180;

function check(condition, message) {
    if (!condition) throw new Error(message);
}

export function degreesMinutesToDecimal(degrees, minutes, hemisphere, axis) {
    check(axis === "latitude" || axis === "longitude", "Axe de coordonnée invalide");
    const degreeText = String(degrees).trim();
    const minuteText = String(minutes).trim();
    check(/^\d{1,3}$/.test(degreeText), "Les degrés doivent être des entiers positifs");
    check(/^\d+(?:[.,]\d+)?$/.test(minuteText), "Minutes invalides (point ou virgule accepté)");
    const d = Number(degreeText), m = Number(minuteText.replace(",", "."));
    const limit = axis === "latitude" ? 90 : 180;
    check(d <= limit && Number.isFinite(m) && m >= 0 && m < 60, "Degrés ou minutes hors limites");
    check(d !== limit || m === 0, "À 90°/180°, les minutes doivent être nulles");
    check((axis === "latitude" ? ["N", "S"] : ["E", "W"]).includes(hemisphere), "Hémisphère invalide");
    return (d + m / 60) * (["S", "W"].includes(hemisphere) ? -1 : 1);
}

export function formatCoordinate(value, axis) {
    const limit = axis === "latitude" ? 90 : axis === "longitude" ? 180 : 0;
    if (!limit || !Number.isFinite(value) || Math.abs(value) > limit) return "—";
    // Round total milli-minutes first so 59.9996' carries into the next degree.
    const total = Math.round(Math.abs(value) * 60000);
    const degrees = Math.floor(total / 60000);
    const minutes = ((total % 60000) / 1000).toFixed(3).padStart(6, "0");
    const negative = value < 0 || Object.is(value, -0);
    const hemisphere = axis === "latitude" ? (negative ? "S" : "N") : (negative ? "W" : "E");
    return `${String(degrees).padStart(axis === "latitude" ? 2 : 3, "0")}° ${minutes}' ${hemisphere}`;
}

function validGeographic(point) {
    return point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
        Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

export function initialTrueBearing(from, to) {
    if (!validGeographic(from) || !validGeographic(to)) return null;
    const p1 = from.latitude * RAD, p2 = to.latitude * RAD;
    const delta = wrapLongitude(to.longitude - from.longitude) * RAD;
    const east = Math.sin(delta) * Math.cos(p2);
    const north = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(delta);
    // Coincident/antipodal positions (and a polar origin) have no unique local bearing.
    if (Math.hypot(east, north) < 1e-12 || Math.abs(Math.cos(p1)) < 1e-12) return null;
    return ((Math.atan2(east, north) / RAD) % 360 + 360) % 360;
}

export function formatTrueBearing(value) {
    return Number.isFinite(value) ? `${String(((Math.round(value) % 360) + 360) % 360).padStart(3, "0")}°T` : "—";
}

export function geographicDistanceNM(from, to) {
    if (!validGeographic(from) || !validGeographic(to)) return null;
    const dLat = (to.latitude - from.latitude) * RAD;
    const dLon = wrapLongitude(to.longitude - from.longitude) * RAD;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(from.latitude * RAD) * Math.cos(to.latitude * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_NM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

function convexOrientation(points) {
    const crosses = points.map((a, i) => {
        const b = points[(i + 1) % 4], c = points[(i + 2) % 4];
        return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    });
    const scale = Math.max(...points.map((p, i) => Math.hypot(p.x - points[(i + 1) % 4].x, p.y - points[(i + 1) % 4].y)));
    check(scale > 0 && crosses.every(c => Number.isFinite(c) && Math.abs(c) > scale * scale * 1e-8 && Math.sign(c) === Math.sign(crosses[0])),
        "Les points A/B/C/D doivent former un quadrilatère convexe non aplati, dans cet ordre");
    return Math.sign(crosses[0]);
}

export function buildLocalGeoTransform(points) {
    check(Array.isArray(points) && points.length === 4, "Quatre points géographiques sont nécessaires");
    const hasGeo = points.some(p => p.latitude !== undefined || p.longitude !== undefined);
    if (!hasGeo) return null; // Legacy scale-only calibration.
    check(points.every(validGeographic), "Latitude et longitude valides requises pour les quatre points");
    check(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)), "Coordonnées PDF invalides");
    const orientation = convexOrientation(points);
    const lat0 = points.reduce((s, p) => s + p.latitude, 0) / 4;
    const longitudes = points.map(p => points[0].longitude + wrapLongitude(p.longitude - points[0].longitude));
    const lon0 = longitudes.reduce((s, value) => s + value, 0) / 4;
    check(Math.abs(lat0) < 85 && Math.max(...points.map(p => p.latitude)) - Math.min(...points.map(p => p.latitude)) <= 10 &&
        Math.max(...longitudes) - Math.min(...longitudes) <= 10, "Transformation locale limitée à 10° et aux zones non polaires");
    const cosLatitude = Math.cos(lat0 * RAD);
    const geographicPlane = points.map((p, i) => ({ x: (longitudes[i] - lon0) * cosLatitude, y: p.latitude - lat0 }));
    convexOrientation(geographicPlane);
    const x0 = points.reduce((s, p) => s + p.x, 0) / 4;
    const y0 = points.reduce((s, p) => s + p.y, 0) / 4;
    const scale = Math.max(...points.map(p => Math.hypot(p.x - x0, p.y - y0)));
    const normalized = points.map(p => ({ x: (p.x - x0) / scale, y: (p.y - y0) / scale }));
    let xx = 0, xy = 0, yy = 0;
    normalized.forEach(p => { xx += p.x * p.x; xy += p.x * p.y; yy += p.y * p.y; });
    const determinant = xx * yy - xy * xy;
    check(determinant > xx * yy * 1e-8, "Géométrie de calibration mal conditionnée");
    const fit = axis => {
        let xValue = 0, yValue = 0;
        normalized.forEach((p, i) => { xValue += p.x * geographicPlane[i][axis]; yValue += p.y * geographicPlane[i][axis]; });
        return [(yy * xValue - xy * yValue) / determinant, (xx * yValue - xy * xValue) / determinant];
    };
    const east = fit("x"), north = fit("y");
    check(Math.abs(east[0] * north[1] - east[1] * north[0]) > Math.hypot(...east) * Math.hypot(...north) * 1e-8,
        "Transformation géographique dégénérée");
    const transform = { x0, y0, scale, lat0, lon0, cosLatitude, east, north, orientation, controls: points.map(p => ({ ...p })) };
    const residuals = points.map(p => geographicDistanceNM(p, pdfToGeographic(transform, p.x, p.y)));
    check(residuals.every(Number.isFinite), "Transformation géographique invalide");
    transform.rmsResidualNM = Math.sqrt(residuals.reduce((s, v) => s + v * v, 0) / 4);
    transform.maxResidualNM = Math.max(...residuals);
    return transform;
}

export function pdfToGeographic(transform, x, y) {
    if (!transform || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const u = (x - transform.x0) / transform.scale, v = (y - transform.y0) / transform.scale;
    const latitude = transform.lat0 + transform.north[0] * u + transform.north[1] * v;
    const deltaLon = (transform.east[0] * u + transform.east[1] * v) / transform.cosLatitude;
    if (Math.abs(latitude) >= 90 || Math.abs(latitude - transform.lat0) > 10 || Math.abs(deltaLon) > 10) return null;
    const extrapolated = transform.controls.some((a, i) => {
        const b = transform.controls[(i + 1) % 4];
        return transform.orientation * ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) < -1e-6;
    });
    return { latitude, longitude: wrapLongitude(transform.lon0 + deltaLon), extrapolated };
}

// Reads old files unchanged. Invalid/partial geography disables only geographic features
// in the browser; strict server writes reject it instead.
export function parseCalibration(data, { strict = false } = {}) {
    check(data && data.map === "marseille-2026.pdf" && data.page === 3, "Carte/page de calibration invalide");
    const verticalDistanceNM = data.verticalDistanceNM ?? 30;
    const latitudeSpanDegrees = data.latitudeSpanDegrees ?? 0.5;
    check(Number.isFinite(verticalDistanceNM) && verticalDistanceNM > 0 && verticalDistanceNM <= 10800, "Distance verticale invalide");
    check(Number.isFinite(latitudeSpanDegrees) && latitudeSpanDegrees > 0 && latitudeSpanDegrees <= 180, "Écart de latitude invalide");
    const points = CONTROL_NAMES.map(name => {
        const p = data.points?.[name];
        check(p && Number.isFinite(p.x) && p.x >= 0 && p.x <= 2863 && Number.isFinite(p.y) && p.y >= 0 && p.y <= 1871, `Point PDF ${name} invalide`);
        return { name, x: p.x, y: p.y, ...(p.latitude !== undefined ? { latitude: p.latitude } : {}), ...(p.longitude !== undefined ? { longitude: p.longitude } : {}) };
    });
    check(Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) > 0 &&
        Math.hypot(points[2].x - points[3].x, points[2].y - points[3].y) > 0, "Côtés verticaux de calibration nuls");
    let transform = null, warning = "";
    try { transform = buildLocalGeoTransform(points); }
    catch (error) { if (strict) throw error; warning = error.message; }
    const document = {
        map: data.map, page: data.page,
        calibrationType: "latitude-scale", latitudeSpanDegrees, verticalDistanceNM,
        ...(transform ? { geographicTransform: "local-affine-v1" } : {}),
        points: Object.fromEntries(points.map(({ name, ...p }) => [name, p]))
    };
    return { document, points, transform, warning };
}

export function updateWaypointGeography(waypoints, transform) {
    let previous = null;
    waypoints.forEach(wp => {
        const position = pdfToGeographic(transform, wp.x, wp.y);
        wp.latitude = position?.latitude ?? null;
        wp.longitude = position?.longitude ?? null;
        wp.geographicExtrapolated = position?.extrapolated ?? false;
        wp.geographicLegDistance = position && previous ? geographicDistanceNM(previous, position) : null;
        previous = position;
    });
    waypoints.forEach((wp, index) => {
        const next = waypoints[index + 1];
        wp.trueTrack = next ? initialTrueBearing(wp, next) : null;
    });
}
