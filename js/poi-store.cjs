"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { POI_FORMAT, POI_VERSION, createPoi, validatePoi, validatePoiCollection } = require("./poi-model.mjs");

const DEFAULT_POI_DIRECTORY = path.join("nav", "poi");
const STORE_FILENAME = "pois.json";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function storeError(message, cause) { return Object.assign(new Error(message, cause ? { cause } : undefined), { status: 500, code: "POI_STORAGE_ERROR" }); }

function createPoiStore({ root, directory = DEFAULT_POI_DIRECTORY, filename = STORE_FILENAME, lockTimeoutMs = 5000,
    lockRetryMs = 20, now = () => new Date().toISOString(), idFactory = randomUUID } = {}) {
    if (!root) throw new TypeError("POI store root is required");
    const rootPath = path.resolve(root);
    const directoryPath = path.resolve(rootPath, directory);
    if (directoryPath !== rootPath && !directoryPath.startsWith(rootPath + path.sep)) throw new TypeError("POI directory must stay under the application root");
    if (path.basename(filename) !== filename || !filename.endsWith(".json")) throw new TypeError("Invalid POI filename");
    const filePath = path.join(directoryPath, filename), lockPath = `${filePath}.lock`;
    let queue = Promise.resolve();

    function enqueue(operation) {
        const result = queue.then(operation, operation);
        queue = result.catch(() => {});
        return result;
    }
    async function withLock(operation) {
        try { fs.mkdirSync(directoryPath, { recursive: true }); }
        catch (error) { throw storeError("Dossier du catalogue POI inaccessible", error); }
        const started = Date.now();
        let descriptor;
        while (!descriptor) {
            try { descriptor = fs.openSync(lockPath, "wx", 0o600); }
            catch (error) {
                if (error.code !== "EEXIST") throw storeError("Impossible de verrouiller le catalogue POI", error);
                if (Date.now() - started >= lockTimeoutMs) throw storeError("Catalogue POI occupé : délai de verrouillage dépassé");
                await sleep(lockRetryMs);
            }
        }
        try { fs.writeSync(descriptor, `${process.pid}\n${now()}\n`); return await operation(); }
        finally {
            try { fs.closeSync(descriptor); } catch {}
            try { fs.unlinkSync(lockPath); } catch (error) { if (error.code !== "ENOENT") throw storeError("Impossible de libérer le verrou POI", error); }
        }
    }
    function readDocument() {
        let raw;
        try { raw = fs.readFileSync(filePath, "utf8"); }
        catch (error) {
            if (error.code === "ENOENT") return { format: POI_FORMAT, version: POI_VERSION, pois: [] };
            throw storeError("Lecture du catalogue POI impossible", error);
        }
        let parsed;
        try { parsed = JSON.parse(raw); } catch (error) { throw storeError("Le fichier du catalogue POI est corrompu", error); }
        try { return validatePoiCollection(parsed); } catch (error) { throw storeError(`Catalogue POI invalide : ${error.message}`, error); }
    }
    function writeDocument(document) {
        const validated = validatePoiCollection(document);
        const tempPath = path.join(directoryPath, `.${filename}.${process.pid}.${randomUUID()}.tmp`);
        let descriptor;
        try {
            descriptor = fs.openSync(tempPath, "wx", 0o600);
            fs.writeFileSync(descriptor, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
            fs.fsyncSync(descriptor);
            fs.closeSync(descriptor); descriptor = undefined;
            fs.renameSync(tempPath, filePath);
        } catch (error) {
            if (descriptor !== undefined) try { fs.closeSync(descriptor); } catch {}
            try { fs.unlinkSync(tempPath); } catch {}
            throw storeError("Écriture atomique du catalogue POI impossible", error);
        }
    }
    const pointInBounds = (poi, bounds) => poi.latitude >= bounds.south && poi.latitude <= bounds.north &&
        (bounds.west <= bounds.east ? poi.longitude >= bounds.west && poi.longitude <= bounds.east : poi.longitude >= bounds.west || poi.longitude <= bounds.east);

    return {
        get filePath() { return filePath; },
        list({ category, visible, bounds } = {}) {
            const document = readDocument();
            if (bounds && (!Number.isFinite(bounds.south) || !Number.isFinite(bounds.north) || !Number.isFinite(bounds.west) || !Number.isFinite(bounds.east) || bounds.south > bounds.north || bounds.south < -90 || bounds.north > 90 || bounds.west < -180 || bounds.west > 180 || bounds.east < -180 || bounds.east > 180))
                throw Object.assign(new Error("Boîte géographique invalide"), { status: 400 });
            return document.pois.filter(poi => (category === undefined || poi.category === category) &&
                (visible === undefined || poi.visible === visible) && (!bounds || pointInBounds(poi, bounds)));
        },
        get(id) { return readDocument().pois.find(poi => poi.id === id) || null; },
        create(input) { return enqueue(() => withLock(() => {
            const document = readDocument(), poi = createPoi(input, { id: idFactory(), now: now() });
            if (document.pois.some(existing => existing.id === poi.id)) throw Object.assign(new Error("Identifiant POI déjà utilisé"), { status: 409 });
            document.pois.push(poi); writeDocument(document); return poi;
        })); },
        update(id, changes) { return enqueue(() => withLock(() => {
            const document = readDocument(), index = document.pois.findIndex(poi => poi.id === id);
            if (index < 0) return null;
            const updated = validatePoi({ ...document.pois[index], ...changes, id, createdAt: document.pois[index].createdAt, updatedAt: now() });
            document.pois[index] = updated; writeDocument(document); return updated;
        })); },
        delete(id) { return enqueue(() => withLock(() => {
            const document = readDocument(), index = document.pois.findIndex(poi => poi.id === id);
            if (index < 0) return null;
            const [removed] = document.pois.splice(index, 1); writeDocument(document); return removed;
        })); },
        export() { return { format: POI_FORMAT, version: POI_VERSION, pois: readDocument().pois }; },
        import(data) { return enqueue(() => withLock(() => {
            const incoming = validatePoiCollection(data), document = readDocument(), existingIds = new Set(document.pois.map(poi => poi.id));
            const imported = [], skipped = [];
            for (const poi of incoming.pois) {
                if (existingIds.has(poi.id)) skipped.push({ id: poi.id, reason: "Identifiant déjà présent" });
                else { existingIds.add(poi.id); imported.push(poi); }
            }
            if (imported.length) { document.pois.push(...imported); writeDocument(document); }
            return { imported: imported.length, skipped };
        })); }
    };
}

module.exports = { DEFAULT_POI_DIRECTORY, STORE_FILENAME, createPoiStore };
