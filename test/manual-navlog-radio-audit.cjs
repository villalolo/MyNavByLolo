"use strict";
const { createServer } = require("../server.js");
const { loadSiaModel } = require("../js/sia-loader.mjs");
const { parseCalibration, updateWaypointGeography } = require("../js/geography.mjs");
const { createRouteAirspaceCache, recalculateNavLog, navLogRadioAndAirspace, endpointAerodromeRadio } = require("../js/sia-navlog.mjs");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

async function main() {
    const server = createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const model = await loadSiaModel({ fetchImpl: (url, options) => fetch(new URL(url, base), options) });
        const root = path.resolve(__dirname, "..");
        const saved = JSON.parse(fs.readFileSync(path.join(root, "nav/saved-routes/Bezier-Candi.json"), "utf8"));
        const calibration = parseCalibration(JSON.parse(fs.readFileSync(path.join(root, "maps/marseille-2026.calibration.json"), "utf8")), { strict: true });
        const waypoints = saved.waypoints.map(waypoint => ({ ...waypoint }));
        updateWaypointGeography(waypoints, calibration.transform);
        const analysis = recalculateNavLog(model, waypoints, createRouteAirspaceCache());
        const presented = navLogRadioAndAirspace(model, waypoints, analysis);
        const serviceDetails = key => {
            const service = model.services.get(key);
            return { key, type: service.type, label: service.label, operationalLabel: service.operationalLabel,
                locationLabel: service.locationLabel, airspacePk: service.airspacePk, aerodromePk: service.aerodromePk,
                airspaceMids: service.airspaceMids, unitMid: service.unitMid,
                frequencies: service.frequencies.map(f => ({ value: f.value, remarks: f.remarks, sectorSituation: f.sectorSituation,
                    operationalLabels: f.operationalLabels })) };
        };
        const spaces = [...model.airspaces.values()].filter(s => s.type === "CTR" && /MONTPELLIER|BEZIERS/i.test(s.name));
        const ctr = spaces.map(s => ({ key: s.key, name: s.name, code: s.code, source: s.source,
            parts: s.parts.map(p => ({ name: p.name, bbox: p.bbox })), services: s.services.map(serviceDetails) }));
        const app = [...model.airspaces.values()].filter(s => s.type === "SECTOR" && s.localType === "APP");
        const route = analysis.legs.map((leg, index) => ({ from: waypoints[index].name, to: waypoints[index + 1].name,
            displayed: leg.displayed.filter(item => ["CTR", "SECTOR"].includes(item.airspace.type)).map(item => ({ key: item.airspace.key,
                type: item.airspace.type, localType: item.airspace.localType, label: item.label, services: item.airspace.services.map(serviceDetails) })),
            airspace: presented.legAirspace[index], radio: presented.legRadio[index] }));
        const departure = endpointAerodromeRadio(model, { name: "LFMU" });
        const destination = endpointAerodromeRadio(model, { name: "LFNG" });
        assert.ok(departure.entries.some(item => item === "TWR 120.175"));
        assert.ok(departure.entries.some(item => item.startsWith("RWY ")));
        assert.ok(destination.entries.includes("A/A 120.605"));
        assert.ok(destination.entries.includes("RWY 14/32"));
        assert.deepEqual(endpointAerodromeRadio(model, { name: "My Field", latitude: 43.58, longitude: 3.96 }).entries, []);
        assert.equal(model.ctrAssociations.get("aixm:1561599")?.state, "resolved");
        assert.deepEqual(model.ctrAssociations.get("aixm:1561599").radio, ["TWR 118.200 / 118.775"]);
        assert.deepEqual(model.ctrAssociations.get("aixm:1561449")?.radio, ["TWR 120.175"]);
        assert.ok(route.every(leg => leg.airspace.every(label => !/^SECTOR (FA|FE)\b/.test(label))));
        assert.ok(route.every(leg => leg.airspace.every(label => !/^RAS\b/.test(label))));
        assert.ok(route.some(leg => leg.radio.includes("SIV 125.900")));
        assert.ok(route.some(leg => leg.airspace.some(label => label.startsWith("CTR MONTPELLIER")) &&
            leg.radio.includes("TWR 118.200 / 118.775") && !leg.radio.some(value => /SOL|121\.955/.test(value))));
        assert.ok(route[0].airspace.some(label => label.startsWith("CTR BEZIERS 1")));
        assert.ok(route.every(leg => leg.airspace.every(label => !label.startsWith("CTR BEZIERS 2"))));
        process.stdout.write(JSON.stringify({ ctr, appCount: app.length,
            endpoints: { LFMU: departure, LFNG: destination }, route }, null, 2));
    } finally { await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
