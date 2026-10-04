"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const PROJECT_ROOT = path.resolve(__dirname, "../..");
const CACHE_DIRECTORY = path.join("nav", "notam-cache");
const CACHE_FILENAME = "notams.json";
const CACHE_VERSION = 1;
const SOURCE = "SOFIA-Briefing";
const MONTHS = Object.freeze({
    JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
    JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11
});

function cachePath(root = PROJECT_ROOT) {
    return path.resolve(root, CACHE_DIRECTORY, CACHE_FILENAME);
}

function cacheDirectory(root = PROJECT_ROOT) {
    return path.resolve(root, CACHE_DIRECTORY);
}

function isoNow(now = new Date()) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error("Date cache NOTAM invalide");
    return date.toISOString();
}

function createCache(diagnostics = []) {
    return { version: CACHE_VERSION, updatedAt: null, records: [], diagnostics };
}

function validRecord(record) {
    return record && typeof record === "object" && !Array.isArray(record) &&
        typeof record.id === "string" && record.id.length > 0 &&
        typeof record.rawText === "string";
}

function normalizeCache(value, diagnostics = []) {
    const records = Array.isArray(value?.records) ? value.records.filter(validRecord) : [];
    return {
        version: CACHE_VERSION,
        updatedAt: typeof value?.updatedAt === "string" ? value.updatedAt : null,
        records,
        diagnostics
    };
}

function parseUtcDate(value) {
    const raw = String(value ?? "").trim().replace(/\s+/g, " ");
    if (!raw || /^PERM$/i.test(raw)) return null;
    let year;
    let month;
    let day;
    let hour = 0;
    let minute = 0;
    let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):?(\d{2}))?(?:\s*Z)?$/i);
    if (match) {
        year = Number(match[1]); month = Number(match[2]) - 1; day = Number(match[3]);
        hour = Number(match[4] || 0); minute = Number(match[5] || 0);
    } else {
        match = raw.match(/^(\d{1,2})[\/ .-](\d{1,2})[\/ .-](\d{4})(?:\s+(\d{2}):?(\d{2}))?/);
        if (match) {
            day = Number(match[1]); month = Number(match[2]) - 1; year = Number(match[3]);
            hour = Number(match[4] || 0); minute = Number(match[5] || 0);
        } else {
            match = raw.match(/^(\d{1,2})[ -]([A-Za-z]{3})[ -](\d{4})(?:\s+(\d{2}):?(\d{2}))?/);
            if (!match || MONTHS[match[2].toUpperCase()] === undefined) return null;
            day = Number(match[1]); month = MONTHS[match[2].toUpperCase()]; year = Number(match[3]);
            hour = Number(match[4] || 0); minute = Number(match[5] || 0);
        }
    }
    if (![year, month, day, hour, minute].every(Number.isInteger) ||
        month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const date = new Date(Date.UTC(year, month, day, hour, minute));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day ||
        date.getUTCHours() !== hour || date.getUTCMinutes() !== minute) return null;
    return date.toISOString();
}

function validityValue(rawText, field, parsedValue) {
    if (parsedValue) return parsedValue;
    const expression = field === "start"
        ? /(?:^|\n)\s*(?:B\)|DU\s*:?)\s*([^\n]+?)(?=\s+(?:C\)|AU\s*:?)|$)/i
        : /(?:C\)|AU\s*:?)\s*([^\n]+)/i;
    return rawText.match(expression)?.[1]?.trim() || null;
}

function parseValidity(rawText, parsed = {}) {
    const startValue = validityValue(rawText, "start", parsed.b);
    const endValue = validityValue(rawText, "end", parsed.c);
    const isPermanent = /\bPERM\b/i.test(endValue || "");
    return {
        validityStart: parseUtcDate(startValue),
        validityEnd: isPermanent ? null : parseUtcDate(endValue),
        isPermanent
    };
}

function notamIdentity(notam) {
    const officialId = String(notam?.officialId || "").trim().toUpperCase();
    if (officialId) return officialId;
    const digest = createHash("sha256").update(String(notam?.rawText || ""), "utf8").digest("hex").slice(0, 24);
    return "RAW-" + digest;
}

function flattenPib(result) {
    const entries = [];
    for (const section of result?.sections || []) {
        for (const category of section.categories || []) {
            for (const notam of category.notams || []) {
                entries.push({ notam, section: section.heading || null, airport: section.airport || null,
                    category: category.heading || null });
            }
        }
    }
    return entries;
}

function purgeExpiredNotams(cache, now = new Date()) {
    const current = new Date(isoNow(now));
    const before = cache.records.length;
    cache.records = cache.records.filter(record => {
        if (record.isPermanent || !record.validityEnd) return true;
        const end = new Date(record.validityEnd);
        return Number.isNaN(end.getTime()) || end >= current;
    });
    return before - cache.records.length;
}

function mergeNotams(cache, result, now = new Date()) {
    const timestamp = isoNow(now);
    purgeExpiredNotams(cache, now);
    const byId = new Map(cache.records.map(record => [record.id, record]));
    for (const { notam, section, airport, category } of flattenPib(result)) {
        const id = notamIdentity(notam);
        const parsed = {
            q: notam.q ?? null, a: notam.a ?? null, b: notam.b ?? null, c: notam.c ?? null,
            d: notam.d ?? null, e: notam.e ?? null, f: notam.f ?? null, g: notam.g ?? null
        };
        const validity = parseValidity(notam.rawText, parsed);
        const previous = byId.get(id);
        const record = {
            id,
            source: SOURCE,
            sourceId: notam.sourceId || null,
            rawText: String(notam.rawText || ""),
            parsed,
            section,
            airport,
            category,
            firstSeen: previous?.firstSeen || timestamp,
            lastSeen: timestamp,
            validityStart: validity.validityStart,
            validityEnd: validity.validityEnd,
            isPermanent: validity.isPermanent
        };
        byId.set(id, record);
    }
    cache.records = [...byId.values()];
    cache.updatedAt = timestamp;
    purgeExpiredNotams(cache, now);
    return cache;
}

function loadNotamCache({ root = PROJECT_ROOT, now = new Date() } = {}) {
    const filename = cachePath(root);
    if (!fs.existsSync(filename)) return createCache();
    try {
        const value = JSON.parse(fs.readFileSync(filename, "utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.records)) {
            throw new Error("structure JSON du cache inattendue");
        }
        const cache = normalizeCache(value);
        if (purgeExpiredNotams(cache, now)) {
            try { saveNotamCache(cache, { root, now }); }
            catch (error) { cache.diagnostics.push("Nettoyage cache non enregistré : " + String(error.message || error).slice(0, 160)); }
        }
        return cache;
    } catch (error) {
        const diagnostics = ["Cache NOTAM corrompu ou illisible : " + String(error.message || error).slice(0, 180)];
        const corrupt = filename + ".corrupt-" + Date.now() + ".json";
        try { fs.renameSync(filename, corrupt); diagnostics.push("Fichier préservé : " + path.basename(corrupt)); }
        catch (renameError) { diagnostics.push("Préservation impossible : " + String(renameError.message || renameError).slice(0, 120)); }
        return createCache(diagnostics);
    }
}

function serializableCache(cache, now = new Date()) {
    purgeExpiredNotams(cache, now);
    return { version: CACHE_VERSION, updatedAt: cache.updatedAt, records: cache.records };
}

function saveNotamCache(cache, { root = PROJECT_ROOT, now = new Date() } = {}) {
    const directory = cacheDirectory(root);
    fs.mkdirSync(directory, { recursive: true });
    const filename = cachePath(root);
    const temporary = path.join(directory, ".notams-" + randomUUID() + ".tmp");
    let descriptor;
    try {
        descriptor = fs.openSync(temporary, "wx");
        fs.writeFileSync(descriptor, JSON.stringify(serializableCache(cache, now), null, 2) + "\n", "utf8");
        fs.closeSync(descriptor);
        descriptor = null;
        fs.renameSync(temporary, filename);
    } finally {
        if (descriptor !== null && descriptor !== undefined) {
            try { fs.closeSync(descriptor); } catch {}
        }
        try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch {}
    }
    return filename;
}

module.exports = {
    CACHE_VERSION, SOURCE, cachePath, cacheDirectory, parseUtcDate, parseValidity,
    notamIdentity, purgeExpiredNotams, flattenPib, loadNotamCache, mergeNotams, saveNotamCache
};
