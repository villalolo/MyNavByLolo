export const WEATHER_FALLBACK_NM = 50;
export const WEATHER_CACHE_MS = 5 * 60 * 1000;

export function greatCircleNm(a, b) {
    const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 3440.065 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
export function distanceNm(a, b) { return greatCircleNm(a, b); }

function projectOnLeg(point, start, end) {
    const lat = point.lat * Math.PI / 180, sx = Math.cos(lat) * 60, sy = 60;
    const ax = (start.lon - point.lon) * sx, ay = (start.lat - point.lat) * sy;
    const bx = (end.lon - point.lon) * sx, by = (end.lat - point.lat) * sy;
    const dx = bx - ax, dy = by - ay, fraction = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    return { fraction, distanceNm: Math.hypot(ax + fraction * dx, ay + fraction * dy) };
}

function prepareRoute(route) {
    const points = route.filter(p => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
        .map(p => ({ lat: p.latitude, lon: p.longitude }));
    const cumulative = [0];
    for (let i = 1; i < points.length; i++) {
        cumulative[i] = cumulative[i - 1] + greatCircleNm(points[i - 1], points[i]);
    }
    return { points, cumulative, totalNm: cumulative.at(-1) || 0 };
}

function progressOnPreparedRoute(location, prepared) {
    const { points, cumulative } = prepared;
    if (!points.length) return null;
    const locationPoint = { lat: location.latitude, lon: location.longitude };
    if (points.length === 1) return { progressNm: 0, distanceNm: greatCircleNm(locationPoint, points[0]) };
    let nearest = null;
    for (let i = 1; i < points.length; i++) {
        const start = points[i - 1], end = points[i], segmentNm = cumulative[i] - cumulative[i - 1];
        const projection = projectOnLeg(locationPoint, start, end);
        const candidate = { progressNm: cumulative[i - 1] + segmentNm * projection.fraction, distanceNm: projection.distanceNm };
        if (!nearest || candidate.distanceNm < nearest.distanceNm ||
            candidate.distanceNm === nearest.distanceNm && candidate.progressNm < nearest.progressNm) nearest = candidate;
    }
    return nearest;
}

export function routeProgressNm(location, route) {
    return progressOnPreparedRoute(location, prepareRoute(route));
}

export const WEATHER_ROUTE_CORRIDOR_NM = 10;

export function relevantAerodromes(aerodromes, route, corridorNm = WEATHER_ROUTE_CORRIDOR_NM, endpointIdentifiers = []) {
    const prepared = prepareRoute(route);
    if (!prepared.points.length) return [];
    const departure = String(endpointIdentifiers[0] || "").trim().toUpperCase();
    const destination = String(endpointIdentifiers.at(-1) || "").trim().toUpperCase();
    const rows = new Map();
    for (const ad of aerodromes) {
        if (!/^[A-Z]{4}$/.test(ad.identifier ?? "") || !Number.isFinite(ad.latitude) || !Number.isFinite(ad.longitude)) continue;
        const progress = progressOnPreparedRoute(ad, prepared);
        const isDestination = ad.identifier === destination;
        const isDeparture = ad.identifier === departure && !isDestination;
        if (progress && (progress.distanceNm <= corridorNm || isDeparture || isDestination)) {
            const current = rows.get(ad.identifier);
            if (!current || progress.distanceNm < current.distanceNm) rows.set(ad.identifier, { ...ad, ...progress,
                progressNm: isDestination ? prepared.totalNm : isDeparture ? 0 : progress.progressNm,
                routeEndpoint: isDeparture || isDestination, isDeparture, isDestination });
        }
    }
    return [...rows.values()].sort((a, b) => Number(a.isDestination) - Number(b.isDestination) ||
        Number(b.isDeparture) - Number(a.isDeparture) ||
        a.progressNm - b.progressNm || a.distanceNm - b.distanceNm || a.identifier.localeCompare(b.identifier));
}

export function resolveReportingStations(locations, weatherRows, maxDistanceNm = WEATHER_FALLBACK_NM) {
    const byId = new Map((weatherRows || []).map(row => [row.id, row]));
    const hasProduct = row => !!(row?.metar?.length || row?.taf?.length);
    const groups = new Map();
    for (const location of locations) {
        const direct = byId.get(location.identifier);
        let station = hasProduct(direct) ? location.identifier : null;
        if (!station) station = locations.filter(candidate => candidate.identifier !== location.identifier &&
            distanceNm({ lat: candidate.latitude, lon: candidate.longitude }, { lat: location.latitude, lon: location.longitude }) <= maxDistanceNm &&
            hasProduct(byId.get(candidate.identifier))).sort((a,b) => distanceNm({ lat:a.latitude,lon:a.longitude },{ lat:location.latitude,lon:location.longitude }) -
            distanceNm({ lat:b.latitude,lon:b.longitude },{ lat:location.latitude,lon:location.longitude }))[0]?.identifier || null;
        const key = station || `none:${location.identifier}`;
        if (!groups.has(key)) groups.set(key, { station, locations: [], isDestination: false });
        const group = groups.get(key);
        group.locations.push(location);
        group.isDestination ||= !!location.isDestination;
    }
    return [...groups.values()].sort((a, b) => Number(a.isDestination) - Number(b.isDestination));
}

function wind(token) {
    if (token === "00000KT" || token === "00000MPS") return "Vent calme.";
    const m = token.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/);
    if (!m) return null;
    const unit = m[4] === "KT" ? "kt" : "m/s";
    return `Vent ${m[1] === "VRB" ? "de direction variable" : `du ${m[1]}°`} à ${m[2]} ${unit}${m[3] ? `, rafales ${m[3]} ${unit}` : ""}.`;
}
const WX = { RA:"pluie", DZ:"bruine", SN:"neige", SG:"neige en grains", IC:"cristaux de glace", PL:"granules de glace", GR:"grêle", GS:"grésil", UP:"précipitations non identifiées", BR:"brume", FG:"brouillard", FU:"fumée", VA:"cendres volcaniques", DU:"poussière étendue", SA:"sable", HZ:"brume sèche", PY:"embruns", PO:"tourbillons de poussière", SQ:"grains", FC:"trombe ou tornade", SS:"tempête de sable", DS:"tempête de poussière", TS:"orage", SH:"averses", FZ:"verglaçant", MI:"mince", PR:"bancs", BC:"banc", DR:"chasse basse", BL:"chasse élevée", VC:"à proximité" };
const INTENSITY = { "-":"faible", "+":"forte", "":"" };
function weatherPhenomenon(token) {
    let raw = token, intensity = "";
    if (/^[+-]/.test(raw)) { intensity = INTENSITY[raw[0]]; raw = raw.slice(1); }
    const parts = raw.match(/VC|MI|PR|BC|DR|BL|SH|TS|FZ|DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS/g);
    if (!parts || parts.join("") !== raw) return null;
    const translated = parts.map(x => WX[x]);
    return `${intensity ? intensity + " " : ""}${translated.join(" et ")}`;
}
function clouds(token) {
    if (token === "NSC") return "Aucun nuage significatif.";
    if (token === "NCD") return "Aucun nuage détecté par le système automatique.";
    if (token === "SKC") return "Ciel clair.";
    if (token === "CLR") return "Aucun nuage sous 12 000 ft selon le code américain CLR.";
    const m = token.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3}|\/\/\/)?(CB|TCU)?$/);
    if (m?.[3] && !["CB", "TCU"].includes(m[3])) return null;
    if (m?.[1] === "VV" && m[3]) return null;
    if (!m) return null;
    const cover = { FEW:"nuages épars", SCT:"nuages dispersés", BKN:"ciel fragmenté", OVC:"ciel couvert", VV:"visibilité verticale" }[m[1]];
    const type = m[3] === "CB" ? "\u26a0 Cumulonimbus (CB)" : m[3] === "TCU" ? "\u26a0 Cumulus congestus (TCU)" : "";
    return `${type ? `${type} \u2014 ` : ""}${cover}${m[2] && m[2] !== "///" ? ` vers ${Number(m[2]) * 100} ft` : ""}.`;
}
function tafTemperatureExtreme(token) {
    const m = token.match(/^T([XN])(M?\d{2})\/(\d{2})(\d{2})Z$/);
    if (!m) return null;
    const day = Number(m[3]), hour = Number(m[4]);
    if (day < 1 || day > 31 || hour > 23) return null;
    const value = m[2].startsWith("M") ? `\u2212${Number(m[2].slice(1))}` : String(Number(m[2]));
    const label = m[1] === "X" ? "maximale" : "minimale";
    return `Temp\u00e9rature ${label} pr\u00e9vue : ${value} \u00b0C le ${String(day).padStart(2, "0")} \u00e0 ${String(hour).padStart(2, "0")}:00 UTC.`;
}
function decodeConditions(tokens) {
    const out = [], unknown = [];
    for (const token of tokens) {
        if (!token) continue;
        let m;
        if (m = wind(token)) out.push(m);
        else if (m = token.match(/^(\d{3})V(\d{3})$/)) out.push(`Direction du vent variable entre ${m[1]}° et ${m[2]}°.`);
        else if (m = token.match(/^(\d{4}|\/\/\/\/)$/)) out.push(m[1] === "////" ? "Visibilité non publiée dans ce groupe." : `Visibilité ${Number(m[1]) === 9999 ? "10 km ou plus" : `${m[1]} m`}.`);
        else if (m = weatherPhenomenon(token)) out.push(`Phénomène : ${m}.`);
        else if (m = clouds(token)) out.push(m);
        else if (m = token.match(/^(M?\d{2})\/(M?\d{2})$/)) out.push(`Température ${m[1].replace("M", "−")}°C, point de rosée ${m[2].replace("M", "−")}°C.`);
        else if (m = token.match(/^Q(\d{4})$/)) out.push(`QNH ${m[1]} hPa.`);
        else if (m = token.match(/^A(\d{4})$/)) out.push(`Calage altimétrique ${m[1].slice(0,2)}.${m[1].slice(2)} inHg.`);
        else if (token === "CAVOK") out.push("Visibilité 10 km ou plus, aucun phénomène significatif et aucun nuage significatif sous 5 000 ft.");
        else if (/^\d{6}Z$/.test(token) || /^(METAR|SPECI|TAF|AMD|COR|AUTO|NOSIG|NIL|BECMG|TEMPO|INTER|PROB\d{2}|FM\d{6})$/.test(token) || /^\d{4}\/\d{4}$/.test(token)) continue;
        else unknown.push(token);
    }
    if (unknown.length) out.push(`Groupes non décodés : ${unknown.join(" ")}.`);
    return out;
}

// French labels for trend/change groups (raw messages are never modified).
const TREND_LABELS = { TEMPO: "Temporairement", BECMG: "Devenant" };
const NOSIG_TEXT = "Pas de changement significatif";

// METAR trend time groups: FMhhmm / TLhhmm / AThhmm.
function metarTrendTime(token) {
    const m = token.match(/^(FM|TL|AT)(\d{2})(\d{2})$/);
    if (!m || Number(m[2]) > 24 || Number(m[3]) > 59) return null;
    const time = `${m[2]}:${m[3]} UTC`;
    return { FM: `À partir de ${time}.`, TL: `Jusqu'à ${time}.`, AT: `À ${time}.` }[m[1]];
}

// Decodes a METAR trend (tokens from NOSIG/TEMPO/BECMG up to, not including, RMK).
function decodeMetarTrend(tokens) {
    const lines = [];
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token === "NOSIG") { lines.push(`Tendance : ${NOSIG_TEXT}.`); continue; }
        if (TREND_LABELS[token]) {
            const end = tokens.findIndex((next, index) => index > i && (next === "NOSIG" || TREND_LABELS[next]));
            const group = tokens.slice(i + 1, end === -1 ? tokens.length : end);
            lines.push(`Tendance — ${TREND_LABELS[token]} :`);
            const times = [], conditions = [];
            for (const item of group) { const time = metarTrendTime(item); if (time) times.push(time); else conditions.push(item); }
            lines.push(...times.map(line => `• ${line}`), ...decodeConditions(conditions).map(line => `• ${line}`));
            i = end === -1 ? tokens.length : end - 1;
        }
    }
    return lines;
}

export function decodeMetar(raw) {
    const tokens = String(raw ?? "").trim().split(/\s+/).filter(Boolean), lines = [];
    const station = tokens.find(t => /^[A-Z]{4}$/.test(t));
    if (station) lines.push(`Station : ${station}.`);
    const time = tokens.find(t => /^\d{6}Z$/.test(t));
    if (time) lines.push(`Observation : ${time.slice(0,2)} à ${time.slice(2,4)}:${time.slice(4,6)} UTC.`);
    // The observation ends at the first trend marker; the trend runs until RMK. Remarks keep
    // their previous handling with the observation groups, so trend groups are never mixed in.
    const remarksStart = tokens.indexOf("RMK");
    const beforeRemarks = remarksStart === -1 ? tokens : tokens.slice(0, remarksStart);
    const trendStart = beforeRemarks.findIndex(token => token === "NOSIG" || TREND_LABELS[token]);
    const trendEnd = remarksStart === -1 ? tokens.length : remarksStart;
    const observation = trendStart === -1 ? tokens : [...tokens.slice(0, trendStart), ...tokens.slice(trendEnd)];
    lines.push(...decodeConditions(observation.filter(token => token !== station)));
    if (trendStart !== -1) lines.push(...decodeMetarTrend(tokens.slice(trendStart, trendEnd)));
    return lines.length ? lines.join("\n") : "Aucun groupe reconnu; consulter le message brut.";
}

// Current observation only: stop before trends/remarks so forecasts cannot fill gaps.
export function navLogMetarFields(raw) {
    const fields = { time: "", dewPoint: "", wind: "", visibility: "", temperature: "", qnh: "" };
    const tokens = String(raw ?? "").trim().replace(/=$/, "").split(/\s+/);
    if (tokens.includes("TAF") || tokens.includes("NIL")) return fields;
    for (const token of tokens) {
        if (/^(RMK|TEMPO|BECMG|NOSIG|FM\d{6})$/.test(token)) break;
        let m;
        if ((m = token.match(/^(\d{2})(\d{2})(\d{2})Z$/)) && +m[1] >= 1 && +m[1] <= 31 && +m[2] < 24 && +m[3] < 60)
            fields.time ||= `${m[2]}:${m[3]}`;
        else if (m = token.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/)) {
            const speed = value => m[4] === "KT" ? value : String(Math.round(Number(value) * 1.943844492)).padStart(2, "0");
            fields.wind ||= `${m[1]} / ${speed(m[2])}${m[3] ? ` G${speed(m[3])}` : ""}`;
        } else if (token === "CAVOK" || token === "9999") fields.visibility ||= "10 km+";
        else if (/^\d{4}$/.test(token)) fields.visibility ||= `${Number(token) / 1000} km`;
        else if (m = token.match(/^(M?\d{2}|\/\/)\/(M?\d{2}|\/\/)$/)) {
            const temperature = value => value === "//" ? "" : String(value.startsWith("M") ? -Number(value.slice(1)) : Number(value));
            fields.temperature ||= temperature(m[1]);
            fields.dewPoint ||= temperature(m[2]);
        } else if (m = token.match(/^Q(\d{4})$/)) fields.qnh ||= m[1];
    }
    return fields;
}

export function navLogEndpointWeather(locations, snapshot, identifier) {
    const id = String(identifier ?? "").trim().toUpperCase();
    const group = resolveReportingStations(locations, snapshot?.stations).find(group =>
        group.locations.some(location => location.identifier === id));
    const station = group?.station || null;
    const row = snapshot?.stations?.find(row => row.id === station);
    return { station, fields: navLogMetarFields(row?.metar?.[0]?.rawOb) };
}

export function decodeTaf(raw) {
    const tokens = String(raw ?? "").trim().split(/\s+/).filter(Boolean), lines = [];
    const station = tokens.find(t => /^[A-Z]{4}$/.test(t));
    const validity = tokens.find(t => /^\d{4}\/\d{4}$/.test(t));
    if (station) lines.push(`Station prévue : ${station}.`);
    if (validity) lines.push(`Validité : du jour ${validity.slice(0,2)} ${validity.slice(2,4)} UTC au jour ${validity.slice(5,7)} ${validity.slice(7,9)} UTC.`);
    let group = "Conditions prévues";
    lines.push("Conditions prévues :");
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const marker = token.match(/^(TEMPO|BECMG|PROB(\d{2})|FM(\d{6}))$/);
        if (marker) {
            if (marker[3]) group = `À partir du jour ${marker[3].slice(0,2)} à ${marker[3].slice(2,4)}:${marker[3].slice(4,6)} UTC`;
            else if (marker[2]) {
                group = `Probabilité ${marker[2]} %`;
                // "PROB30 TEMPO" is one change group: « Probabilité 30 % — Temporairement ».
                if (TREND_LABELS[tokens[i + 1]]) group += ` — ${TREND_LABELS[tokens[++i]]}`;
            } else group = TREND_LABELS[marker[1]];
            lines.push(`${group} :`);
            continue;
        }
        const period = token.match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/);
        if (period && token !== validity) { lines.push(`• Période : jour ${period[1]} ${period[2]} UTC au jour ${period[3]} ${period[4]} UTC.`); continue; }
        if (/^\d{4}\/\d{4}$/.test(token) || /^(TAF|AMD|COR)$/.test(token) || token === station || /^\d{6}Z$/.test(token)) continue;
        const extreme = tafTemperatureExtreme(token);
        const decoded = extreme ? [extreme] : decodeConditions([token]);
        if (decoded.length) lines.push(...decoded.map(line => `• ${line}`));
    }
    if (!lines.length) lines.push("Aucun groupe reconnu; consulter le message brut.");
    return lines.join("\n");
}

export function formatWeatherResponse(station, aerodrome, metarRows, tafRows) {
    const first = rows => Array.isArray(rows) ? rows[0] ?? null : null;
    const m = first(metarRows), t = first(tafRows);
    return { station: station.identifier, name: station.name || aerodrome?.name || "", metar: m?.rawOb ?? m?.raw ?? null,
        metarTime: m?.obsTime ?? m?.receiptTime ?? null, taf: t?.rawTAF ?? t?.raw ?? null,
        tafFrom: t?.validTimeFrom ?? null, tafTo: t?.validTimeTo ?? null };
}
