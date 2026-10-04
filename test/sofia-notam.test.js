"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { formatSofiaCoordinate, nextFullUtcHour, buildSofiaRouteRequest,
    notamRouteKey, isNotamRouteStale, retainNotamAfterRefreshFailure } = require("../js/notam.mjs");
const { parsePibSnapshot, validateRequest, fetchSofiaRouteNotams, getPrivateChromeExecutablePath,
    ensurePrivateChromeExecutable, launchPrivateChrome, waitForPibResult,
    withPibTransitionRetry } = require("../js/server/sofia-notam-provider.cjs");

const request = { departure: "LFNG", destination: "LFMV", turningPoints: ["4345N00430E"],
    extraAerodromes: [], requestedDepartureUtc: "2026-10-04T14:00:00.000Z",
    lowerFL: 0, upperFL: 999, radiusNm: 30, halfCorridorNm: 15 };

function snapshot(overrides = {}) {
    return { reportedCount: 2, summary: { departure: "LFNG", destination: "LFMV", rules: "IV" },
        entries: [
            { sourceId: "id_notam_checkbox_one", section: "Aérodrome d'arrivée", airport: "LFMV",
                category: "Aire de manœuvre", rawText: "LFFA-B1234/26\nDU: 04 10 2026 00:00 AU: PERM\nA) LFMV\nQ) LFMM / QXXXX / IV / NBO / A / 000/999 / 4354N00454E005\nE) PISTE MODIFIEE.\nF) SFC\nG) FL055" },
            { sourceId: "id_notam_checkbox_two", section: "EN-ROUTE", airport: "LFMM",
                category: "Avertissements", rawText: "LFFA-W5678/26\nA) LFMM\nD) SR-SS\nE) ACTIVITE TEMPORAIRE.\nQ) LFMM / QWULW / IV / W / 000/035 / 4356N00330E005" }
        ], nilCategories: [{ section: "Aérodrome de départ", airport: "LFNG", category: "Météorologie et équipements" }], ...overrides };
}

function fakePibPage({ title = "PIB Trajet SOFIA", departure = "LFNG", destination = "LFMV",
    url = "https://sofia-briefing.aviation-civile.gouv.fr/sofia/pages/notamroute.html",
    titleWaitError = null, titleDelay = 0 } = {}) {
    const waits = [];
    const values = new Map([
        ["#id_title_route", title], ["#id_airdep_notam", departure], ["#id_airdes_notam", destination]
    ]);
    const locators = new Map();
    const locator = selector => {
        if (!locators.has(selector)) {
            locators.set(selector, {
                waitFor: async options => {
                    waits.push({ selector, options });
                    if (selector === "#id_title_route" && titleDelay) await new Promise(resolve => setTimeout(resolve, titleDelay));
                    if (selector === "#id_title_route" && titleWaitError) throw titleWaitError;
                },
                innerText: async () => values.get(selector) || "",
                count: async () => values.has(selector) ? 1 : 0
            });
        }
        return locators.get(selector);
    };
    return { locator, url: () => url, title: () => "SOFIA", waits };
}

test("formats SOFIA coordinates with minute carry and hemispheres", () => {
    assert.equal(formatSofiaCoordinate(43.75, "latitude"), "4345N");
    assert.equal(formatSofiaCoordinate(-4.5, "longitude"), "00430W");
    assert.equal(formatSofiaCoordinate(90, "latitude"), "9000N");
    assert.equal(formatSofiaCoordinate(90.01, "latitude"), null);
});

test("next full UTC hour rolls over midnight", () => {
    assert.equal(nextFullUtcHour(new Date("2026-10-04T23:34:12Z")).toISOString(), "2026-10-05T00:00:00.000Z");
});

test("route request preserves effective order and uses coordinates for intermediate points", () => {
    const result = buildSofiaRouteRequest([
        { name: "LFNG" }, { name: "Nom lisible", latitude: 43.75, longitude: 4.5 }, { name: "LFMV" }
    ], { now: new Date("2026-10-04T13:34:00Z") });
    assert.deepEqual(result.turningPoints, ["4345N00430E"]);
    assert.equal(result.requestedDepartureUtc, "2026-10-04T14:00:00.000Z");
});

test("provider validates the narrow raw request", () => {
    assert.equal(validateRequest(request).lowerFL, 0);
    assert.throws(() => validateRequest({ ...request, departure: "Montpellier" }), /code OACI/);
    assert.throws(() => validateRequest({ ...request, turningPoints: ["9999N99999E"] }), /Points tournants/);
});

test("private Chrome defaults to the project-relative runtime", () => {
    const projectRoot = path.join("C:", "temporary", "lolonavlog-project");
    const executablePath = getPrivateChromeExecutablePath({ projectRoot, env: {} });
    assert.equal(executablePath, path.join(projectRoot, "runtime", "chromium", "chrome-win64", "chrome.exe"));
    assert.doesNotMatch(executablePath, /C:\\MyNacAI/i);
});

test("private Chrome supports a project-relative override", () => {
    const projectRoot = path.join("C:", "temporary", "lolonavlog-project");
    assert.equal(getPrivateChromeExecutablePath({
        projectRoot, env: { LOLONAVLOG_CHROME_PATH: "private\\chrome.exe" }
    }), path.join(projectRoot, "private", "chrome.exe"));
});

test("missing private Chrome produces a clear French error", () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lolonavlog-runtime-"));
    assert.throws(() => ensurePrivateChromeExecutable({ projectRoot, env: {} }),
        error => error.status === 502 && /Navigateur privé LoloNavLog introuvable/.test(error.message));
});

test("private Chrome launch uses only executablePath and preserves headless debug mode", async () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lolonavlog-runtime-"));
    const runtimePath = path.join(projectRoot, "runtime", "chromium", "chrome-win64");
    fs.mkdirSync(runtimePath, { recursive: true });
    fs.writeFileSync(path.join(runtimePath, "chrome.exe"), "");
    const launches = [];
    const browserEngine = { launch: async options => { launches.push(options); return {}; } };
    await launchPrivateChrome(browserEngine, { projectRoot, env: {} });
    await launchPrivateChrome(browserEngine, { projectRoot, env: { SOFIA_NOTAM_HEADFUL: "1" } });
    assert.equal(launches[0].executablePath, path.join(runtimePath, "chrome.exe"));
    assert.equal(launches[0].headless, true);
    assert.equal(launches[1].headless, false);
    assert.deepEqual(Object.keys(launches[0]).sort(), ["executablePath", "headless"]);
    assert.equal("channel" in launches[0], false);
    assert.equal("userDataDir" in launches[0], false);
});

test("PIB readiness tolerates a slow DOM result within the 60 second budget", async () => {
    const page = fakePibPage({ titleDelay: 5 });
    await waitForPibResult(page, { timeout: 60000 });
    assert.ok(page.waits[0].options.timeout >= 59900);
});

test("PIB success is based on the title and summary DOM, without requiring a URL change", async () => {
    const page = fakePibPage({ url: () => { throw new Error("URL unavailable"); } });
    await waitForPibResult(page);
});

test("PIB readiness rejects an incomplete departure/destination summary", async () => {
    const page = fakePibPage({ destination: "" });
    await assert.rejects(() => waitForPibResult(page, { timeout: 10 }),
        error => error.pibTransitionFailure && /Résumé PIB SOFIA incomplet/.test(error.message));
});

test("PIB timeout becomes a concise transition error with safe diagnostics", async () => {
    const page = fakePibPage({
        url: "https://sofia-briefing.aviation-civile.gouv.fr/notamroute.html;jsessionid=SECRET?token=SECRET",
        titleWaitError: new Error("page.waitForURL: Timeout 15000ms exceeded")
    });
    await assert.rejects(() => waitForPibResult(page, { timeout: 10 }), error => {
        assert.equal(error.pibTransitionFailure, true);
        assert.match(error.message, /PIB SOFIA absent/);
        assert.doesNotMatch(error.message, /waitForURL|logs|JSESSIONID|cookie/i);
        assert.doesNotMatch(error.diagnostics.url, /SECRET|jsessionid|token/i);
        assert.deepEqual(Object.keys(error.diagnostics).sort(), ["markers", "title", "url"]);
        return true;
    });
});

test("PIB transition retries once with a fresh operation", async () => {
    let attempts = 0;
    const result = await withPibTransitionRetry(async () => {
        attempts += 1;
        if (attempts === 1) {
            const error = new Error("slow PIB");
            error.pibTransitionFailure = true;
            error.diagnostics = { url: "about:blank" };
            throw error;
        }
        return "PIB";
    });
    assert.equal(result, "PIB");
    assert.equal(attempts, 2);
});

test("PIB transition never retries more than once", async () => {
    let attempts = 0;
    await assert.rejects(() => withPibTransitionRetry(async () => {
        attempts += 1;
        const error = new Error("still slow");
        error.pibTransitionFailure = true;
        throw error;
    }), /still slow/);
    assert.equal(attempts, 2);
});

test("invalid provider errors are not retried", async () => {
    let attempts = 0;
    const invalid = Object.assign(new Error("route invalid"), { status: 502 });
    await assert.rejects(() => withPibTransitionRetry(async () => {
        attempts += 1;
        throw invalid;
    }), /route invalid/);
    assert.equal(attempts, 1);
});

test("invalid route input is rejected before any browser retry", async () => {
    let launches = 0;
    const browserEngine = { launch: async () => { launches += 1; return {}; } };
    await assert.rejects(() => fetchSofiaRouteNotams({ ...request, departure: "Montpellier" }, { browserEngine }),
        /code OACI/);
    assert.equal(launches, 0);
});

test("NOTAM cards use scoped dark readable text without changing their light backgrounds", () => {
    const css = fs.readFileSync(path.join(__dirname, "../css/style.css"), "utf8");
    assert.match(css, /#notamView\s*\{[\s\S]*?background:\s*#ececec;[\s\S]*?color:\s*#111827;/);
    assert.match(css, /\.notamSummary dt\s*\{[^}]*color:\s*#334155;/);
    assert.match(css, /\.notamSummary dd\s*\{[^}]*color:\s*#111827;[^}]*font-weight:\s*600;/);
    assert.match(css, /\.notamItem pre\s*\{[^}]*color:\s*#111827;/);
    assert.match(css, /\.notamSummary div\s*\{[^}]*background:\s*#fff;/);
    assert.match(css, /\.notamItem\s*\{[^}]*background:\s*#fff;/);
    assert.match(css, /#notamView > #notamContent > details\s*\{[^}]*background:\s*#f7f7f7;[^}]*box-shadow:\s*inset 0 0 0 1px #d1d5db;/);
    assert.match(css, /#notamView \.notamCategory\s*\{[^}]*background:\s*#fafafa;[^}]*box-shadow:\s*inset 0 1px 0 #e5e7eb;/);
});

test("parser preserves sections, NIL, optional fields and complete raw text", () => {
    const result = parsePibSnapshot(snapshot(), request, "2026-10-04T14:01:00.000Z");
    assert.equal(result.reportedCount, 2);
    assert.equal(result.parsedCount, 2);
    assert.equal(result.complete, true);
    assert.equal(result.sections.length, 3);
    assert.equal(result.sections[0].categories[0].notams[0].f, "SFC");
    assert.equal(result.sections[0].categories[0].notams[0].g, "FL055");
    assert.equal(result.sections[1].categories[0].notams[0].d, "SR-SS");
    assert.equal(result.sections[2].categories[0].isNil, true);
    assert.match(result.sections[0].categories[0].notams[0].rawText, /PISTE MODIFIEE/);
});

test("parser reports count mismatch and retains all parsed entries", () => {
    const result = parsePibSnapshot(snapshot({ reportedCount: 3 }), request);
    assert.equal(result.complete, false);
    assert.equal(result.parsedCount, 2);
    assert.match(result.warnings[0], /annonce 3/);
});

test("zero NOTAM remains a complete raw result", () => {
    const result = parsePibSnapshot({ reportedCount: 0, summary: { departure: "LFNG", destination: "LFMV" },
        entries: [], nilCategories: [{ section: "EN-ROUTE", category: "Avertissements" }] }, request);
    assert.equal(result.complete, true);
    assert.equal(result.parsedCount, 0);
    assert.equal(result.sections[0].categories[0].isNil, true);
});

test("summary mismatch is rejected", () => {
    assert.throws(() => parsePibSnapshot(snapshot({ summary: { departure: "LFNG", destination: "LFMT" } }), request), /destination/);
});

test("route key changes mark an acquired PIB stale without changing its data", () => {
    const oldKey = notamRouteKey([{ id: "a", name: "LFNG", x: 1, y: 2 }, { id: "b", name: "LFMV", x: 3, y: 4 }], false);
    const newKey = notamRouteKey([{ id: "a", name: "LFNG", x: 1, y: 2 }, { id: "b", name: "LFMV", x: 5, y: 4 }], false);
    assert.equal(isNotamRouteStale(oldKey, oldKey), false);
    assert.equal(isNotamRouteStale(oldKey, newKey), true);
});

test("refresh failure keeps the previous raw result visible and marks it stale", () => {
    const previous = { source: "SOFIA-Briefing", parsedCount: 2 };
    assert.deepEqual(retainNotamAfterRefreshFailure(previous), { result: previous, stale: true, keepVisible: true });
    assert.deepEqual(retainNotamAfterRefreshFailure(null), { result: null, stale: false, keepVisible: false });
});
