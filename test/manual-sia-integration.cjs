"use strict";

const { createServer } = require("../server.js");
const { loadSiaModel, serializeSiaStatus } = require("../js/sia-loader.mjs");
const { createRouteAirspaceCache, recalculateNavLog, aerodromeRadio, formatLegAirspace } = require("../js/sia-navlog.mjs");

async function main() {
    const server = createServer();
    await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
    const base = `http://127.0.0.1:${server.address().port}`;
    const fetchImpl = (url, options) => fetch(new URL(url, base), options);
    const before = process.memoryUsage();
    const started = performance.now();
    try {
        const model = await loadSiaModel({ fetchImpl });
        const loadedAt = performance.now();
        const lfmu = [...model.aerodromes.values()].find(ad => ad.localCode === "MU" || ad.code === "LFMU");
        const lfmt = [...model.aerodromes.values()].find(ad => ad.localCode === "MT" || ad.code === "LFMT");
        const r191 = [...model.airspaces.values()].filter(item => /191 [ABC]|LFR191[ABC]/.test(`${item.name} ${item.code} ${item.source?.lk}`));
        const route = [
            { id: "LFMU", latitude: 43.323428, longitude: 3.353397, altitude: 56, altitudeReference: "AMSL" },
            { id: "LFMT", latitude: 43.583261, longitude: 3.961378, altitude: 1000, altitudeReference: "AMSL" }
        ];
        const cache = createRouteAirspaceCache();
        const routeStarted = performance.now();
        const horizontalAndVertical = recalculateNavLog(model, route, cache);
        const routeEnded = performance.now();
        route[0].altitude = 1500;
        const altitudeStarted = performance.now();
        const altitudeOnly = recalculateNavLog(model, route, cache);
        const altitudeEnded = performance.now();
        const report = {
            sourceStatus: serializeSiaStatus(model),
            phaseMilliseconds: { sourceDiscovery: model.discoveryMilliseconds, parseAndIndex: loadedAt - started,
                horizontalPlusVertical: routeEnded - routeStarted, altitudeOnly: altitudeEnded - altitudeStarted },
            processMemory: { beforeRss: before.rss, afterRss: process.memoryUsage().rss,
                afterHeapUsed: process.memoryUsage().heapUsed, approximateIncreaseRss: process.memoryUsage().rss - before.rss },
            validation: {
                geometry: { verifiedAixmParts: model.boundaries.filter(part => part.geometryStatus === "supported").length,
                    unverifiedAixmParts: model.boundaries.filter(part => part.geometryStatus !== "supported").length,
                    unverifiedXmlParts: [...model.parts.values()].filter(part => part.geometryStatus !== "supported").length,
                    statusCounts: Object.fromEntries([...new Set(model.boundaries.map(part => part.geometryStatus))].map(status =>
                        [status, model.boundaries.filter(part => part.geometryStatus === status).length])),
                    verifiedPrimitiveCounts: Object.fromEntries([...new Set(model.boundaries.flatMap(part => part.vertices.map(v => v.instruction)))].map(type =>
                        [type, model.boundaries.filter(part => part.geometryStatus === "supported")
                            .reduce((sum, part) => sum + part.vertices.filter(v => v.instruction === type).length, 0)])),
                    primitiveCounts: Object.fromEntries([...new Set(model.boundaries.flatMap(part => part.vertices.map(v => v.instruction)))].map(type =>
                        [type, model.boundaries.reduce((sum, part) => sum + part.vertices.filter(v => v.instruction === type).length, 0)])) },
                lfmu: { name: lfmu?.name, services: lfmu?.services.map(key => model.services.get(key)?.type), radio: lfmu ? aerodromeRadio(model, lfmu).entries : [] },
                lfmt: { name: lfmt?.name, radio: lfmt ? aerodromeRadio(model, lfmt).entries : [] },
                lfR191: r191.map(space => ({ source: space.source, identity: space.identity, code: space.code, name: space.name,
                    lower: space.limits?.lower, upper: space.limits?.upper,
                    components: space.parts?.map(part => ({ identity: part.identity,
                        vertices: part.vertices?.length ?? part.geometry?.length ?? 0,
                        instructions: part.instructions?.map(item => item.type) ?? part.vertices?.map(vertex => vertex.instruction),
                        geometryStatus: part.geometryStatus, volumes: part.volumes?.map(volume => volume.limits) ?? [] })) })),
                route: { candidates: horizontalAndVertical.legs[0]?.candidates.length,
                    definiteCrossings: horizontalAndVertical.legs[0]?.displayed.length,
                    indeterminate: horizontalAndVertical.legs[0]?.indeterminate.length,
                    printed: formatLegAirspace(horizontalAndVertical.legs[0]),
                    crossed: horizontalAndVertical.legs[0]?.displayed.map(item => ({ code: item.airspace.code, name: item.airspace.name, class: item.airspace.class,
                        source: item.airspace.source.dataset, label: item.label })),
                    uncertainCrossed: horizontalAndVertical.legs[0]?.indeterminate.filter(item => item.horizontal === "crossed")
                        .map(item => ({ code: item.airspace.code, name: item.airspace.name, label: item.label, reasons: item.reasons })),
                    candidateIdsRetainedAfterAltitudeChange: altitudeOnly.legs[0]?.candidates.length,
                    horizontalRecomputations: cache.horizontalComputations }
            }
        };
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
