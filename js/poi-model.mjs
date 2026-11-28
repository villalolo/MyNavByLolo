export const POI_FORMAT = "mynavai-pois";
export const POI_VERSION = 1;

export const POI_CATEGORIES = Object.freeze([
    Object.freeze({ id: "cathedral", group: "Monument", label: "Cathédrale", symbol: "✦" }),
    Object.freeze({ id: "church", group: "Monument", label: "Église", symbol: "✝" }),
    Object.freeze({ id: "castle", group: "Monument", label: "Château", symbol: "♜" }),
    Object.freeze({ id: "historic-monument", group: "Monument", label: "Monument historique", symbol: "◆" }),
    Object.freeze({ id: "factory", group: "Industriel", label: "Usine", symbol: "▥" }),
    Object.freeze({ id: "industrial-complex", group: "Industriel", label: "Complexe industriel", symbol: "▦" }),
    Object.freeze({ id: "chimney", group: "Industriel", label: "Cheminée", symbol: "▮" }),
    Object.freeze({ id: "silo", group: "Industriel", label: "Silo", symbol: "◉" }),
    Object.freeze({ id: "roundabout", group: "Infrastructure", label: "Rond-point", symbol: "⟳" }),
    Object.freeze({ id: "interchange", group: "Infrastructure", label: "Échangeur", symbol: "⑂" }),
    Object.freeze({ id: "bridge", group: "Infrastructure", label: "Pont", symbol: "═" }),
    Object.freeze({ id: "railway-junction", group: "Infrastructure", label: "Jonction ferroviaire", symbol: "╳" }),
    Object.freeze({ id: "lake", group: "Géographique", label: "Lac", symbol: "≈" }),
    Object.freeze({ id: "reservoir", group: "Géographique", label: "Réservoir", symbol: "◍" }),
    Object.freeze({ id: "dam", group: "Géographique", label: "Barrage", symbol: "▤" }),
    Object.freeze({ id: "terrain-feature", group: "Géographique", label: "Relief remarquable", symbol: "▲" }),
    // U+FE0E requests the text (monochrome) presentation so the glyph matches the other markers.
    Object.freeze({ id: "engine-failure-field", group: "Sécurité", label: "Terrain panne moteur", symbol: "⚠︎" }),
    Object.freeze({ id: "other", group: "Autre", label: "Repère personnalisé", symbol: "●" })
]);
export const POI_CATEGORY_IDS = Object.freeze(POI_CATEGORIES.map(category => category.id));
export const POI_MAX_NAME = 100;
export const POI_MAX_DESCRIPTION = 1000;

const categorySet = new Set(POI_CATEGORY_IDS);
function fail(message) { throw Object.assign(new TypeError(message), { status: 422 }); }
function text(value, label, max, required = false) {
    if (value == null && !required) return "";
    if (typeof value !== "string") fail(`${label} doit être du texte`);
    const result = value.trim().normalize("NFC");
    if ((required && !result) || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result))
        fail(`${label} doit contenir ${required ? "1 à " : "au plus "}${max} caractères valides`);
    return result;
}
function coordinate(value, min, max, label) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
        fail(`${label} doit être un nombre entre ${min} et ${max}`);
    return value;
}

export function validatePoi(input, { id = input?.id, createdAt = input?.createdAt, updatedAt = input?.updatedAt, now = new Date().toISOString() } = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail("POI invalide");
    const stableId = text(id, "Identifiant", 100, true);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(stableId)) fail("Identifiant POI invalide");
    const validTimestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    if (!validTimestamp(createdAt) || !validTimestamp(updatedAt)) fail("Horodatage POI invalide");
    if (typeof input.visible !== "boolean") fail("Visibilité POI invalide");
    if (!categorySet.has(input.category)) fail("Catégorie POI inconnue");
    return {
        id: stableId,
        name: text(input.name, "Nom", POI_MAX_NAME, true),
        category: input.category,
        latitude: coordinate(input.latitude, -90, 90, "Latitude"),
        longitude: coordinate(input.longitude, -180, 180, "Longitude"),
        description: text(input.description, "Description", POI_MAX_DESCRIPTION),
        visible: input.visible,
        createdAt,
        updatedAt
    };
}

export function createPoi(input, { id = globalThis.crypto?.randomUUID?.(), now = new Date().toISOString() } = {}) {
    return validatePoi({ ...input, id, visible: input?.visible ?? true }, { createdAt: now, updatedAt: now, now });
}

export function updatePoi(existing, changes, { now = new Date().toISOString() } = {}) {
    if (!existing || !changes || typeof changes !== "object" || Array.isArray(changes)) fail("Modification POI invalide");
    const next = validatePoi({ ...existing, ...changes, id: existing.id, createdAt: existing.createdAt, updatedAt: now });
    return next;
}

export function validatePoiCollection(data) {
    if (!data || typeof data !== "object" || Array.isArray(data) || data.format !== POI_FORMAT || data.version !== POI_VERSION || !Array.isArray(data.pois))
        fail("Format d’export POI non pris en charge");
    if (data.pois.length > 50000) fail("La collection contient trop de POI");
    const ids = new Set();
    const pois = data.pois.map(poi => {
        const record = validatePoi(poi);
        if (ids.has(record.id)) fail(`Identifiant POI dupliqué : ${record.id}`);
        ids.add(record.id);
        return record;
    });
    return { format: POI_FORMAT, version: POI_VERSION, pois };
}

export function filterPois(pois, { query = "", category = "all", visibleOnly = false, globalVisible = true,
    categoryVisibility = null } = {}) {
    const term = String(query).trim().toLocaleLowerCase("fr");
    return (Array.isArray(pois) ? pois : []).filter(poi => {
        if (category !== "all" && poi.category !== category) return false;
        if (term && !poi.name.toLocaleLowerCase("fr").includes(term)) return false;
        const categoryShown = !categoryVisibility || categoryVisibility[poi.category] !== false;
        if (visibleOnly && (!globalVisible || !categoryShown || !poi.visible)) return false;
        return true;
    });
}
