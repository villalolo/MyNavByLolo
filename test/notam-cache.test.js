"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
    cachePath, parseUtcDate, parseValidity, purgeExpiredNotams,
    loadNotamCache, mergeNotams, saveNotamCache
} = require("../js/server/notam-cache.cjs");

function temporaryRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "lolonavlog-notam-cache-"));
}

function pibResult(notams) {
    return { sections: [{ heading: "EN-ROUTE", airport: "LFMM", categories: [{
        heading: "Avertissements", notams
    }] }] };
}

function notam(id, overrides = {}) {
    return {
        officialId: id,
        sourceId: "id_notam_checkbox_" + id,
        rawText: "LFFA-" + id + "\nB) 04 OCT 2026 0000\nC) 09 OCT 2026 1800\nD) 0700-1800\nE) ACTIVITE.",
        q: "LFMM / QXXXX / IV / W / A / 000/999 / 4354N00454E005",
        a: "LFMM", b: "04 OCT 2026 0000", c: "09 OCT 2026 1800",
        d: "0700-1800", e: "ACTIVITE.", f: "SFC", g: "FL055", ...overrides
    };
}

test("validity dates normalize UTC values and PERM", () => {
    assert.equal(parseUtcDate("04 OCT 2026 0000"), "2026-10-04T00:00:00.000Z");
    assert.equal(parseUtcDate("09/10/2026 18:00"), "2026-10-09T18:00:00.000Z");
    assert.equal(parseUtcDate("malformed"), null);
    assert.deepEqual(parseValidity("B) 04 OCT 2026 0000 C) 09 OCT 2026 1800"), {
        validityStart: "2026-10-04T00:00:00.000Z",
        validityEnd: "2026-10-09T18:00:00.000Z",
        isPermanent: false
    });
    assert.deepEqual(parseValidity("B) 04 OCT 2026 0000 C) PERM"), {
        validityStart: "2026-10-04T00:00:00.000Z", validityEnd: null, isPermanent: true
    });
});

test("new NOTAMs merge into one global cache with complete source metadata", () => {
    const cache = loadNotamCache({ root: temporaryRoot() });
    const now = new Date("2026-10-04T12:00:00Z");
    mergeNotams(cache, pibResult([notam("B1025/26")]), now);
    assert.equal(cache.records.length, 1);
    const record = cache.records[0];
    assert.equal(record.id, "B1025/26");
    assert.equal(record.source, "SOFIA-Briefing");
    assert.equal(record.section, "EN-ROUTE");
    assert.equal(record.category, "Avertissements");
    assert.equal(record.rawText.includes("ACTIVITE."), true);
    assert.deepEqual(record.parsed, {
        q: "LFMM / QXXXX / IV / W / A / 000/999 / 4354N00454E005",
        a: "LFMM", b: "04 OCT 2026 0000", c: "09 OCT 2026 1800",
        d: "0700-1800", e: "ACTIVITE.", f: "SFC", g: "FL055"
    });
    assert.equal(record.validityStart, "2026-10-04T00:00:00.000Z");
    assert.equal(record.validityEnd, "2026-10-09T18:00:00.000Z");
});

test("same identity is updated without duplication and preserves firstSeen", () => {
    const cache = loadNotamCache({ root: temporaryRoot() });
    mergeNotams(cache, pibResult([notam("R2680/26")]), new Date("2026-10-04T12:00:00Z"));
    const firstSeen = cache.records[0].firstSeen;
    mergeNotams(cache, pibResult([notam("R2680/26", { rawText: "UPDATED RAW" })]), new Date("2026-10-04T13:00:00Z"));
    assert.equal(cache.records.length, 1);
    assert.equal(cache.records[0].firstSeen, firstSeen);
    assert.equal(cache.records[0].lastSeen, "2026-10-04T13:00:00.000Z");
    assert.equal(cache.records[0].rawText, "UPDATED RAW");
});

test("PERM is retained and D schedule never controls expiry", () => {
    const cache = loadNotamCache({ root: temporaryRoot() });
    mergeNotams(cache, pibResult([
        notam("P0001/26", { rawText: "B) 04 OCT 2026 0000\nC) PERM\nD) 0700-1800", b: null, c: null }),
        notam("D0002/26", { rawText: "B) 04 OCT 2026 0000\nC) 09 OCT 2026 1800\nD) SR-SS", b: null, c: null })
    ]), new Date("2026-10-04T12:00:00Z"));
    assert.equal(cache.records.length, 2);
    assert.equal(cache.records.find(item => item.id === "P0001/26").isPermanent, true);
    assert.equal(cache.records.find(item => item.id === "D0002/26").validityEnd, "2026-10-09T18:00:00.000Z");
});

test("expiry cleanup removes only definitely expired records", () => {
    const cache = { records: [
        { id: "expired", validityEnd: "2026-10-04T11:59:00.000Z", isPermanent: false },
        { id: "future", validityEnd: "2026-10-04T12:01:00.000Z", isPermanent: false },
        { id: "current", validityEnd: "2026-10-04T12:00:00.000Z", isPermanent: false },
        { id: "ambiguous", validityEnd: null, isPermanent: false },
        { id: "perm", validityEnd: null, isPermanent: true }
    ] };
    assert.equal(purgeExpiredNotams(cache, new Date("2026-10-04T12:00:00Z")), 1);
    assert.deepEqual(cache.records.map(item => item.id), ["future", "current", "ambiguous", "perm"]);
});

test("cleanup runs when loading an existing cache", () => {
    const root = temporaryRoot();
    const cache = { version: 1, updatedAt: null, records: [
        { id: "expired", rawText: "x", validityEnd: "2026-10-03T00:00:00.000Z", isPermanent: false },
        { id: "future", rawText: "y", validityEnd: "2026-10-05T00:00:00.000Z", isPermanent: false }
    ] };
    fs.mkdirSync(path.dirname(cachePath(root)), { recursive: true });
    fs.writeFileSync(cachePath(root), JSON.stringify(cache));
    assert.deepEqual(loadNotamCache({ root, now: new Date("2026-10-04T00:00:00Z") }).records.map(item => item.id), ["future"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(cachePath(root), "utf8")).records.map(item => item.id), ["future"]);
});

test("multiple PIBs merge globally and hundreds of records use the same store", () => {
    const cache = loadNotamCache({ root: temporaryRoot() });
    const many = Array.from({ length: 500 }, (_, index) => notam("H" + String(index).padStart(4, "0") + "/26"));
    mergeNotams(cache, pibResult(many), new Date("2026-10-04T12:00:00Z"));
    mergeNotams(cache, pibResult([many[0], notam("OTHER/26")]), new Date("2026-10-04T13:00:00Z"));
    assert.equal(cache.records.length, 501);
});

test("corrupt cache is preserved and replaced with a clean in-memory cache", () => {
    const root = temporaryRoot();
    const filename = cachePath(root);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, "{not valid json");
    const cache = loadNotamCache({ root });
    assert.equal(cache.records.length, 0);
    assert.match(cache.diagnostics[0], /corrompu|illisible/);
    assert.equal(fs.existsSync(filename), false);
    assert.equal(fs.readdirSync(path.dirname(filename)).some(name => name.includes(".corrupt-")), true);
});

test("cache persistence is atomic and stores no browser/session fields", () => {
    const root = temporaryRoot();
    // One fixed test clock inside the fixture's validity (04–09 OCT 2026): saving with the real
    // clock would purge the record once that date has passed and make the test date-sensitive.
    const now = new Date("2026-10-04T12:00:00Z");
    const cache = loadNotamCache({ root, now });
    mergeNotams(cache, pibResult([notam("A0001/26")]), now);
    saveNotamCache(cache, { root, now });
    const filename = cachePath(root);
    const stored = fs.readFileSync(filename, "utf8");
    assert.equal(JSON.parse(stored).records.length, 1);
    assert.equal(fs.readdirSync(path.dirname(filename)).some(name => name.endsWith(".tmp")), false);
    assert.doesNotMatch(stored, /JSESSIONID|cookie|headers|storageState|password/i);
    assert.deepEqual(Object.keys(JSON.parse(stored).records[0]).sort(), [
        "airport", "category", "firstSeen", "id", "isPermanent", "lastSeen",
        "parsed", "rawText", "section", "source", "sourceId", "validityEnd", "validityStart"
    ]);
});
