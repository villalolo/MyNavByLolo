"use strict";

const { POI_CATEGORY_IDS, validatePoiCollection } = require("../poi-model.mjs");
const { createPoiStore } = require("../poi-store.cjs");

const DEFAULT_PREFIX = "/api/pois";
const MAX_BODY_BYTES = 2 * 1024 * 1024;
function send(res, status, value) {
    const body = Buffer.from(JSON.stringify(value));
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store" });
    res.end(body);
    return true;
}
function readJson(req, limit = MAX_BODY_BYTES) {
    if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
        return Promise.reject(Object.assign(new Error("Content-Type application/json requis"), { status: 415 }));
    return new Promise((resolve, reject) => {
        let body = "", tooLarge = false;
        req.setEncoding("utf8");
        req.on("data", chunk => { body += chunk; if (Buffer.byteLength(body) > limit) tooLarge = true; });
        req.on("end", () => {
            if (tooLarge) return reject(Object.assign(new Error("Requête POI trop volumineuse"), { status: 413 }));
            try { resolve(JSON.parse(body)); } catch { reject(Object.assign(new Error("JSON POI invalide"), { status: 400 })); }
        });
        req.on("error", reject);
    });
}
function queryBounds(search) {
    const keys = ["south", "west", "north", "east"], present = keys.filter(key => search.has(key));
    if (!present.length) return undefined;
    if (present.length !== keys.length) throw Object.assign(new Error("La boîte géographique exige south, west, north et east"), { status: 400 });
    const values = Object.fromEntries(keys.map(key => [key, Number(search.get(key))]));
    if (Object.values(values).some(value => !Number.isFinite(value))) throw Object.assign(new Error("Coordonnées de boîte géographique invalides"), { status: 400 });
    return values;
}
function createPoiApiRouter({ store, root, prefix = DEFAULT_PREFIX, maxBodyBytes = MAX_BODY_BYTES } = {}) {
    const poiStore = store || createPoiStore({ root });
    if (!prefix.startsWith("/") || prefix.endsWith("/")) throw new TypeError("Invalid POI API prefix");
    async function handle(req, res) {
        const url = new URL(req.url, "http://localhost"), pathname = url.pathname;
        if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return false;
        try {
            const suffix = pathname.slice(prefix.length).replace(/^\//, "");
            if (req.method === "GET" && !suffix) {
                const category = url.searchParams.get("category") || undefined;
                if (category && !POI_CATEGORY_IDS.includes(category)) throw Object.assign(new Error("Catégorie POI inconnue"), { status: 400 });
                const visibleParam = url.searchParams.get("visible");
                if (visibleParam !== null && !["true", "false"].includes(visibleParam)) throw Object.assign(new Error("Filtre de visibilité invalide"), { status: 400 });
                return send(res, 200, { pois: poiStore.list({ category, visible: visibleParam === null ? undefined : visibleParam === "true", bounds: queryBounds(url.searchParams) }) });
            }
            if (req.method === "GET" && suffix === "export") return send(res, 200, poiStore.export());
            if (req.method === "POST" && suffix === "import") {
                const data = validatePoiCollection(await readJson(req, maxBodyBytes));
                return send(res, 200, await poiStore.import(data));
            }
            if (req.method === "POST" && !suffix) return send(res, 201, await poiStore.create(await readJson(req, maxBodyBytes)));
            let id = "";
            try { id = suffix ? decodeURIComponent(suffix) : ""; }
            catch { throw Object.assign(new Error("Identifiant POI invalide"), { status: 400 }); }
            if (!id || id.includes("/")) throw Object.assign(new Error("Identifiant POI invalide"), { status: 400 });
            if (req.method === "GET") {
                const poi = poiStore.get(id);
                return poi ? send(res, 200, poi) : send(res, 404, { error: "POI introuvable" });
            }
            if (req.method === "POST") throw Object.assign(new Error("Méthode non prise en charge"), { status: 405 });
            if (req.method === "PUT") {
                const poi = await poiStore.update(id, await readJson(req, maxBodyBytes));
                return poi ? send(res, 200, poi) : send(res, 404, { error: "POI introuvable" });
            }
            if (req.method === "DELETE") {
                const poi = await poiStore.delete(id);
                return poi ? send(res, 200, { deleted: poi.id }) : send(res, 404, { error: "POI introuvable" });
            }
            return send(res, 405, { error: "Méthode non prise en charge" });
        } catch (error) {
            const status = Number.isInteger(error.status) ? error.status : 500;
            const storageFailure = error.code === "POI_STORAGE_ERROR";
            return send(res, status, { error: storageFailure ? error.message : status >= 500 ? "Erreur du catalogue POI" : error.message,
                ...(storageFailure ? { code: error.code } : {}) });
        }
    }
    return Object.freeze({ handle, store: poiStore, prefix });
}

// For native HTTP servers: call once at the start of the request callback and return
// when it handles a request. `register` receives the mountable handler and prefix.
function registerPoiApi({ register, ...options } = {}) {
    const router = createPoiApiRouter(options);
    if (typeof register === "function") register(router.handle, router.prefix);
    return router;
}

module.exports = { DEFAULT_PREFIX, MAX_BODY_BYTES, createPoiApiRouter, registerPoiApi };
