const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server.js");
const { loadSiaModel } = require("../js/sia-loader.mjs");
const { createRouteAirspaceCache, recalculateNavLog, qnhAltitudeToPressureAltitudeFt, aerodromeRadio, endpointAerodromeRadio, transitRadio, formatLegAirspace,
    navLogRadioAndAirspace, atisMetadataForAerodrome, extractAtisTelephone } = require("../js/sia-navlog.mjs");
const { deriveAixmBoundary, boundaryGeoJson } = require("../js/sia-geometry.mjs");
const { buildRasAssociations, buildCtrAssociations } = require("../js/sia-ras.mjs");

test("AIXM CTR links to typed XML CTR Tour service; APP sector stays diagnostic only", () => {
    const bbox = { minLat: 1, maxLat: 2, minLon: 1, maxLon: 2 };
    const ctr = { key: "aixm:ctr", type: "CTR", name: "TEST", parts: [{ bbox }], services: [], source: { dataset: "AIXM" } };
    const xmlCtr = { identity: "xml-ctr", type: "CTR", name: "TEST", parts: [{ name: ".", bbox }],
        source: { lk: "[LF][CTR TEST]" }, services: ["xml:tour", "xml:sol"] };
    const freq = (value, pk) => ({ value, source: { pk }, remarks: "", sectorSituation: "" });
    const tour = { id: "tour", type: "TWR", operationalLabel: "Tour", frequencies: [freq("118.200", "f1"), freq("118.775", "f2")] };
    const sol = { id: "sol", type: "TWR", operationalLabel: "Sol", frequencies: [freq("121.955", "f3")] };
    const app = { key: "aixm:app", type: "SECTOR", localType: "APP", name: "ARBITRARY",
        services: ["xml:app"], source: { dataset: "AIXM" } };
    const model = { aixmAirspaceByMid: new Map([["ctr", ctr], ["app", app]]),
        xmlAirspaceByPk: new Map([["xml-ctr", xmlCtr]]), aerodromes: new Map(), services: new Map([
            ["xml:tour", tour], ["xml:sol", sol], ["xml:app", { type: "APP", frequencies: [freq("130.855", "f4")] }]
        ]) };
    buildCtrAssociations(model);
    assert.equal(model.aixmAirspaceByMid.get("app"), app);
    assert.equal(model.ctrAssociations.get(ctr.key).state, "resolved");
    assert.equal(model.ctrAssociations.get(ctr.key).reason, "multiple-published-tour-frequencies");
    const ctrItem = { airspace: ctr, label: "CTR TEST [D] SFC/1500 AMSL" };
    const appItem = { airspace: app, label: "SECTOR ARBITRARY SFC/FL145" };
    const leg = { displayed: [ctrItem, ctrItem, appItem], indeterminate: [{ ...appItem, horizontal: "crossed" }], ras: [] };
    assert.deepEqual(formatLegAirspace(leg), [ctrItem.label]);
    assert.deepEqual(transitRadio(model, leg), ["TWR 118.200 / 118.775"]);
    assert.deepEqual(navLogRadioAndAirspace(model, [{}, {}], { legs: [leg] }).legRadio[0],
        ["TWR 118.200 / 118.775"]);
    assert.deepEqual(transitRadio(model, { displayed: [], indeterminate: [{ ...ctrItem, horizontal: "crossed" }] }),
        ["TWR 118.200 / 118.775"]);
});

test("RAS sectors use typed SIV FIS frequencies in RADIO and never print as altitude airspace", () => {
    const numbers = ["1", "1.1", "1.2", "2", "2.1", "3", "4"];
    const ras = numbers.map(number => ({ key: `aixm:${number}`, type: "RAS",
        localType: "FLIGHT INFORMATION SECTOR", name: `SIV MONTPELLIER ${number}`, code: `FIS${number}` }));
    const siv = { type: "SIV", identity: "siv", name: "SIV MONTPELLIER", source: { lk: "SIV" },
        parts: ras.map((_, index) => ({ identity: `part${index}`, name: numbers[index], source: { lk: `part${index}` } })),
        services: ["xml:fis"] };
    const service = { id: "fis", type: "FIS", locationLabel: "Montpellier", operationalLabel: "Information",
        source: { lk: "FIS" }, frequencies: [
            { value: "134.375", remarks: "SIV 1, 1.1 et/and 1.2", source: { pk: "f1" } },
            { value: "125.900", remarks: "SIV 2 et/and 2.1", source: { pk: "f2" } },
            { value: "136.625", remarks: "SIV 3", source: { pk: "f3" } }
        ] };
    const model = { aixmAirspaceByMid: new Map(ras.map(space => [space.code, space])),
        xmlAirspaceByPk: new Map([[siv.identity, siv]]), services: new Map([["xml:fis", service]]) };
    buildRasAssociations(model);
    assert.deepEqual(ras.map(space => model.rasAssociations.get(space.key).radio),
        [["SIV 134.375"], ["SIV 134.375"], ["SIV 134.375"],
            ["SIV 125.900"], ["SIV 125.900"], ["SIV 136.625"], []]);
    assert.equal(model.rasAssociations.get(ras[6].key).state, "unresolved");
    const rasItem = { airspace: ras[3], label: "RAS SIV MONTPELLIER 2" };
    const ctrItem = { airspace: { type: "CTR", services: [] }, label: "CTR TEST" };
    const others = ["TMA", "R", "P", "D"].map(type => ({ airspace: { type, services: [] }, label: `${type} TEST` }));
    const leg = { displayed: [rasItem, ctrItem, ...others], indeterminate: [{ ...rasItem, horizontal: "crossed" }],
        ras: [3, 4, 4, 6, 0].map(index => ({ association: model.rasAssociations.get(ras[index].key) })) };
    assert.deepEqual(formatLegAirspace(leg), ["CTR TEST", "TMA TEST", "R TEST", "P TEST", "D TEST"]);
    assert.deepEqual(transitRadio(model, leg), ["SIV 125.900", "SIV 134.375"]);
    const presentation = navLogRadioAndAirspace(model, [{}, {}], { legs: [leg] });
    assert.deepEqual(presentation.legRadio[0], ["SIV 125.900", "SIV 134.375"]);
});

const aixm = `<?xml version="1.0" encoding="UTF-8"?>
<AIXM-Snapshot version="4.5" effective="2026-09-03T00:00:00.000+02:00">
<Ase><AseUid mid="a1"><codeType>CTR</codeType><codeId>LFMT</codeId></AseUid><txtName>CTR TEST</txtName><codeClass>D</codeClass><codeDistVerLower>ALT</codeDistVerLower><valDistVerLower>0</valDistVerLower><uomDistVerLower>FT</uomDistVerLower><codeDistVerUpper>ALT</codeDistVerUpper><valDistVerUpper>2500</valDistVerUpper><uomDistVerUpper>FT</uomDistVerUpper></Ase>
<Abd><AbdUid mid="b1"><AseUid mid="a1"/></AbdUid><Avx><codeType>GRC</codeType><geoLat>430000N</geoLat><geoLong>0030000E</geoLong></Avx></Abd>
<Ahp><AhpUid mid="ad1"><codeId>LFMT</codeId></AhpUid><txtName>Montpellier</txtName><geoLat>433459.74N</geoLat><geoLong>0035740.96E</geoLong></Ahp>
<Rwy><RwyUid mid="r1"><AhpUid mid="ad1"/><txtDesig>12L/30R</txtDesig></RwyUid></Rwy>
<Uni><UniUid mid="u1"><AhpUid mid="ad1"/></UniUid></Uni>
<Ser><SerUid mid="s1"><UniUid mid="u1"/><codeType>TWR</codeType></SerUid></Ser>
<Fqy><FqyUid mid="f1"><SerUid mid="s1"/></FqyUid><valFreqTrans>118.200</valFreqTrans><uomFreq>MHZ</uomFreq><Cdl><txtCallSign>MONTPELLIER - TOUR / TOWER</txtCallSign><codeLang>en</codeLang></Cdl></Fqy>
</AIXM-Snapshot>`;

const sia = `<?xml version="1.0" encoding="ISO-8859-1"?>
<SiaExport Version="5"><Situation effDate="2026-09-03">
<EspaceS><Espace pk="e1" lk="[LF][CTR TEST]"><TypeEspace>CTR</TypeEspace><Nom>CTR TEST</Nom></Espace></EspaceS>
<PartieS><Partie pk="p1"><Espace pk="e1"/><NomUsuel>TEST</NomUsuel><NumeroPartie>10</NumeroPartie><Contour>1,grc(43 3:0m:=)</Contour><Geometrie>43,3\n43,4\n44,4\n44,3\n43,3</Geometrie></Partie></PartieS>
<VolumeS><Volume pk="v1"><Partie pk="p1"/><Classe>D</Classe><PlancherRefUnite>SFC</PlancherRefUnite><Plancher>0</Plancher><PlafondRefUnite>ft AMSL</PlafondRefUnite><Plafond>2500</Plafond></Volume></VolumeS>
<AdS><Ad pk="ad1" lk="[LF][MT]"><AdCode>MT</AdCode><AdNomComplet>Montpellier</AdNomComplet><ArpLat>43.583261</ArpLat><ArpLong>3.961378</ArpLong></Ad><Ad pk="ad2" lk="[LF][MV]"><AdCode>MV</AdCode><AdNomComplet>Avignon</AdNomComplet><ArpLat>43.906581</ArpLat><ArpLong>4.902028</ArpLong></Ad></AdS>
<RwyS><Rwy pk="r1"><Ad pk="ad1"/><Rwy>12L/30R</Rwy></Rwy></RwyS>
<ServiceS><Service pk="srv1"><Ad pk="ad1"/><Espace pk="e1"/><Service>TWR</Service><IndicService>Tour</IndicService></Service><Service pk="srv2"><Ad pk="ad1"/><Service>TWR</Service><IndicService>Sol</IndicService></Service><Service pk="atis-mt"><Ad pk="ad1"/><Service>ATIS</Service><IndicLieu>MONTPELLIER</IndicLieu></Service><Service pk="atis-mv"><Ad pk="ad2"/><Service>ATIS</Service><IndicLieu>AVIGNON</IndicLieu></Service></ServiceS>
<FrequenceS><Frequence pk="f1"><Service pk="srv1"/><Frequence>118.200</Frequence></Frequence><Frequence pk="f2"><Service pk="srv1"/><Frequence>118.775</Frequence></Frequence><Frequence pk="f3"><Service pk="srv2"/><Frequence>121.955</Frequence></Frequence><Frequence pk="f4"><Service pk="atis-mt"/><Frequence>124.130</Frequence><Remarque>TEL ATIS : 04 67 13 11 70</Remarque></Frequence><Frequence pk="f5"><Service pk="atis-mv"/><Frequence>120.830</Frequence><Remarque>TEL : 04 90 84 32 84</Remarque></Frequence></FrequenceS>
</Situation></SiaExport>`;

function response(text, status = 200) {
    const bytes = new TextEncoder().encode(text);
    let offset = 0;
    const body = new ReadableStream({ pull(controller) {
        if (offset >= bytes.length) return controller.close();
        const end = Math.min(offset + 37, bytes.length);
        controller.enqueue(bytes.slice(offset, end)); offset = end;
    } });
    return new Response(body, { status });
}
const sourceStatus = { state: "ready", effectiveDate: "2026-09-03", sources: {
    aixm: { filename: "a.xml", version: "4.5" }, xmlSia: { filename: "s.xml", version: "5" }
} };
async function fixtureModel(xml = sia) {
    let calls = 0;
    return loadSiaModel({ fetchImpl: async url => {
        calls++;
        if (url === "/api/sia/status") return Response.json(sourceStatus);
        if (url.includes("aixm")) return response(aixm);
        return response(xml);
    } });
}

async function withSourceServer(files, callback) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mynavai-sia-test-"));
    const sourceDirectory = path.join(root, "SAI db", "export_xml_bd_sia");
    fs.mkdirSync(sourceDirectory, { recursive: true });
    for (const [name, contents] of Object.entries(files)) fs.writeFileSync(path.join(sourceDirectory, name), contents, "latin1");
    const server = createServer({ root });
    await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
    try { await callback(`http://127.0.0.1:${server.address().port}`); }
    finally {
        await new Promise(resolve => server.close(resolve));
        fs.rmSync(root, { recursive: true, force: true });
    }
}
const serverPair = (aixmDate = "2026-09-03", siaDate = aixmDate) => ({
    "snapshot-new-name.xml": `<?xml version="1.0"?><AIXM-Snapshot version="4.5" effective="${aixmDate}T00:00:00Z"></AIXM-Snapshot>`,
    "sia-also-new-name.xml": `<?xml version="1.0"?><SiaExport Version="5"><Situation effDate="${siaDate}"/></SiaExport>`
});

test("stream loader retains the two source identity spaces, parts, volumes and service links", async () => {
    const model = await fixtureModel();
    assert.equal(model.metadata.aixm.attributes.version, "4.5");
    assert.equal(model.metadata.xmlSia.situation.effDate, "2026-09-03");
    assert.equal(model.aixmAirspaceByMid.get("a1").parts.length, 1);
    assert.equal(model.xmlAirspaceByPk.get("e1").parts[0].identity, "p1");
    assert.equal(model.xmlPartsByPk.get("p1").volumes[0].identity, "v1");
    assert.equal(model.xmlServicesByPk.get("srv1").frequencies.length, 2);
    assert.equal(model.aixmServicesByMid.get("s1").frequencies[0].unit, "MHZ");
    assert.equal(model.xmlPartsByPk.get("p1").geometryStatus, "unverified-grc");
});

test("mismatched effective AIRAC metadata rejects the complete pair", async () => {
    const wrong = sia.replace("2026-09-03", "2026-10-01");
    await assert.rejects(fixtureModel(wrong), /AIRAC mismatch/);
});

test("malformed SIA XML fails during parsing instead of exposing a partial model", async () => {
    const malformed = sia.replace("</Situation></SiaExport>", "</Situation>");
    await assert.rejects(fixtureModel(malformed), /incomplete XML document/);
});

test("aerodrome radio distinguishes Tower from Sol and preserves multiple published frequencies", async () => {
    const model = await fixtureModel();
    const result = aerodromeRadio(model, { latitude: 43.583261, longitude: 3.961378 });
    assert.equal(result.aerodrome.identity, "ad1");
    assert.deepEqual(result.entries, ["TWR 118.200 / 118.775", "SOL 121.955"]);
});

test("XML-SIA ATIS metadata retains LFMT/LFMV frequencies and phones only from their own ATIS records", async () => {
    const model = await fixtureModel();
    assert.deepEqual(atisMetadataForAerodrome(model, "LFMT"),
        { identifier: "LFMT", frequencies: ["124.130"], phone: "04 67 13 11 70", reason: "xml-atis" });
    assert.deepEqual(atisMetadataForAerodrome(model, "lfmv"),
        { identifier: "LFMV", frequencies: ["120.830"], phone: "04 90 84 32 84", reason: "xml-atis" });
});

test("ATIS phone extraction accepts marked French spaced and compact forms without accepting unrelated service remarks", () => {
    assert.equal(extractAtisTelephone("TEL ATIS : 04 67 13 11 70"), "04 67 13 11 70");
    assert.equal(extractAtisTelephone("TEL : 04-90-84-32-84"), "04 90 84 32 84");
    assert.equal(extractAtisTelephone("Diffusion. TEL 0320161954."), "03 20 16 19 54");
    assert.equal(extractAtisTelephone("124.130 MHZ; code 1026"), "");
    const aerodrome = { key: "xml:no-atis", source: { dataset: "XML-SIA" }, services: ["xml:twr"] };
    const model = { aerodromes: new Map([[aerodrome.key, aerodrome]]),
        aerodromesByIdentifier: new Map([["LFXX", [aerodrome.key]]]),
        services: new Map([["xml:twr", { source: { dataset: "XML-SIA" }, type: "TWR", frequencies: [{ value: "118.200", remarks: "TEL : 01 23 45 67 89" }] }]]) };
    assert.deepEqual(atisMetadataForAerodrome(model, "LFXX"),
        { identifier: "LFXX", frequencies: [], phone: "", reason: "no-xml-atis" });
});

test("only exact first and last aerodrome identifiers add published service and runway", async () => {
    const model = await fixtureModel();
    assert.deepEqual(endpointAerodromeRadio(model, { name: "LFMT" }).entries,
        ["TWR 118.200 / 118.775", "SOL 121.955", "RWY 12L/30R"]);
    assert.deepEqual(endpointAerodromeRadio(model, { name: "My Field", latitude: 43.583261, longitude: 3.961378 }).entries, []);
    assert.deepEqual(endpointAerodromeRadio(model, { name: "LFMT nearby" }).entries, []);
    const presentation = navLogRadioAndAirspace(model, [
        { name: "LFMT" }, { name: "LFMT" }, { name: "LFMT" }
    ], { legs: [{ displayed: [], indeterminate: [] }, { displayed: [], indeterminate: [] }] });
    assert.deepEqual(presentation.waypointRadio,
        [["TWR 118.200 / 118.775", "SOL 121.955", "RWY 12L/30R"], [],
            ["TWR 118.200 / 118.775", "SOL 121.955", "RWY 12L/30R"]]);
    const unknown = navLogRadioAndAirspace(model, [{ name: "My Field", latitude: 43.583261, longitude: 3.961378 },
        { name: "LFMT" }, { name: "Unknown" }], { legs: [{ displayed: [] }, { displayed: [] }] });
    assert.deepEqual(unknown.waypointRadio, [[], [], []]);
});

test("exact endpoint keeps distinct AFIS frequencies and all published runway designations", () => {
    const aerodrome = { key: "xml:field", source: { dataset: "XML-SIA" }, services: ["xml:afis"],
        runways: [{ designation: "09/27" }, { designation: "14/32" }, { designation: "09/27" }] };
    const model = { aerodromes: new Map([[aerodrome.key, aerodrome]]),
        aerodromesByIdentifier: new Map([["LFXX", [aerodrome.key]]]),
        services: new Map([["xml:afis", { type: "AFIS", frequencies: [
            { value: "123.450" }, { value: "123.450" }, { value: "124.350" }] }]]) };
    assert.deepEqual(endpointAerodromeRadio(model, { name: "lfxx" }).entries,
        ["AFIS 123.450 / 124.350", "RWY 09/27", "RWY 14/32"]);
    assert.deepEqual(endpointAerodromeRadio(model, { name: "LFXX extra" }).entries, []);
});

test("radio transit keeps airspace-linked airborne service and excludes Sol", async () => {
    const model = await fixtureModel();
    const space = model.xmlAirspaceByPk.get("e1");
    assert.deepEqual(transitRadio(model, { displayed: [{ airspace: space }] }), ["TWR 118.200 / 118.775"]);
});

test("NavLog places departure and destination tower/ground at endpoint rows and airborne radio on transit legs", async () => {
    const model = await fixtureModel();
    const airport = { name: "LFMT", latitude: 43.583261, longitude: 3.961378 };
    const space = model.xmlAirspaceByPk.get("e1");
    const presentation = navLogRadioAndAirspace(model, [airport, airport, airport], { legs: [
        { displayed: [{ airspace: space }], indeterminate: [] }, { displayed: [], indeterminate: [] }
    ] });
    assert.deepEqual(presentation.waypointRadio, [
        ["TWR 118.200 / 118.775", "SOL 121.955", "RWY 12L/30R"], [],
        ["TWR 118.200 / 118.775", "SOL 121.955", "RWY 12L/30R"]
    ]);
    assert.deepEqual(presentation.legRadio, [["TWR 118.200 / 118.775"], []]);
});

function analysisModel(geometryStatus = "supported") {
    const polygon = [{ lat: 1, lon: 1 }, { lat: 1, lon: 4 }, { lat: 4, lon: 4 }, { lat: 4, lon: 1 }];
    const volume = { identity: "vol", limits: {
        lower: { value: "1000", reference: "ft AMSL" }, upper: { value: "3000", reference: "ft AMSL" }
    } };
    const part = { identity: "part", geometryStatus, geometry: polygon, bbox: { minLat: 1, maxLat: 4, minLon: 1, maxLon: 4 }, volumes: [volume] };
    const space = { key: "xml:e", identity: "e", name: "TEST TMA", parts: [part], services: [] };
    volume.part = part; part.airspace = space;
    return { airspaces: new Map([[space.key, space]]), services: new Map() };
}
const wp = (id, lon, altitude, ref = "AMSL") => ({ id, latitude: 2, longitude: lon, altitude, altitudeReference: ref });

test("horizontal candidate cache is independent of altitude and two endpoint altitudes are tested separately", () => {
    const model = analysisModel(); const cache = createRouteAirspaceCache();
    const route = [wp("a", 0, 500), wp("b", 5, 500)];
    const first = recalculateNavLog(model, route, cache);
    assert.equal(cache.horizontalComputations, 1);
    assert.equal(first.legs[0].candidates.length, 1);
    assert.equal(first.legs[0].displayed.length, 0);
    assert.equal(first.legs[0].notDisplayed.length, 1);
    route[0].altitude = 1500;
    const second = recalculateNavLog(model, route, cache);
    assert.equal(cache.horizontalComputations, 1);
    assert.equal(second.legs[0].displayed.length, 1);
    assert.equal(second.legs[0].displayed[0].atA.state, "penetrates");
    assert.equal(second.legs[0].displayed[0].atB.state, "clear");
    const beforePrint = cache.altitudeComputations;
    assert.equal(recalculateNavLog(model, route, cache), second);
    assert.equal(cache.altitudeComputations, beforePrint);
});

test("a middle waypoint altitude recalculates both adjacent legs without horizontal work", () => {
    const model = analysisModel(); const cache = createRouteAirspaceCache();
    const route = [wp("a", 0, 500), wp("b", 2, 500), wp("c", 5, 500)];
    const first = recalculateNavLog(model, route, cache);
    assert.deepEqual(first.legs.map(leg => leg.displayed.length), [0, 0]);
    route[1].altitude = 1500;
    const second = recalculateNavLog(model, route, cache);
    assert.equal(cache.horizontalComputations, 2);
    assert.deepEqual(second.legs.map(leg => leg.displayed.length), [1, 1]);
});

test("changing one route endpoint geometry recomputes only the two legs that touch it", () => {
    const model = analysisModel(); const cache = createRouteAirspaceCache();
    const route = [wp("a", 0, 500), wp("b", 2, 500), wp("c", 5, 500), wp("d", 6, 500)];
    recalculateNavLog(model, route, cache);
    assert.equal(cache.horizontalComputations, 3);
    route[3].longitude = 6.2;
    recalculateNavLog(model, route, cache);
    assert.equal(cache.horizontalComputations, 4);
});

test("ASFC/HEI is terrain-indeterminate and uncertain geometry never becomes a definitive crossing", () => {
    const model = analysisModel("unverified-grc"); const cache = createRouteAirspaceCache();
    const result = recalculateNavLog(model, [wp("a", 0, 1500), wp("b", 5, 1500)], cache);
    assert.equal(result.legs[0].indeterminate.length, 1);
    assert.equal(result.legs[0].displayed.length, 0);
    assert.deepEqual(formatLegAirspace(result.legs[0]), []);
    const terrainModel = analysisModel();
    terrainModel.airspaces.values().next().value.parts[0].volumes[0].limits.lower.reference = "ft ASFC";
    const terrain = recalculateNavLog(terrainModel, [wp("a", 0, 1500), wp("b", 5, 1500)], createRouteAirspaceCache());
    assert.equal(terrain.legs[0].indeterminate[0].reasons[0], "terrain-required");
});

test("FL compares to standard-pressure limits; SFC with a distant FL ceiling is relevant", () => {
    const model = analysisModel(); const part = model.airspaces.values().next().value.parts[0];
    part.volumes[0].limits.lower = { value: "055", reference: "STD" };
    part.volumes[0].limits.upper = { value: "115", reference: "STD" };
    const fl = recalculateNavLog(model, [wp("a", 0, 40, "FL"), wp("b", 5, 60, "FL")], createRouteAirspaceCache());
    assert.equal(fl.legs[0].displayed.length, 1);
    part.volumes[0].limits.lower = { value: "0", reference: "SFC" };
    const sfc = recalculateNavLog(model, [wp("a", 0, 1500), wp("b", 5, 1500)], createRouteAirspaceCache());
    assert.equal(sfc.legs[0].displayed.length, 1);
});

test("server discovers names from internal roots and validates a matching effective AIRAC", async () => {
    await withSourceServer(serverPair(), async base => {
        const response = await fetch(`${base}/api/sia/status`);
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.effectiveDate, "2026-09-03");
        assert.equal(result.sources.aixm.filename, "snapshot-new-name.xml");
        assert.equal(result.sources.xmlSia.filename, "sia-also-new-name.xml");
        const source = await fetch(`${base}/api/sia/source?dataset=aixm`);
        assert.match(await source.text(), /AIXM-Snapshot/);
        assert.equal((await fetch(`${base}/api/sia/source?dataset=nav`)).status, 400);
    });
});

test("server rejects different AIRAC dates and missing source files clearly", async () => {
    await withSourceServer(serverPair("2026-09-03", "2026-10-01"), async base => {
        const response = await fetch(`${base}/api/sia/status`);
        assert.equal(response.status, 503);
        assert.match((await response.json()).error, /Dates AIRAC différentes/);
    });
    await withSourceServer({}, async base => {
        const response = await fetch(`${base}/api/sia/status`);
        assert.equal(response.status, 503);
        assert.match((await response.json()).error, /manquants/);
    });
});

const vertex = (lat, lon, instruction = "GRC", extra = {}) => ({ point: { lat, lon }, instruction, ...extra });
test("AIXM source vertex paths close the polygon and reject an unresolved border", () => {
    const square = { vertices: [vertex(1, 1), vertex(1, 2, "RHL"), vertex(2, 2), vertex(2, 1)] };
    const derived = deriveAixmBoundary(square);
    assert.equal(derived.status, "supported");
    assert.ok(derived.geometry.length > 4);
    assert.deepEqual(deriveAixmBoundary({ vertices: [vertex(1, 1, "FNT"), ...square.vertices.slice(1)] }).status, "unsupported-FNT");
    const part = { ...derived, geometryStatus: derived.status, volumes: [{ class: "D", limits: {
        lower: { reference: "SFC", value: 0 }, upper: { reference: "ALT", value: 1500, unit: "FT" }
    } }] };
    const space = { key: "a", type: "CTR", name: "TEST", parts: [part], services: [] };
    const model = { airspaces: new Map([["a", space]]), services: new Map() };
    const route = [wp("a", 0, 56), wp("b", 3, 1000)];
    route[0].latitude = route[1].latitude = 1.5;
    const cache = createRouteAirspaceCache();
    const result = recalculateNavLog(model, route, cache);
    assert.equal(result.legs[0].displayed.length, 1);
    assert.match(formatLegAirspace(result.legs[0])[0], /CTR TEST \[D\] SFC\/1500 AMSL/);
    route[0].altitude = route[1].altitude = 2000;
    const clear = recalculateNavLog(model, route, cache);
    assert.equal(clear.legs[0].candidates.length, 1);
    assert.deepEqual(formatLegAirspace(clear.legs[0]), []);
    assert.equal(cache.horizontalComputations, 1);
});

test("high FL floors clear low AMSL plans while nonzero terrain floors stay diagnostic", () => {
    const model = analysisModel();
    const part = model.airspaces.values().next().value.parts[0];
    part.volumes[0].limits = { lower: { reference: "STD", unit: "FL", value: 195 },
        upper: { reference: "STD", unit: "FL", value: 245 } };
    const high = recalculateNavLog(model, [wp("a", 0, 56), wp("b", 5, 1000)]);
    assert.equal(high.legs[0].notDisplayed.length, 1);
    assert.deepEqual(formatLegAirspace(high.legs[0]), []);
    part.volumes[0].limits = { lower: { reference: "HEI", unit: "FT", value: 800 },
        upper: { reference: "ALT", unit: "FT", value: 2500 } };
    const uncertain = recalculateNavLog(model, [wp("a", 0, 1000), wp("b", 5, 1000)]);
    assert.equal(uncertain.legs[0].indeterminate[0].reasons[0], "terrain-required");
    assert.match(formatLegAirspace(uncertain.legs[0])[0], /\*$/);
});

test("clockwise and counterclockwise source arcs derive different paths and export geographic rings", () => {
    const center = { lat: 0, lon: 0 };
    const start = vertex(0, 1, "CWA", { arcCenter: center, radius: 60.04, radiusUnit: "NM" });
    const next = vertex(1, 0);
    const finish = vertex(0, 0);
    const clockwise = deriveAixmBoundary({ vertices: [start, next, finish] });
    const counterclockwise = deriveAixmBoundary({ vertices: [{ ...start, instruction: "CCA" }, next, finish] });
    assert.equal(clockwise.status, "supported");
    assert.equal(counterclockwise.status, "supported");
    assert.ok(clockwise.geometry.length > counterclockwise.geometry.length);
    assert.deepEqual(boundaryGeoJson({ ...counterclockwise, geometryStatus: "supported", source: {} }).geometry.coordinates[0][0], [1, 0]);
});

test("a route inside a polygon crosses, while a bbox-only near miss is rejected", () => {
    const model = analysisModel();
    const inside = recalculateNavLog(model, [wp("insideA", 1.5, 1500), wp("insideB", 3.5, 1500)]);
    assert.equal(inside.legs[0].displayed.length, 1);
    const triangle = model.airspaces.values().next().value.parts[0];
    triangle.geometry = [{ lat: 1, lon: 1 }, { lat: 1, lon: 4 }, { lat: 4, lon: 1 }];
    const missA = { id: "m1", latitude: 3, longitude: 3.1, altitude: 1500, altitudeReference: "AMSL" };
    const missB = { id: "m2", latitude: 3.1, longitude: 3, altitude: 1500, altitudeReference: "AMSL" };
    const miss = recalculateNavLog(model, [missA, missB]);
    assert.equal(miss.legs[0].displayed.length, 0);
    assert.equal(miss.legs[0].candidates[0].parts[0].horizontal, "clear");
});

test("source class E is printed and absent class has no placeholder", () => {
    const model = analysisModel();
    const space = model.airspaces.values().next().value;
    space.type = "TMA";
    space.parts[0].volumes[0].class = "E";
    const route = [wp("a", 0, 1500), wp("b", 5, 1500)];
    assert.match(formatLegAirspace(recalculateNavLog(model, route).legs[0])[0], /\[E\]/);
    space.parts[0].volumes[0].class = null;
    assert.doesNotMatch(formatLegAirspace(recalculateNavLog(model, route).legs[0])[0], /\[\?\]/);
});

test("each endpoint QNH independently resolves FL limits and QNH edits reuse the horizontal cache", () => {
    assert.equal(Math.round(qnhAltitudeToPressureAltitudeFt(5000, 1013.25)), 5000);
    assert.ok(qnhAltitudeToPressureAltitudeFt(5000, 1000) > 5200);
    const model = analysisModel();
    model.airspaces.values().next().value.parts[0].volumes[0].limits = {
        lower: { reference: "STD", unit: "FL", value: 52 }, upper: { reference: "STD", unit: "FL", value: 60 }
    };
    const route = [wp("a", 0, 5000, "QNH"), wp("b", 5, 5000, "QNH")];
    route[0].qnh = 1013.25; route[1].qnh = 1000;
    const cache = createRouteAirspaceCache();
    const first = recalculateNavLog(model, route, cache);
    assert.equal(first.legs[0].displayed.length, 1);
    assert.equal(first.legs[0].displayed[0].atA.state, "clear");
    assert.equal(first.legs[0].displayed[0].atB.state, "penetrates");
    route[1].qnh = 1025;
    const changed = recalculateNavLog(model, route, cache);
    assert.equal(changed.legs[0].notDisplayed.length, 1);
    assert.deepEqual(formatLegAirspace(changed.legs[0]), []);
    assert.equal(cache.horizontalComputations, 1);
    model.airspaces.values().next().value.parts[0].volumes[0].limits = {
        lower: { reference: "HEI", unit: "FT", value: 800 }, upper: { reference: "ALT", unit: "FT", value: 6000 }
    };
    const terrain = recalculateNavLog(model, route, createRouteAirspaceCache());
    assert.equal(terrain.legs[0].indeterminate[0].reasons[0], "terrain-required");
});

test("clockwise south Béziers arc stays south; sibling parts never inherit a crossing", () => {
    const south = deriveAixmBoundary({ vertices: [
        vertex(43.281667, 3.203611), vertex(43.290556, 3.428056),
        vertex(43.275556, 3.467222), vertex(43.271389, 3.511111),
        vertex(43.208333, 3.414444), vertex(43.206667, 3.353333, "CWA", {
            arcCenter: { lat: 43.323333, lon: 3.353333 }, radius: 7, radiusUnit: "NM"
        })
    ] });
    assert.equal(south.status, "supported");
    assert.ok(south.bbox.maxLat < 43.30, "clockwise arc must not wrap north across the aerodrome");
    const northRing = [{ lat: 43.28, lon: 3.20 }, { lat: 43.44, lon: 3.20 },
        { lat: 43.44, lon: 3.56 }, { lat: 43.28, lon: 3.56 }];
    const limits = { lower: { reference: "SFC", value: 0 }, upper: { reference: "ALT", unit: "FT", value: 1500 } };
    const north = { geometryStatus: "supported", geometry: northRing,
        bbox: { minLat: 43.28, maxLat: 43.44, minLon: 3.20, maxLon: 3.56 }, volumes: [{ limits }] };
    const southPart = { ...south, geometryStatus: "supported", volumes: [{ limits }] };
    const space = { key: "shared-parent", type: "CTR", name: "BEZIERS", parts: [north, southPart], services: [] };
    const model = { airspaces: new Map([[space.key, space]]), services: new Map() };
    const route = [
        { id: "LFMU", latitude: 43.32435312909607, longitude: 3.350930452807347, altitude: 56, altitudeReference: "AMSL" },
        { id: "debut Mili", latitude: 43.39003435379945, longitude: 3.5267103871682366,
            altitude: 1000, altitudeReference: "QNH", qnh: 1013.25 }
    ];
    const leg = recalculateNavLog(model, route).legs[0];
    assert.equal(leg.candidates.length, 1);
    assert.deepEqual(leg.candidates[0].parts.map(item => item.part), [north]);
    assert.equal(leg.displayed.length, 1);
    assert.equal(leg.displayed[0].part, north);
});

test("part intersection covers entry, exit, boundary touch and nearby exterior legs", () => {
    const model = analysisModel();
    const check = (from, to) => recalculateNavLog(model, [
        { id: "a", latitude: from[0], longitude: from[1], altitude: 1500, altitudeReference: "AMSL" },
        { id: "b", latitude: to[0], longitude: to[1], altitude: 1500, altitudeReference: "AMSL" }
    ]).legs[0].displayed.length;
    assert.equal(check([2, 0], [2, 2]), 1, "entry");
    assert.equal(check([2, 2], [2, 5]), 1, "exit");
    assert.equal(check([2, 0], [2, 5]), 1, "through crossing");
    assert.equal(check([1, 0], [1, 1]), 1, "boundary touch");
    assert.equal(check([0.999, 0], [0.999, 5]), 0, "nearby exterior");
});

