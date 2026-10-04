import { geographicDistanceNM } from "./geography.mjs";
import { parseSiaPublicationReferences } from "./notam-publications.mjs";

export const DEFAULT_NOTAM_FILTERS = Object.freeze({
    allAltitudes: false,
    altitudeMin: 0,
    altitudeMax: 50,
    allDistances: false,
    distanceNm: 20,
    vfr: true,
    ifr: false,
    perm: false,
    obstacles: true,
    obstacleMinFt: 500,
    categories: Object.freeze({
        airspace: true, warnings: true, ats: true, aerodrome: true,
        obstacles: true, navaids: true, lighting: true,
        ifrProcedures: false, generalFir: false, transitGround: false
    })
});

export function createDefaultNotamFilters() {
    return { ...DEFAULT_NOTAM_FILTERS, categories: { ...DEFAULT_NOTAM_FILTERS.categories } };
}

const CATEGORY_KEYS = Object.freeze([
    "airspace", "warnings", "ats", "aerodrome", "obstacles", "navaids", "lighting",
    "ifrProcedures", "generalFir", "transitGround"
]);

export function createPermissiveNotamFilters() {
    return {
        ...createDefaultNotamFilters(),
        allAltitudes: true,
        altitudeMin: 0,
        altitudeMax: 999,
        allDistances: true,
        vfr: true,
        ifr: true,
        perm: true,
        obstacles: true,
        obstacleMinFt: 0,
        categories: Object.fromEntries(CATEGORY_KEYS.map(key => [key, true]))
    };
}

const textOf = value => String(value ?? "").trim();
const upper = value => textOf(value).toUpperCase();
const finite = value => Number.isFinite(Number(value));
function rawFields(item) {
    const raw = textOf(item?.rawText);
    const parsed = item?.parsed || {};
    const field = key => item?.[key] ?? parsed[key.slice(0, 1).toLowerCase()] ??
        raw.match(new RegExp("(?:^|\\n)" + key.replace(/[()]/g, "\\$&") + "\\s*([^\\n]+)", "i"))?.[1] ?? "";
    return { raw, a: textOf(field("A)")), b: textOf(field("B)")), c: textOf(field("C)")),
        f: textOf(field("F)")), g: textOf(field("G)")), q: textOf(field("Q)")) };
}

function parseQLine(q) {
    const parts = textOf(q).split("/").map(value => value.trim()).filter(Boolean);
    const applicability = parts.find(value => /^(?:V|I|IV)$/i.test(value))?.toUpperCase() || null;
    let lower = null, upperLevel = null;
    for (let index = 0; index < parts.length - 1; index += 1) {
        if (/^\d{3}$/.test(parts[index]) && /^\d{3}$/.test(parts[index + 1])) {
            lower = Number(parts[index]); upperLevel = Number(parts[index + 1]); break;
        }
    }
    const coordinate = parts.find(value => /^(\d{4})([NS])(\d{5})([EW])(?:\d{3})?$/.test(value));
    let geometry = null;
    if (coordinate) {
        const match = coordinate.match(/^(\d{2})(\d{2})([NS])(\d{3})(\d{2})([EW])(?:([0-9]{3}))?$/);
        if (match) {
            const latitude = (Number(match[1]) + Number(match[2]) / 60) * (match[3] === "S" ? -1 : 1);
            const longitude = (Number(match[4]) + Number(match[5]) / 60) * (match[6] === "W" ? -1 : 1);
            const radiusNm = Number(match[7] || 0);
            if (latitude <= 90 && longitude <= 180 && Number.isFinite(radiusNm)) geometry = { latitude, longitude, radiusNm };
        }
    }
    return { applicability, lower, upper: upperLevel, geometry, type: parts[1] || null, parts };
}

function parseLevel(value) {
    const source = upper(value).replace(/,/g, ".").trim();
    if (!source) return null;
    if (/^(?:SFC|GND|GROUND|ASFC)$/.test(source)) return { value: 0, reference: "FL" };
    const fl = source.match(/^(?:FL\s*)?(\d{1,3})$/);
    if (fl) return { value: Number(fl[1]), reference: "FL" };
    if (/\b(?:AGL|ASFC|AMSL|ALT|ALTITUDE|HEIGHT|HAUTEUR)\b/.test(source)) return { reference: "unknown" };
    return { reference: "unknown" };
}

function parseVertical(fields, q) {
    if (Number.isFinite(q.lower) && Number.isFinite(q.upper)) return { lower: q.lower, upper: q.upper, reference: "FL" };
    const lower = parseLevel(fields.f), upperLevel = parseLevel(fields.g);
    if (lower?.value !== undefined && upperLevel?.value !== undefined)
        return { lower: lower.value, upper: upperLevel.value, reference: "FL" };
    if (fields.f || fields.g) return { reference: "unknown" };
    return null;
}

function validAirportIdentifier(value) {
    const id = upper(value).replace(/^A\)\s*/, "").split(/[ ,]/)[0];
    return /^[A-Z]{4}$/.test(id) && id !== "LFXX" && !id.includes("/") ? id : null;
}

function resolveAerodrome(identifier, aerodromes) {
    if (!identifier || !aerodromes) return null;
    if (aerodromes instanceof Map) {
        const direct = aerodromes.get(identifier);
        if (direct) return direct;
        for (const value of aerodromes.values()) if (upper(value?.identifier) === identifier) return value;
    }
    for (const value of Array.isArray(aerodromes) ? aerodromes : []) if (upper(value?.identifier) === identifier) return value;
    return null;
}

function classFlags(item, fields) {
    const haystack = upper([item?.category, item?.section, item?.airport, fields.raw, fields.q].join(" "));
    const flags = new Set();
    if (/\b(?:ZRT|TRA|TSA|RESTRICTION|RESTRICTED|PROHIB|AIRSPACE|ESPACE|ZONE|Q[A-Z0-9]{4,})\b/.test(haystack)) flags.add("airspace");
    if (/\b(?:WARNING|AVERTISSEMENT|ACTIVITY|ACTIVIT|AEROBAT|AEROBATIQUE|PARACHUT|BALLOON|DROP)\w*/.test(haystack)) flags.add("warnings");
    if (/\b(?:ATS|TWR|AFIS|APP|ATIS|FREQUEN|FREQ|COM|RADIO|SERVICE)\w*/.test(haystack)) flags.add("ats");
    if (/\b(?:AERODROME|AEROPORT|RUNWAY|PISTE|TAXIWAY|MANOEUVR|MANEUVER|PARKING|APRON|AIRE)\w*/.test(haystack)) flags.add("aerodrome");
    if (/\b(?:OBSTACLE|CRANE|GRUE|HAUTEUR|HEIGHT|MAST|PYLON|WINDTURBINE)\w*/.test(haystack)) flags.add("obstacles");
    if (/\b(?:GNSS|VOR|NDB|DME|NAVAID|RADIONAV|RADIO AID|ILS)\w*/.test(haystack)) flags.add("navaids");
    if (/\b(?:LIGHTING|BALISAGE|PAPI|FEU|LIGHT)\w*/.test(haystack)) flags.add("lighting");
    if (/\b(?:SID|STAR|RNP|IFR\s+MIN|MINIMA|PROCEDURE IFR|PROC[ÉE]DURE IFR)\w*/.test(haystack)) flags.add("ifrProcedures");
    const broad = /\b(?:FIR|UAC|MULTI[- ]?FIR|GENERAL INFORMATION|INFORMATION GENERALE|INFORMATIONS? GENERALES?)\b/.test(haystack) || /LFXX|FIR\/FIR/.test(upper(fields.a));
    const a = broad ? null : validAirportIdentifier(fields.a);
    if (broad) flags.add("generalFir");
    if (/\b(?:TAXIWAY|APRON|PARKING|GROUND|MANOEUVR|MANEUVER|HANDLING|SOL|AIRE DE MANOEUVRE)\w*/.test(haystack) && a) flags.add("transitGround");
    return { flags, airport: a, confidence: flags.size > 0 ? "confident" : "unknown" };
}

function project(point, originLatitude) {
    const scale = 60;
    return { x: (point.longitude - 0) * Math.cos(originLatitude * Math.PI / 180) * scale, y: point.latitude * scale };
}

export function distancePointToRouteNM(point, routePolyline) {
    if (!point || !Array.isArray(routePolyline) || !routePolyline.length || !finite(point.latitude) || !finite(point.longitude)) return null;
    const route = routePolyline.filter(p => finite(p?.latitude) && finite(p?.longitude));
    if (!route.length) return null;
    if (route.length === 1) return geographicDistanceNM(point, route[0]);
    const origin = Number(point.latitude);
    const p = project(point, origin);
    let minimum = Infinity;
    for (let i = 0; i < route.length - 1; i += 1) {
        const a = project(route[i], origin), b = project(route[i + 1], origin);
        const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
        const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
        const nearest = { latitude: (a.y + t * dy) / 60, longitude: (a.x + t * dx) / (60 * Math.cos(origin * Math.PI / 180)) };
        minimum = Math.min(minimum, geographicDistanceNM(point, nearest) ?? Infinity);
    }
    return Number.isFinite(minimum) ? minimum : null;
}

function obstacleHeight(fields) {
    const source = upper(fields.raw);
    const match = source.match(/(?:HEIGHT|HAUTEUR)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:FT|FEET)\s*(?:AGL|ASFC)?/i) ||
        source.match(/(?:OBSTACLE|CRANE|GRUE)[^\n]{0,50}?\b(\d+(?:[.,]\d+)?)\s*(?:FT|FEET)\s*AGL/i);
    if (!match) return null;
    const value = Number(match[1].replace(",", "."));
    return Number.isFinite(value) ? value : null;
}

function permanent(item, fields) {
    if (item?.isPermanent === true || item?.parsed?.isPermanent === true || item?.validity?.isPermanent === true) return true;
    const source = upper([fields.raw, fields.c].join("\n"));
    return /\bAU\s*:\s*PERM(?:ANENT)?\b/.test(source) || /\bC\)\s*:?\s*PERM(?:ANENT)?\b/.test(source);
}

function reasonForAltitude(vertical, filters) {
    const selected = `SFC-FL${String(filters.altitudeMax).padStart(3, "0")}`;
    const actual = `FL${String(vertical.lower).padStart(3, "0")}-FL${String(vertical.upper).padStart(3, "0")}`;
    return `Plage verticale ${actual} hors filtre ${selected}`;
}

function evaluate(item, section, category, filters, context) {
    const fields = rawFields(item), q = parseQLine(fields.q), classification = classFlags(item, fields);
    const hidden = [], uncertain = [], matchedCriteria = {};
    const categoryKeys = [...classification.flags].filter(key => CATEGORY_KEYS.includes(key));
    if (permanent(item, fields) && !filters.perm) hidden.push("NOTAM permanent — filtre PERM désactivé");
    if (q.applicability === "I" && !filters.ifr) hidden.push("IFR uniquement — IFR désactivé");
    if (q.applicability === "V" && !filters.vfr) hidden.push("VFR uniquement — VFR désactivé");
    if (!q.applicability) uncertain.push("Applicabilité VFR/IFR non déterminée");
    if (!filters.allAltitudes) {
        const vertical = parseVertical(fields, q);
        if (!vertical || vertical.reference === "unknown") uncertain.push("Référence verticale non comparable");
        else if (vertical.upper < filters.altitudeMin || vertical.lower > filters.altitudeMax) hidden.push(reasonForAltitude(vertical, filters));
        matchedCriteria.vertical = vertical;
    }
    if (!filters.allDistances) {
        const airport = resolveAerodrome(classification.airport, context?.aerodromes);
        const route = context?.routePolyline || [];
        // Airspace/activity geometry from Q) is authoritative; local ground notices use A) SIA coordinates.
        const qRelevant = q.geometry && (classification.flags.has("airspace") || classification.flags.has("warnings"));
        const point = qRelevant ? q.geometry : airport;
        const baseDistance = point ? distancePointToRouteNM(point, route) : null;
        const radius = qRelevant ? Number(q.geometry.radiusNm || 0) : 0;
        if (baseDistance === null) uncertain.push("Géométrie insuffisante");
        else if (baseDistance > filters.distanceNm + radius) {
            const label = classification.airport && !qRelevant ? `Aérodrome ${classification.airport} à ${Math.round(baseDistance)} NM de la navigation` : `Hors corridor : ${Math.round(baseDistance)} NM`;
            hidden.push(`${label} (> ${filters.distanceNm} NM)`);
        }
        matchedCriteria.distanceNm = baseDistance;
        matchedCriteria.geometry = qRelevant ? "Q-line" : airport ? "A) aerodrome" : null;
    }
    if (classification.flags.has("obstacles")) {
        if (!filters.obstacles) hidden.push("Catégorie Obstacles désactivée");
        else {
            const height = obstacleHeight(fields);
            if (height === null) uncertain.push("Hauteur obstacle AGL non déterminée");
            else if (height < Number(filters.obstacleMinFt)) hidden.push(`Obstacle ${height} ft AGL < seuil ${filters.obstacleMinFt} ft`);
            matchedCriteria.obstacleHeightFt = height;
        }
    }
    const knownCategories = categoryKeys.filter(key => key !== "transitGround");
    if (knownCategories.length && !knownCategories.some(key => filters.categories?.[key]))
        hidden.push(knownCategories.map(key => `Catégorie ${key} désactivée`).join(" ; "));
    else if (!knownCategories.length) uncertain.push("Type non classifiable");
    if (classification.flags.has("transitGround") && classification.airport && !filters.categories?.transitGround) {
        const endpoint = [context?.departure, context?.destination].map(upper).includes(classification.airport);
        if (!endpoint) hidden.push("Information sol — aérodrome de transit");
    }
    if (classification.flags.has("ifrProcedures") && !filters.categories?.ifrProcedures) hidden.push("Catégorie Procédures IFR désactivée");
    if (classification.flags.has("generalFir") && !filters.categories?.generalFir) hidden.push("Catégorie Informations générales FIR désactivée");
    const status = hidden.length ? "hidden" : uncertain.length ? "uncertain" : "visible";
    return { status, reasons: [...new Set([...hidden, ...uncertain])], matchedCriteria,
        item, section, category, classification, q, publicationReferences: parseSiaPublicationReferences(item) };
}

export function applyNotamFilters(result, filters = createDefaultNotamFilters(), context = {}) {
    const safeFilters = { ...createDefaultNotamFilters(), ...filters, categories: { ...DEFAULT_NOTAM_FILTERS.categories, ...(filters.categories || {}) } };
    const evaluations = [];
    for (const section of result?.sections || []) for (const category of section.categories || [])
        for (const item of category.notams || []) evaluations.push(evaluate(item, section, category, safeFilters, context));
    const visible = evaluations.filter(value => value.status !== "hidden");
    const hidden = evaluations.filter(value => value.status === "hidden");
    const uncertain = evaluations.filter(value => value.status === "uncertain");
    return { evaluations, visible, hidden, uncertain,
        counts: { raw: evaluations.length, source: result?.reportedCount ?? evaluations.length, visible: visible.length, hidden: hidden.length, uncertain: uncertain.length } };
}

export { parseQLine, parseVertical, classFlags, obstacleHeight };
