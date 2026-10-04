const NM = 60;
const rad = degrees => degrees * Math.PI / 180;
const ISA_HEIGHT_FT = 145366.45;
const ISA_PRESSURE_EXPONENT = 0.190284;
export function qnhAltitudeToPressureAltitudeFt(altitudeFt, qnhHpa) {
    if (!Number.isFinite(altitudeFt) || !Number.isFinite(qnhHpa) || qnhHpa < 800 || qnhHpa > 1100 ||
        altitudeFt >= ISA_HEIGHT_FT) return null;
    return ISA_HEIGHT_FT * (1 - (qnhHpa / 1013.25) ** ISA_PRESSURE_EXPONENT *
        (1 - altitudeFt / ISA_HEIGHT_FT));
}

function samePoint(a, b) { return Math.abs(a.lat - b.lat) < 1e-10 && Math.abs(a.lon - b.lon) < 1e-10; }
function pointOnSegment(point, a, b) {
    const cross = (point.lon - a.lon) * (b.lat - a.lat) - (point.lat - a.lat) * (b.lon - a.lon);
    if (Math.abs(cross) > 1e-9) return false;
    return point.lon >= Math.min(a.lon, b.lon) - 1e-9 && point.lon <= Math.max(a.lon, b.lon) + 1e-9 &&
        point.lat >= Math.min(a.lat, b.lat) - 1e-9 && point.lat <= Math.max(a.lat, b.lat) + 1e-9;
}
function segmentsIntersect(a, b, c, d) {
    const orient = (p, q, r) => (q.lon - p.lon) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lon - p.lon);
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
    return Math.abs(o1) < 1e-9 && pointOnSegment(c, a, b) || Math.abs(o2) < 1e-9 && pointOnSegment(d, a, b) ||
        Math.abs(o3) < 1e-9 && pointOnSegment(a, c, d) || Math.abs(o4) < 1e-9 && pointOnSegment(b, c, d);
}
function inside(point, polygon) {
    let hit = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i], b = polygon[j];
        if (pointOnSegment(point, a, b)) return true;
        if ((a.lat > point.lat) !== (b.lat > point.lat) &&
            point.lon < (b.lon - a.lon) * (point.lat - a.lat) / (b.lat - a.lat) + a.lon) hit = !hit;
    }
    return hit;
}
function bboxFor(points) {
    return { minLat: Math.min(...points.map(p => p.lat)), maxLat: Math.max(...points.map(p => p.lat)),
        minLon: Math.min(...points.map(p => p.lon)), maxLon: Math.max(...points.map(p => p.lon)) };
}
function bboxOverlaps(a, b) { return a.minLat <= b.maxLat && a.maxLat >= b.minLat && a.minLon <= b.maxLon && a.maxLon >= b.minLon; }
function segmentIntersectsBBox(a, b, box) {
    const dx = b.lon - a.lon, dy = b.lat - a.lat;
    let low = 0, high = 1;
    for (const [p, q] of [[-dx, a.lon - box.minLon], [dx, box.maxLon - a.lon],
        [-dy, a.lat - box.minLat], [dy, box.maxLat - a.lat]]) {
        if (Math.abs(p) < 1e-15) { if (q < 0) return false; continue; }
        const t = q / p;
        if (p < 0) low = Math.max(low, t); else high = Math.min(high, t);
        if (low > high) return false;
    }
    return true;
}
function legCrossesPolygon(a, b, polygon) {
    if (inside(a, polygon) || inside(b, polygon)) return true;
    return polygon.some((point, i) => segmentsIntersect(a, b, point, polygon[(i + 1) % polygon.length]));
}
function geometryFor(part) {
    if (part.geometryStatus === "supported" && Array.isArray(part.geometry) && part.geometry.length >= 3)
        return { status: "supported", polygons: [part.geometry] };
    if (part.geometryStatus === "supported" && Array.isArray(part.polygons) && part.polygons.length)
        return { status: "supported", polygons: part.polygons };
    return { status: part.geometryStatus ?? "unsupported", polygons: [] };
}
function partsFor(airspace) { return airspace.parts ?? []; }
function airspaceBBox(airspace) {
    const parts = partsFor(airspace).map(part => part.bbox).filter(Boolean);
    if (!parts.length) return null;
    return { minLat: Math.min(...parts.map(b => b.minLat)), maxLat: Math.max(...parts.map(b => b.maxLat)),
        minLon: Math.min(...parts.map(b => b.minLon)), maxLon: Math.max(...parts.map(b => b.maxLon)) };
}

export function createRouteAirspaceCache() {
    return { geometryKeys: [], legs: [], horizontalComputations: 0, altitudeComputations: 0,
        altitudeKey: null, result: null };
}

function horizontalCandidates(model, waypoints) {
    const output = [];
    for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i], b = waypoints[i + 1];
        if (![a.latitude, a.longitude, b.latitude, b.longitude].every(Number.isFinite)) {
            output.push({ index: i, from: a, to: b, candidates: [], state: "route-coordinates-unavailable" }); continue;
        }
        const routeBox = bboxFor([{ lat: a.latitude, lon: a.longitude }, { lat: b.latitude, lon: b.longitude }]);
        const lineA = { lat: a.latitude, lon: a.longitude }, lineB = { lat: b.latitude, lon: b.longitude };
        const candidates = [];
        for (const airspace of model.airspaces.values()) {
            const airspaceBox = airspaceBBox(airspace);
            if (!airspaceBox || !bboxOverlaps(routeBox, airspaceBox) || !segmentIntersectsBBox(lineA, lineB, airspaceBox)) continue;
            const parts = [];
            for (const part of partsFor(airspace)) {
                const geometry = geometryFor(part);
                const box = part.bbox ?? (geometry.polygons.length ? bboxFor(geometry.polygons.flat()) : null);
                if (!box || !bboxOverlaps(routeBox, box) || !segmentIntersectsBBox(lineA, lineB, box)) continue;
                const crosses = geometry.status === "supported" && geometry.polygons.some(polygon =>
                    bboxOverlaps(routeBox, bboxFor(polygon)) && legCrossesPolygon(lineA, lineB, polygon));
                const volumes = part.volumes?.length ? part.volumes : [null];
                for (const volume of volumes) parts.push({ part, volume,
                    horizontal: crosses ? "crossed" : geometry.status === "supported" ? "clear" : "indeterminate",
                    geometryStatus: geometry.status });
            }
            if (parts.length) candidates.push({ airspace, parts });
        }
        output.push({ index: i, from: a, to: b, candidates, state: "ready" });
    }
    return output;
}

function endpointTrajectory(waypoint) {
    if (!Number.isFinite(waypoint?.altitude) || !waypoint?.altitudeReference) return { state: "unknown-altitude" };
    if (waypoint.altitudeReference === "AMSL") return { state: "known", datum: "AMSL", value: waypoint.altitude };
    if (waypoint.altitudeReference === "FL") return { state: "known", datum: "STD", value: waypoint.altitude };
    if (waypoint.altitudeReference === "QNH") {
        const pressureAltitudeFt = qnhAltitudeToPressureAltitudeFt(waypoint.altitude, waypoint.qnh ?? 1013.25);
        return pressureAltitudeFt === null ? { state: "indeterminate", reason: "invalid-qnh" } :
            { state: "known", datum: "AMSL", value: waypoint.altitude, pressureAltitudeFt };
    }
    return { state: "indeterminate", reason: waypoint.altitudeReference === "ASFC" ? "terrain-required" : "trajectory-reference" };
}

function normalizedLimit(limit) {
    const reference = String(limit?.reference ?? "").trim().toUpperCase();
    if (reference === "UNL") return { datum: "STD", value: Infinity };
    const value = limit?.value === null || limit?.value === "" ? null : Number(limit?.value);
    if (!Number.isFinite(value)) return null;
    const unit = String(limit?.unit ?? "").trim().toUpperCase();
    if (reference === "ALT" && unit && unit !== "FT" || reference === "HEI" && unit && unit !== "FT" ||
        reference === "STD" && unit && unit !== "FL") return null;
    if (reference === "ALT" || reference === "FT AMSL" || reference === "AMSL") return { datum: "AMSL", value };
    if (reference === "STD" || reference === "FL") return { datum: "STD", value };
    if (reference === "SFC") return { datum: "SURFACE", value: 0 };
    if (reference === "HEI" || reference === "FT ASFC" || reference === "ASFC") return { datum: "TERRAIN", value };
    return null;
}
function surfaceFloor(limit) {
    return limit && (limit.datum === "SURFACE" || limit.datum === "TERRAIN" && limit.value === 0);
}
function conservativelyBelowFlightLevel(altitudeFt, limit) {
    // An intentionally wide pressure/datum uncertainty band. Boundary cases stay indeterminate.
    return limit?.datum === "STD" && Number.isFinite(limit.value) && altitudeFt + 2000 < limit.value * 100;
}

function getLimits(candidate) {
    const { airspace, part, volume } = candidate;
    return volume?.limits ?? part.limits ?? airspace.limits ?? null;
}

function testVolume(waypoint, limits, candidate) {
    const trajectory = endpointTrajectory(waypoint);
    if (trajectory.state !== "known") return trajectory;
    if (!limits) return { state: "indeterminate", reason: "limits-missing" };
    const lower = normalizedLimit(limits.lower), upper = normalizedLimit(limits.upper);
    const compare = limit => {
        if (!limit) return null;
        if (limit.datum === trajectory.datum) return trajectory.value - limit.value;
        if (limit.datum === "STD" && Number.isFinite(trajectory.pressureAltitudeFt))
            return trajectory.pressureAltitudeFt - limit.value * 100;
        return null;
    };
    const belowLower = compare(lower), aboveUpper = compare(upper);
    if (aboveUpper !== null && aboveUpper > 0) return { state: "clear", reason: "above-ceiling" };
    if (belowLower !== null && belowLower < 0) return { state: "clear", reason: "below-floor" };
    if (trajectory.datum === "AMSL" && trajectory.pressureAltitudeFt === undefined && conservativelyBelowFlightLevel(trajectory.value, lower))
        return { state: "clear", reason: "well-below-flight-level" };
    if (limits.secondaryLower?.value != null || limits.secondaryUpper?.value != null ||
        limits.minimum?.value != null || limits.maximum?.value != null)
        return { state: "indeterminate", reason: "conditional-secondary-limit" };
    if (/whichever is higher|le plus haut des deux/i.test(`${candidate?.airspace?.remarks ?? ""} ${candidate?.volume?.remarks ?? ""}`))
        return { state: "indeterminate", reason: "conditional-remark" };
    if (trajectory.datum === "AMSL" && surfaceFloor(lower) &&
        (aboveUpper !== null && aboveUpper <= 0 || trajectory.pressureAltitudeFt === undefined && conservativelyBelowFlightLevel(trajectory.value, upper)))
        return { state: "penetrates", reason: "inside-range" };
    if (lower?.datum === "TERRAIN" || upper?.datum === "TERRAIN" || lower?.datum === "SURFACE" || upper?.datum === "SURFACE")
        return { state: "indeterminate", reason: "terrain-required" };
    if (!lower || !upper || belowLower === null || aboveUpper === null)
        return { state: "indeterminate", reason: "vertical-reference-mismatch" };
    return belowLower >= 0 && aboveUpper <= 0 ? { state: "penetrates", reason: "inside-range" } : { state: "clear", reason: "outside-range" };
}

function allVolumes(candidate) {
    const { airspace, part, volume } = candidate;
    if (volume) return [{ volume, limits: getLimits(candidate) }];
    if (part.volumes?.length) return part.volumes.map(item => ({ volume: item, limits: item.limits }));
    return [{ volume: null, limits: airspace.limits }];
}

function verticalStatus(legCandidate, waypoint) {
    const tests = allVolumes(legCandidate).map(({ volume, limits }) => ({ volume, ...testVolume(waypoint, limits, legCandidate) }));
    if (tests.some(test => test.state === "penetrates")) return { state: "penetrates", tests };
    const unresolved = tests.find(test => test.state !== "clear");
    return unresolved ? { state: "indeterminate", reason: unresolved.reason, tests } : { state: "clear", tests };
}

function shortLimit(limit) {
    const value = limit?.value == null ? "?" : String(limit.value);
    const ref = String(limit?.reference ?? "?").trim();
    if (/^ft\s+AMSL$/i.test(ref)) return `${value} AMSL`;
    if (/^ft\s+ASFC$/i.test(ref)) return `${value} ASFC`;
    if (ref === "SFC") return "SFC";
    if (ref === "UNL") return "UNL";
    if (ref === "FL") return `FL${String(Math.round(Number(value))).padStart(3, "0")}`;
    if (ref === "ALT") return `${value} AMSL`;
    if (ref === "HEI") return `${value} HEI`;
    if (ref === "STD") return `FL${String(Math.round(Number(value))).padStart(3, "0")}`;
    return `${value} ${ref}`.trim();
}
function volumeLabel(candidate) {
    const limits = getLimits(candidate);
    if (!limits) return "limites ?";
    const lower = shortLimit(limits.lower), upper = shortLimit(limits.upper);
    const text = `${lower}/${upper}`;
    return limits.secondaryLower?.value != null || limits.secondaryUpper?.value != null ? `${text} (conditionnel)` : text;
}

export function recalculateNavLog(model, waypoints, cache = createRouteAirspaceCache()) {
    const route = waypoints ?? [];
    const previousLegs = new Map(cache.geometryKeys.map((key, index) => [key, cache.legs[index]]));
    const geometryKeys = [];
    const horizontalLegs = [];
    let horizontalChanged = false;
    for (let index = 0; index < route.length - 1; index++) {
        const from = route[index], to = route[index + 1];
        const key = JSON.stringify([[from.id ?? null, from.latitude ?? null, from.longitude ?? null],
            [to.id ?? null, to.latitude ?? null, to.longitude ?? null]]);
        geometryKeys.push(key);
        const cached = previousLegs.get(key);
        if (cached) horizontalLegs.push({ ...cached, index, from, to });
        else {
            horizontalLegs.push(horizontalCandidates(model, [from, to])[0]);
            cache.horizontalComputations++;
            horizontalChanged = true;
        }
    }
    cache.geometryKeys = geometryKeys;
    cache.legs = horizontalLegs;
    const altitudeKey = JSON.stringify(route.map(wp => [wp.id ?? null, wp.altitude ?? null, wp.altitudeReference ?? null, wp.qnh ?? 1013.25]));
    if (!horizontalChanged && cache.altitudeKey === altitudeKey && cache.result) return cache.result;
    cache.altitudeComputations++;
    const legs = cache.legs.map(leg => {
        if (leg.state !== "ready") return { ...leg, displayed: [], notDisplayed: [], indeterminate: [{ reason: leg.state }] };
        const displayed = [], notDisplayed = [], indeterminate = [];
        for (const { airspace, parts } of leg.candidates) {
            for (const candidate of parts) {
                if (candidate.horizontal === "clear") continue;
                const linkedCandidate = { ...candidate, airspace };
                const atA = verticalStatus(linkedCandidate, leg.from);
                const atB = verticalStatus(linkedCandidate, leg.to);
                const vertical = atA.state === "penetrates" || atB.state === "penetrates" ? "penetrates" :
                    atA.state === "clear" && atB.state === "clear" ? "clear" : "indeterminate";
                const item = { airspace, part: candidate.part, volume: candidate.volume,
                    horizontal: candidate.horizontal, vertical, atA, atB,
                    label: `${airspace.type ? `${airspace.type} ` : ""}${airspace.name || airspace.code || airspace.source?.lk || "Espace"}${candidate.volume?.class || airspace.class ? ` [${candidate.volume?.class || airspace.class}]` : ""} ${volumeLabel(linkedCandidate)}`.trim(),
                    reasons: [...new Set([
                        ...(candidate.horizontal !== "crossed" ? ["geometry-uncertain"] : []),
                        ...(atA.state === "indeterminate" ? [atA.reason] : []),
                        ...(atB.state === "indeterminate" ? [atB.reason] : [])
                    ].filter(Boolean))] };
                if (vertical === "clear") notDisplayed.push(item);
                else if (vertical === "indeterminate" || candidate.horizontal === "indeterminate") indeterminate.push(item);
                else displayed.push(item);
            }
        }
        const ras = leg.candidates.filter(candidate => candidate.airspace.type === "RAS")
            .map(candidate => ({ code: candidate.airspace.code, name: candidate.airspace.name,
                localType: candidate.airspace.localType,
                crossedParts: candidate.parts.filter(part => part.horizontal === "crossed")
                    .map(part => part.part.source?.uid ?? part.part.identity),
                association: model.rasAssociations?.get(candidate.airspace.key) ?? null }))
            .filter(item => item.crossedParts.length);
        return { ...leg, displayed, notDisplayed, indeterminate, ras };
    });
    const result = { legs, cache, diagnostics: { horizontalComputations: cache.horizontalComputations,
        altitudeComputations: cache.altitudeComputations } };
    cache.altitudeKey = altitudeKey;
    cache.result = result;
    return result;
}

function haversineNm(a, b) {
    const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    return 3440.065 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function role(service) {
    const label = `${service.operationalLabel ?? ""} ${service.label ?? ""} ${(service.frequencies ?? []).flatMap(f => (f.operationalLabels ?? []).map(x => x.value)).join(" ")}`.toLowerCase();
    if (/sol|ground/.test(label)) return "SOL";
    if (/tour|tower/.test(label)) return "TWR";
    return service.type === "TWR" ? "TWR ?" : null;
}
function formatService(service, wantedRole) {
    const selectedRole = role(service);
    if (wantedRole && selectedRole !== wantedRole) return null;
    const frequencies = [...new Set((service.frequencies ?? []).map(f => f.value).filter(Boolean))];
    const label = service.operationalLabel || service.label || "";
    if (frequencies.length === 0) return null;
    if (frequencies.length > 2) return `${selectedRole ?? service.type} (${frequencies.length} fréq., choix requis)`;
    return `${selectedRole ?? service.type}${label && !/^(tour|tower|sol|ground)$/i.test(label) ? ` ${label}` : ""} ${frequencies.join(" / ")}`.trim();
}
function closestAerodrome(model, waypoint, maximumNm) {
    if (!Number.isFinite(waypoint?.latitude) || !Number.isFinite(waypoint?.longitude)) return null;
    let best = null;
    for (const aerodrome of model.aerodromes.values()) {
        if (!Number.isFinite(aerodrome.latitude) || !Number.isFinite(aerodrome.longitude)) continue;
        const distance = haversineNm(waypoint, aerodrome);
        if (distance <= maximumNm && (!best || distance < best.distance)) best = { aerodrome, distance };
    }
    return best;
}
function servicesForAerodrome(model, aerodrome) {
    return (aerodrome.services ?? []).map(key => model.services.get(key)).filter(Boolean);
}

export function extractAtisTelephone(remarks) {
    const text = String(remarks ?? "");
    const telephoneMarker = /\bTEL(?:\s+ATIS)?\b\s*:?\s*([^#\r\n]*)/gi;
    for (const match of text.matchAll(telephoneMarker)) {
        // A telephone marker is required: arbitrary numbers in an ATIS remark are not contacts.
        const number = match[1].match(/(?:^|[^\d])((?:\d[\s()./-]*){10})(?!\d)/)?.[1];
        if (!number) continue;
        const digits = number.replace(/\D/g, "");
        if (/^0\d{9}$/.test(digits)) return digits.replace(/(\d{2})(?=\d)/g, "$1 ");
    }
    return "";
}

export function atisMetadataForAerodrome(model, identifier) {
    const normalizedIdentifier = String(identifier ?? "").trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(normalizedIdentifier))
        return { identifier: normalizedIdentifier, frequencies: [], phone: "", reason: "invalid-identifier" };
    const xmlAerodromes = (model?.aerodromesByIdentifier?.get(normalizedIdentifier) ?? [])
        .map(key => model.aerodromes.get(key)).filter(item => item?.source?.dataset === "XML-SIA");
    if (xmlAerodromes.length !== 1)
        return { identifier: normalizedIdentifier, frequencies: [], phone: "", reason: xmlAerodromes.length ? "ambiguous-xml-aerodrome" : "no-xml-aerodrome" };
    const atisServices = servicesForAerodrome(model, xmlAerodromes[0])
        .filter(service => service.source?.dataset === "XML-SIA" && service.type === "ATIS");
    const frequencies = [...new Set(atisServices.flatMap(service => service.frequencies ?? [])
        .map(frequency => String(frequency.value ?? "").trim()).filter(Boolean))];
    const phone = atisServices.flatMap(service => service.frequencies ?? [])
        .map(frequency => extractAtisTelephone(frequency.remarks)).find(Boolean) ?? "";
    return { identifier: normalizedIdentifier, frequencies, phone,
        reason: atisServices.length ? "xml-atis" : "no-xml-atis" };
}

export function aerodromeRadio(model, waypoint, { maximumDistanceNm = 2 } = {}) {
    const nearest = closestAerodrome(model, waypoint, maximumDistanceNm);
    if (!nearest) return { aerodrome: null, entries: [], reason: "no-nearby-aerodrome" };
    const matchingAerodromes = [...model.aerodromes.values()].filter(item =>
        Number.isFinite(item.latitude) && Number.isFinite(item.longitude) &&
        haversineNm(item, nearest.aerodrome) <= 0.1 &&
        String(item.name ?? "").trim().toLowerCase() === String(nearest.aerodrome.name ?? "").trim().toLowerCase());
    const services = [...new Set(matchingAerodromes.flatMap(item => servicesForAerodrome(model, item)))];
    const entries = ["TWR", "SOL"].flatMap(roleName => {
        const groups = [];
        for (const service of services.filter(item => role(item) === roleName)) {
            const frequencies = [...new Set((service.frequencies ?? []).map(f => f.value).filter(Boolean))];
            let group = groups.find(item => item.type === service.type && item.frequencies.some(value => frequencies.includes(value)));
            if (!group) groups.push(group = { type: service.type, frequencies: [], labels: [] });
            group.frequencies = [...new Set([...group.frequencies, ...frequencies])];
            group.labels.push(service.operationalLabel || service.label || "");
        }
        return groups.filter(group => group.frequencies.length).map(group => group.frequencies.length > 2
            ? `${roleName} (${group.frequencies.length} fréq., choix requis)`
            : `${roleName} ${group.frequencies.join(" / ")}`);
    });
    return { aerodrome: nearest.aerodrome, entries, distanceNm: nearest.distance };
}

export function endpointAerodromeRadio(model, waypoint) {
    const identifier = String(waypoint?.name ?? "").trim().toUpperCase();
    if (!identifier) return { aerodrome: null, entries: [], reason: "no-exact-identifier" };
    const keys = model.aerodromesByIdentifier?.get(identifier) ?? [];
    const matches = keys.map(key => model.aerodromes.get(key)).filter(Boolean);
    const xml = matches.filter(item => item.source.dataset === "XML-SIA");
    const aixm = matches.filter(item => item.source.dataset === "AIXM");
    if (!matches.length) return { aerodrome: null, entries: [], reason: "no-exact-identifier" };
    if (xml.length > 1 || aixm.length > 1) return { aerodrome: null, entries: [], reason: "ambiguous-identifier" };
    const preferred = xml[0] ?? aixm[0];
    const serviceEntries = aerodrome => {
        const groups = new Map();
        for (const service of servicesForAerodrome(model, aerodrome)) {
            const name = service.type === "TWR" ? role(service) :
                ["AFIS", "A/A"].includes(service.type) ? service.type : null;
            if (!name || name === "TWR ?") continue;
            if (!groups.has(name)) groups.set(name, new Set());
            for (const frequency of service.frequencies ?? [])
                if (/^\d{3}\.\d{3}$/.test(String(frequency.value ?? ""))) groups.get(name).add(frequency.value);
        }
        const primary = groups.get("TWR")?.size ? "TWR" : groups.get("AFIS")?.size ? "AFIS" :
            groups.get("A/A")?.size ? "A/A" : null;
        return [primary, primary === "TWR" ? "SOL" : null].filter(name => groups.get(name)?.size)
            .map(name => `${name} ${[...groups.get(name)].join(" / ")}`);
    };
    const entries = serviceEntries(preferred);
    if (!entries.length && preferred === xml[0] && aixm[0]) entries.push(...serviceEntries(aixm[0]));
    const runwaySource = preferred.runways?.length ? preferred : (preferred === xml[0] ? aixm[0] : null);
    const runways = [...new Set((runwaySource?.runways ?? []).map(item => item.designation).filter(Boolean))];
    entries.push(...runways.map(designation => `RWY ${designation}`));
    return { aerodrome: preferred, entries, identifier, reason: entries.length ? "exact-identifier" : "no-published-service-or-runway" };
}

export function transitRadio(model, legResult) {
    const entries = [];
    const relevant = [...(legResult?.displayed ?? []), ...(legResult?.indeterminate ?? [])
        .filter(item => item.horizontal === "crossed" && item.airspace?.type === "CTR")];
    for (const item of relevant) {
        if (item.airspace?.type === "RAS") continue;
        if (item.airspace?.type === "SECTOR" && item.airspace?.localType === "APP") continue;
        if (item.airspace?.type === "CTR" && item.airspace?.source?.dataset === "AIXM") {
            const association = model.ctrAssociations?.get(item.airspace.key);
            if (association?.state === "resolved") entries.push(...association.radio);
            continue;
        }
        for (const key of item.airspace.services ?? []) {
            const service = model.services.get(key);
            if (!service || !["APP", "AFIS", "FIS", "ATIS", "TWR", "ACS"].includes(service.type)) continue;
            if (role(service) === "SOL") continue;
            const formatted = formatService(service);
            if (formatted) entries.push(formatted);
        }
    }
    for (const item of legResult?.ras ?? []) {
        if (item.association?.state === "resolved") entries.push(...item.association.radio);
    }
    return [...new Set(entries)];
}

export function formatLegAirspace(legResult) {
    const pilotAirspace = item => item.airspace?.type !== "RAS" &&
        !(item.airspace?.type === "SECTOR" && item.airspace?.localType === "APP");
    const definite = (legResult?.displayed ?? []).filter(pilotAirspace).map(item => item.label);
    const uncertain = (legResult?.indeterminate ?? []).filter(item => item.horizontal === "crossed" && pilotAirspace(item))
        .map(item => `${item.label} *`);
    return [...new Set([...definite, ...uncertain])];
}

export function navLogRadioAndAirspace(model, waypoints, analysis) {
    const waypointRadio = (waypoints ?? []).map(() => []);
    const legRadio = [];
    const legAirspace = [];
    if (model && waypointRadio.length) {
        waypointRadio[0].push(...endpointAerodromeRadio(model, waypoints[0]).entries);
        if (waypointRadio.length > 1) waypointRadio.at(-1).push(...endpointAerodromeRadio(model, waypoints.at(-1)).entries);
        for (let index = 0; index < waypointRadio.length - 1; index++) {
            const leg = analysis?.legs?.[index];
            legRadio[index] = transitRadio(model, leg);
            legAirspace[index] = formatLegAirspace(leg);
        }
    }
    return { waypointRadio, legRadio, legAirspace };
}

