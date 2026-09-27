"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createServer } = require("../server.js");
const { loadSiaModel } = require("../js/sia-loader.mjs");
const { parseCalibration, updateWaypointGeography } = require("../js/geography.mjs");
const { recalculateNavLog, createRouteAirspaceCache, formatLegAirspace } = require("../js/sia-navlog.mjs");

async function main() {
    const root = path.resolve(__dirname, "..");
    const saved = JSON.parse(fs.readFileSync(path.join(root, "nav/saved-routes/Bezier-Candi.json"), "utf8"));
    const calibration = JSON.parse(fs.readFileSync(path.join(root, "maps/marseille-2026.calibration.json"), "utf8"));
    const transform = parseCalibration(calibration, { strict: true }).transform;
    const route = saved.waypoints.slice(0, 2).map(point => ({ ...point }));
    assert.equal(route[0].name, "LFMU-Beziers");
    assert.equal(route[1].name, "debut Mili");
    updateWaypointGeography(route, transform);
    const server = createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const model = await loadSiaModel({ fetchImpl: (url, options) => fetch(new URL(url, base), options) });
        const intersectionStarted = performance.now();
        const analysis = recalculateNavLog(model, route, createRouteAirspaceCache()).legs[0];
        const intersectionMilliseconds = performance.now() - intersectionStarted;
        const aixm = ["LFMU1", "LFMU2"].map(code => {
            const space = [...model.airspaces.values()].find(item => item.code === code);
            const candidate = analysis.candidates.find(item => item.airspace === space);
            return { source: space?.source, code, bbox: space?.parts?.map(part => part.bbox),
                bboxCandidate: Boolean(candidate), exactIntersection: candidate ? candidate.parts.some(part => part.horizontal === "crossed") : false,
                exactEvaluation: candidate ? "evaluated-per-part" : "bbox-rejected",
                parts: candidate?.parts.map(part => ({ id: part.part.source?.uid, geometryStatus: part.geometryStatus,
                    bboxCandidate: true, intersection: part.horizontal })) ?? [],
                printed: formatLegAirspace(analysis).filter(label => label.includes(space?.name ?? "\u0000")) };
        });
        const xmlSpace = model.xmlAirspaceByPk.get("1166");
        const xmlCandidate = analysis.candidates.find(item => item.airspace === xmlSpace);
        const xml = { source: xmlSpace?.source, parts: xmlSpace?.parts.map(part => ({ pk: part.identity,
            name: part.name, number: part.number, geometryStatus: part.geometryStatus,
            bboxCandidate: Boolean(xmlCandidate?.parts.some(item => item.part === part)),
            intersection: xmlCandidate?.parts.find(item => item.part === part)?.horizontal ?? "not-candidate" })) };
        const report = { loadMilliseconds: model.loadMilliseconds, intersectionMilliseconds,
            leg: route.map(point => ({ name: point.name, x: point.x, y: point.y,
            latitude: point.latitude, longitude: point.longitude, altitude: point.altitude,
            reference: point.altitudeReference })), aixm, xml, printed: formatLegAirspace(analysis) };
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        assert.equal(aixm[0].parts.some(part => part.intersection === "crossed"), true);
        assert.equal(aixm[1].parts.some(part => part.intersection === "crossed"), false);
        assert.equal(formatLegAirspace(analysis).some(label => label.includes("BEZIERS 2")), false);
    } finally { await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
