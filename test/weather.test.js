"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { relevantAerodromes, resolveReportingStations, routeProgressNm, decodeMetar, decodeTaf, distanceNm, WEATHER_FALLBACK_NM, WEATHER_ROUTE_CORRIDOR_NM } = require("../js/weather.mjs");

const point = (identifier, latitude, longitude, name = identifier) => ({ identifier, latitude, longitude, name });

test("route relevance selects geographic SIA aerodromes along and near every route segment", () => {
    const rows = [point("LFMU", 43.3, 3.35), point("LFMT", 43.58, 3.96), point("LFNG", 43.65, 4.0), point("LFXX", 47, 2)];
    const chosen = relevantAerodromes(rows, [{ latitude: 43.3, longitude: 3.35 }, { latitude: 43.7, longitude: 4.1 }], 25);
    assert.deepEqual(new Set(chosen.map(a => a.identifier)), new Set(["LFMU", "LFMT", "LFNG"]));
});

test("weather locations follow polyline progression rather than ICAO or provider order", () => {
    const route = [{ latitude: 43, longitude: 3 }, { latitude: 43, longitude: 4 }, { latitude: 44, longitude: 4 }];
    const aerodromes = [point("LFMM", 43.5, 4), point("LFZZ", 43, 3.3), point("LFAA", 43, 3.8)];
    const chosen = relevantAerodromes(aerodromes, route, 8);
    assert.deepEqual(chosen.map(a => a.identifier), ["LFZZ", "LFAA", "LFMM"]);
    assert.ok(chosen[0].progressNm < chosen[1].progressNm && chosen[1].progressNm < chosen[2].progressNm);
});

test("route-progress sorting reverses with current reversed waypoint order", () => {
    const forward = [{ latitude: 43, longitude: 3 }, { latitude: 43, longitude: 4 }, { latitude: 44, longitude: 4 }];
    const aerodromes = [point("LFMM", 43.5, 4), point("LFZZ", 43, 3.3), point("LFAA", 43, 3.8)];
    const fwd = relevantAerodromes(aerodromes, forward, 8).map(a => a.identifier);
    const reverse = relevantAerodromes(aerodromes, [...forward].reverse(), 8).map(a => a.identifier);
    assert.deepEqual(reverse, [...fwd].reverse());
});

test("route edits recompute progress from the new waypoint polyline", () => {
    const a = point("LFAA", 43, 3.3), b = point("LFZZ", 43.5, 4);
    const first = relevantAerodromes([a,b], [{ latitude:43,longitude:3 },{ latitude:43,longitude:4 },{ latitude:44,longitude:4 }], 8);
    const edited = relevantAerodromes([a,b], [{ latitude:44,longitude:4 },{ latitude:43,longitude:4 },{ latitude:43,longitude:3 }], 8);
    assert.deepEqual(first.map(x=>x.identifier), ["LFAA","LFZZ"]);
    assert.deepEqual(edited.map(x=>x.identifier), ["LFZZ","LFAA"]);
});

test("route selection rejects malformed station IDs and missing coordinates", () => {
    assert.deepEqual(relevantAerodromes([point("AB", 43, 3), point("LFXX", NaN, 3)], [{ latitude: 43, longitude: 3 }]), []);
});

test("tight route corridor keeps on-track stations and excludes regional off-route aerodromes", () => {
    const route = [
        { latitude:43.6003, longitude:4.0788 }, { latitude:43.6735, longitude:4.2169 },
        { latitude:43.7514, longitude:4.4171 }, { latitude:43.8312, longitude:4.6316 },
        { latitude:43.8666, longitude:4.7733 }, { latitude:43.8942, longitude:4.8959 }
    ];
    const aerodromes = [
        point("LFNG",43.610172,4.070161), point("LFMT",43.583261,3.961378), point("LFTW",43.757428,4.416344),
        point("LFMV",43.906581,4.902028), point("LFMI",43.522394,4.924236), point("LFMO",44.140089,4.868581),
        point("LFMY",43.603056,5.108333)
    ];
    const chosen = relevantAerodromes(aerodromes, route, WEATHER_ROUTE_CORRIDOR_NM, ["LFNG","LFMV"]);
    assert.deepEqual(chosen.map(a=>a.identifier), ["LFNG","LFMT","LFTW","LFMV"]);
    assert.ok(chosen.find(a=>a.identifier==="LFMI")==null);
    assert.ok(chosen.find(a=>a.identifier==="LFMO")==null);
    assert.ok(chosen.find(a=>a.identifier==="LFMY")==null);
});

test("exact departure and destination are retained outside the corridor, with destination at route end", () => {
    const route=[{latitude:43,longitude:3},{latitude:43,longitude:4}];
    const chosen=relevantAerodromes([point("LFNG",44,3,"departure"),point("LFMV",44,4,"destination"),point("LFTW",43.02,3.5)],route,5,["LFNG","LFMV"]);
    assert.deepEqual(chosen.map(a=>a.identifier),["LFNG","LFTW","LFMV"]);
    assert.equal(chosen.at(-1).isDestination,true);
});

test("LFNG to Avignon acceptance route selects LFMT, Garons and destination only, then reverses cleanly", () => {
    const forward=[{latitude:43.6003,longitude:4.0788},{latitude:43.6735,longitude:4.2169},
        {latitude:43.7514,longitude:4.4171},{latitude:43.8312,longitude:4.6316},
        {latitude:43.8666,longitude:4.7733},{latitude:43.8942,longitude:4.8959}];
    const ads=[point("LFNG",43.610172,4.070161,"Candillargues"),point("LFMT",43.583261,3.961378,"Montpellier"),
        point("LFTW",43.757428,4.416344,"Nîmes Garons"),point("LFMV",43.906581,4.902028,"Avignon"),
        point("LFMI",43.522394,4.924236,"Istres"),point("LFMO",44.140089,4.868581,"Orange"),point("LFMY",43.603056,5.108333,"Salon")];
    const weather=["LFMT","LFTW","LFMV"].map(id=>({id,metar:[{rawOb:`METAR ${id}`}],taf:[{rawTAF:`TAF ${id}`}]}));
    const select=(route,ends)=>relevantAerodromes(ads,route,WEATHER_ROUTE_CORRIDOR_NM,ends);
    const forwardLocations=select(forward,["LFNG","LFMV"]);
    const forwardGroups=resolveReportingStations(forwardLocations,weather);
    assert.deepEqual(forwardGroups.map(g=>g.station),["LFMT","LFTW","LFMV"]);
    assert.equal(forwardGroups.at(-1).station,"LFMV");
    assert.deepEqual(forwardGroups[0].locations.map(a=>a.identifier),["LFNG","LFMT"]);
    const reverse=[...forward].reverse(), reverseLocations=select(reverse,["LFMV","LFNG"]);
    const reverseGroups=resolveReportingStations(reverseLocations,weather);
    assert.deepEqual(reverseGroups.map(g=>g.station),["LFMV","LFTW","LFMT"]);
    assert.equal(reverseGroups.at(-1).station,"LFMT"); // LFNG is now the destination and resolves to LFMT.
});

test("great-circle fallback distance enforces the documented maximum", () => {
    assert.ok(distanceNm({ lat: 43.6, lon: 4 }, { lat: 43.65, lon: 4 }) < WEATHER_FALLBACK_NM);
    assert.ok(distanceNm({ lat: 43.6, lon: 4 }, { lat: 44.5, lon: 4 }) > WEATHER_FALLBACK_NM);
});

test("direct products win and nearby fallback stations are generic and deduplicated", () => {
    const locations = [point("LFMT", 43.58, 3.96, "Montpellier"), point("LFNG", 43.65, 4.0, "Candillargues"), point("LFMU", 43.32, 3.35, "Beziers")];
    const weather = [{ id: "LFMT", metar: [{ rawOb: "METAR LFMT" }], taf: [{ rawTAF: "TAF LFMT" }] }];
    const groups = resolveReportingStations(locations, weather);
    assert.deepEqual(groups.map(g => [g.station, g.locations.map(a => a.identifier)]), [["LFMT", ["LFMT", "LFNG", "LFMU"]]]);
});

test("fallback reporting block follows its served route location and deduplicates at earliest progress", () => {
    const locations = [point("LFNG",43,3.2,"Candillargues"), point("LFMT",43,3.9,"Montpellier")];
    const groups = resolveReportingStations(locations, [{ id:"LFMT", metar:[{rawOb:"METAR LFMT"}] }]);
    assert.deepEqual(groups.map(g=>[g.station,g.locations.map(a=>a.identifier)]), [["LFMT",["LFNG","LFMT"]]]);
});

test("destination reporting station stays last even when an earlier location falls back to it", () => {
    const locations=[point("LFNG",0,0,"Candillargues"),point("LFTW",0,3,"Nîmes Garons"),
        { ...point("LFMV",0,0.4,"Avignon"), isDestination:true }];
    const groups=resolveReportingStations(locations,[{id:"LFMV",metar:[{rawOb:"METAR LFMV"}]},{id:"LFTW",taf:[{rawTAF:"TAF LFTW"}]}]);
    assert.deepEqual(groups.map(g=>[g.station,g.locations.map(a=>a.identifier)]),[["LFTW",["LFTW"]],["LFMV",["LFNG","LFMV"]]]);
    assert.equal(groups.find(g=>g.station==="LFMV").isDestination,true);
});

test("a route aerodrome publishing METAR is used directly", () => {
    const ad = point("LFXX", 43, 3);
    assert.equal(resolveReportingStations([ad], [{ id: "LFXX", metar: [{ rawOb: "METAR LFXX" }] }])[0].station, "LFXX");
});

test("no reporting aerodrome within fallback distance stays unavailable", () => {
    const locations = [point("LFNG", 43, 3), point("LFMT", 44, 3)];
    const groups = resolveReportingStations(locations, [{ id: "LFMT", taf: [{ rawTAF: "TAF" }] }]);
    assert.equal(groups.find(g => g.locations.some(a => a.identifier === "LFNG")).station, null);
});

test("METAR French decoder covers wind, visibility, weather, cloud, temperature, QNH and time", () => {
    const decoded = decodeMetar("METAR LFMT 031200Z 24012G20KT 9999 -SHRA BKN025 18/12 Q1015 NOSIG");
    for (const phrase of ["Station : LFMT", "Observation : 03 à 12:00 UTC", "240°", "rafales 20 kt", "10 km ou plus", "averses", "ciel fragmenté", "18°C", "QNH 1015 hPa"])
        assert.ok(decoded.includes(phrase), phrase);
});

test("METAR CAVOK gets its standard meaning", () => {
    assert.match(decodeMetar("LFMT 031200Z 00000KT CAVOK 20/10 Q1013"), /aucun phénomène significatif/);
});

test("METAR variable wind range is decoded without changing navigation wind", () => {
    assert.match(decodeMetar("LFMT 031200Z 18010KT 150V220 9999 Q1013"), /variable entre 150° et 220°/);
});

test("METAR CB and TCU cloud groups retain type, coverage and base", () => {
    const cases = [["FEW035CB", "Cumulonimbus", "3500 ft"], ["SCT035CB", "Cumulonimbus", "3500 ft"],
        ["BKN030CB", "Cumulonimbus", "3000 ft"], ["SCT020CB", "Cumulonimbus", "2000 ft"],
        ["FEW045CB", "Cumulonimbus", "4500 ft"], ["FEW035TCU", "Cumulus congestus", "3500 ft"]];
    for (const [token, type, base] of cases) {
        const decoded = decodeMetar(`LFMT 031200Z 18010KT ${token}`);
        assert.match(decoded, new RegExp(type), token);
        assert.match(decoded, new RegExp(base.replace(" ", "\\s*")), token);
        assert.doesNotMatch(decoded, new RegExp(`Groupes non .*${token}`), token);
    }
});

test("ordinary and special cloud groups remain decoded", () => {
    for (const token of ["FEW035", "SCT030", "BKN020", "OVC010", "NSC", "NCD", "SKC", "VV003", "VV///"]) {
        const decoded = decodeMetar(`LFMT 031200Z 18010KT ${token}`);
        assert.doesNotMatch(decoded, new RegExp(`Groupes non .*${token}`), token);
    }
});

test("malformed cloud groups remain safely undecoded", () => {
    const decoded = decodeMetar("LFMT 031200Z 18010KT FEW35CB FEW035XYZ");
    assert.match(decoded, /Groupes non .*FEW35CB.*FEW035XYZ/);
});

test("METAR retains unsupported groups as undecoded and never guesses", () => {
    const decoded = decodeMetar("LFXX 031200Z 18010KT ABCD");
    assert.match(decoded, /Groupes non décodés : ABCD/);
    assert.doesNotMatch(decoded, /ABCD signifie/);
});

test("TAF decoder describes validity and change groups", () => {
    const decoded = decodeTaf("TAF LFMT 031100Z 0312/0412 24012KT 9999 SCT030 TEMPO 0314/0318 4000 SHRA BECMG 0320/0322 18005KT PROB30 TEMPO 0401/0405 3000 BR");
    for (const phrase of ["Station prévue : LFMT", "Validité :", "Conditions prévues", "Temporairement :", "Période : jour 03 14 UTC", "Devenant :", "Probabilité 30 % — Temporairement :", "240°", "averses"])
        assert.ok(decoded.includes(phrase), phrase);
    assert.doesNotMatch(decoded, /^(TEMPO|BECMG) :$/m, "raw change-group codes are no longer used as labels");
});

test("TAF change groups use French labels; PROB alone and FM keep their wording", () => {
    const raw = "TAF LFMT 031100Z 0312/0412 24012KT 9999 PROB40 0314/0316 4000 TSRA FM031800 20005KT CAVOK TEMPO 0320/0322 BKN008";
    const decoded = decodeTaf(raw);
    assert.match(decoded, /^Probabilité 40 % :$/m);
    assert.match(decoded, /^À partir du jour 03 à 18:00 UTC :$/m);
    assert.match(decoded, /^Temporairement :$/m);
    assert.equal(raw, "TAF LFMT 031100Z 0312/0412 24012KT 9999 PROB40 0314/0316 4000 TSRA FM031800 20005KT CAVOK TEMPO 0320/0322 BKN008");
});

test("METAR trends are decoded separately from the observation", () => {
    const nosig = decodeMetar("METAR LFMT 031200Z 24012KT 9999 BKN025 18/12 Q1015 NOSIG");
    assert.match(nosig, /^Tendance : Pas de changement significatif\.$/m);
    assert.doesNotMatch(nosig, /Groupes non décodés/);

    const tempo = decodeMetar("METAR LFMT 031200Z 24012KT 9999 BKN025 18/12 Q1015 TEMPO FM1230 TL1330 4000 SHRA BECMG 30015KT");
    const [observation, trend] = tempo.split(/^(?=Tendance)/m).length > 1
        ? [tempo.slice(0, tempo.indexOf("Tendance")), tempo.slice(tempo.indexOf("Tendance"))] : [tempo, ""];
    assert.match(observation, /10 km ou plus/);
    assert.doesNotMatch(observation, /4000 m|averses|300°/, "trend groups must not appear as observed conditions");
    assert.match(trend, /^Tendance — Temporairement :$/m);
    assert.match(trend, /• À partir de 12:30 UTC\./);
    assert.match(trend, /• Jusqu'à 13:30 UTC\./);
    assert.match(trend, /• Visibilité 4000 m\./);
    assert.match(trend, /averses/);
    assert.match(trend, /^Tendance — Devenant :$/m);
    assert.match(trend, /300°/);
    assert.doesNotMatch(tempo, /Groupes non décodés/);
});

test("METAR remarks after a trend keep their previous handling and never join the trend", () => {
    const decoded = decodeMetar("METAR LFMT 031200Z 24012KT 9999 Q1015 NOSIG RMK ABC");
    assert.match(decoded, /Groupes non décodés : RMK ABC/);
    assert.match(decoded, /Tendance : Pas de changement significatif/);
    const remarksOnly = decodeMetar("METAR LFMT 031200Z 24012KT 9999 Q1015 RMK TEMPO");
    assert.doesNotMatch(remarksOnly, /Tendance/, "a trend word inside remarks is not a trend");
});

test("TAF TX and TN forecast temperature extremes decode with UTC day and time", () => {
    const decoded = decodeTaf("TAF LFMT 031100Z 0312/0412 TX26/0512Z TN16/0503Z TX27/0412Z TN16/0401Z");
    assert.match(decoded, /Temp.*maximale.*26/);
    assert.match(decoded, /Temp.*minimale.*16/);
    for (const expected of ["26", "05", "12:00 UTC", "16", "03:00 UTC", "27", "04", "01:00 UTC"])
        assert.match(decoded, new RegExp(expected.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")), expected);
    for (const token of ["TX26/0512Z", "TN16/0503Z", "TX27/0412Z", "TN16/0401Z"])
        assert.doesNotMatch(decoded, new RegExp(`Groupes non .*${token}`), token);
});

test("TAF supports negative temperature extremes and keeps malformed groups undecoded", () => {
    const decoded = decodeTaf("TAF LFMT 031100Z 0312/0412 TXM05/0512Z TNM16/0503Z TX26/2561Z TN16/0503");
    assert.match(decoded, /\u22125/);
    assert.match(decoded, /\u221216/);
    assert.match(decoded, /Groupes non .*TX26\/2561Z/);
    assert.match(decoded, /Groupes non .*TN16\/0503/);
});

test("raw METAR and TAF strings remain unchanged while decoding", () => {
    const metar = "LFMT 031200Z 18010KT FEW035CB";
    const taf = "TAF LFMT 031100Z 0312/0412 TX26/0512Z SCT030";
    decodeMetar(metar); decodeTaf(taf);
    assert.equal(metar, "LFMT 031200Z 18010KT FEW035CB");
    assert.equal(taf, "TAF LFMT 031100Z 0312/0412 TX26/0512Z SCT030");
});

test("TAF preserves unsupported tokens in undecoded group notice", () => {
    assert.match(decodeTaf("TAF LFXX 031100Z 0312/0412 18010KT XYZ"), /Groupes non décodés : XYZ/);
});

test("raw weather rendering uses text nodes and keeps unavailable products explicit", () => {
    const html = fs.readFileSync("index.html", "utf8"), app = fs.readFileSync("js/app.js", "utf8");
    assert.match(html, /id="weatherView"/); assert.match(html, /id="weatherRefresh"/);
    assert.match(app, /pre\.textContent = raw/); assert.match(app, /indisponible pour cette station/);
});

test("weather view switching only toggles map and weather visibility and leaves planner state alone", () => {
    const app = fs.readFileSync("js/app.js", "utf8");
    assert.match(app, /map\.hidden = documentActive;\s*weather\.hidden = !active/);
    assert.match(app, /preservedMapScroll = \{ left: viewer\.scrollLeft, top: viewer\.scrollTop \}/);
    assert.match(app, /viewer\.scrollLeft = position\.left;\s*viewer\.scrollTop = position\.top/);
    assert.doesNotMatch(app.slice(app.indexOf("function setWeatherMode"), app.indexOf("function routeWeatherLocations")), /calculateNavigation|renderMap|centerRouteViewport/);
});

test("weather stays transient and never enters route or SIA persistence", () => {
    const app = fs.readFileSync("js/app.js", "utf8"), server = fs.readFileSync("server.js", "utf8");
    assert.match(app, /let weatherSnapshot = null/);
    assert.doesNotMatch(app.slice(app.indexOf("let weatherSnapshot"), app.indexOf("const calibrateBtn")), /localStorage|routeRequest|siaModel\.(?:set|aerodromes\.set)/);
    assert.ok(server.includes('pathname === "/api/weather"'));
});

test("manual refresh calls the local proxy and retains previous data after failure", () => {
    const app = fs.readFileSync("js/app.js", "utf8");
    assert.match(app, /addEventListener\("click", \(\) => loadRouteWeather\(true\)\)/);
    assert.match(app, /weatherSnapshot = \{ \.\.\.\(weatherSnapshot \|\| \{\}\), error: error\.message \}/);
});

test("server weather proxy validates and deduplicates station IDs before requesting source", () => {
    const server = fs.readFileSync("server.js", "utf8");
    assert.match(server, /new Set\(\(new URL\(req\.url/);
    assert.match(server, /aviationweather\.gov\/api\/data/);
    assert.match(server, /Promise\.all\(\[fetchProduct\("metar"\), fetchProduct\("taf"\)\]\)/);
    assert.match(server, /response\.status === 204\) return \[\]/);
});

test("provider epoch seconds and ISO times are both rendered as UTC", () => {
    const app = fs.readFileSync("js/app.js", "utf8");
    assert.match(app, /numeric \* 1000/);
    assert.match(app, /validTimeTo/);
});

test("weather route requests are batched to the local API's 30-station limit", () => {
    const app = fs.readFileSync("js/app.js", "utf8");
    assert.match(app, /i \+= 30/);
    assert.match(app, /Promise\.all\(batches\.map/);
    assert.match(app, /locations\.map\(a => a\.identifier\)\.sort\(\)\.join\(","\)/);
    assert.match(app, /else if \(weatherOrderKey\(weatherLocations\) !== weatherLastOrderKey\) renderRouteWeather\(weatherLocations\)/);
});
