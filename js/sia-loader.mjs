import { deriveAixmBoundary } from "./sia-geometry.mjs";
import { buildRasAssociations, buildCtrAssociations } from "./sia-ras.mjs";

function decodeEntities(value) {
    return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
        if (entity[0] === "#") {
            const hex = entity[1]?.toLowerCase() === "x";
            const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
        }
        return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[entity] ?? match;
    });
}

async function* xmlTokens(chunks) {
    let pending = "";
    for await (const chunk of chunks) {
        pending += chunk;
        let cursor = 0;
        while (cursor < pending.length) {
            const open = pending.indexOf("<", cursor);
            if (open < 0) break;
            if (open > cursor) {
                yield { type: "text", value: decodeEntities(pending.slice(cursor, open)) };
                cursor = open;
            }
            if (pending.startsWith("<!--", open)) {
                const end = pending.indexOf("-->", open + 4);
                if (end < 0) break;
                cursor = end + 3; continue;
            }
            if (pending.startsWith("<![CDATA[", open)) {
                const end = pending.indexOf("]]>", open + 9);
                if (end < 0) break;
                yield { type: "text", value: pending.slice(open + 9, end) };
                cursor = end + 3; continue;
            }
            if (/^<!DOCTYPE\b/i.test(pending.slice(open, open + 10)))
                throw new Error("DTD declarations are prohibited in SIA sources");
            if (pending.startsWith("<?", open)) {
                const end = pending.indexOf("?>", open + 2);
                if (end < 0) break;
                cursor = end + 2; continue;
            }
            let quote = ""; let end = -1;
            for (let i = open + 1; i < pending.length; i++) {
                const ch = pending[i];
                if (quote) { if (ch === quote) quote = ""; }
                else if (ch === '"' || ch === "'") quote = ch;
                else if (ch === ">") { end = i; break; }
            }
            if (end < 0) break;
            const raw = pending.slice(open + 1, end);
            if (raw[0] === "/") yield { type: "end", name: raw.slice(1).trim() };
            else {
                const selfClosing = /\/\s*$/.test(raw);
                const content = raw.replace(/\/\s*$/, "").trim();
                const name = content.match(/^([^\s/>]+)/)?.[1];
                if (!name) throw new Error("Malformed XML element");
                const attributes = {};
                const attrText = content.slice(name.length);
                const attrPattern = /\s*([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/gy;
                let pos = 0; let match;
                while (pos < attrText.length) {
                    if (/^\s*$/.test(attrText.slice(pos))) break;
                    attrPattern.lastIndex = pos;
                    match = attrPattern.exec(attrText);
                    if (!match) throw new Error(`Malformed attributes on ${name}`);
                    attributes[match[1]] = decodeEntities(match[3] ?? match[4]);
                    pos = attrPattern.lastIndex;
                }
                yield { type: "start", name, attributes, selfClosing };
                if (selfClosing) yield { type: "end", name };
            }
            cursor = end + 1;
        }
        pending = pending.slice(cursor);
        if (pending.length > 2_000_000) throw new Error("Oversized XML text node");
    }
    if (pending.trim()) throw new Error("Truncated XML document");
}

function tag(node, name) { return node?.children?.find(child => child.name === name); }
function tags(node, name) { return node?.children?.filter(child => child.name === name) ?? []; }
function value(node, name) { return tag(node, name)?.text.trim() ?? ""; }
function attr(node, key) { return node?.attributes?.[key] ?? ""; }
function desc(node, name) {
    if (!node) return [];
    const result = [];
    for (const child of node.children ?? []) {
        if (child.name === name) result.push(child);
        result.push(...desc(child, name));
    }
    return result;
}
function uidMid(node, uidName) { return attr(desc(node, uidName)[0], "mid"); }
function refPk(node, name) { return attr(tag(node, name), "pk"); }
function attrs(node) { return { ...node.attributes }; }
function sourceFields(node, path = node.name) {
    const result = [];
    const children = node.children ?? [];
    if (!children.length && node.text.trim()) result.push({ path, value: node.text.trim(), attributes: attrs(node) });
    for (const child of children) result.push(...sourceFields(child, `${path}/${child.name}`));
    return result;
}
function xmlDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? value : null;
}
function parseAixmCoordinate(value, axis) {
    const match = String(value).trim().match(/^(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)([NSEW])$/);
    if (!match) {
        const decimal = String(value).trim().match(/^([+-]?\d+(?:\.\d+)?)([NSEW])$/);
        if (!decimal) return null;
        const number = Number(decimal[1]);
        return Number.isFinite(number) ? (/[SW]/.test(decimal[2]) ? -Math.abs(number) : Math.abs(number)) : null;
    }
    const magnitude = Number(match[1]) + Number(match[2]) / 60 + Number(match[3]) / 3600;
    if (!Number.isFinite(magnitude) || Number(match[2]) >= 60 || Number(match[3]) >= 60) return null;
    const hemisphere = match[4];
    if (axis === "lat" && !/[NS]/.test(hemisphere) || axis === "lon" && !/[EW]/.test(hemisphere)) return null;
    return /[SW]/.test(hemisphere) ? -magnitude : magnitude;
}
function aixmPoint(node) {
    const lat = parseAixmCoordinate(value(node, "geoLat"), "lat");
    const lon = parseAixmCoordinate(value(node, "geoLong"), "lon");
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}
function xmlGeometry(text) {
    return text.split(/\s+/).map(line => line.trim()).filter(Boolean).map(line => {
        const [lat, lon] = line.split(",").map(Number);
        return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    }).filter(Boolean);
}
function contourInstructions(text) {
    return [...text.matchAll(/\b(grc|rhl|fnt|cwa|cca|cir)\s*\(([^)]*)\)/gi)]
        .map(match => ({ type: match[1].toUpperCase(), raw: match[0], payload: match[2] }));
}
function limitsFromAixm(row) {
    const result = {};
    for (const [key, names] of Object.entries({ lower: ["codeDistVerLower", "valDistVerLower", "uomDistVerLower"],
        upper: ["codeDistVerUpper", "valDistVerUpper", "uomDistVerUpper"],
        minimum: ["codeDistVerMnm", "valDistVerMnm", "uomDistVerMnm"],
        maximum: ["codeDistVerMax", "valDistVerMax", "uomDistVerMax"] })) {
        result[key] = { reference: value(row, names[0]) || null, value: value(row, names[1]) || null,
            unit: value(row, names[2]) || null, sourceFields: names };
    }
    return result;
}
function limitsFromSia(row) {
    return {
        lower: { value: value(row, "Plancher") || null, reference: value(row, "PlancherRefUnite") || null, sourceField: "Plancher" },
        upper: { value: value(row, "Plafond") || null, reference: value(row, "PlafondRefUnite") || null, sourceField: "Plafond" },
        secondaryLower: { value: value(row, "Plancher2") || null, reference: null, sourceField: "Plancher2" },
        secondaryUpper: { value: value(row, "Plafond2") || null, reference: null, sourceField: "Plafond2" }
    };
}
function bounds(points) {
    if (!points.length) return null;
    return { minLat: Math.min(...points.map(p => p.lat)), maxLat: Math.max(...points.map(p => p.lat)),
        minLon: Math.min(...points.map(p => p.lon)), maxLon: Math.max(...points.map(p => p.lon)) };
}
function addAirspace(model, item) { model.airspaces.set(item.key, item); }

function processAixmRecord(model, row) {
    const src = { dataset: "AIXM", family: row.name, uid: uidMid(row, `${row.name}Uid`) || null };
    if (row.name === "Ase") {
        const mid = src.uid;
        const item = { key: `aixm:${mid ?? "unkeyed"}`, identity: mid, source: src,
            type: value(tag(row, "AseUid"), "codeType") || value(row, "codeType"),
            localType: value(row, "txtLocalType") || null,
            code: value(tag(row, "AseUid"), "codeId") || value(row, "codeId"), name: value(row, "txtName"),
            class: value(row, "codeClass") || null, limits: limitsFromAixm(row),
            scheduleCode: desc(row, "codeWorkHr").map(n => n.text.trim()).filter(Boolean),
            scheduleText: desc(row, "txtRmkWorkHr").map(n => n.text.trim()).filter(Boolean),
            remarks: value(row, "txtRmk"), parts: [], services: [], sourceFields: sourceFields(row), bbox: null };
        addAirspace(model, item); if (mid) model.aixmAirspaceByMid.set(mid, item); return;
    }
    if (row.name === "Abd") {
        const airspaceMid = uidMid(tag(row, "AbdUid"), "AseUid");
        const vertices = tags(row, "Avx").map(vertex => ({ instruction: value(vertex, "codeType"),
            point: aixmPoint(vertex), arcCenter: { lat: parseAixmCoordinate(value(vertex, "geoLatArc"), "lat"),
                lon: parseAixmCoordinate(value(vertex, "geoLongArc"), "lon") }, radius: value(vertex, "valRadiusArc") || null,
            radiusUnit: value(vertex, "uomRadiusArc") || null, datum: value(vertex, "codeDatum") || null,
            sourceFields: sourceFields(vertex) }));
        model.boundaries.push({ source: src, airspaceMid, vertices, bbox: bounds(vertices.map(v => v.point).filter(Boolean)),
            geometryStatus: vertices.every(v => v.instruction === "GRC" && v.point) ? "unverified-grc" : "unsupported-primitive" });
        return;
    }
    if (row.name === "Ahp") {
        const mid = src.uid;
        const item = { key: `aixm:${mid ?? "unkeyed"}`, identity: mid, source: src,
            code: value(tag(row, "AhpUid"), "codeId"), name: value(row, "txtName"), latitude: parseAixmCoordinate(value(row, "geoLat"), "lat"),
            longitude: parseAixmCoordinate(value(row, "geoLong"), "lon"), elevationFt: Number(value(row, "valElev")) || null,
            services: [], runways: [] };
        model.aerodromes.set(item.key, item); if (mid) model.aixmAerodromeByMid.set(mid, item); return;
    }
    if (row.name === "Rwy") {
        model.aixmRunwayRows.push({ aerodromeMid: uidMid(row, "AhpUid"),
            designation: value(tag(row, "RwyUid"), "txtDesig"), source: src }); return;
    }
    if (row.name === "Uni") {
        const unit = { id: src.uid, aerodromeMid: uidMid(row, "AhpUid"), name: value(row, "txtName"), source: src };
        model.aixmUnits.set(unit.id, unit); return;
    }
    if (row.name === "Ser") {
        const service = { key: `aixm:${src.uid}`, id: src.uid, unitMid: uidMid(row, "UniUid"),
            airspaceMids: desc(row, "AseUid").map(ref => attr(ref, "mid")).filter(Boolean),
            type: value(tag(row, "SerUid"), "codeType"), sequence: value(tag(row, "SerUid"), "noSeq"),
            label: "", frequencies: [], source: src, sourceFields: sourceFields(row) };
        model.services.set(service.key, service); if (service.id) model.aixmServicesByMid.set(service.id, service); return;
    }
    if (row.name === "Fqy") {
        const serviceMid = uidMid(tag(row, "FqyUid"), "SerUid");
        const service = model.aixmServicesByMid.get(serviceMid);
        const frequency = { value: value(row, "valFreqTrans"), unit: value(row, "uomFreq"),
            operationalLabels: desc(row, "Cdl").map(n => ({ value: value(n, "txtCallSign"), language: value(n, "codeLang") || null })).filter(n => n.value),
            scheduleCode: desc(row, "codeWorkHr").map(n => n.text.trim()).filter(Boolean), source: { ...src, serviceMid } };
        model.aixmFrequencyRows.push({ serviceMid, frequency });
        return;
    }
}

function processSiaRow(model, row, family) {
    const pk = attr(row, "pk");
    const src = { dataset: "XML-SIA", family, pk: pk || null, lk: attr(row, "lk") || null };
    if (family === "Espace") {
        const item = { key: `xml:${pk}`, identity: pk, source: src, type: value(row, "TypeEspace"), name: value(row, "Nom"),
            class: null, parts: [], services: [], remarks: value(row, "Remarque"), bbox: null, sourceFields: sourceFields(row) };
        addAirspace(model, item); model.xmlAirspaceByPk.set(pk, item); return;
    }
    if (family === "Partie") {
        const geometry = xmlGeometry(value(row, "Geometrie"));
        const instructions = contourInstructions(value(row, "Contour"));
        const part = { key: `xml:${pk}`, identity: pk, source: src, airspacePk: refPk(row, "Espace"),
            name: value(row, "NomUsuel") || value(row, "NomPartie"), number: value(row, "NumeroPartie"),
            geometry, contour: value(row, "Contour"), instructions, volumes: [], bbox: bounds(geometry),
            geometryStatus: instructions.every(i => i.type === "GRC") ? "unverified-grc" : "unsupported-primitive", sourceFields: sourceFields(row) };
        model.parts.set(part.key, part); model.xmlPartsByPk.set(pk, part); return;
    }
    if (family === "Volume") {
        const partPk = refPk(row, "Partie");
        const volume = { key: `xml:${pk}`, identity: pk, source: src, partPk, class: value(row, "Classe") || null,
            limits: limitsFromSia(row), scheduleCode: value(row, "HorCode"), scheduleText: value(row, "HorTxt"),
            activity: value(row, "Activite"), remarks: value(row, "Remarque"), sourceFields: sourceFields(row) };
        model.volumes.set(volume.key, volume); model.xmlVolumesByPk.set(pk, volume); return;
    }
    if (family === "Ad") {
        const item = { key: `xml:${pk}`, identity: pk, source: src, territoryPk: refPk(row, "Territoire"), localCode: value(row, "AdCode"),
            name: value(row, "AdNomComplet"), latitude: Number(value(row, "ArpLat")), longitude: Number(value(row, "ArpLong")),
            elevationFt: Number(value(row, "AdRefAltFt")) || null, services: [], runways: [] };
        model.aerodromes.set(item.key, item); model.xmlAerodromeByPk.set(pk, item); return;
    }
    if (family === "Rwy") {
        model.xmlRunwayRows.push({ aerodromePk: refPk(row, "Ad"), designation: value(row, "Rwy"), source: src }); return;
    }
    if (family === "Service") {
        const service = { key: `xml:${pk}`, id: pk, aerodromePk: refPk(row, "Ad"), airspacePk: refPk(row, "Espace"),
            type: value(row, "Service"), locationLabel: value(row, "IndicLieu"), operationalLabel: value(row, "IndicService"),
            language: value(row, "Langue"), frequencies: [], source: src, sourceFields: sourceFields(row) };
        model.services.set(service.key, service); model.xmlServicesByPk.set(pk, service); return;
    }
    if (family === "Frequence") {
        const servicePk = refPk(row, "Service");
        const frequency = { value: value(row, "Frequence"), unit: null, spacing: value(row, "Espacement"),
            scheduleCode: value(row, "HorCode"), scheduleText: value(row, "HorTxt"),
            sectorSituation: value(row, "SecteurSituation"), remarks: value(row, "Remarque"), source: { ...src, servicePk } };
        model.xmlFrequencyRows.push({ servicePk, frequency });
    }
}

function newModel() {
    return { metadata: {}, airspaces: new Map(), parts: new Map(), volumes: new Map(), boundaries: [], aerodromes: new Map(), services: new Map(),
        aixmAirspaceByMid: new Map(), xmlAirspaceByPk: new Map(), aixmAerodromeByMid: new Map(), xmlAerodromeByPk: new Map(),
        aixmUnits: new Map(), aixmServicesByMid: new Map(), aixmFrequencyRows: [], xmlFrequencyRows: [],
        aixmRunwayRows: [], xmlRunwayRows: [], aerodromesByIdentifier: new Map(),
        xmlServicesByPk: new Map(), xmlPartsByPk: new Map(), xmlVolumesByPk: new Map(),
        diagnostics: { records: { aixm: 0, xmlSia: 0 }, malformedCoordinates: 0, danglingAixmFrequencyRefs: 0, danglingXmlFrequencyRefs: 0,
            unsupportedGeometry: 0, errors: [] } };
}

async function parseDataset(response, dataset, model, expectedSource) {
    if (!response.ok || !response.body) throw new Error(`${dataset}: source unavailable (${response.status})`);
    const expected = expectedSource.sources[dataset];
    const deliveredFilename = response.headers.get("X-SIA-Filename");
    const deliveredDate = response.headers.get("X-SIA-Effective-Date");
    const deliveredMtime = response.headers.get("X-SIA-Mtime-Ms");
    if (deliveredFilename && decodeURIComponent(deliveredFilename) !== expected.filename ||
        deliveredDate && deliveredDate !== expected.effectiveDate ||
        deliveredMtime && Number(deliveredMtime) !== expected.mtimeMs)
        throw new Error(`${dataset}: source files changed during SIA load; reload the application`);
    const encoding = dataset === "aixm" ? "utf-8" : "iso-8859-1";
    const decoder = new TextDecoder(encoding, { fatal: true });
    const reader = response.body.getReader();
    async function* strings() {
        while (true) {
            const { value: chunk, done } = await reader.read();
            if (done) break;
            yield decoder.decode(chunk, { stream: true });
        }
        const tail = decoder.decode(); if (tail) yield tail;
    }
    const stack = [];
    let root = null; let situation = null; let processed = 0; let rootClosed = false;
    for await (const token of xmlTokens(strings())) {
        if (token.type === "start") {
            const node = { name: token.name, attributes: token.attributes, children: [], text: "" };
            if (!root) {
                root = node;
                const expected = dataset === "aixm" ? "AIXM-Snapshot" : "SiaExport";
                if (node.name !== expected) throw new Error(`${dataset}: unexpected root ${node.name}`);
                model.metadata[dataset] = { root: node.name, attributes: { ...node.attributes } };
            } else if (!stack.length || rootClosed) throw new Error(`${dataset}: multiple root elements`);
            else if (dataset === "xmlSia" && stack.length === 1 && node.name === "Situation") {
                situation = node;
                model.metadata[dataset].situation = { ...node.attributes };
            }
            stack.push(node);
        } else if (token.type === "text") {
            if (stack.length) stack.at(-1).text += token.value;
        } else {
            const node = stack.pop();
            if (!node || node.name !== token.name) throw new Error(`${dataset}: invalid closing tag ${token.name}`);
            const parent = stack.at(-1);
            if (!parent) rootClosed = true;
            if (dataset === "aixm" && stack.length === 1) {
                processAixmRecord(model, node); model.diagnostics.records.aixm++;
            } else if (dataset === "xmlSia" && stack.length === 3 && parent?.name.endsWith("S")) {
                processSiaRow(model, node, node.name); model.diagnostics.records.xmlSia++;
            }
            const isRetainedRecord = dataset === "aixm" && stack.length === 1 ||
                dataset === "xmlSia" && stack.length === 3 && parent?.name.endsWith("S");
            if (parent && !isRetainedRecord) parent.children.push(node);
            processed++;
            if (processed % 800 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
    }
    if (stack.length || !root || !rootClosed) throw new Error(`${dataset}: incomplete XML document`);
}

function linkModel(model) {
    for (const aerodrome of model.aerodromes.values()) {
        const match = aerodrome.source.dataset === "AIXM" ? aerodrome.code :
            aerodrome.source.lk?.match(/^\[([A-Z0-9]+)\]\[([A-Z0-9]+)\]$/)?.slice(1).join("");
        aerodrome.identifier = match || null;
        if (aerodrome.identifier) {
            if (!model.aerodromesByIdentifier.has(aerodrome.identifier)) model.aerodromesByIdentifier.set(aerodrome.identifier, []);
            model.aerodromesByIdentifier.get(aerodrome.identifier).push(aerodrome.key);
        }
    }
    for (const runway of model.aixmRunwayRows) {
        const aerodrome = model.aixmAerodromeByMid.get(runway.aerodromeMid);
        if (aerodrome && runway.designation) aerodrome.runways.push(runway);
    }
    for (const runway of model.xmlRunwayRows) {
        const aerodrome = model.xmlAerodromeByPk.get(runway.aerodromePk);
        if (aerodrome && runway.designation) aerodrome.runways.push(runway);
    }
    model.aixmRunwayRows.length = 0;
    model.xmlRunwayRows.length = 0;
    for (const { serviceMid, frequency } of model.aixmFrequencyRows) {
        const service = model.aixmServicesByMid.get(serviceMid);
        if (service) service.frequencies.push(frequency);
        else model.diagnostics.danglingAixmFrequencyRefs++;
    }
    for (const { servicePk, frequency } of model.xmlFrequencyRows) {
        const service = model.xmlServicesByPk.get(servicePk);
        if (service) service.frequencies.push(frequency);
        else model.diagnostics.danglingXmlFrequencyRefs++;
    }
    model.aixmFrequencyRows.length = 0;
    model.xmlFrequencyRows.length = 0;
    for (const boundary of model.boundaries) {
        const derived = deriveAixmBoundary(boundary);
        boundary.geometryStatus = derived.status;
        if (derived.status === "supported") { boundary.geometry = derived.geometry; boundary.bbox = derived.bbox; }
        const airspace = model.aixmAirspaceByMid.get(boundary.airspaceMid);
        if (airspace) { airspace.parts.push(boundary); boundary.airspace = airspace.key; }
        else model.diagnostics.errors.push(`Boundary ${boundary.source.uid} has unresolved Ase ${boundary.airspaceMid}`);
    }
    for (const part of model.parts.values()) {
        const airspace = model.xmlAirspaceByPk.get(part.airspacePk);
        if (airspace) { airspace.parts.push(part); part.airspace = airspace.key; }
        else model.diagnostics.errors.push(`Part ${part.identity} has unresolved Espace ${part.airspacePk}`);
    }
    for (const volume of model.volumes.values()) {
        const part = model.xmlPartsByPk.get(volume.partPk);
        if (part) { part.volumes.push(volume); volume.part = part.key; volume.class ??= model.xmlAirspaceByPk.get(part.airspacePk)?.class; }
        else model.diagnostics.errors.push(`Volume ${volume.identity} has unresolved Partie ${volume.partPk}`);
    }
    for (const service of model.services.values()) {
        if (service.source.dataset === "XML-SIA") {
            const ad = model.xmlAerodromeByPk.get(service.aerodromePk);
            if (ad) ad.services.push(service.key);
            const space = model.xmlAirspaceByPk.get(service.airspacePk);
            if (space) space.services.push(service.key);
        } else {
            const unit = model.aixmUnits.get(service.unitMid);
            const ad = model.aixmAerodromeByMid.get(unit?.aerodromeMid);
            if (ad) ad.services.push(service.key);
            for (const mid of service.airspaceMids ?? []) {
                const space = model.aixmAirspaceByMid.get(mid);
                if (space) space.services.push(service.key);
            }
        }
    }
    for (const boundary of model.boundaries) if (boundary.geometryStatus !== "supported") model.diagnostics.unsupportedGeometry++;
    for (const part of model.parts.values()) if (part.geometryStatus !== "supported") model.diagnostics.unsupportedGeometry++;
}

export function decodeAixmCoordinate(value, axis = "lat") { return parseAixmCoordinate(value, axis); }
export async function loadSiaModel({ fetchImpl = fetch } = {}) {
    const startedAt = performance.now();
    const discoveryStarted = performance.now();
    const statusResponse = await fetchImpl("/api/sia/status", { cache: "no-store" });
    const status = await statusResponse.json();
    const discoveryMilliseconds = performance.now() - discoveryStarted;
    if (!statusResponse.ok || status.state !== "ready") throw new Error(status.error ?? status.message ?? "SIA sources are not ready");
    const model = newModel(); model.status = status;
    const aixm = await fetchImpl("/api/sia/source?dataset=aixm", { cache: "no-store" });
    await parseDataset(aixm, "aixm", model, status);
    const xmlSia = await fetchImpl("/api/sia/source?dataset=xmlSia", { cache: "no-store" });
    await parseDataset(xmlSia, "xmlSia", model, status);
    const aixmDate = xmlDate(model.metadata.aixm.attributes.effective?.slice(0, 10));
    const siaDate = xmlDate(model.metadata.xmlSia.situation?.effDate);
    if (!aixmDate || !siaDate || aixmDate !== siaDate || aixmDate !== status.effectiveDate)
        throw new Error(`AIRAC mismatch: AIXM ${aixmDate ?? "unknown"}; XML-SIA ${siaDate ?? "unknown"}`);
    if (model.metadata.aixm.attributes.version !== "4.5" || model.metadata.xmlSia.attributes.Version !== "5")
        throw new Error(`Unsupported SIA source versions: AIXM ${model.metadata.aixm.attributes.version ?? "unknown"}; XML-SIA ${model.metadata.xmlSia.attributes.Version ?? "unknown"}`);
    linkModel(model);
    buildRasAssociations(model);
    buildCtrAssociations(model);
    model.loadMilliseconds = performance.now() - startedAt;
    model.discoveryMilliseconds = discoveryMilliseconds;
    return model;
}

export function serializeSiaStatus(model) {
    return { effectiveDate: model.status.effectiveDate, sources: model.status.sources, discoveryMilliseconds: model.discoveryMilliseconds,
        loadMilliseconds: model.loadMilliseconds,
        airspaces: model.airspaces.size, parts: model.parts.size + model.boundaries.length, volumes: model.volumes.size,
        aerodromes: model.aerodromes.size, services: model.services.size,
        diagnostics: { ...model.diagnostics, errors: [...model.diagnostics.errors] } };
}
