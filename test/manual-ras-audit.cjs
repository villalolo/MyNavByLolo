"use strict";
const { createServer } = require("../server.js");
const { loadSiaModel } = require("../js/sia-loader.mjs");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { parseCalibration, updateWaypointGeography } = require("../js/geography.mjs");
const { createRouteAirspaceCache, recalculateNavLog, navLogRadioAndAirspace } = require("../js/sia-navlog.mjs");
async function main() {
    const server = createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const model = await loadSiaModel({ fetchImpl: (url, options) => fetch(new URL(url, base), options) });
        const ras = [...model.airspaces.values()].filter(space => space.source.dataset === "AIXM" && space.type === "RAS");
        const localType = space => space.sourceFields.find(field => field.path === "Ase/txtLocalType")?.value ?? "";
        const distribution = {};
        for (const space of ras) distribution[localType(space)] = (distribution[localType(space)] ?? 0) + 1;
        const linked = ras.map(space => ({ code: space.code, name: space.name, localType: localType(space),
            source: space.source, limits: space.limits, parts: space.parts.length,
            geometry: space.parts.map(part => part.geometryStatus),
            services: space.services.map(key => { const service = model.services.get(key); return { type: service.type,
                id: service.id, frequencies: service.frequencies.map(frequency => frequency.value) }; }) }));
        const fis = [...model.services.values()].filter(service => service.type === "FIS").map(service => ({ source: service.source,
            aerodromePk: service.aerodromePk, unitMid: service.unitMid, airspacePk: service.airspacePk,
            locationLabel: service.locationLabel, operationalLabel: service.operationalLabel,
            frequencies: service.frequencies.map(frequency => ({ value: frequency.value,
                labels: frequency.operationalLabels, source: frequency.source })) }));
        const normalize = text => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9.]+/g, " ").trim();
        const siv = [...model.airspaces.values()].filter(space => space.source.dataset === "XML-SIA" && space.type === "SIV");
        const candidateMatches = ras.filter(space => localType(space) === "FLIGHT INFORMATION SECTOR").map(space => ({
            code: space.code, name: space.name, matches: siv.flatMap(sivSpace => sivSpace.parts.filter(part =>
                normalize(space.name) === normalize(`${sivSpace.name} ${part.name}`)).map(part =>
                ({ siv: sivSpace.source.lk, part: part.source.lk, number: part.name, services: sivSpace.services })))
        }));
        const associationCounts = { resolved: 0, unresolved: 0, ambiguous: 0 };
        for (const association of model.rasAssociations.values()) associationCounts[association.state]++;
        const root = path.resolve(__dirname, "..");
        const saved = JSON.parse(fs.readFileSync(path.join(root, "nav/saved-routes/Bezier-Candi.json"), "utf8"));
        const calibration = parseCalibration(JSON.parse(fs.readFileSync(path.join(root, "maps/marseille-2026.calibration.json"), "utf8")),
            { strict: true });
        const waypoints = saved.waypoints.map(waypoint => ({ ...waypoint }));
        updateWaypointGeography(waypoints, calibration.transform);
        const analysis = recalculateNavLog(model, waypoints, createRouteAirspaceCache());
        const presented = navLogRadioAndAirspace(model, waypoints, analysis);
        const route = analysis.legs.map((leg, index) => ({ from: waypoints[index].name, to: waypoints[index + 1].name,
            ras: leg.ras, radio: presented.legRadio[index], airspace: presented.legAirspace[index] }));
        assert.equal(ras.length, 403);
        assert.equal(distribution["FLIGHT INFORMATION SECTOR"], 129);
        assert.deepEqual(associationCounts, { resolved: 33, unresolved: 368, ambiguous: 2 });
        const expected = new Map([
            ["LFMTFS1", "SIV 134.375"], ["LFMTFS1P1", "SIV 134.375"],
            ["LFMTFS1P2", "SIV 134.375"], ["LFMTFS2", "SIV 125.900"],
            ["LFMTFS2P1", "SIV 125.900"], ["LFMTFS3", "SIV 136.625"],
            ["LFSTFS1", "SIV 136.135"], ["LFRBFS4P1", "SIV 135.830"],
            ["LFQQFS1", "SIV 126.480"]
        ]);
        for (const [code, radio] of expected) {
            const association = [...model.rasAssociations.values()].find(item => item.code === code);
            assert.equal(association?.state, "resolved", `${code} association`);
            assert.deepEqual(association.radio, [radio], `${code} source frequency`);
        }
        assert.ok(route.some(leg => leg.ras.some(item => item.code === "LFMTFS2" && item.association?.state === "resolved") &&
            leg.radio.includes("SIV 125.900")), "saved route must show its source-linked sector frequency");
        assert.ok(route.every(leg => leg.airspace.every(label => !/^RAS\b/.test(label))), "no RAS altitude labels");
        assert.ok(route[0].airspace.some(label => label.startsWith("CTR BEZIERS 1")), "Béziers CTR remains");
        assert.ok(route.every(leg => leg.airspace.every(label => !label.startsWith("CTR BEZIERS 2"))),
            "southern Béziers CTR must not leak into this route");
        assert.ok(route.some(leg => leg.airspace.some(label => label.startsWith("R 191 C"))), "R 191 remains");
        const full = process.env.SIA_RAS_AUDIT_FULL === "1";
        process.stdout.write(`${JSON.stringify({ totalRas: ras.length, localTypes: distribution,
            ...(full ? { ras: linked, candidateMatches } : {}),
            associationCounts, associations: full ? [...model.rasAssociations.values()] :
                [...model.rasAssociations.values()].filter(item => item.state === "resolved"), route,
            xmlSiv: [...model.airspaces.values()].filter(space => space.source.dataset === "XML-SIA" && space.type === "SIV")
                .map(space => ({ source: space.source, name: space.name, parts: space.parts.map(part => ({ name: part.name, number: part.number })),
                    services: space.services })), ...(full ? { fis } : {}) }, null, 2)}\n`);
    } finally { await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
