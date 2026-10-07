const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { endpointAerodromeRadio } = require("../js/sia-navlog.mjs");

let title;
test.before(async () => { title = await import("../js/document-title.mjs"); });

const route = [{ name: "LFMU" }, { name: "LFMT" }];
const aerodromes = new Map([
    ["mu", { identifier: "LFMU", name: "BEZIERS VIAS", source: { dataset: "XML-SIA" }, services: [], runways: [] }],
    ["mt", { identifier: "LFMT", name: "MONTPELLIER MEDITERRANEE", source: { dataset: "XML-SIA" }, services: [], runways: [] }]
]);
const model = { aerodromes, aerodromesByIdentifier: new Map([["LFMU", ["mu"]], ["LFMT", ["mt"]]]), services: new Map() };
const resolved = waypoint => endpointAerodromeRadio(model, waypoint);
const dated = options => title.buildNavigationDocumentTitle({
    date: new Date(2026, 9, 7, 12), waypoints: route, resolveAerodrome: resolved, ...options
});

test("visible application branding uses LoloNavLog", () => {
    const html = fs.readFileSync("index.html", "utf8");
    assert.match(html, /<title>LoloNavLog<\/title>/);
    assert.match(html, /<strong>LoloNavLog<\/strong>/);
    const printSheet = html.slice(html.indexOf('id="navigationPrintSheet"'), html.indexOf('id="printAtisDeparture"'));
    assert.doesNotMatch(printSheet, /LoloNavLog/);
    assert.match(printSheet, /<h2 id="printRouteName"><\/h2>/);
    assert.doesNotMatch(html, /MyNavAI/);
});

test("date uses deterministic local YYYYMMDD", () => assert.equal(title.formatPrintDate(new Date(2026, 0, 5, 23)), "20260105"));
test("exact SIA endpoints provide source names and ICAO identifiers", () => {
    assert.equal(dated({ registration: "JF-BOL" }), "BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007");
});
test("non-aerodrome endpoint stays the waypoint entered by the pilot", () => {
    assert.equal(dated({ waypoints: [{ name: " Mon Champ " }, route[1]], registration: "JF-BOL" }),
        "Mon Champ-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007");
});
test("registration is appended before the print date", () =>
    assert.equal(dated({ registration: " JF-BOL ", aircraftName: "Nynja" }), "BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007"));
test("missing registration omits the token without substituting the aircraft model", () =>
    assert.equal(dated({ aircraftName: "Nynja" }), "BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) 20261007"));
test("illegal filename characters and excess whitespace are sanitized", () => {
    assert.equal(title.sanitizeDocumentTitle(' A / B : C * D ? E " F < G > H | I  '), "A B C D E F G H I");
    assert.equal(dated({ waypoints: [{ name: " A /  Field " }, { name: "  End:Point " }], registration: " JF|BOL " }),
        "A Field-End Point JF BOL 20261007");
    assert.equal(title.sanitizeDocumentTitle("Bezier VIAS(LFMU)-Montpellier(LFMT) JF-BOL 20261007"),
        "Bezier VIAS(LFMU)-Montpellier(LFMT) JF-BOL 20261007");
});
test("composed print packages accept the common navigation title", async () => {
    const { composePrintDocument } = await import("../js/print-composer.mjs");
    const element = tag => ({ tag, children: [], dataset: {}, appendChild(child) { this.children.push(child); return child; },
        append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; } });
    const doc = { title: "", documentElement: {}, head: element("head"), body: element("body"),
        createElement: element, importNode: node => node };
    composePrintDocument(doc, [], "", dated({ registration: "JF-BOL" }));
    assert.equal(doc.title, "BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007");
});
test("temporary print title restores the regular application title", () => {
    const doc = { title: title.APPLICATION_TITLE };
    const generated = dated({ registration: "JF-BOL" });
    const restore = title.setTemporaryPrintTitle(doc, generated);
    assert.equal(doc.title, generated);
    restore(); restore();
    assert.equal(doc.title, title.APPLICATION_TITLE);
});
test("all print paths use the shared title convention and persistence identifiers remain stable", () => {
    const app = fs.readFileSync("js/app.js", "utf8");
    const calculations = fs.readFileSync("js/calculation-worksheet.mjs", "utf8");
    const map = fs.readFileSync("js/map-print.mjs", "utf8");
    const server = fs.readFileSync("server.js", "utf8");
    assert.match(app, /buildNavigationDocumentTitle/);
    assert.match(app, /getPrintTitle: navigationDocumentTitle/);
    assert.match(calculations, /documentTitle = APPLICATION_TITLE/);
    assert.match(map, /documentTitle = title/);
    assert.match(server, /const FORMAT = "mynavai-route"/);
    assert.match(server, /"MyNavAI-aircraft"/);
});
