"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");

const PORTAL = "https://portail-api.meteofrance.fr/";
const PORTAL_HOST = new URL(PORTAL).hostname;
const PORTAL_ORIGIN = new URL(PORTAL).origin;
const PORTAL_HOME_URL = new URL("/web/en/", PORTAL).href;
const OAUTH_TOKEN_PATH = "/oauth2/token";
const AROME_CONFIG_URL = "https://portail-api.meteofrance.fr/web/en/api/test/68b02250-382e-46b7-916d-87743b1c08cc/16e2ec13-49bf-4427-8862-d95a40ab8ac3";
const AROME_APPLICATION_UUID = "16e2ec13-49bf-4427-8862-d95a40ab8ac3";
const AROME_APPLICATION_NAME = "DefaultApplication";
const API_KEY_GENERATION_PATH = `/api/am/devportal/v3/applications/${AROME_APPLICATION_UUID}/api-keys/PRODUCTION/generate`;
const APP_TOKEN_PATH = "/api/am/devportal/extension/applications/16e2ec13-49bf-4427-8862-d95a40ab8ac3/generate-token";
const API_KEY_VALIDITY_SECONDS = 94608000;
const API_KEY_VALIDITY_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const API_KEY_RELATIVE_PATH = path.join("runtime", "meteo-france", "api-key.json");
const CHROME_RELATIVE_PATH = path.join("runtime", "chromium", "chrome-win64", "chrome.exe");
const SAFETY_MARGIN_MS = 5 * 60 * 1000;
const PORTAL_AUTH_TIMEOUT_MS = 30000;
const PORTAL_HOME_SETTLE_MS = 400;
const PORTAL_HOME_STATE_TIMEOUT_MS = 1500;
const STATE_POLL_MS = 100;
const SETTLE_MS = Object.freeze({ loginNavigation: 400, loginForm: 300, oauth: 650, authenticatedPortal: 500, configuration: 400, apiKeyField: 250 });
const INVALID_CREDENTIALS_RE = /invalid (?:username|password|credentials)|incorrect (?:username|password|credentials)|(?:username|password|credentials).{0,30}(?:invalid|incorrect)|identifiants? (?:incorrects?|invalides?)|mot de passe (?:incorrect|invalide)/i;
const authError = (code, message, status = 503) => Object.assign(new Error(message), { code, status });
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function waitForState(check, { timeout = PORTAL_AUTH_TIMEOUT_MS, code, message } = {}) {
    const deadline = Date.now() + timeout;
    while (true) {
        const value = await check();
        if (value) return value;
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw authError(code, message);
        await pause(Math.min(STATE_POLL_MS, remaining));
    }
}

function credentialsFrom({ root, env = process.env } = {}) {
    const username = String(env.METEOFRANCE_USERNAME || "").trim();
    const password = String(env.METEOFRANCE_PASSWORD || "");
    if (username && password) return { username, password };
    const file = path.join(root, "runtime", "meteo-france", "credentials.json");
    return fs.readFile(file, "utf8").then(text => {
        let value;
        try { value = JSON.parse(text); } catch { throw authError("CREDENTIALS_INVALID", "Le fichier local d’authentification Météo-France est illisible."); }
        if (typeof value?.username !== "string" || !value.username.trim() || typeof value?.password !== "string" || !value.password)
            throw authError("CREDENTIALS_INVALID", "Le fichier local d’authentification Météo-France est incomplet.");
        return { username: value.username.trim(), password: value.password };
    }).catch(error => {
        if (error.code === "CREDENTIALS_INVALID") throw error;
        if (error.code === "ENOENT") throw authError("MANUAL_AUTH_REQUIRED", "Une authentification manuelle Météo-France est nécessaire : configurez runtime/meteo-france/credentials.json.");
        throw authError("CREDENTIALS_INVALID", "Impossible de lire la configuration locale Météo-France.");
    });
}

function privateChrome(root) {
    const override = String(process.env.LOLONAVLOG_CHROME_PATH || "").trim();
    return override ? (path.isAbsolute(override) ? override : path.resolve(root, override)) : path.join(root, CHROME_RELATIVE_PATH);
}

function visible(locator) { return locator.isVisible().catch(() => false); }

async function firstVisible(page, selectors) {
    for (const selector of selectors) {
        const locator = page.locator(selector).first();
        if (await visible(locator)) return locator;
    }
    return null;
}

async function pageLooksLikeMfa(page) {
    try {
        const url = page.url();
        const text = await page.locator("body").innerText({ timeout: 1500 });
        return /otp|mfa|one.?time|two[- ]factor/i.test(url) || /\b(?:otp|mfa)\b|one.?time|authenticator app|verification code|code de v[ée]rification|two[- ]factor/i.test(text) ||
            !!(await firstVisible(page, ['input[autocomplete="one-time-code"]', 'input[name*="otp" i]', 'input[name*="code" i]']));
    } catch { return false; }
}

const ACCOUNT_CONTROL_SELECTORS = [
    'button[aria-label*="account" i]', '[role="button"][aria-label*="account" i]', 'a[aria-label*="account" i]',
    'button[aria-label*="user" i]', '[role="button"][aria-label*="user" i]', 'a[aria-label*="user" i]',
    'button[aria-label*="profile" i]', '[role="button"][aria-label*="profile" i]', 'a[aria-label*="profile" i]',
    'button[aria-label*="compte" i]', '[role="button"][aria-label*="compte" i]', 'a[aria-label*="compte" i]',
    'button[title*="account" i]', 'button[title*="user" i]', 'a[href*="/login" i]', 'a[href*="/account" i]'
];
const LOGOUT_CONTROL_SELECTORS = [
    'a[href*="logout" i]', 'button[aria-label*="logout" i]', 'button[title*="logout" i]',
    'a[aria-label*="sign out" i]', 'button[aria-label*="sign out" i]',
    'a[aria-label*="déconnexion" i]', 'button[aria-label*="déconnexion" i]',
    'a:has-text("Log out")', 'button:has-text("Log out")', 'a:has-text("Sign out")', 'button:has-text("Sign out")',
    'a:has-text("Se déconnecter")', 'button:has-text("Se déconnecter")'
];
const LOGIN_USERNAME_SELECTORS = [
    'input[autocomplete="username"]', 'input[name*="username" i]', 'input[name*="user" i]',
    'input[name*="email" i]', 'input[id*="username" i]', 'input[id*="user" i]', 'input[type="email"]', 'input[type="text"]'
];
const LOGIN_PASSWORD_SELECTORS = ['input[type="password"]'];
const LOGIN_SUBMIT_SELECTORS = ['button[type="submit"]', 'input[type="submit"]'];

function portalLocation(value) {
    try { return new URL(value); } catch { return null; }
}
function isPublicPortalHomePath(url) { return url?.hostname === PORTAL_HOST && /^\/web\/(?:en|fr)\/?$/i.test(url.pathname); }
function isOAuthAuthorizeUrl(url) { return !!url && url.pathname.toLowerCase().includes('/oauth2/authorize'); }
function isLoginEndpointUrl(url) { return !!url && url.pathname.toLowerCase().includes('/authenticationendpoint/login.do'); }
function isBasicAuthenticatorLoginUrl(url) {
    return isLoginEndpointUrl(url) &&
        /BasicAuthenticator:LOCAL/i.test(url.searchParams.get('authenticators') || '');
}
async function portalAccountControl(page) {
    for (const role of ["button", "link"]) {
        for (const name of [/^account of current user$/i, /account|user|profile|compte/i]) {
            try {
                const control = page.getByRole?.(role, { name }).first();
                if (control && await visible(control)) return control;
            } catch {}
        }
    }
    try { return await firstVisible(page, ACCOUNT_CONTROL_SELECTORS); } catch { return null; }
}
async function hasAuthenticatedPortalIndicator(page) {
    try { return !!(await firstVisible(page, LOGOUT_CONTROL_SELECTORS)); } catch { return false; }
}
async function hasAuthenticatedIdentity(page, bodyTimeout = 1000) {
    if (await hasAuthenticatedPortalIndicator(page)) return true;
    let bodyText = "";
    try { bodyText = await page.locator("body").innerText({ timeout: bodyTimeout }); } catch {}
    if (/(?:hello|welcome|bonjour)\s+(?!(?:to|sur|au|à|there|user|visitor|guest)\b)[\p{L}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}][\p{L}\p{M}'’.-]*)?/iu.test(bodyText)) return true;
    const account = await portalAccountControl(page);
    if (!account) return false;
    const candidates = [];
    try { candidates.push(await account.innerText({ timeout: 500 })); } catch {}
    for (const name of ["aria-label", "title"]) try { candidates.push(await account.getAttribute(name)); } catch {}
    const generic = /^(?:account(?: of current user)?|current user|user|profile|compte(?: utilisateur)?|mon compte|sign in|log in|login|connexion|se connecter)$/i;
    return candidates.some(value => {
        let identity = String(value || "").replace(/\b(?:null|undefined)\b/gi, "").trim();
        identity = identity.replace(/^(?:account|profile|compte)(?:\s+(?:of|de|utilisateur))?[:\s-]*/i, "").trim();
        return !!identity && !generic.test(identity) && /^[\p{L}][\p{L}\p{M}'’.-]+(?:\s+[\p{L}][\p{L}\p{M}'’.-]+)*$/u.test(identity);
    });
}
async function classifyPortalHomeState(page, session) {
    const url = portalLocation(page.url());
    if (!isPublicPortalHomePath(url)) return "unknown";
    if (typeof session?.hasAuthenticatedPortalEvidence === "function" && session.hasAuthenticatedPortalEvidence())
        return "authenticated";
    if (await hasAuthenticatedIdentity(page, 300)) return "authenticated";
    if (await portalAccountControl(page)) return "logged_out";
    return "unknown";
}
async function isLoggedOutPortalHomepage(page) {
    return await classifyPortalHomeState(page) === "logged_out";
}

async function waitForPortalTransition(page, account, timeout = PORTAL_AUTH_TIMEOUT_MS, onStatus = () => {}) {
    try {
        const transition = page.waitForURL(url => isOAuthAuthorizeUrl(url) || isBasicAuthenticatorLoginUrl(url), { timeout })
            .then(() => null, error => error);
        await account.click();
        onStatus({ stage: "login_flow_opening" });
        const navigationError = await transition;
        if (navigationError) throw navigationError;
        if (isOAuthAuthorizeUrl(portalLocation(page.url())))
            await page.waitForURL(url => isBasicAuthenticatorLoginUrl(url), { timeout });
    } catch {
        throw authError("LOGIN_PAGE_TIMEOUT", "Le portail Météo-France n’a pas ouvert le formulaire de connexion dans le délai prévu.");
    }
    await pause(SETTLE_MS.loginNavigation);
}

async function findLoginForm(page, requireBasicAuthenticator) {
    const url = portalLocation(page.url());
    if (!isLoginEndpointUrl(url) || (requireBasicAuthenticator && !isBasicAuthenticatorLoginUrl(url))) return null;
    const forms = page.locator('form');
    let count = 0;
    try { count = await forms.count(); } catch { return null; }
    for (let index = 0; index < count; index++) {
        const form = forms.nth(index);
        if (!(await visible(form))) continue;
        const username = await firstVisible(form, LOGIN_USERNAME_SELECTORS);
        const password = await firstVisible(form, LOGIN_PASSWORD_SELECTORS);
        const submit = await firstVisible(form, LOGIN_SUBMIT_SELECTORS);
        if (username && password && submit) return { form, username, password, submit };
    }
    return null;
}
async function findBasicLoginForm(page) { return findLoginForm(page, true); }
async function findManualLoginForm(page) { return findLoginForm(page, false); }

async function waitForManualPortalTransition(page, account, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    const reachedLogin = url => isOAuthAuthorizeUrl(url) || isLoginEndpointUrl(url);
    try {
        const transition = page.waitForURL(reachedLogin, { timeout }).then(() => null, error => error);
        await account.click();
        const navigationError = await transition;
        if (navigationError) throw navigationError;
        if (isOAuthAuthorizeUrl(portalLocation(page.url())))
            await page.waitForURL(url => isLoginEndpointUrl(url), { timeout });
    } catch {
        throw authError("LOGIN_PAGE_TIMEOUT", "Le portail MÃ©tÃ©o-France nâ€™a pas ouvert le formulaire de connexion dans le dÃ©lai prÃ©vu.");
    }
    await pause(SETTLE_MS.loginNavigation);
}

function responseRequest(response) {
    try { return response?.request?.(); } catch { return null; }
}

function responseUrl(response) {
    try { return portalLocation(response?.url?.()); } catch { return null; }
}

function responseMethod(response) {
    try { return String(responseRequest(response)?.method?.() || "").toUpperCase(); } catch { return ""; }
}

function isOAuthTokenResponse(response) {
    const url = responseUrl(response);
    return url?.origin === PORTAL_ORIGIN && url.pathname.toLowerCase() === OAUTH_TOKEN_PATH && responseMethod(response) === "POST";
}

function removePageListener(page, event, listener) {
    if (typeof page.off === "function") page.off(event, listener);
    else if (typeof page.removeListener === "function") page.removeListener(event, listener);
}

function waitForPageResponse(page, predicate, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    let done = false, timer;
    let resolvePromise;
    const promise = new Promise(resolve => { resolvePromise = resolve; });
    const finish = response => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        removePageListener(page, "response", onResponse);
        resolvePromise(response || null);
    };
    const onResponse = response => {
        try { if (predicate(response)) finish(response); } catch {}
    };
    page.on("response", onResponse);
    timer = setTimeout(() => finish(null), timeout);
    return { promise, cancel: () => finish(null) };
}

function waitForOAuthExchangeOrCredentialFailure(page, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    let done = false, timer;
    const scheduledChecks = new Set();
    let resolvePromise;
    const promise = new Promise(resolve => { resolvePromise = resolve; });
    const cleanup = () => {
        clearTimeout(timer);
        for (const check of scheduledChecks) clearTimeout(check);
        scheduledChecks.clear();
        removePageListener(page, "response", onResponse);
        removePageListener(page, "framenavigated", onFrameNavigated);
        removePageListener(page, "domcontentloaded", onDomContentLoaded);
    };
    const finish = result => {
        if (done) return;
        done = true;
        cleanup();
        resolvePromise(result);
    };
    const checkFailure = async () => {
        if (done) return;
        if (await pageLooksLikeMfa(page)) return finish({ type: "mfa" });
        let message = "";
        try { message = await page.locator("body").innerText({ timeout: 1500 }); } catch {}
        if (INVALID_CREDENTIALS_RE.test(message)) return finish({ type: "invalid_credentials" });
        if (isBasicAuthenticatorLoginUrl(portalLocation(page.url())) && await findBasicLoginForm(page))
            finish({ type: "login_failed" });
    };
    const scheduleFailureCheck = delay => {
        const check = setTimeout(() => {
            scheduledChecks.delete(check);
            void checkFailure();
        }, delay);
        scheduledChecks.add(check);
    };
    const onResponse = response => {
        if (isOAuthTokenResponse(response)) return finish({ type: "oauth", response });
        const url = responseUrl(response);
        scheduleFailureCheck(url?.origin === PORTAL_ORIGIN && url.pathname.toLowerCase() === "/commonauth" ? 100 : 50);
    };
    const onFrameNavigated = () => scheduleFailureCheck(0);
    const onDomContentLoaded = () => scheduleFailureCheck(0);
    page.on("response", onResponse);
    page.on("framenavigated", onFrameNavigated);
    page.on("domcontentloaded", onDomContentLoaded);
    timer = setTimeout(() => finish({ type: "timeout" }), timeout);
    return { promise, cancel: () => finish({ type: "cancelled" }) };
}

function hasBearerAuthorization(request) {
    try {
        const headers = request?.headers?.() || {};
        const value = Object.entries(headers).find(([name]) => name.toLowerCase() === "authorization")?.[1] || "";
        return /^Bearer\s+\S+$/i.test(value);
    } catch { return false; }
}

function createPortalAuthMonitor(page) {
    let sequence = 0, oauthSuccessSequence = 0, authenticatedApiSuccessSequence = 0, freshAuthenticatedApiSuccessSequence = 0;
    let authenticatedApiRequests = new WeakMap(), pendingAuthenticatedApiRequests = 0;
    const waiters = new Set();
    const freshAuthenticatedApiReady = () => oauthSuccessSequence > 0 && freshAuthenticatedApiSuccessSequence > oauthSuccessSequence;
    const existingAuthenticatedApiReady = () => authenticatedApiSuccessSequence > 0;
    const wakeWaiters = () => {
        for (const waiter of [...waiters]) if (waiter.ready()) waiter.finish(true);
    };
    page.on("request", request => {
        try {
            const url = portalLocation(request.url());
            if (url?.origin === PORTAL_ORIGIN && url.pathname.startsWith("/api/") && hasBearerAuthorization(request)) {
                const requestSequence = ++sequence;
                authenticatedApiRequests.set(request, requestSequence);
                pendingAuthenticatedApiRequests++;
            }
        } catch {}
    });
    page.on("response", response => {
        try {
            const status = Number(response.status());
            const responseSequence = ++sequence;
            if (isOAuthTokenResponse(response) && status === 200) oauthSuccessSequence = responseSequence;
            const request = responseRequest(response);
            if (request && authenticatedApiRequests.has(request)) {
                const requestSequence = authenticatedApiRequests.get(request);
                authenticatedApiRequests.delete(request);
                pendingAuthenticatedApiRequests = Math.max(0, pendingAuthenticatedApiRequests - 1);
                if (status >= 200 && status < 300) authenticatedApiSuccessSequence = responseSequence;
                if (status >= 200 && status < 300 && requestSequence > oauthSuccessSequence)
                    freshAuthenticatedApiSuccessSequence = responseSequence;
            }
            wakeWaiters();
        } catch {}
    });
    async function waitForAuthenticatedPortalState({ timeout = PORTAL_AUTH_TIMEOUT_MS, requireFreshOAuth = true } = {}) {
        const apiReady = () => requireFreshOAuth ? freshAuthenticatedApiReady() : existingAuthenticatedApiReady();
        if (apiReady() || await hasAuthenticatedIdentity(page)) return true;
        return new Promise((resolve, reject) => {
            let settled = false, checkingIdentity = false;
            const finish = (error, value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                clearInterval(interval);
                waiters.delete(waiter);
                if (error) reject(error); else resolve(value);
            };
            const waiter = { ready: apiReady, finish: value => finish(null, value) };
            const timer = setTimeout(() => finish(new Error("Portal authentication state timed out.")), timeout);
            const interval = setInterval(async () => {
                if (settled || checkingIdentity) return;
                checkingIdentity = true;
                try {
                    if (apiReady() || await hasAuthenticatedIdentity(page)) finish(null, true);
                } finally { checkingIdentity = false; }
            }, STATE_POLL_MS);
            waiters.add(waiter);
        });
    }
    return {
        waitForAuthenticatedPortalState,
        hasAuthenticatedPortalEvidence: existingAuthenticatedApiReady,
        hasFreshAuthenticatedPortalEvidence: freshAuthenticatedApiReady,
        hasPendingAuthenticatedApiRequests: () => pendingAuthenticatedApiRequests > 0,
        reset: () => {
            sequence = 0;
            oauthSuccessSequence = 0;
            authenticatedApiSuccessSequence = 0;
            freshAuthenticatedApiSuccessSequence = 0;
            authenticatedApiRequests = new WeakMap();
            pendingAuthenticatedApiRequests = 0;
        }
    };
}

async function waitForPortalHomeState(page, session, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    const state = await waitForState(async () => {
        if (!isPublicPortalHomePath(portalLocation(page.url())) && await pageLooksLikeMfa(page)) return "mfa";
        const authenticatedApi = typeof session?.hasAuthenticatedPortalEvidence === "function" &&
            session.hasAuthenticatedPortalEvidence();
        if (authenticatedApi) return "authenticated";
        const url = portalLocation(page.url());
        if (await hasAuthenticatedIdentity(page, 300)) return "authenticated";
        if (isPublicPortalHomePath(url) && await portalAccountControl(page)) return "logged_out";
        return false;
    }, { timeout, code: "PORTAL_STATE_UNKNOWN", message: "L’état du portail Météo-France n’a pas pu être déterminé dans le délai prévu." });
    if (state === "mfa") throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
    return state;
}

async function preparePortalHome(page, session, timeout = PORTAL_AUTH_TIMEOUT_MS, onStatus = () => {}) {
    let url = portalLocation(page.url());
    const knownAromeConfig = new URL(AROME_CONFIG_URL);
    const knownAromePage = url?.origin === PORTAL_ORIGIN &&
        (url.pathname.toLowerCase() === knownAromeConfig.pathname.toLowerCase() ||
            url.pathname.toLowerCase() === "/web/en/api/arome");
    if (knownAromePage || (url?.origin === PORTAL_ORIGIN && url.pathname === "/")) {
        try { session?.resetAuthenticatedPortalEvidence?.(); } catch {}
        try { await page.goto(PORTAL_HOME_URL, { waitUntil: "domcontentloaded", timeout }); }
        catch { throw authError("PORTAL_AUTH_INCOMPLETE", "Le portail Météo-France n’a pas ouvert sa page d’accueil."); }
        url = portalLocation(page.url());
    }
    if (!isPublicPortalHomePath(url)) {
        if (await pageLooksLikeMfa(page)) throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
        if ((typeof session?.hasAuthenticatedPortalEvidence === "function" && session.hasAuthenticatedPortalEvidence()) ||
            await hasAuthenticatedIdentity(page)) return "authenticated";
        throw authError("PORTAL_STATE_UNKNOWN", "Le portail Météo-France n’est pas dans un état de session reconnu.");
    }
    onStatus({ stage: "portal_home_loaded" });
    // Give the localized portal shell a moment to hydrate, then classify it on a
    // short independent deadline. The OAuth timeout must not extend this wait.
    await pause(PORTAL_HOME_SETTLE_MS);
    return waitForPortalHomeState(page, session, Math.min(timeout, PORTAL_HOME_STATE_TIMEOUT_MS));
}

function isApplicationContextResponse(response) {
    const url = responseUrl(response);
    const location = (url ? url.pathname + url.search : "").toLowerCase();
    return url?.origin === PORTAL_ORIGIN && /^\/api\/am\/devportal\//i.test(url.pathname) &&
        /applications?/i.test(location) && location.includes(AROME_APPLICATION_UUID.toLowerCase());
}

function waitForApplicationContextResponse(page, timeout) {
    let done = false, timer, resolvePromise;
    const state = { seen: false, ready: false, unauthorized: false };
    const promise = new Promise(resolve => { resolvePromise = resolve; });
    const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        removePageListener(page, "response", onResponse);
        resolvePromise(state);
    };
    const onResponse = response => {
        if (!isApplicationContextResponse(response)) return;
        state.seen = true;
        const status = Number(response.status());
        if (status >= 200 && status < 300 && hasBearerAuthorization(responseRequest(response))) {
            state.ready = true;
            finish();
        } else if (status === 401 || status === 403) {
            state.unauthorized = true;
            finish();
        }
    };
    page.on("response", onResponse);
    timer = setTimeout(finish, timeout);
    return { promise, cancel: finish, get state() { return state; } };
}

async function visiblePageText(page) {
    try { return await page.locator("body").innerText({ timeout: 1000 }); } catch { return ""; }
}

async function findApiKeyRadio(page) {
    for (const locator of [
        page.locator('input[name="tokenType"][value="apikey"]').first(),
        page.getByRole?.("radio", { name: /^API Key$/i }),
        page.getByLabel?.(/^API Key$/i),
        page.getByText?.("API Key", { exact: true })
    ]) if (locator && await visible(locator)) return locator;
    return null;
}

async function aromeConfigurationControlsReady(page) {
    const expected = new URL(AROME_CONFIG_URL);
    const current = portalLocation(page.url());
    if (!current || current.origin !== expected.origin || current.pathname.toLowerCase() !== expected.pathname.toLowerCase()) return false;
    const text = await visiblePageText(page);
    if (!/CONFIGURE API AROME MODEL/i.test(text) || !/OAuth2/i.test(text) || !/API Key/i.test(text)) return false;
    const radio = await findApiKeyRadio(page);
    const button = await firstVisible(page, [
        'button[type="submit"]:has-text("Generate Token")',
        'button:has-text("Generate Token")',
        'input[type="submit"][value*="Generate Token" i]'
    ]);
    const semanticButton = await visible(page.getByRole?.("button", { name: /Generate Token/i }) || { isVisible: async () => false });
    return !!radio && (!!button || semanticButton);
}

async function waitForApplicationContext(page, responseWaiter, timeout, session) {
    let responseResolved = false;
    responseWaiter.promise.then(() => { responseResolved = true; });
    try {
        return await waitForState(async () => {
            const text = await visiblePageText(page);
            if (/\bDefaultApplication\b/i.test(text)) return "application-badge";
            if (responseWaiter.state.unauthorized)
                throw authError("PORTAL_AUTH_INCOMPLETE", "Le contexte d’application AROME n’a pas été chargé par une session authentifiée.");
            if (responseWaiter.state.ready) return "authenticated-application-api";
            if (responseResolved && responseWaiter.state.seen)
                throw authError("PORTAL_AUTH_INCOMPLETE", "Le contexte d’application AROME n’a pas été chargé par une session authentifiée.");
            return false;
        }, { timeout, code: "APPLICATION_CONTEXT_TIMEOUT", message: "Le portail n’a pas chargé le contexte authentifié DefaultApplication." });
    } catch (error) {
        if (error.code === "APPLICATION_CONTEXT_TIMEOUT" && (responseWaiter.state.seen ||
            !(typeof session?.hasAuthenticatedPortalEvidence === "function" && session.hasAuthenticatedPortalEvidence())))
            throw authError("PORTAL_AUTH_INCOMPLETE", "Le portail n’a pas confirmé le contexte d’application authentifié.");
        throw error;
    } finally {
        if (!responseResolved) responseWaiter.cancel();
    }
}

async function navigateToAromeConfiguration(page, session, onStatus = () => {}, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    const applicationResponse = waitForApplicationContextResponse(page, timeout * 3);
    onStatus({ stage: "opening_configuration" });
    try {
        await page.goto(AROME_CONFIG_URL, { waitUntil: "domcontentloaded", timeout });
    } catch {
        applicationResponse.cancel();
        if (await pageLooksLikeMfa(page)) throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
        const current = portalLocation(page.url());
        if (isOAuthAuthorizeUrl(current) || current?.pathname.toLowerCase().includes('/authenticationendpoint/login.do') || await isLoggedOutPortalHomepage(page))
            throw authError("PORTAL_AUTH_INCOMPLETE", "La session Météo-France n’est pas authentifiée pour ouvrir la configuration AROME.");
        throw authError("CONFIG_PAGE_TIMEOUT", "La configuration AROME du portail n’a pas fini de s’ouvrir dans le délai prévu.");
    }

    const current = portalLocation(page.url());
    if (await pageLooksLikeMfa(page)) { applicationResponse.cancel(); throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP)."); }
    if (isOAuthAuthorizeUrl(current) || current?.pathname.toLowerCase().includes('/authenticationendpoint/login.do') || await isLoggedOutPortalHomepage(page)) {
        applicationResponse.cancel();
        throw authError("PORTAL_AUTH_INCOMPLETE", "La session Météo-France n’est pas authentifiée pour ouvrir la configuration AROME.");
    }
    const expected = new URL(AROME_CONFIG_URL);
    if (!current || current.origin !== expected.origin || current.pathname.toLowerCase() !== expected.pathname.toLowerCase()) {
        applicationResponse.cancel();
        throw authError("CONFIG_PAGE_TIMEOUT", "Le portail n’a pas ouvert l’URL de configuration AROME attendue.");
    }
    onStatus({ stage: "waiting_configuration" });
    try {
        await waitForState(() => aromeConfigurationControlsReady(page), {
            timeout, code: "CONFIG_PAGE_TIMEOUT", message: "La page de configuration AROME n’a pas terminé son initialisation."
        });
    } catch (error) {
        applicationResponse.cancel();
        if (await pageLooksLikeMfa(page)) throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
        throw error;
    }
    onStatus({ stage: "configuration_controls_ready" });
    onStatus({ stage: "waiting_application_context" });
    await waitForApplicationContext(page, applicationResponse, timeout, session);
    onStatus({ stage: "application_context_ready" });
    await pause(SETTLE_MS.configuration);
    onStatus({ stage: "configuration_ready" });
}

function parseJwtKey(value) {
    if (typeof value !== "string") return null;
    const token = value.trim().replace(/^Bearer\s+/i, "");
    if (!token || token.length > 8192 || /\s/.test(token)) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    try {
        const header = JSON.parse(decodeJwtJsonSegment(parts[0]));
        const payload = JSON.parse(decodeJwtJsonSegment(parts[1]));
        if (!header || typeof header.alg !== "string" || /^none$/i.test(header.alg) || !payload || typeof payload !== "object" || Array.isArray(payload))
            return null;
        decodeJwtSegment(parts[2]);
        return { token, payload };
    } catch { return null; }
}

function decodeJwtJsonSegment(segment) {
    return new TextDecoder("utf-8", { fatal: true }).decode(decodeJwtSegment(segment));
}

function decodeJwtSegment(segment) {
    if (typeof segment !== "string" || !segment || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(segment))
        throw new Error("Malformed Base64 token section");
    const unpadded = segment.replace(/=+$/, "");
    const suppliedPadding = segment.length - unpadded.length;
    const remainder = unpadded.length % 4;
    if (remainder === 1 || (suppliedPadding && suppliedPadding !== (4 - remainder) % 4))
        throw new Error("Malformed Base64 token padding");
    const standard = unpadded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = standard + "=".repeat((4 - standard.length % 4) % 4);
    const bytes = Buffer.from(padded, "base64");
    if (bytes.toString("base64").replace(/=+$/, "") !== standard)
        throw new Error("Malformed Base64 token section");
    return bytes;
}

function epochMilliseconds(value) {
    if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value) < 1e12 ? value * 1000 : value;
    if (typeof value !== "string" || !value.trim()) return null;
    if (/^\d+(?:\.\d+)?$/.test(value.trim())) {
        const number = Number(value);
        return Number.isFinite(number) ? (Math.abs(number) < 1e12 ? number * 1000 : number) : null;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function apiKeyTypeIsCompatible(payload) {
    return !!payload && payload.token_type === "apiKey" && payload.keytype === "PRODUCTION" &&
        payload.application?.uuid === AROME_APPLICATION_UUID && Array.isArray(payload.subscribedAPIs) &&
        payload.subscribedAPIs.some(api => api === "PaquetAROME" ||
            (api && typeof api === "object" && !Array.isArray(api) && api.name === "PaquetAROME"));
}

function inspectApiKey(value, { expiresAt, issuedAt, now = Date.now() } = {}) {
    const parsed = parseJwtKey(value);
    if (!parsed || !apiKeyTypeIsCompatible(parsed.payload)) return null;
    if (typeof parsed.payload.exp !== "number" || !Number.isFinite(parsed.payload.exp)) return null;
    const hasClaimExpiry = !!parsed.payload && Object.hasOwn(parsed.payload, "exp");
    const hasClaimIssued = !!parsed.payload && Object.hasOwn(parsed.payload, "iat");
    const claimExpiry = parsed.payload && epochMilliseconds(parsed.payload.exp);
    const claimIssued = parsed.payload && epochMilliseconds(parsed.payload.iat);
    const storedExpiry = epochMilliseconds(expiresAt);
    const storedIssued = epochMilliseconds(issuedAt);
    if ((hasClaimExpiry && !claimExpiry) || (hasClaimIssued && !claimIssued) ||
        (expiresAt !== undefined && expiresAt !== null && !storedExpiry) ||
        (issuedAt !== undefined && issuedAt !== null && !storedIssued)) return null;
    if (claimExpiry && storedExpiry && Math.abs(claimExpiry - storedExpiry) > 60000) return null;
    const expiry = claimExpiry || storedExpiry;
    if (!expiry) return null;
    const issued = claimIssued || storedIssued;
    if (issued && Math.abs(expiry - issued - API_KEY_VALIDITY_SECONDS * 1000) > API_KEY_VALIDITY_TOLERANCE_MS) return null;
    return { token: parsed.token, payload: parsed.payload, issuedAt: issued, expiresAt: expiry, expired: expiry <= now };
}

function validateApiKey(value, now = Date.now()) {
    const parsed = parseJwtKey(value);
    if (!parsed || !apiKeyTypeIsCompatible(parsed.payload))
        throw authError("API_KEY_INVALID", "La clé API Météo-France est invalide.");
    if (typeof parsed.payload.exp !== "number" || !Number.isFinite(parsed.payload.exp))
        throw authError("API_KEY_INVALID", "La clé API Météo-France ne contient pas de date d’expiration valide.");
    const hasClaimExpiry = !!parsed.payload && Object.hasOwn(parsed.payload, "exp");
    const hasClaimIssued = !!parsed.payload && Object.hasOwn(parsed.payload, "iat");
    const claimExpiry = parsed.payload && epochMilliseconds(parsed.payload.exp);
    const issued = parsed.payload && epochMilliseconds(parsed.payload.iat);
    if ((hasClaimExpiry && !claimExpiry) || (hasClaimIssued && !issued))
        throw authError("API_KEY_INVALID", "La clé API Météo-France contient des dates invalides.");
    const expiresAt = claimExpiry || (issued || now) + API_KEY_VALIDITY_SECONDS * 1000;
    if (!Number.isFinite(expiresAt))
        throw authError("API_KEY_INVALID", "La clé API Météo-France ne contient pas de date d’expiration valide.");
    if (expiresAt <= now)
        throw authError("API_KEY_EXPIRED", "La clé API Météo-France est expirée.");
    if (claimExpiry) {
        const lifetime = claimExpiry - (issued || now);
        if (Math.abs(lifetime - API_KEY_VALIDITY_SECONDS * 1000) > API_KEY_VALIDITY_TOLERANCE_MS)
            throw authError("API_KEY_INVALID", "La durée de la clé API Météo-France est incohérente.");
    }
    return {
        apiKey: parsed.token,
        type: "apiKey",
        application: AROME_APPLICATION_NAME,
        applicationUuid: AROME_APPLICATION_UUID,
        validitySeconds: API_KEY_VALIDITY_SECONDS,
        issuedAt: new Date(issued || now).toISOString(),
        expiresAt: new Date(expiresAt).toISOString()
    };
}
const validateGeneratedApiKey = validateApiKey;

function publicApiKeyStatus(status, extras = {}) {
    return { present: status !== "missing", valid: status === "valid", status, expiresAt: null, remainingDays: null, ...extras };
}

async function readApiKeyStatus({ root, now = Date.now() } = {}) {
    const file = path.join(root, API_KEY_RELATIVE_PATH);
    let record;
    try { record = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) {
        if (error.code === "ENOENT") return publicApiKeyStatus("missing");
        return publicApiKeyStatus("invalid");
    }
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        typeof record.apiKey !== "string" || record.type !== "apiKey" ||
        record.application !== AROME_APPLICATION_NAME || record.applicationUuid !== AROME_APPLICATION_UUID ||
        record.validitySeconds !== API_KEY_VALIDITY_SECONDS) return publicApiKeyStatus("invalid");
    const inspected = inspectApiKey(record.apiKey, { expiresAt: record.expiresAt, issuedAt: record.issuedAt, now });
    if (!inspected) return publicApiKeyStatus("invalid");
    const expiresAt = new Date(inspected.expiresAt).toISOString();
    if (inspected.expired) return publicApiKeyStatus("expired", { expiresAt, remainingDays: 0 });
    return publicApiKeyStatus("valid", { expiresAt, remainingDays: Math.ceil((inspected.expiresAt - now) / 86400000) });
}

async function writeApiKeyAtomic({ root, record, now = Date.now() } = {}) {
    const inspected = record && inspectApiKey(record.apiKey, { expiresAt: record.expiresAt, issuedAt: record.issuedAt, now });
    if (!record || record.type !== "apiKey" || record.application !== AROME_APPLICATION_NAME ||
        record.applicationUuid !== AROME_APPLICATION_UUID || record.validitySeconds !== API_KEY_VALIDITY_SECONDS ||
        !inspected || inspected.expired) {
        // Keep validation errors free of key material; a previously saved key is untouched.
        throw authError("API_KEY_INVALID", "The Météo-France API key failed storage validation.");
    }
    const directory = path.join(root, path.dirname(API_KEY_RELATIVE_PATH));
    const target = path.join(root, API_KEY_RELATIVE_PATH);
    await fs.mkdir(directory, { recursive: true });
    const temporary = path.join(directory, `.api-key-${randomUUID()}.tmp`);
    let handle;
    try {
        handle = await fs.open(temporary, "wx", 0o600);
        await handle.writeFile(`${JSON.stringify(record, null, 2)}\n`, "utf8");
        await handle.sync();
        await handle.close();
        handle = null;
        const readback = JSON.parse(await fs.readFile(temporary, "utf8"));
        if (readback.apiKey !== record.apiKey || readback.type !== "apiKey" || readback.application !== AROME_APPLICATION_NAME ||
            readback.applicationUuid !== AROME_APPLICATION_UUID || readback.validitySeconds !== API_KEY_VALIDITY_SECONDS ||
            !inspectApiKey(readback.apiKey, { expiresAt: readback.expiresAt, issuedAt: readback.issuedAt, now }))
            throw authError("API_KEY_STORAGE_FAILED", "The Météo-France API key failed the storage read-back check.");
        await fs.rename(temporary, target);
    } catch (error) {
        if (error.code === "API_KEY_INVALID" || error.code === "API_KEY_STORAGE_FAILED") throw error;
        throw authError("API_KEY_STORAGE_FAILED", "Unable to store the Météo-France API key.");
    } finally {
        if (handle) await handle.close().catch(() => {});
        await fs.rm(temporary, { force: true }).catch(() => {});
    }
}

async function extractGeneratedApiKey(response) {
    let body;
    try { body = await response.json(); }
    catch { throw authError("API_KEY_RESPONSE_INVALID", "Le portail n’a pas retourné une réponse JSON valide pour la clé API."); }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.apikey !== "string" || !body.apikey.trim())
        throw authError("API_KEY_RESPONSE_INVALID", "La réponse du portail ne contient pas de clé API exploitable.");
    return body.apikey.trim();
}

async function findValidityInput(page) {
    const firstVisibleLocator = async candidates => {
        for (const locator of candidates) if (locator && await visible(locator)) return locator;
        return null;
    };
    return firstVisibleLocator([
        page.locator('input[name="validityPeriod"][type="number"]').first(),
        page.locator('input[name="validityPeriod"]').first(),
        page.getByLabel?.(/Duration/i),
        page.getByPlaceholder?.(/Desired validity duration/i)
    ]);
}

async function generateApiKeyFromPage(page, onStatus = () => {}, timeout = PORTAL_AUTH_TIMEOUT_MS) {
    const firstVisibleLocator = async candidates => {
        for (const locator of candidates) if (locator && await visible(locator)) return locator;
        return null;
    };
    await waitForState(() => aromeConfigurationControlsReady(page), {
        timeout, code: "CONFIG_PAGE_TIMEOUT", message: "La configuration AROME n’est pas prête pour la génération de clé."
    });
    const radio = await firstVisibleLocator([
        page.locator('input[name="tokenType"][value="apikey"]').first(),
        page.getByRole?.("radio", { name: /^API Key$/i }),
        page.getByLabel?.(/^API Key$/i)
    ]);
    if (!radio) throw authError("CONFIG_PAGE_TIMEOUT", "Le choix API Key est absent de la configuration AROME.");
    onStatus({ stage: "selecting_api_key" });
    try {
        if (typeof radio.check === "function") await radio.check();
        else await radio.click();
        const radioState = [radio, page.getByRole?.("radio", { name: /^API Key$/i }),
            page.locator('input[name="tokenType"][value="apikey"]').first()]
            .find(locator => typeof locator?.isChecked === "function");
        if (radioState && !(await radioState.isChecked()))
            throw new Error("API Key selection was not applied");
    } catch { throw authError("CONFIG_PAGE_TIMEOUT", "Le portail n’a pas sélectionné le type API Key."); }

    onStatus({ stage: "waiting_api_key_field" });
    let validity;
    try {
        validity = await waitForState(() => findValidityInput(page), {
            timeout, code: "API_KEY_FIELD_TIMEOUT", message: "Le champ de validité API Key n’est pas apparu."
        });
    } catch (error) { throw error; }
    onStatus({ stage: "api_key_field_ready" });
    await pause(SETTLE_MS.apiKeyField);
    onStatus({ stage: "setting_validity" });
    try {
        const inputType = await validity.getAttribute?.("type");
        if (inputType && inputType.toLowerCase() !== "number") throw new Error("Unexpected validity input type");
        await validity.fill(String(API_KEY_VALIDITY_SECONDS));
        if (String(await validity.inputValue()).trim() !== String(API_KEY_VALIDITY_SECONDS)) throw new Error("Unexpected validity value");
    } catch { throw authError("API_KEY_FIELD_TIMEOUT", "Le champ de validité API Key n’a pas conservé la valeur demandée."); }

    const button = await firstVisibleLocator([
        page.getByRole?.("button", { name: /Generate Token/i }),
        page.locator('button[type="submit"]:has-text("Generate Token")').first(),
        page.locator('input[type="submit"][value*="Generate Token" i]').first()
    ]);
    if (!button) throw authError("CONFIG_PAGE_TIMEOUT", "Le bouton Generate Token est absent de la configuration AROME.");
    const generationResponse = waitForPageResponse(page, response => {
        const url = responseUrl(response);
        return url?.origin === PORTAL_ORIGIN && url.pathname.toLowerCase() === API_KEY_GENERATION_PATH.toLowerCase() && responseMethod(response) === "POST";
    }, timeout);
    onStatus({ stage: "generating" });
    await button.click().catch(() => {});
    const response = await generationResponse.promise;
    if (!response) throw authError("API_KEY_GENERATION_TIMEOUT", "Le portail n’a pas confirmé la génération de la clé API dans le délai prévu.");
    const responseStatus = Number(response.status());
    onStatus({ stage: "api_key_response_received", status: responseStatus });
    if (responseStatus === 401 || responseStatus === 403)
        throw authError("PORTAL_AUTH_INCOMPLETE", "Le portail n’a pas confirmé la session Météo-France lors de la génération de la clé API.", responseStatus);
    if (responseStatus < 200 || responseStatus >= 300)
        throw authError("API_KEY_RESPONSE_INVALID", "Le portail a refusé la génération de la clé API.", responseStatus);
    const key = await extractGeneratedApiKey(response);
    onStatus({ stage: "api_key_captured" });
    return key;
}

async function loginWithCredentials(session, credentials, onStatus = () => {}, authTimeout = PORTAL_AUTH_TIMEOUT_MS, confirmedPortalState = null) {
    const page = session?.page;
    if (!page) throw authError("PORTAL_AUTH_INCOMPLETE", "La page du portail Météo-France n’est pas disponible pour confirmer la connexion.");
    const portalState = confirmedPortalState || await preparePortalHome(page, session, authTimeout, onStatus);
    if (portalState !== "logged_out")
        throw authError("SESSION_EXPIRED", "Le portail conserve une session authentifiée, mais a refusé le jeton AROME.");

    const account = await portalAccountControl(page);
    if (!account) throw authError("PORTAL_AUTH_INCOMPLETE", "Le contrôle de compte du portail Météo-France n’est pas disponible.");
    await waitForPortalTransition(page, account, authTimeout, onStatus);
    onStatus({ stage: "waiting_login_form" });
    let loginForm;
    try {
        loginForm = await waitForState(() => findBasicLoginForm(page), {
            timeout: authTimeout, code: "LOGIN_PAGE_TIMEOUT", message: "Le formulaire BasicAuthenticator n’est pas prêt."
        });
    } catch (error) {
        if (await pageLooksLikeMfa(page)) throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
        throw error;
    }
    onStatus({ stage: "login_form_detected" });
    await pause(SETTLE_MS.loginForm);
    await loginForm.username.fill(credentials.username);
    await loginForm.password.fill(credentials.password);
    onStatus({ stage: "credentials_ready" });
    const completion = waitForOAuthExchangeOrCredentialFailure(page, authTimeout);
    onStatus({ stage: "submitting_credentials" });
    await loginForm.submit.click().catch(() => {});
    onStatus({ stage: "waiting_for_oauth" });
    const outcome = await completion.promise;

    if (outcome.type === "mfa" || await pageLooksLikeMfa(page))
        throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
    let message = "";
    try { message = await page.locator("body").innerText({ timeout: 1500 }); } catch {}
    if (outcome.type === "invalid_credentials" || INVALID_CREDENTIALS_RE.test(message))
        throw authError("INVALID_CREDENTIALS", "Les identifiants Météo-France n’ont pas été acceptés.");
    if (outcome.type === "login_failed")
        throw authError("LOGIN_FAILED", "La connexion Météo-France a échoué. Vérifiez les identifiants locaux.");
    if (outcome.type === "timeout")
        throw authError("OAUTH_TIMEOUT", "L’échange OAuth Météo-France n’a pas été confirmé dans le délai prévu.");
    if (outcome.type !== "oauth")
        throw authError("OAUTH_TIMEOUT", "L’échange OAuth Météo-France n’a pas été confirmé dans le délai prévu.");
    const oauthStatus = Number(outcome.response.status());
    if (oauthStatus !== 200) {
        onStatus({ stage: "oauth_exchange_rejected", status: oauthStatus });
        throw authError("PORTAL_AUTH_INCOMPLETE", "L’échange OAuth Météo-France n’a pas abouti avec succès.", oauthStatus);
    }

    onStatus({ stage: "oauth_exchange_confirmed", status: 200 });
    await pause(SETTLE_MS.oauth);
    onStatus({ stage: "portal_initializing" });
    try {
        if (typeof session.waitForAuthenticatedPortalState !== "function")
            throw new Error("Authenticated portal state monitor is unavailable.");
        const authenticated = await session.waitForAuthenticatedPortalState({ timeout: authTimeout, requireFreshOAuth: true });
        if (authenticated !== true) throw new Error("Authenticated portal state was not confirmed.");
    } catch {
        if (await pageLooksLikeMfa(page)) throw authError("MFA_REQUIRED", "Une authentification manuelle Météo-France est nécessaire (MFA/OTP).");
        throw authError("PORTAL_AUTH_INCOMPLETE", "La connexion OAuth a abouti, mais le portail n’a pas confirmé une session authentifiée.");
    }
    onStatus({ stage: "portal_authenticated" });
    await pause(SETTLE_MS.authenticatedPortal);
    await navigateToAromeConfiguration(page, session, onStatus, authTimeout);
}

function createBrowserSession({ root, browserEngine = chromium, env = process.env, forceVisible = false } = {}) {
    let contextPromise = null;
    return async function openSession() {
        if (!contextPromise) contextPromise = (async () => {
            const executablePath = privateChrome(root);
            try { await fs.access(executablePath); } catch { throw authError("CHROMIUM_MISSING", "Le Chromium privé LoloNavLog est introuvable dans runtime/chromium."); }
            const userDataDir = path.join(root, "runtime", "meteo-france", "chromium-profile");
            await fs.mkdir(userDataDir, { recursive: true });
            let context;
            const headless = !(forceVisible || env.METEOFRANCE_HEADFUL === "1");
            try { context = await browserEngine.launchPersistentContext(userDataDir, {
                executablePath, headless, args: ["--no-first-run"],
                env: { ...process.env, METEOFRANCE_USERNAME: "", METEOFRANCE_PASSWORD: "", METEOFRANCE_AROME_TOKEN: "" }
            }); } catch { throw authError("CHROMIUM_UNAVAILABLE", "Impossible d’ouvrir le profil Chromium Météo-France. Fermez toute autre instance qui l’utilise."); }
            context.on?.("close", () => { contextPromise = null; });
            let page = context.pages()[0] || await context.newPage();
            let portalBearer = null;
            const portalAuthMonitor = createPortalAuthMonitor(page);
            page.on("request", request => {
                try {
                    const url = new URL(request.url());
                    const authorization = request.headers().authorization || "";
                    if (url.origin === new URL(PORTAL).origin && /^Bearer\s+\S+$/i.test(authorization)) portalBearer = authorization;
                } catch {}
            });
            await page.goto(PORTAL, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {
                throw authError("PORTAL_UNAVAILABLE", "Le portail Météo-France est inaccessible.");
            });
            return {
                context, page, visible: !headless,
                waitForAuthenticatedPortalState: portalAuthMonitor.waitForAuthenticatedPortalState,
                hasAuthenticatedPortalEvidence: portalAuthMonitor.hasAuthenticatedPortalEvidence,
                hasFreshAuthenticatedPortalEvidence: portalAuthMonitor.hasFreshAuthenticatedPortalEvidence,
                hasPendingAuthenticatedApiRequests: portalAuthMonitor.hasPendingAuthenticatedApiRequests,
                resetAuthenticatedPortalEvidence: () => {
                    portalBearer = null;
                    portalAuthMonitor.reset();
                },
                getBearer: async () => {
                if (portalBearer) return portalBearer;
                // Prefer the bearer used by the portal's own API requests. Some
                // frontend versions keep that same token in browser storage too.
                try {
                    return await page.evaluate(() => {
                        const found = new Set();
                        const scan = value => {
                            if (typeof value === 'string') {
                                for (const match of value.matchAll(/(?:^|[^A-Za-z0-9_-])([A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})(?:$|[^A-Za-z0-9_-])/g)) found.add(match[1]);
                                try { scan(JSON.parse(value)); } catch {}
                            } else if (value && typeof value === 'object') for (const child of Object.values(value)) scan(child);
                        };
                        for (const store of [localStorage, sessionStorage]) for (let i = 0; i < store.length; i++) {
                            const key = store.key(i) || '';
                            if (/token|auth|access/i.test(key)) scan(store.getItem(key));
                        }
                        const token = [...found][0];
                        return token ? `Bearer ${token}` : null;
                    });
                } catch { return null; }
            } };
        })().catch(error => { contextPromise = null; throw error; });
        return contextPromise;
    };
}

async function generateInPage(session) {
    const bearer = await session.getBearer();
    const result = await session.page.evaluate(async ({ path, bearer }) => {
        try {
            const headers = { "Content-Type": "application/json", Accept: "application/json" };
            if (bearer) headers.Authorization = bearer;
            const response = await fetch(path, { method: "POST", credentials: "include", headers,
                body: JSON.stringify({ scopes: [], validityTime: 3600 }) });
            if (!response.ok) return { status: response.status };
            const data = await response.json();
            return { status: response.status, accessToken: data?.accessToken, validityTime: data?.validityTime };
        } catch { return { status: 0 }; }
    }, { path: APP_TOKEN_PATH, bearer });
    if ([401, 403].includes(result?.status)) throw authError("SESSION_EXPIRED", "La session du portail Météo-France a expiré.", result.status);
    if (!result || result.status < 200 || result.status >= 300) throw authError("TOKEN_GENERATION_FAILED", "Le portail Météo-France n’a pas pu générer le jeton AROME.");
    if (typeof result.accessToken !== "string" || !result.accessToken.trim()) throw authError("TOKEN_GENERATION_FAILED", "La réponse du portail ne contient pas de jeton AROME valide.");
    return { token: result.accessToken, validityTime: Number(result.validityTime) || 3600 };
}

function createMeteoFranceAuthenticator({ root, browserEngine = chromium, env = process.env, now = Date.now, logger = message => console.info(message), portalAuthTimeoutMs = PORTAL_AUTH_TIMEOUT_MS,
    sessionFactory, manualSessionFactory } = {}) {
    const defaultSessionFactory = createBrowserSession({ root, browserEngine, env });
    sessionFactory ||= defaultSessionFactory;
    manualSessionFactory ||= sessionFactory === defaultSessionFactory ?
        createBrowserSession({ root, browserEngine, env, forceVisible: true }) : sessionFactory;
    let cache = null, sessionPromise = null, browserQueue = Promise.resolve();
    async function session() { if (!sessionPromise) sessionPromise = sessionFactory().catch(error => { sessionPromise = null; throw error; }); return sessionPromise; }
    async function withBrowserLock(operation) {
        const current = browserQueue.then(operation, operation);
        browserQueue = current.catch(() => {});
        return current;
    }
    function beginOperation(onStatus = () => {}) {
        let loginAttempted = false;
        let recoveryUsed = false;
        async function generateOrReauthenticate(activeSession) {
            try { return await generateInPage(activeSession); }
            catch (error) {
                if (error.code !== "SESSION_EXPIRED") throw error;
                if (loginAttempted) throw authError("SESSION_EXPIRED", "La session Météo-France reste refusée après l’unique tentative de reconnexion.");
                loginAttempted = true;
                onStatus({ stage: "login" });
                const credentials = await credentialsFrom({ root, env });
                try { await loginWithCredentials(activeSession, credentials, onStatus, portalAuthTimeoutMs); }
                catch (loginError) {
                    if (loginError.code === "LOGIN_PAGE_TIMEOUT" || loginError.code === "CONFIG_PAGE_TIMEOUT")
                        throw authError("PORTAL_LAYOUT_CHANGED", "Le parcours de connexion ou la configuration AROME n’est pas disponible.");
                    if (loginError.code === "OAUTH_TIMEOUT" || loginError.code === "APPLICATION_CONTEXT_TIMEOUT")
                        throw authError("PORTAL_AUTH_INCOMPLETE", "La connexion Météo-France n’a pas été confirmée.");
                    throw loginError;
                }
                onStatus({ stage: "login_succeeded" });
                return generateInPage(activeSession);
            }
        }
        return {
            async getToken({ force = false } = {}) {
                if (!force && cache && cache.expiresAt - now() > SAFETY_MARGIN_MS) {
                    onStatus({ stage: "cached_token" });
                    return cache.token;
                }
                return withBrowserLock(async () => {
                    if (!force && cache && cache.expiresAt - now() > SAFETY_MARGIN_MS) {
                        onStatus({ stage: "cached_token" });
                        return cache.token;
                    }
                    onStatus({ stage: "connecting" });
                    const activeSession = await session();
                    onStatus({ stage: "checking_session" });
                    const generated = await generateOrReauthenticate(activeSession);
                    if (!loginAttempted) onStatus({ stage: "session_reused" });
                    const lifetime = Math.max(1, Math.min(Number(generated.validityTime) || 3600, 3600));
                    cache = { token: generated.token, expiresAt: now() + lifetime * 1000 };
                    onStatus({ stage: "token_ready", expiresAt: cache.expiresAt });
                    return cache.token;
                });
            },
            async recover() {
                if (recoveryUsed) throw authError("AUTHORIZATION_FAILED", "Météo-France refuse le jeton après une récupération de session.");
                recoveryUsed = true;
                cache = null;
                onStatus({ stage: "recovering" });
                return this.getToken({ force: true });
            },
            get loginAttempted() { return loginAttempted; }
        };
    }
    async function manualBrowserSession() {
        if (sessionPromise) {
            let active = null;
            try { active = await sessionPromise; } catch { sessionPromise = null; }
            let pageClosed = false;
            try { pageClosed = active?.page?.isClosed?.() === true; } catch { pageClosed = true; }
            if (active && active.visible !== false && !pageClosed) return active;
            if (active?.context?.close) {
                try { await active.context.close(); }
                catch { throw authError("CHROMIUM_UNAVAILABLE", "Le profil Chromium MÃ©tÃ©o-France ne peut pas Ãªtre basculÃ© vers sa fenÃªtre visible."); }
            }
            sessionPromise = null;
        }
        if (!sessionPromise) sessionPromise = manualSessionFactory().catch(error => { sessionPromise = null; throw error; });
        return sessionPromise;
    }
    async function openManualApiKeyPortal() {
        return withBrowserLock(async () => {
            const activeSession = await manualBrowserSession();
            const page = activeSession.page;
            let current = portalLocation(page.url());

            if (isLoginEndpointUrl(current)) {
                await waitForState(async () => !!(await findManualLoginForm(page)), {
                    timeout: portalAuthTimeoutMs, code: "LOGIN_FORM_TIMEOUT",
                    message: "Le formulaire de connexion MÃ©tÃ©o-France nâ€™est pas visible dans le dÃ©lai prÃ©vu."
                });
                return { destination: "login" };
            }
            if (isOAuthAuthorizeUrl(current)) {
                try { await page.waitForURL(url => isLoginEndpointUrl(url), { timeout: portalAuthTimeoutMs }); }
                catch { throw authError("LOGIN_PAGE_TIMEOUT", "Le portail MÃ©tÃ©o-France nâ€™a pas ouvert le formulaire de connexion dans le dÃ©lai prÃ©vu."); }
                await waitForState(async () => !!(await findManualLoginForm(page)), {
                    timeout: portalAuthTimeoutMs, code: "LOGIN_FORM_TIMEOUT",
                    message: "Le formulaire de connexion MÃ©tÃ©o-France nâ€™est pas visible dans le dÃ©lai prÃ©vu."
                });
                return { destination: "login" };
            }
            if (current?.origin === PORTAL_ORIGIN && current.pathname.toLowerCase() === new URL(AROME_CONFIG_URL).pathname.toLowerCase() &&
                await aromeConfigurationControlsReady(page))
                return { destination: "configuration" };

            if (!isPublicPortalHomePath(current)) {
                try { await page.goto(PORTAL_HOME_URL, { waitUntil: "domcontentloaded", timeout: portalAuthTimeoutMs }); }
                catch { throw authError("PORTAL_UNAVAILABLE", "Le portail MÃ©tÃ©o-France est inaccessible."); }
                current = portalLocation(page.url());
            }
            if (!isPublicPortalHomePath(current))
                throw authError("PORTAL_STATE_UNKNOWN", "Le portail MÃ©tÃ©o-France nâ€™a pas ouvert sa page dâ€™accueil publique.");

            await pause(PORTAL_HOME_SETTLE_MS);
            const portalState = await waitForState(() => classifyPortalHomeState(page).then(state => state === "unknown" ? false : state), {
                timeout: PORTAL_HOME_STATE_TIMEOUT_MS, code: "PORTAL_STATE_UNKNOWN",
                message: "Lâ€™Ã©tat du portail MÃ©tÃ©o-France nâ€™a pas pu Ãªtre dÃ©terminÃ© dans le dÃ©lai prÃ©vu."
            });
            if (portalState === "authenticated") {
                try { await page.goto(AROME_CONFIG_URL, { waitUntil: "domcontentloaded", timeout: portalAuthTimeoutMs }); }
                catch { throw authError("CONFIG_PAGE_TIMEOUT", "La page de configuration AROME ne sâ€™est pas ouverte."); }
                await waitForState(() => aromeConfigurationControlsReady(page), {
                    timeout: portalAuthTimeoutMs, code: "CONFIG_PAGE_TIMEOUT",
                    message: "La page de configuration AROME nâ€™est pas prÃªte Ã  Ãªtre utilisÃ©e."
                });
                return { destination: "configuration" };
            }

            const account = await portalAccountControl(page);
            if (!account) throw authError("PORTAL_STATE_UNKNOWN", "Le contrÃ´le de compte du portail MÃ©tÃ©o-France est introuvable.");
            await waitForManualPortalTransition(page, account, portalAuthTimeoutMs);
            await waitForState(async () => !!(await findManualLoginForm(page)), {
                timeout: portalAuthTimeoutMs, code: "LOGIN_FORM_TIMEOUT",
                message: "Le formulaire de connexion MÃ©tÃ©o-France nâ€™est pas visible dans le dÃ©lai prÃ©vu."
            });
            return { destination: "login" };
        });
    }
    async function renewApiKey(onStatus = () => {}) {
        return withBrowserLock(async () => {
            const diagnostics = {
                renewal_started: "Météo-France renewal started",
                portal_opening: "Opening portal home",
                portal_home_loaded: "Portal home loaded",
                portal_state_logged_out: "Portal state: logged out",
                portal_state_authenticated: "Portal state: authenticated",
                login: "Opening login flow",
                login_flow_opening: "Opening login flow",
                waiting_login_form: "Waiting for login.do fields",
                login_form_detected: "Login form detected",
                credentials_ready: "Username and password fields are ready",
                submitting_credentials: "Submitting credentials once",
                waiting_for_oauth: "Waiting for OAuth token exchange",
                oauth_exchange_confirmed: "OAuth token exchange completed: HTTP 200",
                oauth_exchange_rejected: "OAuth token exchange failed",
                portal_initializing: "Waiting for authenticated portal state",
                portal_authenticated: "Authenticated portal state confirmed",
                opening_configuration: "Opening AROME configuration page",
                waiting_configuration: "Waiting for AROME configuration controls",
                configuration_controls_ready: "AROME configuration controls ready",
                waiting_application_context: "Waiting for authenticated application context",
                application_context_ready: "DefaultApplication/configuration ready",
                configuration_ready: "AROME configuration ready",
                session_reused: "Authenticated portal session reused",
                portal_auth_verified: "Authenticated portal bearer confirmed",
                login_succeeded: "Météo-France login completed",
                selecting_api_key: "Selecting API Key",
                waiting_api_key_field: "Waiting for API Key validity field",
                api_key_field_ready: "API Key validity field ready",
                setting_validity: "Setting validity: 94608000 seconds",
                generating: "Generating 3-year API Key",
                api_key_captured: "Generated API Key captured",
                validating_api_key: "Validating generated API Key",
                api_key_validated: "API Key validated",
                saving: "Atomically storing API Key",
                saved: "API Key stored successfully"
            };
            const report = value => {
                onStatus(value);
                try {
                    const message = ["api_key_response_received", "oauth_exchange_rejected"].includes(value?.stage) ?
                        (value.stage === "api_key_response_received" ? "API Key generation response: HTTP " : "OAuth token exchange response: HTTP ") +
                            (Number.isInteger(value.status) ? value.status : "unknown") :
                        diagnostics[value?.stage] || ("Météo-France renewal stage: " + String(value?.stage || "unknown"));
                    if (typeof logger === "function") logger(message);
                } catch {}
            };
            report({ stage: "renewal_started" });
            report({ stage: "portal_opening" });
            const activeSession = await session();
            const portalState = await preparePortalHome(activeSession.page, activeSession, portalAuthTimeoutMs, report);
            report({ stage: portalState === "logged_out" ? "portal_state_logged_out" : "portal_state_authenticated" });
            if (portalState === "logged_out") {
                const credentials = await credentialsFrom({ root, env });
                await loginWithCredentials(activeSession, credentials, report, portalAuthTimeoutMs, portalState);
                report({ stage: "login_succeeded" });
            } else {
                await pause(SETTLE_MS.authenticatedPortal);
                await navigateToAromeConfiguration(activeSession.page, activeSession, report, portalAuthTimeoutMs);
                report({ stage: "session_reused" });
            }
            let portalBearer = null;
            try { portalBearer = await activeSession.getBearer?.(); } catch {}
            if (typeof portalBearer !== "string" || !/^Bearer\s+\S+$/i.test(portalBearer))
                throw authError("PORTAL_AUTH_INCOMPLETE", "Le portail n’a pas fourni de jeton de session authentifié pour générer la clé API.");
            report({ stage: "portal_auth_verified" });
            report({ stage: "validating_api_key" });
            const generated = await generateApiKeyFromPage(activeSession.page, report, portalAuthTimeoutMs);
            const record = validateGeneratedApiKey(generated, now());
            report({ stage: "api_key_validated" });
            report({ stage: "saving" });
            await writeApiKeyAtomic({ root, record, now: now() });
            const status = await readApiKeyStatus({ root, now: now() });
            report({ stage: "saved" });
            return status;
        });
    }
    return {
        beginOperation,
        getApiKeyStatus() { return readApiKeyStatus({ root, now: now() }); },
        openManualApiKeyPortal,
        async saveApiKey(value) {
            if (typeof value !== "string" || !value.trim())
                throw authError("API_KEY_EMPTY", "Collez une clé API Météo-France avant de l’enregistrer.", 400);
            const record = validateApiKey(value.trim(), now());
            await writeApiKeyAtomic({ root, record, now: now() });
            return readApiKeyStatus({ root, now: now() });
        },
        // Legacy helper retained for compatibility; no AROME UI or local HTTP route invokes it.
        renewApiKey,
        clearTokenCache() { cache = null; },
        // Closes the persistent Chromium context if this process opened one.
        async close() {
            const pending = sessionPromise;
            sessionPromise = null;
            if (!pending) return;
            try { const active = await pending; await active?.context?.close?.(); } catch {}
        }
    };
}

module.exports = { createMeteoFranceAuthenticator, createBrowserSession, credentialsFrom, isLoggedOutPortalHomepage, classifyPortalHomeState, SAFETY_MARGIN_MS, APP_TOKEN_PATH, AROME_CONFIG_URL, API_KEY_VALIDITY_SECONDS, AROME_APPLICATION_UUID, authError, parseJwtKey, inspectApiKey, validateApiKey, validateGeneratedApiKey, readApiKeyStatus, writeApiKeyAtomic };
