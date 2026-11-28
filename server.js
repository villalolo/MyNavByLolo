"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { parseCalibration } = require("./js/geography.mjs");
const { isValidFuelConsumption } = require("./js/navigation-sheet.mjs");
const { isValidAltitudeReference, isValidWaypointQnh, waypointQnh } = require("./js/waypoint-altitude.mjs");
const { fetchSofiaRouteNotams } = require("./js/server/sofia-notam-provider.cjs");
const { createAromeProvider, safeError: aromeError } = require("./js/server/arome-provider.cjs");
const { createMeteoFranceAuthenticator } = require("./js/server/meteo-france-auth.cjs");
const { SOURCE: IGN_SOURCE, validateTile: validateIgnTile, createIgnTileCache } = require("./js/server/ign-tile-cache.cjs");
const { createOfflinePreparation } = require("./js/server/ign-offline-corridor.cjs");
const { registerPoiApi } = require("./js/server/poi-api.cjs");

const MAX_BODY = 1024 * 1024;
const FORMAT = "mynavai-route";
const PDF_FILTER_PROFILE_FORMAT = "mynavai-pdf-filter-profile";
const PDF_FILTER_MASTERS = Object.freeze(["images", "vectors", "text", "other"]);
const PDF_FILTER_SUBGROUPS = Object.freeze(["image-tiles", "image-large", "vector-neutral", "vector-blue",
    "vector-red", "vector-green", "vector-other", "text-neutral", "text-blue-green", "text-warm"]);
const STATIC_FILES = new Map([
    ["/js/arome.mjs", ["js/arome.mjs", "text/javascript; charset=utf-8"]],
    ["/js/arome-view.mjs", ["js/arome-view.mjs", "text/javascript; charset=utf-8"]],
    ["/js/geographic-map.mjs", ["js/geographic-map.mjs", "text/javascript; charset=utf-8"]],
    ["/js/satellite-map.mjs", ["js/satellite-map.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-model.mjs", ["js/poi-model.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-view.mjs", ["js/poi-view.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-overlay.mjs", ["js/poi-overlay.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-corridor.mjs", ["js/poi-corridor.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-projection.mjs", ["js/poi-projection.mjs", "text/javascript; charset=utf-8"]],
    ["/js/poi-map-readiness.mjs", ["js/poi-map-readiness.mjs", "text/javascript; charset=utf-8"]],
    ["/css/arome.css", ["css/arome.css", "text/css; charset=utf-8"]],
    ["/css/poi.css", ["css/poi.css", "text/css; charset=utf-8"]],
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/css/style.css", ["css/style.css", "text/css; charset=utf-8"]],
    ["/css/calculations.css", ["css/calculations.css", "text/css; charset=utf-8"]],
    ["/css/print-composer.css", ["css/print-composer.css", "text/css; charset=utf-8"]],
    ["/js/app.js", ["js/app.js", "text/javascript; charset=utf-8"]],
    ["/js/map-print.mjs", ["js/map-print.mjs", "text/javascript; charset=utf-8"]],
    ["/js/waypoint-drag.mjs", ["js/waypoint-drag.mjs", "text/javascript; charset=utf-8"]],
    ["/js/map-interaction.mjs", ["js/map-interaction.mjs", "text/javascript; charset=utf-8"]],
    ["/js/map-context-geo.mjs", ["js/map-context-geo.mjs", "text/javascript; charset=utf-8"]],
    ["/js/route-map-background.mjs", ["js/route-map-background.mjs", "text/javascript; charset=utf-8"]],
    ["/js/route-map-viewport.mjs", ["js/route-map-viewport.mjs", "text/javascript; charset=utf-8"]],
    ["/js/map-measurement.mjs", ["js/map-measurement.mjs", "text/javascript; charset=utf-8"]],
    ["/js/app-quit.mjs", ["js/app-quit.mjs", "text/javascript; charset=utf-8"]],
    ["/js/route-time-markers.mjs", ["js/route-time-markers.mjs", "text/javascript; charset=utf-8"]],
    ["/js/geography.mjs", ["js/geography.mjs", "text/javascript; charset=utf-8"]],
    ["/js/navigation-sheet.mjs", ["js/navigation-sheet.mjs", "text/javascript; charset=utf-8"]],
    ["/js/fuel-plan.mjs", ["js/fuel-plan.mjs", "text/javascript; charset=utf-8"]],
    ["/js/calculation-worksheet.mjs", ["js/calculation-worksheet.mjs", "text/javascript; charset=utf-8"]],
    ["/js/print-composer.mjs", ["js/print-composer.mjs", "text/javascript; charset=utf-8"]],
    ["/js/document-title.mjs", ["js/document-title.mjs", "text/javascript; charset=utf-8"]],
    ["/js/wind-navigation.mjs", ["js/wind-navigation.mjs", "text/javascript; charset=utf-8"]],
    ["/js/sidebar-domains.mjs", ["js/sidebar-domains.mjs", "text/javascript; charset=utf-8"]],
    ["/js/weather.mjs", ["js/weather.mjs", "text/javascript; charset=utf-8"]],
    ["/js/notam.mjs", ["js/notam.mjs", "text/javascript; charset=utf-8"]],
    ["/js/notam-filter.mjs", ["js/notam-filter.mjs", "text/javascript; charset=utf-8"]],
    ["/js/notam-publications.mjs", ["js/notam-publications.mjs", "text/javascript; charset=utf-8"]],
    ["/js/pdf-content-filter.mjs", ["js/pdf-content-filter.mjs", "text/javascript; charset=utf-8"]],
    ["/js/pdf-tile-renderer.mjs", ["js/pdf-tile-renderer.mjs", "text/javascript; charset=utf-8"]],
    ["/js/map-startup-preview.mjs", ["js/map-startup-preview.mjs", "text/javascript; charset=utf-8"]],
    ["/js/viewport-render.mjs", ["js/viewport-render.mjs", "text/javascript; charset=utf-8"]],
    ["/js/waypoint-order.mjs", ["js/waypoint-order.mjs", "text/javascript; charset=utf-8"]],
    ["/js/waypoint-altitude.mjs", ["js/waypoint-altitude.mjs", "text/javascript; charset=utf-8"]],
    ["/js/sia-loader.mjs", ["js/sia-loader.mjs", "text/javascript; charset=utf-8"]],
    ["/js/sia-geometry.mjs", ["js/sia-geometry.mjs", "text/javascript; charset=utf-8"]],
    ["/js/sia-ras.mjs", ["js/sia-ras.mjs", "text/javascript; charset=utf-8"]],
    ["/js/sia-navlog.mjs", ["js/sia-navlog.mjs", "text/javascript; charset=utf-8"]],
    ["/maps/marseille-2026.pdf", ["maps/marseille-2026.pdf", "application/pdf"]],
    ["/maps/marseille-2026.calibration.json", ["maps/marseille-2026.calibration.json", "application/json"]],
    ["/node_modules/pdfjs-dist/build/pdf.mjs", ["node_modules/pdfjs-dist/build/pdf.mjs", "text/javascript; charset=utf-8"]],
    ["/node_modules/pdfjs-dist/build/pdf.worker.mjs", ["node_modules/pdfjs-dist/build/pdf.worker.mjs", "text/javascript; charset=utf-8"]]
]);

function discoverSiaSources(root) {
    const directory = path.join(root, "SAI db", "export_xml_bd_sia");
    let names;
    try { names = fs.readdirSync(directory); }
    catch { fail(503, `Dossier SIA absent ou inaccessible : ${directory}`); }
    const candidates = { aixm: [], xmlSia: [] };
    for (const name of names.filter(value => value.toLowerCase().endsWith(".xml"))) {
        const fullPath = path.join(directory, name);
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const descriptor = fs.openSync(fullPath, "r");
        const headerBuffer = Buffer.alloc(131072);
        let headerLength;
        try { headerLength = fs.readSync(descriptor, headerBuffer, 0, headerBuffer.length, 0); }
        finally { fs.closeSync(descriptor); }
        const prefix = headerBuffer.toString("latin1", 0, headerLength);
        const rootTag = prefix.match(/<([A-Za-z][\w.-]*)\b([^>]*)>/);
        if (!rootTag) continue;
        const attributes = Object.fromEntries([...rootTag[2].matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(m => [m[1], m[3]]));
        if (rootTag[1] === "AIXM-Snapshot") {
            const effective = attributes.effective?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
            candidates.aixm.push({ dataset: "aixm", filename: name, effectiveDate: effective ?? null,
                version: attributes.version ?? null, root: rootTag[1], bytes: stat.size, mtimeMs: stat.mtimeMs });
        } else if (rootTag[1] === "SiaExport") {
            const situation = prefix.match(/<Situation\b([^>]*)>/);
            const situationAttrs = Object.fromEntries([...(situation?.[1] ?? "").matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(m => [m[1], m[3]]));
            candidates.xmlSia.push({ dataset: "xmlSia", filename: name,
                effectiveDate: situationAttrs.effDate?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null,
                version: attributes.Version ?? null, root: rootTag[1], bytes: stat.size, mtimeMs: stat.mtimeMs });
        }
    }
    const aixmDates = new Set(candidates.aixm.map(item => item.effectiveDate).filter(Boolean));
    const siaDates = new Set(candidates.xmlSia.map(item => item.effectiveDate).filter(Boolean));
    const newestAixm = [...aixmDates].sort().reverse()[0];
    const newestSia = [...siaDates].sort().reverse()[0];
    if (newestAixm && newestSia && newestAixm !== newestSia)
        fail(503, `Dates AIRAC différentes : AIXM ${newestAixm}, XML-SIA ${newestSia}`);
    const matchingDates = [...aixmDates].filter(date => siaDates.has(date)).sort().reverse();
    if (!matchingDates.length) fail(503, "AIXM et XML-SIA manquants, sans date effective interne exploitable, ou sans date AIRAC commune");
    const effectiveDate = matchingDates[0];
    const selected = {};
    for (const key of ["aixm", "xmlSia"]) {
        const matches = candidates[key].filter(item => item.effectiveDate === effectiveDate);
        if (matches.length !== 1) fail(503, `Sélection SIA ambiguë : ${matches.length} fichiers ${key} pour ${effectiveDate}`);
        selected[key] = matches[0];
    }
    return { state: "ready", effectiveDate, sources: selected };
}

function streamSiaSource(root, dataset, res) {
    if (dataset !== "aixm" && dataset !== "xmlSia") fail(400, "Jeu SIA inconnu");
    const selection = discoverSiaSources(root);
    const source = selection.sources[dataset];
    const fullPath = path.join(root, "SAI db", "export_xml_bd_sia", source.filename);
    res.writeHead(200, { "Content-Type": "application/xml; charset=" + (dataset === "aixm" ? "utf-8" : "iso-8859-1"),
        "Content-Length": source.bytes, "Cache-Control": "no-store", "X-SIA-Effective-Date": source.effectiveDate,
        "X-SIA-Source-Version": source.version ?? "", "X-SIA-Filename": encodeURIComponent(source.filename),
        "X-SIA-Mtime-Ms": String(source.mtimeMs) });
    fs.createReadStream(fullPath).pipe(res);
}

function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validName(value, max, label) {
    if (typeof value !== "string") fail(422, `${label} invalide`);
    const name = value.trim().normalize("NFC");
    if (!name || name.length > max || /[\u0000-\u001f\u007f]/.test(name)) {
        fail(422, `${label} invalide (1 à ${max} caractères)`);
    }
    return name;
}

function number(value, min, max, label) {
    if (!Number.isFinite(value) || value < min || value > max) {
        fail(422, `${label} invalide (${min} à ${max})`);
    }
    return value;
}

// Construct a fresh document: never persist derived fields or caller-supplied paths.
function validateRoute(data) {
    if (!object(data) || data.format !== FORMAT || data.version !== 1) {
        fail(422, "Format de route ou version non pris en charge");
    }
    if (data.map !== "marseille-2026.pdf" || data.page !== 3) {
        fail(422, "La route doit utiliser marseille-2026.pdf, page 3");
    }
    if (!Array.isArray(data.waypoints) || !data.waypoints.length || data.waypoints.length > 2000) {
        fail(422, "La route doit contenir 1 à 2000 waypoints");
    }
    if (data.fuelConsumptionLph !== undefined && !isValidFuelConsumption(data.fuelConsumptionLph)) {
        fail(422, "Consommation (L/h) : nombre fini strictement positif requis");
    }
    const ids = new Set();
    if (data.selectedAircraftId !== undefined && data.selectedAircraftId !== null &&
        (typeof data.selectedAircraftId !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.json$/.test(data.selectedAircraftId) ||
            /^(con|prn|aux|nul|com[0-9]|lpt[0-9])\.json$/i.test(data.selectedAircraftId)))
        fail(422, "Identifiant d'avion invalide");
    if (data.speedUnit !== undefined && !["kt", "km/h"].includes(data.speedUnit))
        fail(422, "Unité de vitesse invalide");
    if (data.distanceUnit !== undefined && !["NM", "km"].includes(data.distanceUnit))
        fail(422, "Unité de distance invalide");
    if (data.reverseRoute !== undefined && typeof data.reverseRoute !== "boolean")
        fail(422, "Route inverse : booléen requis");
    if (data.includeReturnFuel !== undefined && typeof data.includeReturnFuel !== "boolean")
        fail(422, "Prévoir le retour : booléen requis");
    for (const wp of data.waypoints) {
        if (wp?.id === undefined) continue;
        if (typeof wp.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(wp.id) || ids.has(wp.id))
            fail(422, "Identifiant waypoint invalide ou dupliqué");
        ids.add(wp.id);
    }
    if (data.timerIntervalMinutes !== undefined && ![0, 1, 2, 5].includes(data.timerIntervalMinutes))
        fail(422, "Intervalle chrono invalide");
    if (data.timerStartWaypointId !== undefined && data.timerStartWaypointId !== null && !ids.has(data.timerStartWaypointId))
        fail(422, "Départ chrono inconnu");
    const windDirectionTrueDeg = data.windDirectionTrueDeg === undefined ? undefined :
        number(data.windDirectionTrueDeg, 0, 359.999999999, "Direction du vent (°T)");
    const windSpeedKt = data.windSpeedKt === undefined ? undefined :
        number(data.windSpeedKt, 0, 500, "Vitesse du vent (kt)");
    const magneticDeclinationDeg = data.magneticDeclinationDeg === undefined ? undefined :
        number(data.magneticDeclinationDeg, -180, 180, "Déclinaison magnétique (°)");
    return {
        format: FORMAT,
        version: 1,
        name: validName(data.name, 50, "Nom de route"),
        map: data.map,
        page: data.page,
        speedKt: number(data.speedKt, 1, 500, "Vitesse vraie TAS (kt)"),
        ...(data.fuelConsumptionLph !== undefined ? { fuelConsumptionLph: data.fuelConsumptionLph } : {}),
        ...(windDirectionTrueDeg !== undefined ? { windDirectionTrueDeg } : {}),
        ...(windSpeedKt !== undefined ? { windSpeedKt } : {}),
        ...(magneticDeclinationDeg !== undefined ? { magneticDeclinationDeg } : {}),
        ...(data.timerIntervalMinutes !== undefined ? { timerIntervalMinutes: data.timerIntervalMinutes } : {}),
        ...(data.reverseRoute !== undefined ? { reverseRoute: data.reverseRoute } : {}),
        ...(data.includeReturnFuel !== undefined ? { includeReturnFuel: data.includeReturnFuel } : {}),
        ...(data.selectedAircraftId !== undefined ? { selectedAircraftId: data.selectedAircraftId } : {}),
        ...(data.speedUnit !== undefined ? { speedUnit: data.speedUnit } : {}),
        ...(data.distanceUnit !== undefined ? { distanceUnit: data.distanceUnit } : {}),
        ...(data.timerStartWaypointId !== undefined ? { timerStartWaypointId: data.timerStartWaypointId } : {}),
        waypoints: data.waypoints.map(wp => {
            if (!object(wp)) fail(422, "Waypoint invalide");
            const hasStructuredAltitude = Object.hasOwn(wp, "altitude") || Object.hasOwn(wp, "altitudeReference");
            let altitude = null;
            let altitudeReference = null;
            if (hasStructuredAltitude) {
                if (wp.altitude !== null && !Number.isFinite(wp.altitude)) fail(422, "Altitude invalide");
                if (!isValidAltitudeReference(wp.altitudeReference, { allowNull: true })) fail(422, "Référence d'altitude invalide");
                altitude = wp.altitude;
                altitudeReference = wp.altitudeReference;
            } else if (Object.hasOwn(wp, "altitudeFt")) {
                // Legacy altitude has no known vertical reference; retain its value without inventing one.
                altitude = number(wp.altitudeFt, 0, 20000, "Altitude (ft)");
            }
            return {
                ...(wp.id !== undefined ? { id: wp.id } : {}),
                name: validName(wp.name, 20, "Nom de waypoint"),
                altitude,
                altitudeReference,
                qnh: isValidWaypointQnh(waypointQnh(wp.qnh)) ? waypointQnh(wp.qnh) : fail(422, "QNH waypoint invalide (800 à 1100 hPa)"),
                x: number(wp.x, 0, 2863, "Coordonnée x"),
                y: number(wp.y, 0, 1871, "Coordonnée y")
            };
        })
    };
}

function safeFilename(filename) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.json$/.test(filename) ||
        /^(con|prn|aux|nul|com[0-9]|lpt[0-9])\.json$/i.test(filename)) {
        fail(400, "Identifiant de route invalide");
    }
    return filename;
}

function booleanMap(value, keys, label) {
    if (!object(value)) fail(422, `${label} invalide`);
    const result = {};
    for (const key of keys) {
        if (typeof value[key] !== "boolean") fail(422, `${label} invalide`);
        result[key] = value[key];
    }
    return result;
}

function pdfColorMap(value, label) {
    if (!object(value) || Object.keys(value).length > 5000) fail(422, `${label} invalide`);
    const result = {};
    for (const [color, enabled] of Object.entries(value)) {
        if (!/^#[0-9A-F]{6}$/.test(color) || typeof enabled !== "boolean") fail(422, `${label} invalide`);
        result[color] = enabled;
    }
    return result;
}

function validatePdfFilterProfile(data) {
    if (!object(data) || data.format !== PDF_FILTER_PROFILE_FORMAT || data.version !== 1) {
        fail(422, "Format de filtre PDF ou version invalide");
    }
    if (!object(data.filterState)) fail(422, "État de filtre PDF invalide");
    return {
        format: PDF_FILTER_PROFILE_FORMAT,
        version: 1,
        name: validName(data.name, 80, "Nom de filtre PDF"),
        filterState: {
            masters: booleanMap(data.filterState.masters, PDF_FILTER_MASTERS, "Groupes principaux"),
            subgroups: booleanMap(data.filterState.subgroups, PDF_FILTER_SUBGROUPS, "Sous-groupes"),
            fills: pdfColorMap(data.filterState.fills, "Couleurs de remplissage"),
            strokes: pdfColorMap(data.filterState.strokes, "Couleurs de traits"),
            text: pdfColorMap(data.filterState.text, "Couleurs de texte")
        }
    };
}

function validateAircraft(data) {
    if (!object(data) || data.format !== "MyNavAI-aircraft" || data.version !== 1) {
        fail(422, "Format d'avion ou version invalide");
    }
    if (typeof data.registration !== "string" || data.registration.length > 80 ||
        /[\u0000-\u001f\u007f]/.test(data.registration)) fail(422, "Identification invalide");
    if (!Number.isFinite(data.speedKt) || data.speedKt <= 0) fail(422, "Vitesse : nombre fini strictement positif requis");
    if (!isValidFuelConsumption(data.fuelConsumptionLph)) fail(422, "Consommation : nombre fini strictement positif requis");
    const optionalNonNegative = (property, label) => {
        if (data[property] === undefined) return {};
        if (!Number.isFinite(data[property]) || data[property] < 0)
            fail(422, `${label} : nombre fini positif ou nul requis`);
        return { [property]: data[property] };
    };
    return {
        format: "MyNavAI-aircraft", version: 1,
        name: validName(data.name, 80, "Nom d'avion"),
        registration: data.registration.trim().normalize("NFC"),
        speedKt: data.speedKt, fuelConsumptionLph: data.fuelConsumptionLph,
        ...optionalNonNegative("emptyWeightKg", "Poids à vide"),
        ...optionalNonNegative("fuelReserveL", "Réserve de carburant"),
        ...optionalNonNegative("taxiFuelReserveL", "Réserve de roulage"),
        ...optionalNonNegative("maxTakeoffWeightKg", "Poids maximum au décollage")
    };
}

function ensureAircraftDirectory(root) {
    for (const relative of ["nav", "nav/aircraft"]) {
        const target = checkedPath(root, relative, true);
        if (!fs.existsSync(target)) fs.mkdirSync(target);
        if (!fs.lstatSync(target).isDirectory()) fail(403, "Répertoire d'avions invalide");
    }
    return checkedPath(root, "nav/aircraft");
}

function aircraftPath(root, filename, allowMissing = false) {
    ensureAircraftDirectory(root);
    return checkedPath(root, `nav/aircraft/${safeFilename(filename)}`, allowMissing);
}

function readAircraft(root, filename) {
    const target = aircraftPath(root, filename);
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > MAX_BODY) fail(422, "Fichier d'avion invalide");
    let data;
    try { data = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { fail(422, "JSON d'avion invalide"); }
    return validateAircraft(data);
}

function listAircraft(root) {
    const aircraft = [], warnings = [];
    for (const filename of fs.readdirSync(ensureAircraftDirectory(root))) {
        if (!/\.json$/i.test(filename)) continue;
        try {
            const profile = readAircraft(root, filename);
            aircraft.push({ filename, name: profile.name, registration: profile.registration });
        } catch { warnings.push(`Fichier ignoré (invalide ou inaccessible) : ${filename}`); }
    }
    aircraft.sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return { aircraft, warnings };
}

function saveAircraft(root, data, filename) {
    const profile = validateAircraft(data);
    const directory = ensureAircraftDirectory(root);
    if (filename !== undefined) readAircraft(root, filename); // Updates require an existing valid profile.
    else {
        const stem = slug(profile.registration || profile.name);
        const occupied = new Set(fs.readdirSync(directory).map(name => name.toLowerCase()));
        filename = `${stem}.json`;
        if (occupied.has(filename.toLowerCase())) filename = `${stem}-${randomUUID().slice(0, 8)}.json`;
        if (occupied.has(filename.toLowerCase())) fail(409, "Collision de fichier d'avion; réessayez");
    }
    const target = aircraftPath(root, filename, true);
    const temporary = path.join(directory, `.aircraft-${randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(temporary, "wx", 0o600);
        fs.writeFileSync(fd, `${JSON.stringify(profile, null, 2)}\n`, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temporary, target);
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { filename, name: profile.name, registration: profile.registration };
}

function ensurePdfFilterProfileDirectory(root) {
    for (const relative of ["nav", "nav/pdf-filter-profiles"]) {
        const target = checkedPath(root, relative, true);
        if (!fs.existsSync(target)) fs.mkdirSync(target);
        if (!fs.lstatSync(target).isDirectory()) fail(403, "Répertoire de filtres PDF invalide");
    }
    return checkedPath(root, "nav/pdf-filter-profiles");
}

function pdfFilterProfilePath(root, filename, allowMissing = false) {
    ensurePdfFilterProfileDirectory(root);
    return checkedPath(root, `nav/pdf-filter-profiles/${safeFilename(filename)}`, allowMissing);
}

function readPdfFilterProfile(root, filename) {
    const target = pdfFilterProfilePath(root, filename);
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > MAX_BODY) fail(422, "Fichier de filtre PDF invalide ou trop volumineux");
    let data;
    try { data = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { fail(422, "JSON de filtre PDF invalide"); }
    return validatePdfFilterProfile(data);
}

function listPdfFilterProfiles(root) {
    const profiles = [], warnings = [];
    for (const entry of fs.readdirSync(ensurePdfFilterProfileDirectory(root), { withFileTypes: true })) {
        if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
        try {
            const profile = readPdfFilterProfile(root, entry.name);
            profiles.push({ filename: entry.name, name: profile.name });
        } catch { warnings.push(`Fichier ignoré (invalide ou inaccessible) : ${entry.name}`); }
    }
    profiles.sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return { profiles, warnings };
}

function writePdfFilterProfile(directory, target, profile) {
    const temporary = path.join(directory, `.pdf-filter-${randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(temporary, "wx", 0o600);
        fs.writeFileSync(fd, `${JSON.stringify(profile, null, 2)}\n`, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temporary, target);
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
}

function savePdfFilterProfile(root, data, filename) {
    const profile = validatePdfFilterProfile(data);
    const directory = ensurePdfFilterProfileDirectory(root);
    if (filename !== undefined) {
        const existing = readPdfFilterProfile(root, filename);
        if (existing.name !== profile.name) fail(422, "Le nom d'un filtre existant ne peut pas être modifié");
    } else {
        const existing = listPdfFilterProfiles(root).profiles.find(item => item.name === profile.name);
        if (existing) fail(409, "Ce filtre PDF existe déjà. Utilisez Mettre à jour.");
        const occupied = new Set(fs.readdirSync(directory).map(name => name.toLowerCase()));
        filename = `${slug(profile.name)}.json`;
        if (occupied.has(filename.toLowerCase())) {
            const hash = createHash("sha256").update(profile.name).digest("hex").slice(0, 12);
            filename = `${slug(profile.name)}-${hash}.json`;
        }
        if (occupied.has(filename.toLowerCase())) fail(409, "Collision de fichier de filtre PDF; choisissez un autre nom");
    }
    writePdfFilterProfile(directory, pdfFilterProfilePath(root, filename, true), profile);
    return { filename, name: profile.name };
}

function slug(name) {
    let result = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    if (!result) result = "Route";
    if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(result)) result = `Route-${result}`;
    return result;
}

// No symlinks/junctions in any served/stored path; no directory or hard-link files.
function checkedPath(root, relative, allowMissing = false) {
    const parts = relative.split("/");
    let current = root;
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || part === "." || part === ".." || /[\\:\0]/.test(part)) fail(400, "Chemin interdit");
        current = path.join(current, part);
        let stat;
        try { stat = fs.lstatSync(current); }
        catch (error) {
            if (allowMissing && i === parts.length - 1 && error.code === "ENOENT") return current;
            throw error;
        }
        if (stat.isSymbolicLink()) fail(403, "Lien de système de fichiers interdit");
        if (i < parts.length - 1 && !stat.isDirectory()) fail(403, "Répertoire invalide");
        if (i === parts.length - 1 && stat.isFile() && stat.nlink !== 1) fail(403, "Lien de fichier interdit");
    }
    return current;
}

function listRouteMaps(root) {
    return [...STATIC_FILES.entries()].filter(([url, asset]) => url.startsWith("/maps/") && url.toLowerCase().endsWith(".pdf"))
        .flatMap(([url, asset]) => {
            try {
                const target = checkedPath(root, asset[0]);
                const stat = fs.statSync(target);
                if (!stat.isFile()) return [];
                const calibrationUrl = url.replace(/\.pdf$/i, ".calibration.json");
                const calibrationAsset = STATIC_FILES.get(calibrationUrl);
                let page = 1, calibrated = false;
                if (calibrationAsset) {
                    try {
                        const calibrationPath = checkedPath(root, calibrationAsset[0]);
                        const parsed = parseCalibration(JSON.parse(fs.readFileSync(calibrationPath, "utf8")));
                        page = parsed.document.page;
                        calibrated = Boolean(parsed.transform);
                    } catch { /* Display remains available when its calibration is missing or invalid. */ }
                }
                return [{ id: url, name: path.basename(asset[0], path.extname(asset[0])), url,
                    page, bytes: stat.size, calibrated }];
            } catch { return []; }
        });
}

function ensureRouteDirectory(root) {
    for (const relative of ["nav", "nav/saved-routes"]) {
        const target = checkedPath(root, relative, true);
        if (!fs.existsSync(target)) fs.mkdirSync(target);
        if (!fs.lstatSync(target).isDirectory()) fail(403, "Répertoire de routes invalide");
    }
    return checkedPath(root, "nav/saved-routes");
}

function routePath(root, filename, allowMissing = false) {
    ensureRouteDirectory(root);
    return checkedPath(root, `nav/saved-routes/${safeFilename(filename)}`, allowMissing);
}

function readRoute(root, filename) {
    const target = routePath(root, filename);
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > MAX_BODY) fail(422, "Fichier de route invalide ou trop volumineux");
    let data;
    try { data = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { fail(422, "JSON de route invalide"); }
    return validateRoute(data);
}

function listRoutes(root) {
    const routes = [], warnings = [];
    for (const entry of fs.readdirSync(ensureRouteDirectory(root), { withFileTypes: true })) {
        if (!/\.json$/i.test(entry.name)) continue;
        try {
            const route = readRoute(root, entry.name);
            routes.push({ filename: entry.name, name: route.name });
        } catch {
            warnings.push(`Fichier ignoré (invalide ou inaccessible) : ${entry.name}`);
        }
    }
    routes.sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return { routes, warnings };
}

function saveRoute(root, body) {
    if (!object(body) || (body.overwrite !== undefined && typeof body.overwrite !== "boolean")) {
        fail(422, "Requête de sauvegarde invalide");
    }
    const route = validateRoute(body.route);
    const matching = listRoutes(root).routes.filter(item => item.name === route.name);
    if (matching.length > 1) fail(409, "Plusieurs fichiers portent ce nom de route; corrigez les doublons");
    let filename = matching[0]?.filename;
    if (filename && !body.overwrite) fail(409, "Cette route existe déjà. La remplacer ?");
    if (!filename) {
        const occupied = new Set(fs.readdirSync(ensureRouteDirectory(root)).map(name => name.toLowerCase()));
        filename = `${slug(route.name)}.json`;
        if (occupied.has(filename.toLowerCase())) {
            const hash = createHash("sha256").update(route.name).digest("hex").slice(0, 12);
            filename = `${slug(route.name)}-${hash}.json`;
        }
        if (occupied.has(filename.toLowerCase())) fail(409, "Collision de nom de fichier; choisissez un autre nom de route");
    }
    const target = routePath(root, filename, true);
    const temporary = path.join(ensureRouteDirectory(root), `.save-${randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(temporary, "wx", 0o600);
        fs.writeFileSync(fd, `${JSON.stringify(route, null, 2)}\n`, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temporary, target);
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { filename, name: route.name };
}

async function readBody(req) {
    if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
        fail(415, "Content-Type application/json requis");
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) fail(413, "Requête trop volumineuse (maximum 1 Mio)");
        chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { fail(400, "JSON invalide"); }
}

function validatedCalibration(data) {
    try { return parseCalibration(data, { strict: true }).document; }
    catch (error) { fail(422, error.message); }
}

function readCalibration(root) {
    const target = checkedPath(root, "maps/marseille-2026.calibration.json");
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > MAX_BODY) fail(422, "Fichier de calibration invalide");
    let data;
    try { data = JSON.parse(fs.readFileSync(target, "utf8")); }
    catch { fail(422, "JSON de calibration invalide"); }
    return validatedCalibration(data);
}

function saveCalibration(root, data) {
    const document = validatedCalibration(data);
    // Fixed target only. Never accept a filename/path from the request.
    const target = checkedPath(root, "maps/marseille-2026.calibration.json", true);
    if (fs.existsSync(target) && !fs.statSync(target).isFile()) fail(403, "Fichier de calibration requis");
    const temporary = path.join(path.dirname(target), `.calibration-${randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(temporary, "wx", 0o600);
        fs.writeFileSync(fd, `${JSON.stringify(document, null, 2)}\n`, "utf8");
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temporary, target);
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { saved: "maps/marseille-2026.calibration.json" };
}

// Startup map preview: a disposable 100% JPEG of the PDF chart, shown while the vector tiles render.
// It is keyed by the startup PDF background and invalidated when the chart PDF changes.
const MAP_PREVIEW_PDF = "maps/marseille-2026.pdf";
const MAP_PREVIEW_PAGE = 3;
const MAP_PREVIEW_SCALE = 1;
const MAX_MAP_PREVIEW_BYTES = 8 * 1024 * 1024;
const MAP_PREVIEW_FILTER_HEADER = "x-map-preview-filter";

function mapPreviewBackground(value) {
    if (typeof value !== "string" || !/^(pdf|pdf-profile:[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.json)$/.test(value)) {
        fail(400, "Fond d'aperçu invalide");
    }
    return value;
}

function mapPreviewFilterKey(value) {
    if (typeof value !== "string" || !/^[A-Za-z0-9|:]{1,512}$/.test(value)) fail(400, "Signature de filtre invalide");
    return value;
}

function isJpeg(buffer) {
    return buffer.length > 4 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF &&
        buffer[buffer.length - 2] === 0xFF && buffer[buffer.length - 1] === 0xD9;
}

function ensureMapPreviewDirectory(root) {
    for (const relative of ["runtime", "runtime/map-preview"]) {
        const target = checkedPath(root, relative, true);
        if (!fs.existsSync(target)) fs.mkdirSync(target);
        if (!fs.lstatSync(target).isDirectory()) fail(403, "Répertoire d'aperçu invalide");
    }
}

function mapPreviewPaths(root, background, allowMissing = false) {
    ensureMapPreviewDirectory(root);
    const stem = createHash("sha256").update(background).digest("hex").slice(0, 24);
    return { image: checkedPath(root, `runtime/map-preview/${stem}.jpg`, allowMissing),
        meta: checkedPath(root, `runtime/map-preview/${stem}.json`, allowMissing) };
}

function mapPdfStamp(root) {
    const stat = fs.statSync(checkedPath(root, MAP_PREVIEW_PDF));
    return { size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs) };
}

function writeFileAtomically(target, data) {
    const temporary = path.join(path.dirname(target), `.preview-${randomUUID()}.tmp`);
    let fd;
    try {
        fd = fs.openSync(temporary, "wx", 0o600);
        fs.writeFileSync(fd, data);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(temporary, target);
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
}

function readMapPreview(root, background) {
    const paths = mapPreviewPaths(root, background, true);
    // Absent or stale previews are a normal cold start: null (HTTP 204), not an error.
    if (!fs.existsSync(paths.meta) || !fs.existsSync(paths.image)) return null;
    let meta;
    try { meta = JSON.parse(fs.readFileSync(paths.meta, "utf8")); }
    catch { return null; }
    const pdf = mapPdfStamp(root);
    const image = fs.readFileSync(paths.image);
    // Stale when the chart PDF changed, or when a concurrent save left an image/meta mismatch.
    if (meta?.background !== background || meta?.page !== MAP_PREVIEW_PAGE || meta?.scale !== MAP_PREVIEW_SCALE ||
        meta?.pdf?.size !== pdf.size || meta?.pdf?.mtimeMs !== pdf.mtimeMs ||
        meta?.bytes !== image.length || meta?.sha256 !== createHash("sha256").update(image).digest("hex") ||
        !isJpeg(image) || typeof meta?.filterKey !== "string") return null;
    return { image, filterKey: meta.filterKey };
}

async function readJpegBody(req) {
    if (req.headers["content-type"]?.split(";")[0].trim() !== "image/jpeg") fail(415, "Content-Type image/jpeg requis");
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_MAP_PREVIEW_BYTES) fail(413, "Aperçu trop volumineux (maximum 8 Mio)");
        chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    if (!isJpeg(buffer)) fail(422, "JPEG invalide");
    return buffer;
}

function saveMapPreview(root, background, filterKey, image) {
    const paths = mapPreviewPaths(root, background, true);
    for (const target of [paths.image, paths.meta]) {
        if (fs.existsSync(target) && !fs.statSync(target).isFile()) fail(403, "Fichier d'aperçu requis");
    }
    writeFileAtomically(paths.image, image);
    // Metadata last: it identifies the exact image bytes, so readers never pair it with another image.
    writeFileAtomically(paths.meta, `${JSON.stringify({ background, page: MAP_PREVIEW_PAGE, scale: MAP_PREVIEW_SCALE, filterKey, pdf: mapPdfStamp(root),
        bytes: image.length, sha256: createHash("sha256").update(image).digest("hex"),
        createdAt: new Date().toISOString() }, null, 2)}\n`);
    return { saved: true, bytes: image.length };
}

function json(res, status, data) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
}

const SHUTDOWN_HARD_TIMEOUT_MS = 5000;

function createServer({ root = __dirname, meteoFranceAuthenticator, aromeFetchImpl, aromeRunner, ignFetchImpl, ignCachePath,
    onShutdown = () => {}, shutdownTimeoutMs = SHUTDOWN_HARD_TIMEOUT_MS } = {}) {
    root = fs.realpathSync(root);
    const meteoAuth = meteoFranceAuthenticator || createMeteoFranceAuthenticator({ root });
    const arome = createAromeProvider({ root, ...(aromeFetchImpl ? { fetchImpl: aromeFetchImpl } : {}), ...(aromeRunner ? { runner: aromeRunner } : {}) });
    const safeKeyStatus = value => ({
        present: value?.present === true,
        valid: value?.valid === true,
        status: ["missing", "invalid", "expired", "valid"].includes(value?.status) ? value.status : "invalid",
        expiresAt: typeof value?.expiresAt === "string" ? value.expiresAt : null,
        remainingDays: Number.isInteger(value?.remainingDays) && value.remainingDays >= 0 ? value.remainingDays : null
    });
    const safeKeySaveError = error => {
        const code = ["API_KEY_EMPTY", "API_KEY_EXPIRED", "API_KEY_INVALID", "API_KEY_STORAGE_FAILED"].includes(error?.code)
            ? error.code : "API_KEY_STORAGE_FAILED";
        const message = {
            API_KEY_EMPTY: "Collez une clé API Météo-France avant de l’enregistrer.",
            API_KEY_EXPIRED: "Clé API expirée.",
            API_KEY_INVALID: "Clé API invalide.",
            API_KEY_STORAGE_FAILED: "Impossible d’enregistrer la clé API. La clé précédente est conservée."
        }[code];
        const status = code === "API_KEY_EMPTY" ? 400 : code === "API_KEY_STORAGE_FAILED" ? 500 : 422;
        return { status, body: { error: { code, message } } };
    };
    ensureRouteDirectory(root);
    ensureAircraftDirectory(root);
    ensurePdfFilterProfileDirectory(root);
    let ignCache;
    const getIgnCache = () => ignCache ??= createIgnTileCache({ root, ...(ignCachePath ? { cachePath: ignCachePath } : {}), ...(ignFetchImpl ? { fetchImpl: ignFetchImpl } : {}),
        limitBytes: Number(process.env.MYNAV_IGN_CACHE_LIMIT_BYTES) || undefined });
    let ignOffline;
    const getIgnOffline = () => ignOffline ??= createOfflinePreparation({ cache: getIgnCache() });
    const poiApi = registerPoiApi({ root });
    // Long-running jobs that a shutdown would interrupt (short French labels for the UI).
    const activeShutdownJobs = () => {
        const labels = [];
        if (ignOffline?.status()?.state === "running") labels.push("Téléchargement satellite IGN hors connexion");
        for (const job of arome.activeUpdateJobs?.() || [])
            labels.push(job.fileName ? `Mise à jour GRIB AROME (${job.fileName})` : "Mise à jour GRIB AROME");
        return labels;
    };
    let shuttingDown = false;
    function beginShutdown() {
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(hardTimer);
            console.log("LoloNavLog arrêté depuis l'application.");
            onShutdown();
        };
        // Hard fallback: stop even if a resource hangs while closing.
        const hardTimer = setTimeout(finish, shutdownTimeoutMs);
        hardTimer.unref?.();
        const closed = new Promise(resolve => server.close(() => resolve()));
        server.closeAllConnections?.();
        ignOffline?.cancel();
        arome.close?.();
        ignCache?.close();
        Promise.allSettled([closed, Promise.resolve().then(() => meteoAuth.close?.())]).then(finish);
    }
    const server = http.createServer(async (req, res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        try {
            // Local-only host/origin checks also prevent cross-site requests and DNS rebinding.
            const port = req.socket.localPort;
            const allowedHosts = [`localhost:${port}`, `127.0.0.1:${port}`];
            if (!allowedHosts.includes(req.headers.host)) fail(403, "Hôte interdit");
            if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) fail(403, "Origine interdite");
            if (req.headers["sec-fetch-site"] === "cross-site") fail(403, "Requête externe interdite");
            let pathname;
            try { pathname = decodeURIComponent(req.url.split("?")[0]); }
            catch { fail(400, "URL invalide"); }
            if (/[\\\0]/.test(pathname) || pathname.split("/").some(p => p === "." || p === "..")) {
                fail(400, "Chemin interdit");
            }
            if (pathname === "/api/shutdown") {
                if (req.method !== "POST") fail(405, "Méthode non autorisée");
                const body = await readBody(req);
                if (!object(body) || Object.keys(body).some(key => key !== "force") || (Object.hasOwn(body, "force") && typeof body.force !== "boolean"))
                    fail(422, "Requête d'arrêt invalide");
                if (shuttingDown) return json(res, 202, { shuttingDown: true });
                const activeJobs = activeShutdownJobs();
                if (activeJobs.length && body.force !== true)
                    return json(res, 409, { error: "Des traitements longs sont en cours.", activeJobs });
                shuttingDown = true;
                res.on("finish", beginShutdown);
                return json(res, 202, { shuttingDown: true });
            }
            if (await poiApi.handle(req, res)) return;
            if (pathname === "/api/ign/status") {
                if (req.method !== "GET") fail(405, "Méthode non autorisée");
                return json(res, 200, { source: IGN_SOURCE, ...getIgnCache().usage() });
            }
            if (pathname === "/api/ign/refresh") {
                if (req.method !== "POST") fail(405, "Méthode non autorisée");
                const body = await readBody(req);
                if (!object(body) || Object.keys(body).some(key => key !== "tiles") || !Array.isArray(body.tiles))
                    fail(422, "Liste de tuiles visible invalide");
                try { return json(res, 200, await getIgnCache().refreshVisible(body.tiles)); }
                catch (error) { return json(res, error.code === "INVALID_TILES" ? 422 : 503, { error: { code: error.code || "IGN_REFRESH_FAILED", message: error.message } }); }
            }
            if (pathname === "/api/ign/offline/estimate" || pathname === "/api/ign/offline/coverage" || pathname === "/api/ign/offline/start") {
                if (req.method !== "POST") fail(405, "Méthode non autorisée");
                const body = await readBody(req);
                if (!object(body) || Object.keys(body).some(key => !["route","corridorKm","zooms"].includes(key))) fail(422, "Préparation satellite invalide");
                try {
                    const operation=getIgnOffline();
                    if(pathname.endsWith("/estimate"))return json(res,200,await operation.estimate(body));
                    if(pathname.endsWith("/coverage"))return json(res,200,await operation.coverage(body));
                    return json(res,202,operation.start(body));
                } catch(error) {
                    const status=["INVALID_ROUTE","INVALID_WIDTH","INVALID_ZOOMS","ROUTE_TOO_WIDE","TOO_MANY_TILES"].includes(error.code)?422:error.code==="JOB_ACTIVE"?409:503;
                    return json(res,status,{error:{code:error.code||"OFFLINE_PREPARATION_FAILED",message:error.message}});
                }
            }
            if(pathname==="/api/ign/offline/status") {
                if(req.method!=="GET")fail(405,"Méthode non autorisée");
                return json(res,200,getIgnOffline().status()||{state:"idle"});
            }
            if(pathname.match(/^\/api\/ign\/offline\/(pause|resume|cancel)$/)) {
                if(req.method!=="POST")fail(405,"Méthode non autorisée");
                const action=pathname.split("/").at(-1),operation=getIgnOffline();
                return json(res,200,operation[action]()||{state:"idle"});
            }
            const ignTileMatch = pathname.match(/^\/api\/ign\/tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/);
            if (ignTileMatch) {
                if (req.method !== "GET" && req.method !== "HEAD") fail(405, "Méthode non autorisée");
                const tile = { z: Number(ignTileMatch[1]), x: Number(ignTileMatch[2]), y: Number(ignTileMatch[3]) };
                if (!validateIgnTile(tile.z, tile.x, tile.y)) fail(422, "Coordonnées de tuile WMTS invalides");
                try {
                    const result = await getIgnCache().retrieve(tile);
                    res.writeHead(200, { "Content-Type": IGN_SOURCE.format, "Content-Length": result.data.length,
                        "Cache-Control": "no-store", "X-IGN-Cache": result.cached ? "hit" : "stored" });
                    return req.method === "HEAD" ? res.end() : res.end(result.data);
                } catch (error) {
                    const statusCode = error.code === "CACHE_LIMIT" ? 507 : error.code === "INVALID_TILE" ? 422 : 503;
                    res.setHeader("X-IGN-Cache", error.code === "CACHE_LIMIT" ? "limit" : "miss");
                    return json(res, statusCode, { error: { code: error.code || "IGN_TILE_UNAVAILABLE", message: error.message } });
                }
            }
            if (pathname.startsWith("/api/arome/")) {
                try {
                    if (pathname === "/api/arome/api-key" && req.method === "GET")
                        return json(res, 200, safeKeyStatus(await meteoAuth.getApiKeyStatus()));
                    if (pathname === "/api/arome/api-key" && req.method === "POST") {
                        const body = await readBody(req);
                        if (!object(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, "apiKey") || typeof body.apiKey !== "string")
                            fail(422, "Requête d’enregistrement de clé API invalide");
                        try {
                            return json(res, 200, safeKeyStatus(await meteoAuth.saveApiKey(body.apiKey)));
                        } catch (error) {
                            const safe = safeKeySaveError(error);
                            return json(res, safe.status, safe.body);
                        }
                    }
                    if (pathname === "/api/arome/api-key/portal" && req.method === "POST") {
                        try {
                            const result = await meteoAuth.openManualApiKeyPortal();
                            if (!["login", "configuration"].includes(result?.destination))
                                throw Object.assign(new Error("Unexpected portal destination"), { code: "PORTAL_STATE_UNKNOWN" });
                            return json(res, 200, { destination: result.destination });
                        } catch (error) {
                            const code = ["CHROMIUM_MISSING", "CHROMIUM_UNAVAILABLE", "PORTAL_UNAVAILABLE", "PORTAL_STATE_UNKNOWN",
                                "LOGIN_PAGE_TIMEOUT", "LOGIN_FORM_TIMEOUT", "CONFIG_PAGE_TIMEOUT"].includes(error?.code) ? error.code : "PORTAL_UNAVAILABLE";
                            const message = {
                                CHROMIUM_MISSING: "Le Chromium privé Météo-France est introuvable.",
                                CHROMIUM_UNAVAILABLE: "Impossible d’ouvrir la fenêtre Chromium Météo-France.",
                                PORTAL_UNAVAILABLE: "Le portail Météo-France est inaccessible.",
                                PORTAL_STATE_UNKNOWN: "L’état du portail Météo-France n’a pas pu être déterminé.",
                                LOGIN_PAGE_TIMEOUT: "La page de connexion Météo-France n’a pas été atteinte.",
                                LOGIN_FORM_TIMEOUT: "Le formulaire de connexion Météo-France n’est pas visible.",
                                CONFIG_PAGE_TIMEOUT: "La configuration de clé API Météo-France n’est pas prête."
                            }[code];
                            return json(res, 503, { error: { code, message } });
                        }
                    }
                    if (pathname === "/api/arome/catalog" && req.method === "GET") return json(res, 200, await arome.discover(new URL(req.url, "http://localhost").searchParams.get("refresh") === "1"));
                    if (pathname === "/api/arome/cleanup" && req.method === "POST") return json(res, 200, await arome.cleanup());
                    if (pathname === "/api/arome/download-options" && req.method === "GET") {
                        const options = await arome.discoverRemote(new URL(req.url, "http://localhost").searchParams.get("refresh") === "1");
                        return json(res, 200, { runTime: options.runTime, groups: options.groups.map(({ name, hours, bytes, status }) => ({ name, hours, bytes, status })) });
                    }
                    if (pathname === "/api/arome/wind" && req.method === "POST") return json(res, 202, arome.start(await readBody(req)));
                    if (pathname === "/api/arome/update" && req.method === "POST") return json(res, 202, arome.update(await readBody(req)));
                    if (/^\/api\/arome\/jobs\/[a-f0-9-]+$/.test(pathname) && req.method === "GET")
                        return json(res, 200, arome.job(pathname.split("/").at(-1)));
                    return json(res, 404, { error: { code: "NOT_FOUND", message: "API AROME introuvable ou méthode non autorisée." } });
                } catch (error) { return json(res, error.status || 502, { error: aromeError(error) }); }
            }
            if (pathname === "/api/notam/sofia") {
                if (req.method !== "POST") fail(405, "Méthode non autorisée");
                return json(res, 200, await fetchSofiaRouteNotams(await readBody(req)));
            }
            if (pathname === "/api/sia/status") {
                if (req.method !== "GET") fail(405, "MÃ©thode non autorisÃ©e");
                return json(res, 200, discoverSiaSources(root));
            }
            if (pathname === "/api/weather") {
                if (req.method !== "GET") fail(405, "Méthode non autorisée");
                const ids = [...new Set((new URL(req.url, "http://localhost").searchParams.get("ids") || "")
                    .split(",").map(id => id.trim().toUpperCase()).filter(id => /^[A-Z]{4}$/.test(id)))];
                if (!ids.length || ids.length > 30) fail(422, "Liste de stations invalide");
                const query = encodeURIComponent(ids.join(","));
                const fetchProduct = async kind => {
                    const endpoint = `https://aviationweather.gov/api/data/${kind}?ids=${query}&format=json`;
                    const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000), headers: { "User-Agent": "MyNavAI/1.0 contact local application" } });
                    if (response.status === 204) return [];
                    if (!response.ok) throw new Error(`Source météo ${kind}: HTTP ${response.status}`);
                    const data = await response.json();
                    if (!Array.isArray(data)) throw new Error(`Réponse météo ${kind} invalide`);
                    return data;
                };
                try {
                    const [metars, tafs] = await Promise.all([fetchProduct("metar"), fetchProduct("taf")]);
                    return json(res, 200, { fetchedAt: new Date().toISOString(), stations: ids.map(id => ({ id,
                        metar: metars.filter(row => row.icaoId === id), taf: tafs.filter(row => row.icaoId === id) })) });
                } catch (error) { fail(502, `Source météo indisponible: ${error.message}`); }
            }
            if (pathname === "/api/sia/source") {
                if (req.method !== "GET") fail(405, "MÃ©thode non autorisÃ©e");
                const dataset = new URL(req.url, "http://localhost").searchParams.get("dataset");
                return streamSiaSource(root, dataset, res);
            }
            if (pathname === "/api/aircraft") {
                if (req.method === "GET") return json(res, 200, listAircraft(root));
                if (req.method === "POST") return json(res, 200, saveAircraft(root, await readBody(req)));
                fail(405, "Méthode non autorisée");
            }
            if (pathname.startsWith("/api/aircraft/")) {
                const filename = safeFilename(pathname.slice("/api/aircraft/".length));
                if (req.method === "GET") return json(res, 200, readAircraft(root, filename));
                if (req.method === "PUT") return json(res, 200, saveAircraft(root, await readBody(req), filename));
                if (req.method === "DELETE") {
                    const target = aircraftPath(root, filename);
                    if (!fs.statSync(target).isFile()) fail(403, "Fichier d'avion requis");
                    fs.unlinkSync(target);
                    return json(res, 200, { deleted: filename });
                }
                fail(405, "Méthode non autorisée");
            }
            if (pathname === "/api/pdf-filter-profiles") {
                if (req.method === "GET") return json(res, 200, listPdfFilterProfiles(root));
                if (req.method === "POST") {
                    const body = await readBody(req);
                    if (!object(body)) fail(422, "Requête de sauvegarde invalide");
                    return json(res, 200, savePdfFilterProfile(root, body.profile));
                }
                fail(405, "Méthode non autorisée");
            }
            if (pathname.startsWith("/api/pdf-filter-profiles/")) {
                const filename = safeFilename(pathname.slice("/api/pdf-filter-profiles/".length));
                if (req.method === "GET") return json(res, 200, readPdfFilterProfile(root, filename));
                if (req.method === "PUT") {
                    const body = await readBody(req);
                    if (!object(body)) fail(422, "Requête de sauvegarde invalide");
                    return json(res, 200, savePdfFilterProfile(root, body.profile, filename));
                }
                if (req.method === "DELETE") {
                    const target = pdfFilterProfilePath(root, filename);
                    if (!fs.statSync(target).isFile()) fail(403, "Fichier de filtre PDF requis");
                    fs.unlinkSync(target);
                    return json(res, 200, { deleted: filename });
                }
                fail(405, "Méthode non autorisée");
            }
            if (pathname === "/api/calibration") {
                if (req.method === "GET") return json(res, 200, readCalibration(root));
                if (req.method === "PUT") return json(res, 200, saveCalibration(root, await readBody(req)));
                fail(405, "Méthode non autorisée");
            }
            if (pathname === "/api/map-preview") {
                const background = mapPreviewBackground(new URL(req.url, "http://localhost").searchParams.get("background"));
                if (req.method === "GET") {
                    const preview = readMapPreview(root, background);
                    if (!preview) { res.writeHead(204, { "Cache-Control": "no-store" }); return res.end(); }
                    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": preview.image.length,
                        "Cache-Control": "no-store", "X-Map-Preview-Filter": preview.filterKey });
                    return res.end(preview.image);
                }
                if (req.method === "PUT") {
                    const filterKey = mapPreviewFilterKey(req.headers[MAP_PREVIEW_FILTER_HEADER]);
                    return json(res, 200, saveMapPreview(root, background, filterKey, await readJpegBody(req)));
                }
                fail(405, "Méthode non autorisée");
            }
            if (pathname === "/api/maps") {
                if (req.method !== "GET") fail(405, "Méthode non autorisée");
                return json(res, 200, { maps: listRouteMaps(root) });
            }
            if (pathname === "/api/routes") {
                if (req.method === "GET") return json(res, 200, listRoutes(root));
                if (req.method === "POST") {
                    const body = await readBody(req);
                    // Synchronous filesystem transaction: concurrent requests cannot interleave saves.
                    return json(res, 200, saveRoute(root, body));
                }
                fail(405, "Méthode non autorisée");
            }
            if (pathname.startsWith("/api/routes/")) {
                const filename = safeFilename(pathname.slice("/api/routes/".length));
                if (req.method === "GET") return json(res, 200, readRoute(root, filename));
                if (req.method === "DELETE") {
                    const target = routePath(root, filename);
                    if (!fs.statSync(target).isFile()) fail(403, "Fichier de route requis");
                    fs.unlinkSync(target);
                    return json(res, 200, { deleted: filename });
                }
                fail(405, "Méthode non autorisée");
            }
            const asset = STATIC_FILES.get(pathname);
            if (!asset) fail(404, "Ressource introuvable");
            if (req.method !== "GET" && req.method !== "HEAD") fail(405, "Méthode non autorisée");
            const target = checkedPath(root, asset[0]);
            const stat = fs.statSync(target);
            if (!stat.isFile()) fail(404, "Ressource introuvable");
            res.writeHead(200, { "Content-Type": asset[1], "Content-Length": stat.size, "Cache-Control": "no-cache" });
            if (req.method === "HEAD") return res.end();
            const stream = fs.createReadStream(target);
            stream.on("error", () => res.destroy());
            res.on("close", () => stream.destroy());
            stream.pipe(res);
        } catch (error) {
            const status = error.status || (error.code === "ENOENT" ? 404 : 500);
            if (status === 500) console.error(`Internal server error during ${req.method} ${req.url}`, error);
            const message = status === 500 ? "Erreur du serveur local" :
                error.code === "ENOENT" ? "Ressource introuvable" : error.message;
            if (!res.headersSent) json(res, status, { error: message });
            else res.destroy();
        }
    });
    server.on("close", () => ignCache?.close());
    return server;
}

if (require.main === module) {
    const server = createServer({ onShutdown: () => process.exit(0) });
    server.on("error", error => {
        console.error(error.code === "EADDRINUSE" ? `Le port ${Number(process.env.MYNAV_PORT) || 3000} est déjà utilisé. Arrêtez l'ancien serveur.` : error.message);
        process.exitCode = 1;
    });
    const port = Number(process.env.MYNAV_PORT) || 3000;
    server.listen(port, "127.0.0.1", () => console.log(`LoloNavLog : http://localhost:${port} — Ctrl+C pour arrêter`));
}

module.exports = { createServer, validateRoute, validateAircraft, validatePdfFilterProfile };
