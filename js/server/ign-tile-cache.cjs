"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SOURCE = Object.freeze({
    provider: "IGN Géoplateforme",
    dataset: "BD ORTHO",
    layer: "HR.ORTHOIMAGERY.ORTHOPHOTOS",
    matrixSet: "PM_6_19",
    crs: "EPSG:3857",
    format: "image/jpeg",
    minZoom: 6,
    maxZoom: 19,
    attribution: "© IGN — BD ORTHO® (Licence Ouverte 2.0)",
    endpoint: "https://data.geopf.fr/wmts"
});
const MAX_TILE_BYTES = 5 * 1024 * 1024;
const DEFAULT_LIMIT_BYTES = 5 * 1024 * 1024 * 1024;
const MAX_REFRESH_TILES = 128;
const MAX_CONCURRENT_FETCHES = 4;
const ROW_LIMITS = Object.freeze({
    6:[7,56],7:[14,113],8:[28,227],9:[57,454],10:[114,909],11:[229,1818],
    12:[459,3636],13:[919,7272],14:[1839,14544],15:[3678,29089],
    16:[7357,58178],17:[14714,116357],18:[29428,232715],19:[58856,465431]
});

function validateTile(z, x, y) {
    if (!Number.isInteger(z) || z < SOURCE.minZoom || z > SOURCE.maxZoom) return false;
    const n = 2 ** z;
    const [minRow,maxRow]=ROW_LIMITS[z];
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < n && y >= minRow && y <= maxRow;
}

function tileUrl({ z, x, y }) {
    const url = new URL(SOURCE.endpoint);
    for (const [key, value] of Object.entries({ SERVICE: "WMTS", REQUEST: "GetTile", VERSION: "1.0.0",
        LAYER: SOURCE.layer, STYLE: "normal", TILEMATRIXSET: SOURCE.matrixSet,
        TILEMATRIX: z, TILEROW: y, TILECOL: x, FORMAT: SOURCE.format })) url.searchParams.set(key, String(value));
    return url;
}

function validJpeg(data) {
    if (!Buffer.isBuffer(data) || data.length < 20 || data.length > MAX_TILE_BYTES ||
        data[0] !== 0xff || data[1] !== 0xd8 || data.at(-2) !== 0xff || data.at(-1) !== 0xd9) return false;
    const frameMarkers = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
    let offset = 2;
    while (offset + 4 < data.length) {
        if (data[offset++] !== 0xff) return false;
        while (offset < data.length && data[offset] === 0xff) offset++;
        const marker = data[offset++];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (offset + 2 > data.length) return false;
        const length = data.readUInt16BE(offset);
        if (length < 2 || offset + length > data.length) return false;
        if (frameMarkers.has(marker)) return length >= 8 && data.readUInt16BE(offset + 3) === 256 && data.readUInt16BE(offset + 5) === 256;
        offset += length;
    }
    return false;
}

function createIgnTileCache({ root, cachePath, fetchImpl = globalThis.fetch, limitBytes = DEFAULT_LIMIT_BYTES,
    maxConcurrent = MAX_CONCURRENT_FETCHES } = {}) {
    if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl is required");
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 4) throw new TypeError("Invalid cache limit");
    const target = cachePath || path.join(root || process.cwd(), "runtime", "ign-satellite", "bd-ortho.mbtiles");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const db = new DatabaseSync(target);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
    db.exec(`CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS tiles (zoom_level INTEGER NOT NULL, tile_column INTEGER NOT NULL,
            tile_row INTEGER NOT NULL, tile_data BLOB NOT NULL, PRIMARY KEY (zoom_level,tile_column,tile_row));
        CREATE TABLE IF NOT EXISTS tile_provenance (zoom_level INTEGER NOT NULL, tile_column INTEGER NOT NULL,
            tile_row INTEGER NOT NULL, source TEXT NOT NULL, fetched_at TEXT NOT NULL,
            PRIMARY KEY (zoom_level,tile_column,tile_row));
        CREATE INDEX IF NOT EXISTS tiles_zoom ON tiles (zoom_level);`);
    const metadata = { name: "IGN BD ORTHO", type: "baselayer", version: "1", description: "IGN Géoplateforme BD ORTHO WMTS",
        format: "jpg", minzoom: String(SOURCE.minZoom), maxzoom: String(SOURCE.maxZoom), bounds: "-180,-80,180,80",
        attribution: SOURCE.attribution, json: JSON.stringify({ provider: SOURCE.provider, layer: SOURCE.layer,
            tileMatrixSet: SOURCE.matrixSet, crs: SOURCE.crs, sourceVersion: "WMTS 1.0.0" }) };
    const setMetadata = db.prepare("INSERT OR IGNORE INTO metadata(name,value) VALUES(?,?)");
    for (const [key, value] of Object.entries(metadata)) setMetadata.run(key, value);
    const lookup = db.prepare("SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?");
    const upsert = db.prepare(`INSERT INTO tiles(zoom_level,tile_column,tile_row,tile_data) VALUES(?,?,?,?)
        ON CONFLICT(zoom_level,tile_column,tile_row) DO UPDATE SET tile_data=excluded.tile_data`);
    const upsertProvenance = db.prepare(`INSERT INTO tile_provenance(zoom_level,tile_column,tile_row,source,fetched_at)
        VALUES(?,?,?,?,?) ON CONFLICT(zoom_level,tile_column,tile_row) DO UPDATE SET source=excluded.source,fetched_at=excluded.fetched_at`);
    const remove = db.prepare("DELETE FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?");
    const removeProvenance = db.prepare("DELETE FROM tile_provenance WHERE zoom_level=? AND tile_column=? AND tile_row=?");
    let tileDataBytes=Number(db.prepare("SELECT coalesce(sum(length(tile_data)),0) AS bytes FROM tiles").get().bytes);
    const pending = new Map();
    const failures = new Map();
    let inFlight = 0;
    const queue = [];
    let closed = false;

    function tmsRow({ z, y }) { return 2 ** z - 1 - y; }
    function local(tile) {
        const row = tmsRow(tile), result = lookup.get(tile.z, tile.x, row);
        if (!result) return null;
        const data = Buffer.from(result.tile_data);
        if (validJpeg(data)) return data;
        db.exec("BEGIN IMMEDIATE");
        try { remove.run(tile.z, tile.x, row); removeProvenance.run(tile.z, tile.x, row); db.exec("COMMIT"); }
        catch (error) { db.exec("ROLLBACK"); throw error; }
        tileDataBytes=Math.max(0,tileDataBytes-data.length);
        return null;
    }
    function usage() {
        const row = db.prepare("SELECT count(*) AS count FROM tiles").get();
        const usedBytes=fs.statSync(target).size;
        return { tileCount: Number(row.count), usedBytes, tileDataBytes, limitBytes,
            usedMiB: Math.round(usedBytes / 1048576 * 10) / 10, limitMiB: Math.round(limitBytes / 1048576) };
    }
    function inspectTiles(tiles) {
        const cachedBytesByZoom={},cachedCountByZoom={},missingByZoom={}, cachedSizes=[];
        let cachedTiles=0,missingTiles=0;
        for(const tile of tiles) {
            const data=local(tile);
            if(data) { cachedTiles++;cachedSizes.push(data.length);cachedBytesByZoom[tile.z]=(cachedBytesByZoom[tile.z]||0)+data.length;cachedCountByZoom[tile.z]=(cachedCountByZoom[tile.z]||0)+1; }
            else { missingTiles++;missingByZoom[tile.z]=(missingByZoom[tile.z]||0)+1; }
        }
        const averageCachedBytesByZoom={};
        for(const [z,count] of Object.entries(cachedCountByZoom))averageCachedBytesByZoom[z]=Math.round(cachedBytesByZoom[z]/count);
        return {cachedTiles,missingTiles,missingByZoom,averageCachedBytesByZoom,cachedBytesByZoom};
    }
    function averageTileBytesByZoom() {
        const rows=db.prepare("SELECT zoom_level AS z, count(*) AS n, round(avg(length(tile_data))) AS avg FROM tiles GROUP BY zoom_level").all();
        return Object.fromEntries(rows.map(row=>[row.z,Number(row.avg)]));
    }
    async function fetchFresh(tile) {
        const response = await fetchImpl(tileUrl(tile), { signal: AbortSignal.timeout(10000), redirect: "error",
            headers: { "User-Agent": "MyNavByLolo/1.0" } });
        if (!response.ok) throw new Error(`IGN HTTP ${response.status}`);
        if (!/^image\/jpeg(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) throw new Error("IGN response is not JPEG");
        const lengthHeader=response.headers.get("content-length"),length=lengthHeader===null?NaN:Number(lengthHeader);
        if (Number.isFinite(length) && (length < 4 || length > MAX_TILE_BYTES)) throw new Error("IGN tile size rejected");
        let bytes;
        if(response.body?.getReader) {
            const reader=response.body.getReader(),chunks=[];let total=0;
            try {
                while(true) {
                    const {done,value}=await reader.read();if(done)break;
                    total+=value.byteLength;if(total>MAX_TILE_BYTES){await reader.cancel();throw new Error("IGN tile size rejected");}
                    chunks.push(Buffer.from(value));
                }
            } finally {reader.releaseLock();}
            bytes=Buffer.concat(chunks,total);
        } else bytes=Buffer.from(await response.arrayBuffer());
        if (!validJpeg(bytes)) throw new Error("IGN tile image is invalid or too large");
        return bytes;
    }
    function save(tile, bytes) {
        const row = tmsRow(tile), old = lookup.get(tile.z, tile.x, row);
        const currentBytes = tileDataBytes - (old ? Number(old.tile_data.length) : 0);
        if (currentBytes + bytes.length > limitBytes) throw Object.assign(new Error("Le cache satellite a atteint sa limite de stockage."), { code: "CACHE_LIMIT" });
        db.exec("BEGIN IMMEDIATE");
        try {
            upsert.run(tile.z, tile.x, row, bytes);
            upsertProvenance.run(tile.z, tile.x, row, "IGN Géoplateforme / BD ORTHO / PM_6_19", new Date().toISOString());
            db.exec("COMMIT");
            tileDataBytes=currentBytes+bytes.length;
        } catch (error) { db.exec("ROLLBACK"); throw error; }
    }
    function runQueue() {
        while (inFlight < maxConcurrent && queue.length) {
            const job = queue.shift(); inFlight++;
            Promise.resolve().then(job.run).then(job.resolve, job.reject).finally(() => { inFlight--; runQueue(); });
        }
    }
    function retrieve(tile, { refresh = false, retryFailed = false } = {}) {
        if (closed) return Promise.reject(new Error("Cache is closed"));
        if (!validateTile(tile.z, tile.x, tile.y)) return Promise.reject(Object.assign(new Error("Tile coordinates rejected"), { code: "INVALID_TILE" }));
        const key = `${tile.z}/${tile.x}/${tile.y}`;
        if (!refresh) {
            const cached = local(tile);
            if (cached) return Promise.resolve({ data: cached, cached: true });
            const failure = failures.get(key);
            if (!retryFailed && failure && Date.now() < failure.until) return Promise.reject(Object.assign(new Error("IGN indisponible; nouvelle tentative différée."), { code: "IGN_RETRY_DELAY" }));
        }
        if (pending.has(key)) {
            const current=pending.get(key);
            if(refresh&&!current.refresh)return current.promise.catch(()=>{}).then(()=>retrieve(tile,{refresh:true}));
            return current.promise;
        }
        const task = new Promise((resolve, reject) => {
            queue.push({ run: async () => {
                try {
                    // Recheck after entering the queue; another viewport may have filled it.
                    if (!refresh) {
                        const cached = local(tile);
                        if (cached) return resolve({ data: cached, cached: true });
                    }
                    const bytes = await fetchFresh(tile);
                    save(tile, bytes); failures.delete(key); resolve({ data: bytes, cached: false });
                } catch (error) { failures.set(key,{until:Date.now()+60000}); reject(error); }
                finally { if(pending.get(key)?.promise===task)pending.delete(key); }
            }, resolve, reject });
        });
        pending.set(key,{promise:task,refresh});
        runQueue();
        return task;
    }
    async function refreshVisible(tiles) {
        if (!Array.isArray(tiles) || tiles.length > MAX_REFRESH_TILES) throw Object.assign(new Error("Visible tile list rejected"), { code: "INVALID_TILES" });
        const unique = [...new Map(tiles.map(tile => {
            if (!tile || !validateTile(tile.z, tile.x, tile.y)) throw Object.assign(new Error("Visible tile list rejected"), { code: "INVALID_TILES" });
            return [`${tile.z}/${tile.x}/${tile.y}`, { z: tile.z, x: tile.x, y: tile.y }];
        })).values()];
        const results = await Promise.all(unique.map(async tile => {
            try { await retrieve(tile, { refresh: true }); return { ...tile, refreshed: true }; }
            catch (error) { return { ...tile, refreshed: false, error: error.code === "CACHE_LIMIT" ? "cache-limit" : "refresh-failed" }; }
        }));
        return { results, ...usage() };
    }
    function close() { if (closed) return; closed = true; db.close(); }
    return { source: SOURCE, validateTile, tileUrl, retrieve, refreshVisible, inspectTiles, averageTileBytesByZoom, usage, close };
}

module.exports = { SOURCE, MAX_TILE_BYTES, DEFAULT_LIMIT_BYTES, validateTile, tileUrl, validJpeg, createIgnTileCache };
