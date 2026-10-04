"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { nextFullUtcHour } = require("../notam.mjs");
const { loadNotamCache, mergeNotams, saveNotamCache } = require("./notam-cache.cjs");

const SOFIA_ORIGIN = "https://sofia-briefing.aviation-civile.gouv.fr";
const PROJECT_ROOT = path.resolve(__dirname, "../..");
const PRIVATE_CHROME_RELATIVE_PATH = path.join("runtime", "chromium", "chrome-win64", "chrome.exe");
const PIB_RESULT_TIMEOUT_MS = 60000;
const ICAO = /^[A-Z0-9]{4,6}$/;
const TURNING_POINT = /^(?:[A-Z0-9]{3,6}|\d{4}[NS]\d{5}[EW])$/;
function validTurningPoint(value) {
    const point = String(value);
    if (!TURNING_POINT.test(point)) return false;
    const coordinate = point.match(/^(\d{2})(\d{2})([NS])(\d{3})(\d{2})([EW])$/);
    if (!coordinate) return true;
    const latitude = Number(coordinate[1]) + Number(coordinate[2]) / 60;
    const longitude = Number(coordinate[4]) + Number(coordinate[5]) / 60;
    return Number(coordinate[2]) < 60 && Number(coordinate[5]) < 60 && latitude <= 90 && longitude <= 180;
}
const providerError = message => Object.assign(new Error(message), { status: 502 });

function getPrivateChromeExecutablePath({ env = process.env, projectRoot = PROJECT_ROOT } = {}) {
    const override = String(env?.LOLONAVLOG_CHROME_PATH ?? "").trim();
    if (override) return path.isAbsolute(override) ? path.normalize(override) : path.resolve(projectRoot, override);
    return path.resolve(projectRoot, PRIVATE_CHROME_RELATIVE_PATH);
}

function ensurePrivateChromeExecutable(options = {}) {
    const executablePath = getPrivateChromeExecutablePath(options);
    let available = false;
    try { available = fs.statSync(executablePath).isFile(); } catch {}
    if (!available) {
        throw providerError("Navigateur privé LoloNavLog introuvable. Attendu : runtime\\chromium\\chrome-win64\\chrome.exe.");
    }
    return executablePath;
}

async function launchPrivateChrome(browserEngine = chromium, options = {}) {
    const env = options.env || process.env;
    const executablePath = ensurePrivateChromeExecutable(options);
    return browserEngine.launch({
        executablePath,
        headless: env.SOFIA_NOTAM_HEADFUL !== "1"
    });
}

function pibTransitionFailure(message, diagnostics = null) {
    const error = new Error(message);
    error.pibTransitionFailure = true;
    error.diagnostics = diagnostics;
    return error;
}

function sanitizePibUrl(value) {
    const raw = String(value || "");
    try {
        const parsed = new URL(raw);
        parsed.search = "";
        parsed.hash = "";
        parsed.pathname = parsed.pathname.replace(/;jsessionid=[^/]+/ig, "");
        return parsed.toString();
    } catch {
        return raw.replace(/((?:jsessionid|sessionid|token|password)=)[^&;]+/ig, "$1[redacted]");
    }
}

async function readPibDiagnostics(page) {
    const safe = async (read, fallback = null) => {
        try { return await read(); } catch { return fallback; }
    };
    const marker = selector => safe(async () => (await page.locator(selector).count()) > 0, false);
    return {
        url: sanitizePibUrl(await safe(() => page.url())),
        title: await safe(() => page.title()),
        markers: {
            titleRoute: await marker("#id_title_route"),
            departure: await marker("#id_airdep_notam"),
            destination: await marker("#id_airdes_notam")
        }
    };
}

async function waitForPibResult(page, { timeout = PIB_RESULT_TIMEOUT_MS } = {}) {
    const deadline = Date.now() + timeout;
    const remaining = () => Math.max(1, deadline - Date.now());
    try {
        const title = page.locator("#id_title_route");
        await title.waitFor({ state: "visible", timeout: remaining() });
        if (!/PIB\s+Trajet/i.test(await title.innerText())) {
            throw pibTransitionFailure("Titre PIB SOFIA inattendu", await readPibDiagnostics(page));
        }
        const departure = page.locator("#id_airdep_notam");
        const destination = page.locator("#id_airdes_notam");
        await departure.waitFor({ state: "visible", timeout: remaining() });
        await destination.waitFor({ state: "visible", timeout: remaining() });
        if (!(await departure.innerText()).trim() || !(await destination.innerText()).trim()) {
            throw pibTransitionFailure("Résumé PIB SOFIA incomplet", await readPibDiagnostics(page));
        }
    } catch (error) {
        if (error?.pibTransitionFailure) throw error;
        throw pibTransitionFailure("PIB SOFIA absent après le délai prévu", await readPibDiagnostics(page));
    }
}

async function withPibTransitionRetry(operation) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            return await operation(attempt);
        } catch (error) {
            if (!error?.pibTransitionFailure || attempt === 2) throw error;
            console.warn("[SOFIA] transition PIB échouée, nouvelle session", JSON.stringify({
                attempt, diagnostics: error.diagnostics || null
            }));
        }
    }
    throw new Error("Transition PIB SOFIA impossible");
}

function validateRequest(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw providerError("Requête NOTAM invalide");
    const code = key => {
        const result = String(value[key] ?? "").trim().toUpperCase();
        if (!ICAO.test(result)) throw providerError(key === "departure"
            ? "Départ SOFIA invalide : code OACI exact requis" : "Destination SOFIA invalide : code OACI exact requis");
        return result;
    };
    const points = value.turningPoints ?? [], extras = value.extraAerodromes ?? [];
    if (!Array.isArray(points) || points.length > 100 || !points.every(validTurningPoint))
        throw providerError("Points tournants SOFIA invalides");
    if (!Array.isArray(extras) || extras.length > 30 || !extras.every(point => ICAO.test(String(point).trim().toUpperCase())))
        throw providerError("Aérodromes complémentaires SOFIA invalides");
    const requested = new Date(value.requestedDepartureUtc);
    if (Number.isNaN(requested.getTime())) throw providerError("Date de départ UTC invalide");
    return { departure: code("departure"), destination: code("destination"),
        turningPoints: points.map(point => String(point).toUpperCase()),
        extraAerodromes: extras.map(point => String(point).trim().toUpperCase()),
        requestedDepartureUtc: requested.toISOString(), lowerFL: 0, upperFL: 999, radiusNm: 30, halfCorridorNm: 15 };
}

function field(rawText, key) {
    const expression = new RegExp("(?:^|\\n)" + key.replace(/[()]/g, "\\$&") + "\\s*([^\\n]+)", "m");
    return rawText.match(expression)?.[1]?.trim() || null;
}

function parsePibSnapshot(snapshot, request, fetchedAt = new Date().toISOString()) {
    const warnings = [], sections = [], groups = new Map();
    const sectionFor = (heading, airport) => {
        const key = heading + "\u0001" + airport;
        if (!groups.has(key)) { const section = { heading, airport: airport || null, categories: new Map() }; groups.set(key, section); sections.push(section); }
        return groups.get(key);
    };
    const categoryFor = (entry, isNil = false) => {
        const section = sectionFor(entry.section || "Sans section", entry.airport || "");
        const heading = entry.category || "Sans catégorie";
        if (!section.categories.has(heading)) section.categories.set(heading, { heading, isNil, notams: [] });
        return section.categories.get(heading);
    };
    for (const entry of snapshot.entries ?? []) {
        const rawText = String(entry.rawText ?? "").trim();
        const officialId = rawText.match(/\b(?:[A-Z]{2,8}-)?[A-Z]\d{3,4}\/\d{2}\b/)?.[0] || null;
        categoryFor(entry).notams.push({ officialId, sourceId: entry.sourceId || null, rawText,
            a: field(rawText, "A)"), b: field(rawText, "B)"), c: field(rawText, "C)"), d: field(rawText, "D)"),
            e: field(rawText, "E)"), f: field(rawText, "F)"), g: field(rawText, "G)"), q: field(rawText, "Q)") });
    }
    for (const nil of snapshot.nilCategories ?? []) categoryFor(nil, true);
    const normalizedSections = sections.map(section => ({ heading: section.heading, airport: section.airport,
        categories: [...section.categories.values()] }));
    const parsedCount = normalizedSections.reduce((total, section) => total + section.categories
        .reduce((count, category) => count + category.notams.length, 0), 0);
    const reportedCount = Number.isInteger(snapshot.reportedCount) ? snapshot.reportedCount : null;
    if (reportedCount !== null && reportedCount !== parsedCount)
        warnings.push("SOFIA annonce " + reportedCount + " NOTAM, " + parsedCount + " ont été lus.");
    const summary = snapshot.summary ?? {};
    if (String(summary.departure ?? "").trim().toUpperCase() !== request.departure)
        throw providerError("PIB SOFIA incohérent : départ retourné différent de " + request.departure);
    if (String(summary.destination ?? "").trim().toUpperCase() !== request.destination)
        throw providerError("PIB SOFIA incohérent : destination retournée différente de " + request.destination);
    return { source: "SOFIA-Briefing", fetchedAt, mode: "raw", request, sofiaSummary: summary,
        reportedCount, parsedCount, complete: reportedCount === null || reportedCount === parsedCount, warnings,
        sections: normalizedSections };
}

async function selectAutocomplete(page, selector, value) {
    const input = page.locator(selector);
    await input.fill(value);
    const suggestion = page.locator(".autocomplete-suggestions .autocomplete-suggestion")
        .filter({ hasText: new RegExp("^" + value + "\\b", "i") }).first();
    await suggestion.waitFor({ state: "visible", timeout: 10000 }).catch(() => {
        throw providerError("Structure SOFIA modifiée ou aéroport introuvable : suggestion " + value);
    });
    await suggestion.click();
    await page.waitForFunction(([target, expected]) => document.querySelector(target)?.value?.trim().toUpperCase() === expected,
        [selector, value], { timeout: 7000 }).catch(() => { throw providerError("SOFIA n'a pas accepté l'aérodrome " + value); });
}

async function setDepartureWidgets(page, requestedDepartureUtc) {
    const date = new Date(requestedDepartureUtc);
    const day = String(date.getUTCDate()).padStart(2, "0") + "-" + String(date.getUTCMonth() + 1).padStart(2, "0") + "-" + date.getUTCFullYear();
    const time = String(date.getUTCHours()).padStart(2, "0") + "00";
    await page.locator("#cal_btn").click(); await page.locator("#time_btn").click();
    await page.evaluate(({ dayValue, timeValue }) => {
        const setPicker = (root, input, value, format) => {
            const jq = window.jQuery, picker = jq?.(root).data("DateTimePicker") || jq?.(input).data("DateTimePicker");
            if (!picker || !window.moment) throw new Error("widget absent");
            picker.date(window.moment(value, format));
        };
        setPicker("#id_departureDate", "#id_departureDate_val", dayValue, "DD-MM-YYYY");
        setPicker("#id_departureTime", "#id_departureTime_val", timeValue, "HHmm");
    }, { dayValue: day, timeValue: time }).catch(() => { throw providerError("Structure SOFIA modifiée : widget date/heure introuvable"); });
    await page.waitForFunction(([expectedDay, expectedTime]) => document.querySelector("#id_departureDate_val")?.value === expectedDay &&
        document.querySelector("#id_departureTime_val")?.value === expectedTime, [day, time], { timeout: 7000 }).catch(() => {
        throw providerError("SOFIA n'a pas retenu la date/heure UTC demandée");
    });
}

async function extractPibSnapshot(page) {
    return page.evaluate(() => {
        const text = selector => document.querySelector(selector)?.innerText?.trim() || "";
        const prior = (node, selector) => [...document.querySelectorAll(selector)]
            .filter(item => item.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)?.innerText?.trim() || "";
        const entries = [...document.querySelectorAll('input[id^="id_notam_checkbox_"]')].map(box => {
            let item = box.parentElement;
            while (item?.parentElement) {
                const parent = item.parentElement;
                if (parent.querySelectorAll('input[id^="id_notam_checkbox_"]').length !== 1) break;
                item = parent; if (item.querySelector("small.notam-text")) break;
            }
            return { sourceId: box.id, rawText: item?.innerText?.trim() || "", section: prior(box, "h3"),
                airport: prior(box, "h4, h5.fir-label"), category: prior(box, "h5:not(.fir-label), h6:not(.fir-label)") };
        });
        const reported = document.body.innerText.match(/Sélectionner tous les NOTAM\s*\((\d+)\)/i)?.[1];
        const nilCategories = [...document.querySelectorAll("h5,h6")].filter(heading => heading.nextElementSibling?.innerText?.trim() === "NIL")
            .map(heading => ({ section: prior(heading, "h3"), airport: prior(heading, "h4, h5.fir-label"), category: heading.innerText.trim() }));
        return { reportedCount: reported === undefined ? null : Number(reported), entries, nilCategories,
            summary: { producedAt: text("#id_proddate_notam"), startAt: text("#id_startdate_notam"),
                duration: text("#id_timeduration_notam"), rules: text("#id_flightrules_notam"),
                departure: text("#id_airdep_notam"), destination: text("#id_airdes_notam"),
                lowerFL: text("#id_plancher_notam"), upperFL: text("#id_plafond_notam"),
                radiusNm: text("#id_rayon_notam"), halfCorridorNm: text("#id_demicouloir_notam"),
                extraAerodromes: text("#id_degagt_notam"), turningPoints: text("#id_waypoints_notam") } };
    });
}

async function acquireSofiaRouteNotams(normalized, browserEngine) {
    let browser;
    try {
        browser = await launchPrivateChrome(browserEngine);
        const context = await browser.newContext(), page = await context.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(SOFIA_ORIGIN + "/sofia/pages/prepavol.html", { waitUntil: "networkidle", timeout: 30000 });
        await page.locator("#labelVolNavigation").click();
        await setDepartureWidgets(page, normalized.requestedDepartureUtc);
        await selectAutocomplete(page, "#id_aerodep_val", normalized.departure);
        await selectAutocomplete(page, "#id_aerodest_val", normalized.destination);
        for (const point of normalized.turningPoints) {
            await page.locator("#id_button_add_waypoint").click();
            const input = page.locator("#wayPoints_list > div.input-group > input").last();
            await input.fill(point); await input.blur();
        }
        for (const aerodrome of normalized.extraAerodromes) {
            await page.locator("#id_button_add_aerodrome").click();
            const input = page.locator('input[id^="id_aeronav"]').last(), id = await input.getAttribute("id");
            await selectAutocomplete(page, 'input[id="' + id + '"]', aerodrome);
        }
        await Promise.all([page.waitForURL("**/notamform.html"), page.locator('a.ajax-link[href$="notamform.html"]').first().click()]);
        await page.locator("#notam_durationTime_route_value").waitFor();
        await page.locator("#id_flight_level_lower_val").fill(String(normalized.lowerFL));
        await page.locator("#id_flight_level_upper_val").fill(String(normalized.upperFL));
        await page.locator("#id_cylinder_radius_valN").fill(String(normalized.radiusNm));
        await page.locator("#id_notam_couloir_val").fill(String(normalized.halfCorridorNm));
        const pibReady = waitForPibResult(page);
        await page.locator('a.ajax-link[href$="notamroute.html"]').click({ noWaitAfter: true });
        await pibReady;
        if (!/PIB\s+Trajet/i.test(await page.locator("#id_title_route").innerText())) throw providerError("SOFIA a retourné une page PIB inattendue");
        return parsePibSnapshot(await extractPibSnapshot(page), normalized);
    } catch (error) {
        if (error?.status) throw error;
        if (error?.pibTransitionFailure) throw error;
        if (/Executable doesn't exist|browserType.launch/i.test(String(error?.message)))
            throw providerError("Navigateur privé LoloNavLog inutilisable : " + String(error?.message || error).slice(0, 300));
        throw providerError("SOFIA indisponible ou structure modifiée : " + String(error?.message || error).slice(0, 300));
    } finally { await browser?.close().catch(() => {}); }
}

async function fetchSofiaRouteNotams(request, { browserEngine = chromium, now = new Date() } = {}) {
    const normalized = validateRequest({
        ...request,
        requestedDepartureUtc: request?.requestedDepartureUtc || nextFullUtcHour(now).toISOString()
    });
    try {
        const result = await withPibTransitionRetry(() => acquireSofiaRouteNotams(normalized, browserEngine));
        try {
            const cache = loadNotamCache();
            if (cache.diagnostics?.length) {
                for (const diagnostic of cache.diagnostics) console.warn("[SOFIA] " + diagnostic);
            }
            mergeNotams(cache, result);
            saveNotamCache(cache);
        } catch (cacheError) {
            console.warn("[SOFIA] cache NOTAM non enregistré", cacheError);
            result.warnings.push("NOTAM récupérés, mais cache local non enregistré.");
        }
        return result;
    } catch (error) {
        if (error?.status) throw error;
        if (error?.pibTransitionFailure) {
            console.warn("[SOFIA] PIB non obtenu après deux sessions", JSON.stringify({
                diagnostics: error.diagnostics || null
            }));
            throw providerError("SOFIA n'a pas retourné le PIB dans le délai prévu.");
        }
        if (/Executable doesn't exist|browserType.launch/i.test(String(error?.message)))
            throw providerError("Navigateur privé LoloNavLog inutilisable : " + String(error?.message || error).slice(0, 300));
        throw providerError("SOFIA indisponible ou structure modifiée : " + String(error?.message || error).slice(0, 300));
    }
}

module.exports = {
    validateRequest, parsePibSnapshot, fetchSofiaRouteNotams, extractPibSnapshot,
    getPrivateChromeExecutablePath, ensurePrivateChromeExecutable, launchPrivateChrome,
    waitForPibResult, withPibTransitionRetry
};
