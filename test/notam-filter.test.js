const test = require("node:test");
const assert = require("node:assert/strict");

async function filterModule() { return import("../js/notam-filter.mjs"); }

const route = [{ latitude: 43.75, longitude: 4.5 }, { latitude: 43.85, longitude: 4.6 }];
const aerodromes = new Map([
    ["LFNG", { identifier: "LFNG", latitude: 43.75, longitude: 4.5 }],
    ["LFMV", { identifier: "LFMV", latitude: 43.90, longitude: 4.7 }],
    ["LFML", { identifier: "LFML", latitude: 43.43, longitude: 5.21 }]
]);
const context = { routePolyline: route, aerodromes, departure: "LFNG", destination: "LFMV" };
function item(rawText, category = "Avertissements") {
    return { officialId: "TEST-1", rawText, category, section: "EN-ROUTE", airport: "LFMM" };
}
function result(...items) { return { reportedCount: items.length, sections: [{ heading: "EN-ROUTE", airport: "LFMM", categories: [{ heading: "Test", notams: items }] }] }; }
function raw(overrides = {}) { return { source: "SOFIA-Briefing", parsedCount: 1, ...result(item("TEST")), ...overrides }; }

test("defaults match the pilot-controlled filter contract", async () => {
    const { createDefaultNotamFilters } = await filterModule();
    assert.deepEqual(createDefaultNotamFilters(), {
        allAltitudes: false, altitudeMin: 0, altitudeMax: 50, allDistances: false, distanceNm: 20,
        vfr: true, ifr: false, perm: false, obstacles: true, obstacleMinFt: 500,
        categories: { airspace: true, warnings: true, ats: true, aerodrome: true, obstacles: true, navaids: true, lighting: true, ifrProcedures: false, generalFir: false, transitGround: false }
    });
});

test("permissive profile removes every local filter", async () => {
    const { createPermissiveNotamFilters } = await filterModule();
    assert.deepEqual(createPermissiveNotamFilters(), {
        allAltitudes: true, altitudeMin: 0, altitudeMax: 999, allDistances: true, distanceNm: 20,
        vfr: true, ifr: true, perm: true, obstacles: true, obstacleMinFt: 0,
        categories: { airspace: true, warnings: true, ats: true, aerodrome: true, obstacles: true, navaids: true, lighting: true, ifrProcedures: true, generalFir: true, transitGround: true }
    });
});

test("PERM notices in every briefing section are hidden by defaults and restored permissively", async () => {
    const { applyNotamFilters, createDefaultNotamFilters, createPermissiveNotamFilters } = await filterModule();
    const departure = { ...item("DU: 04 10 2026 00:00 AU: PERM\nA) LFML\nE) FREQUENCY MODIFICATION"), officialId: "LFFA-A4367/26" };
    const finalSection = { ...item("C) PERM\nA) LFMT\nE) FREQUENCY MODIFICATION"), officialId: "LFFA-A1649/26" };
    const briefing = { reportedCount: 2, sections: [
        { heading: "DEPARTURE", categories: [{ heading: "ATS", notams: [departure] }] },
        { heading: "FINAL", categories: [{ heading: "ATS", notams: [finalSection] }] }
    ] };
    const defaults = applyNotamFilters(briefing, createDefaultNotamFilters(), context);
    assert.equal(defaults.hidden.length, 2);
    assert.ok(defaults.hidden.every(evaluation => evaluation.reasons.some(reason => /permanent/.test(reason))));
    const permissive = applyNotamFilters(briefing, createPermissiveNotamFilters(), context);
    assert.equal(permissive.counts.raw, 2);
    assert.equal(permissive.hidden.length, 0);
    assert.equal(permissive.visible.length, 2);
});

test("normalized permanent fields are honored even without raw validity text", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const cached = { ...item("A) LFML\nE) FREQUENCY MODIFICATION"), isPermanent: true };
    const parsed = { ...item("A) LFMT\nE) FREQUENCY MODIFICATION"), parsed: { c: "PERM", isPermanent: true } };
    const out = applyNotamFilters(result(cached, parsed), createDefaultNotamFilters(), context);
    assert.equal(out.hidden.length, 2);
    assert.ok(out.hidden.every(evaluation => evaluation.reasons.some(reason => /permanent/.test(reason))));
});

test("IFR, PERM and altitude criteria are reversible with explicit reasons", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const n = item("ID I1234/26\nAU: PERM\nQ) LFMM / QXXXX / I / NBO / A / 095/245 / 4354N00454E005\nF) FL095\nG) FL245");
    const first = applyNotamFilters(result(n), createDefaultNotamFilters(), context);
    assert.equal(first.hidden.length, 1);
    assert.match(first.hidden[0].reasons.join(" "), /IFR uniquement/);
    assert.match(first.hidden[0].reasons.join(" "), /permanent/);
    assert.match(first.hidden[0].reasons.join(" "), /Plage verticale/);
    const permissive = createDefaultNotamFilters(); permissive.ifr = true; permissive.perm = true; permissive.allAltitudes = true;
    assert.equal(applyNotamFilters(result(n), permissive, context).visible.length, 1);
});

test("IV applicability is visible in the default VFR selection", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const out = applyNotamFilters(result(item("Q) LFMM / QWULW / IV / W / 000/035 / 4354N00454E005")), createDefaultNotamFilters(), context);
    assert.equal(out.visible.length, 1); assert.equal(out.hidden.length, 0);
});

test("all-altitudes and all-distances disable only their corresponding tests", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const n = item("Q) LFMM / QWULW / V / W / 095/245 / 4500N0053000E005\nF) FL095\nG) FL245");
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    assert.equal(applyNotamFilters(result(n), filters, context).visible.length, 1);
});

test("obstacle height is compared only when explicit AGL height is available", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const low = item("A) LFML\nE) CRANE HEIGHT 233 FT AGL", "Obstacles");
    const filters = createDefaultNotamFilters(); filters.allDistances = true;
    const hidden = applyNotamFilters(result(low), filters, context);
    assert.equal(hidden.hidden.length, 1); assert.match(hidden.hidden[0].reasons[0], /233 ft AGL/);
    filters.obstacleMinFt = 0; assert.equal(applyNotamFilters(result(low), filters, context).visible.length, 1);
    const unknown = item("A) LFML\nE) CRANE TOP 1200 FT AMSL", "Obstacles");
    assert.equal(applyNotamFilters(result(unknown), filters, context).uncertain.length, 1);
});

test("A) aerodrome distance uses SIA coordinates for local notices", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true;
    const far = applyNotamFilters(result(item("A) LFML\nE) RUNWAY WORK", "Informations aérodrome")), filters, context);
    assert.equal(far.hidden.length, 1); assert.match(far.hidden[0].reasons[0], /Aérodrome LFML/);
    const near = applyNotamFilters(result(item("A) LFMV\nE) RUNWAY WORK", "Informations aérodrome")), filters, context);
    assert.equal(near.visible.length, 1);
});

test("Q-line geometry takes precedence for airspace/activity over a distant A)", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const n = item("A) LFML\nQ) LFMM / QWULW / V / W / 000/050 / 4354N00454E020\nE) ACTIVITY", "Avertissements");
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true;
    assert.equal(applyNotamFilters(result(n), filters, context).visible.length, 1);
});

test("LFXX and multi-FIR A) values do not trigger aerodrome lookup", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true;
    for (const a of ["LFXX", "LFMM/LFBB"]) {
        const out = applyNotamFilters(result(item(`A) ${a}\nE) FIR INFORMATION`, "Informations générales FIR")), filters, context);
        assert.equal(out.hidden.length, 1); assert.ok(!out.hidden[0].reasons.some(reason => /Aérodrome/.test(reason)));
    }
});

test("transit ground and IFR procedure categories follow their explicit switches", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const ground = item("A) LFML\nE) TAXIWAY CLOSED", "Aire de manoeuvre");
    const proc = item("A) LFMV\nE) SID RNP PROCEDURE", "Procédures IFR");
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    const first = applyNotamFilters(result(ground, proc), filters, context);
    assert.equal(first.hidden.length, 2);
    filters.categories.transitGround = true; filters.categories.ifrProcedures = true;
    assert.equal(applyNotamFilters(result(ground, proc), filters, context).visible.length, 2);
});

test("uncertain classification remains visible and raw input is unchanged", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const n = item("E) NOTICE WITH UNKNOWN REFERENCE"); const before = structuredClone(n);
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    const out = applyNotamFilters(result(n), filters, context);
    assert.equal(out.uncertain.length, 1); assert.equal(out.visible.length, 1); assert.deepEqual(n, before);
});

test("counters and hidden audit are deterministic", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const filters = createDefaultNotamFilters(); filters.allAltitudes = true; filters.allDistances = true;
    const out = applyNotamFilters(result(item("E) VFR", "Avertissements"), item("E) SID RNP", "Procédures IFR"), item("E) UNKNOWN")), filters, context);
    assert.equal(out.counts.raw, 3); assert.equal(out.counts.hidden, 1); assert.equal(out.counts.visible, 2); assert.equal(out.hidden[0].reasons.length > 0, true);
});

test("Q-line coordinates and radius are parsed", async () => {
    const { parseQLine } = await filterModule();
    const q = parseQLine("LFMM / QWULW / V / W / 000/050 / 4354N00454E020");
    assert.equal(q.applicability, "V"); assert.equal(q.lower, 0); assert.equal(q.upper, 50); assert.equal(q.geometry.radiusNm, 20);
});
test("route distance uses the geographic polyline", async () => {
    const { distancePointToRouteNM } = await filterModule();
    assert.ok(distancePointToRouteNM({ latitude: 43.8, longitude: 4.55 }, route) < 1);
});
test("route distance distinguishes a distant point", async () => {
    const { distancePointToRouteNM } = await filterModule();
    assert.ok(distancePointToRouteNM({ latitude: 44.8, longitude: 5.5 }, route) > 50);
});
test("missing route geometry is retained as uncertain", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true;
    const out = applyNotamFilters(result(item("E) ATS SERVICE", "ATS")), f, { aerodromes });
    assert.equal(out.uncertain.length, 1); assert.equal(out.visible.length, 1);
});
test("distance failure has an explicit corridor reason", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true;
    const out = applyNotamFilters(result(item("A) LFML\nE) RUNWAY WORK", "Informations aérodrome")), f, context);
    assert.match(out.hidden[0].reasons.join(" "), /corridor|Aérodrome/);
});
test("vertical overlap at the selected boundary is visible", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("Q) LFMM / QXXXX / V / W / 050/100 / 4354N00454E005")), f, context).hidden.length, 0);
});
test("vertical range above the window is hidden", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("Q) LFMM / QXXXX / V / W / 051/100 / 4354N00454E005")), f, context).hidden.length, 1);
});
test("AGL and AMSL are never converted implicitly", async () => {
    const { parseVertical } = await filterModule();
    assert.equal(parseVertical({ f: "500 FT AGL", g: "1000 FT AMSL" }, {}).reference, "unknown");
});
test("VFR can be explicitly disabled", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.vfr = false; f.allAltitudes = true; f.allDistances = true;
    assert.match(applyNotamFilters(result(item("Q) LFMM / QXXXX / V / W / 000/050 / 4354N00454E005")), f, context).hidden[0].reasons[0], /VFR/);
});
test("IFR becomes visible when enabled", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.ifr = true; f.allAltitudes = true; f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("Q) LFMM / QXXXX / I / W / 000/050 / 4354N00454E005")), f, context).hidden.length, 0);
});
test("PERM becomes visible when enabled", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.perm = true; f.allAltitudes = true; f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("AU: PERM\nE) ATS SERVICE", "ATS")), f, context).hidden.length, 0);
});

const categoryCases = [
    ["airspace", "E) TEMPORARY AIRSPACE RESTRICTION"], ["warnings", "E) WARNING ACTIVITY"], ["ats", "E) TWR FREQUENCY"],
    ["aerodrome", "E) AERODROME RUNWAY WORK"], ["obstacles", "E) CRANE HEIGHT 200 FT AGL"], ["navaids", "E) VOR DME"], ["lighting", "E) PAPI LIGHTING"]
];
for (const [key, rawText] of categoryCases) test(`category switch hides ${key}`, async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.categories[key] = false;
    const out = applyNotamFilters(result(item(rawText, key)), f, context);
    assert.equal(out.hidden.length, 1); assert.ok(out.hidden[0].reasons.length);
});
test("general FIR is hidden by default", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("A) LFXX\nE) GENERAL FIR INFORMATION", "FIR")), f, context).hidden.length, 1);
});
test("general FIR reappears when enabled", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.categories.generalFir = true;
    assert.equal(applyNotamFilters(result(item("A) LFXX\nE) GENERAL FIR INFORMATION", "FIR")), f, context).hidden.length, 0);
});
test("transit ground at an endpoint is not implicitly suppressed", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true;
    assert.equal(applyNotamFilters(result(item("A) LFMV\nE) TAXIWAY WORK", "Aire de manoeuvre")), f, context).hidden.length, 0);
});
test("transit ground switch restores a non-endpoint aerodrome", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.categories.transitGround = true;
    assert.equal(applyNotamFilters(result(item("A) LFML\nE) TAXIWAY WORK", "Aire de manoeuvre")), f, context).hidden.length, 0);
});
test("IFR procedure switch restores a SID", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.categories.ifrProcedures = true;
    assert.equal(applyNotamFilters(result(item("E) SID RNP PROCEDURE", "Procédures IFR")), f, context).hidden.length, 0);
});
test("Q circle can make a distant A) relevant", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true;
    const out = applyNotamFilters(result(item("A) LFML\nQ) LFMM / QWULW / V / W / 000/050 / 4354N00454E020", "Avertissements")), f, context);
    assert.equal(out.hidden.length, 0);
});
test("all distances keeps a far obstacle visible", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.obstacleMinFt = 0;
    assert.equal(applyNotamFilters(result(item("A) LFML\nE) CRANE HEIGHT 180 FT AGL", "Obstacles")), f, context).visible.length, 1);
});
test("zero obstacle threshold does not reject a low obstacle", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; f.obstacleMinFt = 0;
    assert.equal(applyNotamFilters(result(item("E) CRANE HEIGHT 1 FT AGL", "Obstacles")), f, context).hidden.length, 0);
});
test("multiple independent failures are retained", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allDistances = true;
    const out = applyNotamFilters(result(item("AU: PERM\nQ) LFMM / QXXXX / I / W / 095/245 / 4500N0053000E005")), f, context);
    assert.ok(out.hidden[0].reasons.length >= 3);
});
test("default factory returns independent category objects", async () => {
    const { createDefaultNotamFilters } = await filterModule(); const a = createDefaultNotamFilters(), b = createDefaultNotamFilters();
    a.categories.ats = false; assert.equal(b.categories.ats, true);
});
test("unknown category remains visible under a disabled category set", async () => {
    const { applyNotamFilters, createDefaultNotamFilters } = await filterModule();
    const f = createDefaultNotamFilters(); f.allAltitudes = true; f.allDistances = true; Object.keys(f.categories).forEach(key => { f.categories[key] = false; });
    const out = applyNotamFilters(result(item("E) UNCLASSIFIED NOTICE", "Unknown")), f, context); assert.equal(out.visible.length, 1); assert.equal(out.hidden.length, 0);
});
