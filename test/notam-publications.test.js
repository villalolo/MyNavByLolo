const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
let applyNotamFilters, createDefaultNotamFilters, aggregateSiaPublicationReferences, GOOGLE_SIA_SEARCH_ORIGIN, OFFICIAL_SIA_DOMAIN, isRestrictedSiaGoogleSearchUrl, officialNotamEField, parseSiaPublicationReferences;
test.before(async () => {
    ({ applyNotamFilters, createDefaultNotamFilters } = await import("../js/notam-filter.mjs"));
    ({ GOOGLE_SIA_SEARCH_ORIGIN, OFFICIAL_SIA_DOMAIN, isRestrictedSiaGoogleSearchUrl, officialNotamEField, parseSiaPublicationReferences } = await import("../js/notam-publications.mjs"));
    ({ aggregateSiaPublicationReferences } = await import("../js/notam-publications.mjs"));
});

function item(rawText, extra = {}) { return { officialId: "LFFA-R1001/26", rawText, category: "Avertissements", section: "EN-ROUTE", ...extra }; }
function result(notam) { return { reportedCount: 1, sections: [{ heading: "EN-ROUTE", airport: "LFMM", categories: [{ heading: "Avertissements", notams: [notam] }] }] }; }

test("detects regular SUP AIP 054/26 in E)", () => {
    const refs = parseSiaPublicationReferences(item("E) NOTAM TRIGGER - SUP AIP 054/26 : ZRT GARRIGUES"));
    assert.deepEqual(refs.map(({ type, number, year, airac }) => ({ type, number, year, airac })), [{ type: "SUP_AIP", number: "054", year: "26", airac: false }]);
});
test("detects SUP AIP AIRAC 037/26", () => {
    const refs = parseSiaPublicationReferences("NOTAM TRIGGER - SUP AIP AIRAC 037/26");
    assert.equal(refs.length, 1); assert.equal(refs[0].number, "037"); assert.equal(refs[0].airac, true);
});
test("detects MODIFIE after a SUP AIP reference", () => {
    const refs = parseSiaPublicationReferences("SUP AIP 207/26 MODIFIE");
    assert.equal(refs.length, 1); assert.equal(refs[0].number, "207"); assert.equal(refs[0].year, "26");
});
test("accepts case and spacing variations", () => {
    const refs = parseSiaPublicationReferences("sup   aip   airac 7 / 2026, modifiée");
    assert.equal(refs.length, 1); assert.equal(refs[0].number, "007"); assert.equal(refs[0].year, "2026"); assert.equal(refs[0].airac, true);
});
test("deduplicates identical references", () => {
    const refs = parseSiaPublicationReferences("SUP AIP 054/26 ; SUP AIP 054/26 MODIFIE ; SUP AIP 054/26");
    assert.equal(refs.length, 1);
});
test("preserves multiple distinct references", () => {
    const refs = parseSiaPublicationReferences("SUP AIP 054/26 et SUP AIP AIRAC 037/26");
    assert.deepEqual(refs.map(ref => ref.number), ["054", "037"]);
});
test("ordinary NOTAM text produces no publication link", () => {
    assert.deepEqual(parseSiaPublicationReferences(item("E) RUNWAY CLOSED")), []);
});
test("raw E) text remains unchanged", () => {
    const raw = "E) SUP AIP 052/26 MODIFIE : création d'une ZRT";
    const notam = item(raw); parseSiaPublicationReferences(notam); assert.equal(notam.rawText, raw);
});
test("references are read from the official E) field before unrelated text", () => {
    const notam = item("A) LFMM\nE) SUP AIP 054/26\nQ) LFMM / QXXXX / V / W / 000/050 / 4354N00454E005\nE) OTHER TEXT");
    assert.equal(officialNotamEField(notam), "SUP AIP 054/26");
});
test("cached parsed E) fields remain compatible", () => {
    const refs = parseSiaPublicationReferences({ rawText: "", parsed: { e: "SUP AIP 055/26" } });
    assert.equal(refs[0].number, "055");
});
test("all generated URLs use Google with the official SIA site restriction", () => {
    const refs = parseSiaPublicationReferences("SUP AIP 054/26");
    const url = new URL(refs[0].url);
    assert.equal(url.origin + url.pathname, GOOGLE_SIA_SEARCH_ORIGIN);
    assert.equal(url.searchParams.get("as_sitesearch"), OFFICIAL_SIA_DOMAIN);
    assert.equal(isRestrictedSiaGoogleSearchUrl(refs[0].url), true);
});
test("opaque document IDs are not guessed", () => {
    const refs = parseSiaPublicationReferences("SUP AIP 054/26");
    assert.equal(refs[0].strategy, "google-site-restricted"); assert.equal(refs[0].exact, false);
    assert.equal(/15038334|lf_sup_2026_054_fr\.pdf/i.test(refs[0].url), false);
});
test("search query contains the complete AIRAC reference", () => {
    const url = new URL(parseSiaPublicationReferences("SUP AIP AIRAC 037/26")[0].url);
    assert.equal(url.searchParams.get("as_q"), "SUP AIP AIRAC 037/26");
});
test("search query safely encodes punctuation and spaces", () => {
    const url = new URL(parseSiaPublicationReferences("SUP AIP 208/26")[0].url);
    assert.equal(url.searchParams.get("as_q"), "SUP AIP 208/26");
    assert.match(url.search, /%2F/i); assert.match(url.search, /\+/);
});
test("hidden filtered NOTAM keeps publication metadata for the audit view", () => {
    const notam = item("AU: PERM\nE) SUP AIP AIRAC 037/26");
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    const filtered = applyNotamFilters(result(notam), filters, {});
    assert.equal(filtered.hidden.length, 1); assert.equal(filtered.hidden[0].publicationReferences[0].number, "037");
});
test("publication metadata is separate from the raw item", () => {
    const notam = item("E) SUP AIP 054/26"); const before = structuredClone(notam);
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    const filtered = applyNotamFilters(result(notam), filters, {});
    assert.deepEqual(notam, before); assert.equal(filtered.visible[0].publicationReferences.length, 1);
});
test("rendered publication links open safely in a new tab", () => {
    const app = fs.readFileSync(require.resolve("../js/app.js"), "utf8");
    assert.match(app, /link\.target = "_blank"/); assert.match(app, /link\.rel = "noopener noreferrer"/);
    assert.match(app, /Rechercher le \$\{reference\.label\} sur le SIA/);
});
test("aggregates duplicate references from the complete raw briefing", () => {
    const first = item("E) SUP AIP 208/26", { officialId: "R1234/26" });
    const second = item("E) SUP AIP 208/26", { officialId: "R1240/26" });
    const third = item("E) SUP AIP 208/26", { officialId: "D4567/26" });
    const briefing = { sections: [{ heading: "A", categories: [{ heading: "C", notams: [first, second, third] }] }] };
    const publications = aggregateSiaPublicationReferences(briefing, { evaluations: [
        { item: first, status: "visible", publicationReferences: parseSiaPublicationReferences(first) },
        { item: second, status: "hidden", publicationReferences: parseSiaPublicationReferences(second) },
        { item: third, status: "uncertain", publicationReferences: parseSiaPublicationReferences(third) }
    ] });
    assert.equal(publications.length, 1); assert.deepEqual(publications[0].sources.map(source => source.id), ["R1234/26", "R1240/26", "D4567/26"]);
    assert.deepEqual(publications[0].sources.map(source => source.status), ["visible", "hidden", "uncertain"]);
});
test("AIRAC and regular references remain distinct identities", () => {
    const a = item("E) SUP AIP 037/26", { officialId: "A1/26" });
    const b = item("E) SUP AIP AIRAC 037/26", { officialId: "A2/26" });
    const briefing = { sections: [{ categories: [{ notams: [a, b] }] }] };
    assert.equal(aggregateSiaPublicationReferences(briefing).length, 2);
});
