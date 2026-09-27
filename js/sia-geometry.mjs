// AICM 4.5: each Avx codeType describes the path from that vertex to the next;
// the final vertex closes to the first. Derived points never replace Avx source data.
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const EARTH_NM = 3440.065;
const MAX_STEP_NM = 0.25;
const MAX_SAGITTA_NM = 0.005;
const finitePoint = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
const radians = p => ({ lat: p.lat * RAD, lon: p.lon * RAD });
function destination(center, bearing, distanceNm) {
    const c = radians(center), angle = distanceNm / EARTH_NM;
    const lat = Math.asin(Math.sin(c.lat) * Math.cos(angle) + Math.cos(c.lat) * Math.sin(angle) * Math.cos(bearing));
    const lon = c.lon + Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(c.lat),
        Math.cos(angle) - Math.sin(c.lat) * Math.sin(lat));
    return { lat: lat * DEG, lon: lon * DEG };
}
function bearing(center, point) {
    const a = radians(center), b = radians(point), dl = b.lon - a.lon;
    return Math.atan2(Math.sin(dl) * Math.cos(b.lat), Math.cos(a.lat) * Math.sin(b.lat) -
        Math.sin(a.lat) * Math.cos(b.lat) * Math.cos(dl));
}
function distance(a, b) {
    const x = radians(a), y = radians(b);
    return 2 * EARTH_NM * Math.asin(Math.min(1, Math.sqrt(Math.sin((y.lat - x.lat) / 2) ** 2 +
        Math.cos(x.lat) * Math.cos(y.lat) * Math.sin((y.lon - x.lon) / 2) ** 2)));
}
function greatCircle(a, b) {
    const length = distance(a, b), count = Math.max(1, Math.ceil(length / MAX_STEP_NM));
    if (!length) return [a, b];
    const initial = bearing(a, b);
    return Array.from({ length: count + 1 }, (_, i) => i === count ? b : destination(a, initial, length * i / count));
}
function rhumb(a, b) {
    const length = distance(a, b), count = Math.max(1, Math.ceil(length / MAX_STEP_NM));
    const mercator = lat => Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2));
    const inverse = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * DEG;
    const ay = mercator(a.lat), by = mercator(b.lat);
    if (![ay, by].every(Number.isFinite)) return null;
    return Array.from({ length: count + 1 }, (_, i) => {
        const t = i / count;
        return { lat: inverse(ay + (by - ay) * t), lon: a.lon + (b.lon - a.lon) * t };
    });
}
function radiusNm(vertex) {
    const value = Number(vertex.radius), unit = String(vertex.radiusUnit ?? "").toUpperCase();
    if (!Number.isFinite(value) || value <= 0) return null;
    return unit === "NM" ? value : unit === "KM" ? value / 1.852 : unit === "M" ? value / 1852 : null;
}
function arc(vertex, next, wholeCircle = false) {
    const center = vertex.arcCenter, radius = radiusNm(vertex);
    if (!finitePoint(center) || !radius) return null;
    if (!wholeCircle && (Math.abs(distance(center, vertex.point) - radius) > Math.max(0.05, radius * 0.005) ||
        Math.abs(distance(center, next.point) - radius) > Math.max(0.05, radius * 0.005))) return null;
    const start = bearing(center, vertex.point);
    let sweep = wholeCircle ? 2 * Math.PI : bearing(center, next.point) - start;
    // Initial bearings are measured clockwise from true north. Increasing
    // bearing is therefore clockwise, unlike Cartesian atan2 polar angles.
    if (!wholeCircle && vertex.instruction === "CWA") { while (sweep <= 0) sweep += 2 * Math.PI; }
    if (!wholeCircle && vertex.instruction === "CCA") { while (sweep >= 0) sweep -= 2 * Math.PI; }
    if (wholeCircle) sweep = 2 * Math.PI;
    const sagittaStep = 2 * Math.acos(Math.max(-1, 1 - MAX_SAGITTA_NM / radius));
    const count = Math.max(8, Math.ceil(Math.abs(sweep) / Math.min(MAX_STEP_NM / radius, sagittaStep)));
    const points = Array.from({ length: count + 1 }, (_, i) => destination(center, start + sweep * i / count, radius));
    if (!wholeCircle) { points[0] = vertex.point; points[points.length - 1] = next.point; }
    return points;
}
function bounds(points) {
    return { minLat: Math.min(...points.map(p => p.lat)), maxLat: Math.max(...points.map(p => p.lat)),
        minLon: Math.min(...points.map(p => p.lon)), maxLon: Math.max(...points.map(p => p.lon)) };
}
export function deriveAixmBoundary(boundary) {
    const vertices = boundary.vertices ?? [];
    if (!vertices.length || vertices.some(v => !finitePoint(v.point))) return { status: "missing-coordinate" };
    if (vertices.length === 1 && vertices[0].instruction === "CIR") {
        const geometry = arc(vertices[0], vertices[0], true);
        return geometry ? { status: "supported", geometry, bbox: bounds(geometry) } : { status: "invalid-circle" };
    }
    if (vertices.length < 3) return { status: "insufficient-vertices" };
    const geometry = [];
    for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i], next = vertices[(i + 1) % vertices.length];
        let segment;
        if (v.instruction === "GRC") segment = greatCircle(v.point, next.point);
        else if (v.instruction === "RHL") segment = rhumb(v.point, next.point);
        else if (v.instruction === "CWA" || v.instruction === "CCA") segment = arc(v, next);
        else return { status: `unsupported-${v.instruction || "unknown"}` };
        if (!segment) return { status: `invalid-${v.instruction}` };
        geometry.push(...segment.slice(0, -1));
    }
    if (geometry.length < 3) return { status: "insufficient-geometry" };
    return { status: "supported", geometry, bbox: bounds(geometry) };
}
export const geometryApproximation = Object.freeze({ maximumSegmentNm: MAX_STEP_NM, maximumArcSagittaNm: MAX_SAGITTA_NM });

// Development-only export for plotting the derived ring against chart coordinates.
export function boundaryGeoJson(boundary) {
    if (boundary?.geometryStatus !== "supported" || !Array.isArray(boundary.geometry)) return null;
    const ring = boundary.geometry.map(point => [point.lon, point.lat]);
    ring.push([...ring[0]]);
    return { type: "Feature", properties: { source: boundary.source, geometryStatus: boundary.geometryStatus },
        geometry: { type: "Polygon", coordinates: [ring] } };
}
