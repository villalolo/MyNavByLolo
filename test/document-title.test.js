const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

let title;
test.before(async () => { title = await import("../js/document-title.mjs"); });

const route = [{ name: "LFNG" }, { name: "LFMV" }];
const aerodromes = {
    LFNG: { identifier: "LFNG", aerodrome: { shortName: "Candillargues", name: "MONTPELLIER CANDILLARGUES" } },
    LFMV: { identifier: "LFMV", aerodrome: { shortName: "Avignon", name: "AVIGNON CAUMONT" } }
};
const resolved = waypoint => aerodromes[waypoint.name] || { aerodrome: null };
const dated = options => title.buildNavigationDocumentTitle({
    date: new Date(2026, 9, 4, 12), waypoints: route, resolveAerodrome: resolved, ...options
});

test("visible application branding uses LoloNavLog", () => {
    const html = fs.readFileSync("index.html", "utf8");
    assert.match(html, /<title>LoloNavLog<\/title>/);
    assert.match(html, /<strong>LoloNavLog<\/strong>/);
    assert.match(html, /<h1>LoloNavLog<\/h1>/);
    assert.doesNotMatch(html, /MyNavAI/);
});

test("date uses deterministic local YYYYMMDD", () => assert.equal(title.formatPrintDate(new Date(2026, 0, 5, 23)), "20260105"));
test("exact SIA endpoints provide source names and ICAO identifiers", () => {
    assert.equal(dated({ registration: "F-JABC" }), "20261004 Candillargues(LFNG) - Avignon(LFMV) F-JABC");
});
test("non-aerodrome endpoint stays the waypoint entered by the pilot", () => {
    assert.equal(dated({ waypoints: [{ name: " Mon Champ " }, route[1]], registration: "F-JABC" }),
        "20261004 Mon Champ - Avignon(LFMV) F-JABC");
});
test("registration wins over aircraft name", () => assert.equal(dated({ registration: " F-JABC ", aircraftName: "Nynja" }).endsWith("F-JABC"), true));
test("aircraft name is used when registration is absent", () => assert.equal(dated({ aircraftName: " Nynja " }).endsWith("Nynja"), true));
test("no aircraft data leaves no trailing title whitespace", () => assert.equal(dated({}), "20261004 Candillargues(LFNG) - Avignon(LFMV)"));
test("illegal filename characters and excess whitespace are sanitized", () => {
    assert.equal(title.sanitizeDocumentTitle(' A / B : C * D ? E " F < G > H | I  '), "A B C D E F G H I");
    assert.equal(dated({ waypoints: [{ name: " A /  Field " }, { name: "  End:Point " }], aircraftName: " X | Y " }),
        "20261004 A Field - End Point X Y");
});
test("composed print packages accept the common navigation title", async () => {
    const { composePrintDocument } = await import("../js/print-composer.mjs");
    const element = tag => ({ tag, children: [], dataset: {}, appendChild(child) { this.children.push(child); return child; },
        append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; } });
    const doc = { title: "", documentElement: {}, head: element("head"), body: element("body"),
        createElement: element, importNode: node => node };
    composePrintDocument(doc, [], "", dated({ registration: "F-JABC" }));
    assert.equal(doc.title, "20261004 Candillargues(LFNG) - Avignon(LFMV) F-JABC");
});
test("temporary print title restores the regular application title", () => {
    const doc = { title: title.APPLICATION_TITLE };
    const restore = title.setTemporaryPrintTitle(doc, "20261004 Route");
    assert.equal(doc.title, "20261004 Route");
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
