const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
    createMeteoFranceAuthenticator, API_KEY_VALIDITY_SECONDS, AROME_APPLICATION_UUID,
    AROME_CONFIG_URL, validateGeneratedApiKey, readApiKeyStatus, writeApiKeyAtomic
} = require('../js/server/meteo-france-auth.cjs');
const { createServer } = require('../server.js');
const { apiKeyValidityLabel, utcDateLabel } = require('../js/arome.mjs');

const NOW = Date.parse('2026-10-10T00:00:00Z');
const tempRoot = async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mfnz-api-key-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
};
const jwt = ({ iat = Math.floor(NOW / 1000), exp = iat + API_KEY_VALIDITY_SECONDS, token_type = 'apiKey' } = {}) =>
    `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({
        iat, exp, token_type, keytype: 'PRODUCTION', application: { name: 'DefaultApplication', uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: ['AROME', 'PaquetAROME']
    })).toString('base64url')}.mock-signature-for-tests`;
const MOCK_KEY = jwt();
const OTHER_MOCK_KEY = jwt({ iat: Math.floor(NOW / 1000) + 1 });
const record = (key = MOCK_KEY, now = NOW) => validateGeneratedApiKey(key, now);

test('local API-key status distinguishes missing, valid, expired, malformed, and corrupt files', async t => {
    const root = await tempRoot(t);
    assert.deepEqual(await readApiKeyStatus({ root, now: NOW }), {
        present: false, valid: false, status: 'missing', expiresAt: null, remainingDays: null
    });
    await writeApiKeyAtomic({ root, record: record(), now: NOW });
    const valid = await readApiKeyStatus({ root, now: NOW });
    assert.equal(valid.status, 'valid');
    assert.equal(valid.valid, true);
    assert.equal(valid.remainingDays, 1095);
    assert.equal(valid.expiresAt, new Date(NOW + API_KEY_VALIDITY_SECONDS * 1000).toISOString());
    assert.equal(Object.hasOwn(valid, 'apiKey'), false);

    const expiredIat = Math.floor(NOW / 1000) - API_KEY_VALIDITY_SECONDS - 100;
    const expiredExp = Math.floor(NOW / 1000) - 100;
    const expiredAt = new Date(expiredExp * 1000).toISOString();
    const expiredRecord = { ...record(), apiKey: jwt({ iat: expiredIat, exp: expiredExp }), issuedAt: new Date(expiredIat * 1000).toISOString(), expiresAt: expiredAt };
    await fs.writeFile(path.join(root, 'runtime', 'meteo-france', 'api-key.json'), JSON.stringify(expiredRecord));
    const expired = await readApiKeyStatus({ root, now: NOW });
    assert.equal(expired.status, 'expired');
    assert.equal(expired.remainingDays, 0);

    const file = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    await fs.writeFile(file, '{not-json');
    assert.equal((await readApiKeyStatus({ root, now: NOW })).status, 'invalid');
    await fs.writeFile(file, JSON.stringify({ ...record(), apiKey: 'not-a-token' }));
    assert.equal((await readApiKeyStatus({ root, now: NOW })).status, 'invalid');
    assert.throws(() => validateGeneratedApiKey(jwt({ token_type: 'access_token' }), NOW), { code: 'API_KEY_INVALID' });
});

test('fixed expiry date labels and API-key status text use UTC English month names', () => {
    const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    for (let month = 0; month < months.length; month++)
        assert.equal(utcDateLabel(new Date(Date.UTC(2028, month, 15, 23, 30))), `15 ${months[month]} 2028`);
    assert.equal(apiKeyValidityLabel({ status: 'missing' }), 'Clé API Météo-France : absente');
    assert.equal(apiKeyValidityLabel({ status: 'expired' }), 'Clé API Météo-France : expirée');
    assert.equal(apiKeyValidityLabel({ status: 'invalid' }), 'Clé API Météo-France : invalide');
    assert.equal(apiKeyValidityLabel({ status: 'valid', remainingDays: 568 }), 'Clé API Météo-France : 568 jours restants');
});

test('reading stored-key validity never opens Chromium or contacts the portal', async t => {
    const root = await tempRoot(t);
    let sessions = 0;
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => { sessions++; throw new Error('portal should not be opened'); } });
    assert.equal((await auth.getApiKeyStatus()).status, 'missing');
    await writeApiKeyAtomic({ root, record: record(), now: NOW });
    assert.equal((await auth.getApiKeyStatus()).status, 'valid');
    assert.equal(sessions, 0);
});

test('atomic replacement writes a fresh key and failed validation preserves the previous file', async t => {
    const root = await tempRoot(t);
    await writeApiKeyAtomic({ root, record: record(), now: NOW });
    const target = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    const oldText = await fs.readFile(target, 'utf8');
    await assert.rejects(writeApiKeyAtomic({ root, record: { ...record(), apiKey: 'bad' }, now: NOW }), { code: 'API_KEY_INVALID' });
    assert.equal(await fs.readFile(target, 'utf8'), oldText);
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const replaced = JSON.parse(await fs.readFile(target, 'utf8'));
    assert.equal(replaced.apiKey, OTHER_MOCK_KEY);
    assert.equal(replaced.applicationUuid, AROME_APPLICATION_UUID);
    assert.equal(replaced.validitySeconds, 94608000);
    assert.deepEqual((await fs.readdir(path.dirname(target))).filter(name => name.endsWith('.tmp')), []);
});

function mockPortalPage({ token = MOCK_KEY, initialUrl = 'https://portail-api.meteofrance.fr/web/en/', loginRequired = false, mfaAfterSubmit = false,
    responseApiKey = token, initialResponseBody = undefined, oauthStatus = 200, authApiAfterLogin = true,
    generateStatus = 200, portalBearerAvailable = true, applicationContextReady = true, applicationBadge = false,
    applicationContextBearer = true, applicationContextThenAuthenticated = false, validityFieldAvailable = true,
    hideLoginForm = false, accountControlVisible = true } = {}) {
    let url = loginRequired ? 'https://portail-api.meteofrance.fr/web/en/' : initialUrl;
    let authenticated = !loginRequired, identityVisible = !loginRequired, apiKeySelected = false, validity = '', output = '', authenticatedApiReady = !loginRequired;
    let generateClicks = 0, submissions = 0, accountClicks = 0, usernameFills = 0, passwordFills = 0, validityFills = 0;
    let authStateWaits = 0, listenerCountAtGenerate = 0, validityAtGenerate = '';
    const directNavigations = [], listeners = new Map(), configVisits = [];
    const emit = (name, value) => { for (const listener of [...(listeners.get(name) || [])]) listener(value); };
    const emitResponse = (responseUrl, method, status, body, bearer = responseUrl.includes('/api/')) => {
        const request = { method: () => method, headers: () => bearer ? { authorization: 'Bearer mock-session-value' } : {} };
        emit('response', { url: () => responseUrl, status: () => status, request: () => request, json: async () => body });
        if (responseUrl.includes('/api/') && status >= 200 && status < 300) authenticatedApiReady = true;
    };
    const setUrl = value => { url = value; emit('framenavigated', {}); emit('domcontentloaded', {}); };
    const isLogin = () => url.includes('/authenticationendpoint/login.do');
    const loginFormVisible = () => isLogin() && !hideLoginForm;
    const isHome = () => /^https:\/\/portail-api\.meteofrance\.fr\/web\/(en|fr)\/$/i.test(url);
    const makeLocator = selector => ({
        first() { return this; }, nth() { return this; }, locator(child) { return makeLocator(child); },
        async count() { return selector === 'form' && isLogin() ? 1 : 1; },
        async isVisible() {
            if (selector === 'body') return true;
            if (selector === 'form') return loginFormVisible();
            if (selector.includes('logout') || selector.includes('sign out') || selector.includes('dÃ©connexion') || selector.includes('Log out')) return false;
            if (/accessible-account-control|aria-label.*account|aria-label.*user|aria-label.*profile|aria-label.*compte|title.*account|title.*user|href.*login|href.*account/i.test(selector)) return accountControlVisible && isHome() && !authenticated;
            if (/username|user|email|type="text"/i.test(selector) && !selector.includes('tokenType')) return loginFormVisible();
            if (selector.includes('password')) return loginFormVisible();
            if (selector.includes('submit')) return loginFormVisible();
            if (selector.includes('tokenType') || selector === 'api-key-radio') return url === AROME_CONFIG_URL;
            if (selector.includes('validityPeriod')) return url === AROME_CONFIG_URL && apiKeySelected && validityFieldAvailable;
            if (selector.includes('Generate Token') || selector === 'generate-button') return url === AROME_CONFIG_URL;
            if (selector.includes('[name="token"]')) return Boolean(output);
            return false;
        },
        async isChecked() { return selector === 'api-key-radio' || selector.includes('tokenType') ? apiKeySelected : false; },
        async check() { apiKeySelected = true; },
        async fill(value) {
            if (selector.includes('password')) passwordFills++;
            else if (/username|user|email|type="text"/i.test(selector)) usernameFills++;
            else if (selector.includes('validityPeriod')) { validityFills++; validity = String(value); }
        },
        async inputValue() { return selector.includes('validityPeriod') ? validity : output; },
        async getAttribute(name) { return selector.includes('validityPeriod') && name === 'type' ? 'number' : null; },
        async click() {
            if (selector === 'generate-button' || selector.includes('Generate Token')) {
                generateClicks++;
                listenerCountAtGenerate = listeners.get('response')?.size || 0;
                validityAtGenerate = validity;
                if (apiKeySelected && validity === String(API_KEY_VALIDITY_SECONDS)) {
                    if (generateStatus >= 200 && generateStatus < 300) output = token;
                    emitResponse(`https://portail-api.meteofrance.fr/api/am/devportal/v3/applications/${AROME_APPLICATION_UUID}/api-keys/PRODUCTION/generate`, 'POST', generateStatus,
                        initialResponseBody === undefined ? { apikey: responseApiKey } : initialResponseBody);
                }
            } else if (/accessible-account-control|aria-label.*account|aria-label.*user|aria-label.*profile|aria-label.*compte|title.*account|title.*user|href.*login|href.*account/i.test(selector)) {
                accountClicks++;
                setUrl('https://portail-api.meteofrance.fr/authenticationendpoint/login.do?authenticators=BasicAuthenticator%3ALOCAL&state=dynamic');
            } else if (selector.includes('submit')) {
                submissions++;
                if (mfaAfterSubmit) setUrl('https://login.meteofrance.fr/otp');
                else {
                    authenticated = true;
                    identityVisible = oauthStatus === 200 && authApiAfterLogin;
                    setUrl('https://portail-api.meteofrance.fr/web/en/');
                    if (oauthStatus !== null) emitResponse('https://portail-api.meteofrance.fr/oauth2/token', 'POST', oauthStatus, undefined, false);
                    if (oauthStatus === 200 && authApiAfterLogin)
                        emitResponse('https://portail-api.meteofrance.fr/api/am/devportal/session', 'GET', 200);
                }
            }
        },
        async innerText() {
            if (url.includes('/otp')) return 'One-time verification code';
            if (url === AROME_CONFIG_URL) return 'CONFIGURE API AROME MODEL OAuth2 API Key Generate Token' + (applicationBadge ? ' DefaultApplication' : '');
            return identityVisible && isHome() ? 'Hello Test Pilot' : '';
        }
    });
    return {
        url: () => url,
        on(name, listener) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
        off(name, listener) { listeners.get(name)?.delete(listener); },
        async goto(next) {
            directNavigations.push(next);
            if (loginRequired && !authenticated) setUrl('https://portail-api.meteofrance.fr/web/en/');
            else {
                url = next;
                if (next === AROME_CONFIG_URL) configVisits.push(authenticated);
                if (next === AROME_CONFIG_URL && applicationContextReady && applicationContextThenAuthenticated)
                    emitResponse('https://portail-api.meteofrance.fr/api/am/devportal/v3/applications/' + AROME_APPLICATION_UUID, 'GET', 200, {}, false);
                if (next === AROME_CONFIG_URL && applicationContextReady)
                    emitResponse('https://portail-api.meteofrance.fr/api/am/devportal/v3/applications/' + AROME_APPLICATION_UUID, 'GET', 200, {}, applicationContextBearer);
            }
        },
        async waitForFunction() {},
        async waitForAuthenticatedPortalState({ timeout = 30000 } = {}) {
            authStateWaits++;
            if (authenticatedApiReady || identityVisible) return true;
            await new Promise(resolve => setTimeout(resolve, Math.min(timeout, 10)));
            return authenticatedApiReady || identityVisible;
        },
        getBearer() { return authenticated && portalBearerAvailable ? 'Bearer mock-session-value' : null; },
        hasAuthenticatedPortalEvidence() { return authenticatedApiReady; },
        async waitForURL(predicate) {
            for (let attempt = 0; attempt < 30; attempt++) {
                if (predicate(new URL(url))) return;
                await new Promise(resolve => setTimeout(resolve, 0));
            }
            throw new Error('unexpected mocked navigation');
        },
        locator: makeLocator,
        getByRole(role, options) {
            if (['button', 'link'].includes(role) && options?.name?.test?.('account of current user'))
                return makeLocator('accessible-account-control');
            if (role === 'radio' && options?.name?.test?.('API Key')) return makeLocator('api-key-radio');
            if (role === 'button' && options?.name?.test?.('Generate Token')) return makeLocator('generate-button');
            return null;
        },
        get counts() { return { generateClicks, submissions, accountClicks, usernameFills, passwordFills, validityFills, apiKeySelected, validity, validityAtGenerate, authStateWaits, listenerCountAtGenerate }; },
        get directNavigations() { return directNavigations; },
        get configVisits() { return configVisits; }
    };
}

const mockSession = page => ({
    page, getBearer: () => page.getBearer(),
    hasAuthenticatedPortalEvidence: () => page.hasAuthenticatedPortalEvidence(),
    waitForAuthenticatedPortalState: options => page.waitForAuthenticatedPortalState(options)
});

test('explicit renewal captures the response apikey despite a masked DOM field and replaces an existing valid key', async t => {
    const root = await tempRoot(t);
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const page = mockPortalPage({ token: 'masked-dom-placeholder', responseApiKey: MOCK_KEY });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    const progress = [];
    const status = await auth.renewApiKey(value => progress.push(value));
    const stages = progress.map(value => value.stage);
    assert.equal(page.counts.apiKeySelected, true);
    assert.equal(page.counts.validity, '94608000');
    assert.equal(page.counts.validityFills, 1);
    assert.equal(page.counts.generateClicks, 1);
    assert.equal(page.counts.validityAtGenerate, '94608000');
    assert.ok(page.counts.listenerCountAtGenerate > 0, 'the response listener is registered before the one UI click');
    assert.deepEqual(page.configVisits, [true]);
    assert.equal(status.status, 'valid');
    assert.equal(status.remainingDays, 1095);
    for (const [before, after] of [
        ['portal_state_authenticated', 'opening_configuration'],
        ['configuration_ready', 'selecting_api_key'],
        ['selecting_api_key', 'waiting_api_key_field'],
        ['api_key_field_ready', 'setting_validity'],
        ['setting_validity', 'generating'],
        ['generating', 'api_key_response_received'],
        ['api_key_response_received', 'api_key_captured'],
        ['api_key_captured', 'api_key_validated'],
        ['api_key_validated', 'saving']
    ]) assert.ok(stages.indexOf(before) < stages.indexOf(after), before + ' precedes ' + after);
    assert.equal(progress.find(value => value.stage === 'api_key_response_received').status, 200);
    const saved = JSON.parse(await fs.readFile(path.join(root, 'runtime', 'meteo-france', 'api-key.json'), 'utf8'));
    assert.equal(saved.apiKey, MOCK_KEY);
    assert.equal(saved.type, 'apiKey');
    assert.equal(saved.application, 'DefaultApplication');
    assert.equal(Object.hasOwn(saved, 'username'), false);
    assert.equal(Object.hasOwn(saved, 'password'), false);
});

test('a renewal starting from the prior configuration view returns to portal home before checking session state', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ initialUrl: AROME_CONFIG_URL });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    const status = await auth.renewApiKey();
    assert.equal(status.status, 'valid');
    assert.deepEqual(page.directNavigations, ['https://portail-api.meteofrance.fr/web/en/', AROME_CONFIG_URL]);
    assert.deepEqual(page.configVisits, [true]);
});

test('invalid API-key generation response leaves the previous valid key untouched and logs no token', async t => {
    const root = await tempRoot(t);
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const target = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    const oldText = await fs.readFile(target, 'utf8');
    const page = mockPortalPage({ responseApiKey: 'malformed' });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    const logs = [];
    const previousInfo = console.info;
    const previousError = console.error;
    console.info = (...args) => logs.push(args.join(' '));
    console.error = (...args) => logs.push(args.join(' '));
    try { await assert.rejects(auth.renewApiKey(), { code: 'API_KEY_INVALID' }); }
    finally { console.info = previousInfo; console.error = previousError; }
    assert.equal(await fs.readFile(target, 'utf8'), oldText);
    assert.equal(logs.join('\n').includes(MOCK_KEY), false);
});

test('API-key generation response without a top-level apikey is rejected without DOM fallback', async t => {
    const root = await tempRoot(t);
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const target = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    const before = await fs.readFile(target, 'utf8');
    const page = mockPortalPage({ token: MOCK_KEY, initialResponseBody: { token: MOCK_KEY } });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    await assert.rejects(auth.renewApiKey(), { code: 'API_KEY_RESPONSE_INVALID' });
    assert.equal(await fs.readFile(target, 'utf8'), before);
});

test('a logged-out renewal follows the existing login flow, then opens configuration and generates the key', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const page = mockPortalPage({ loginRequired: true });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    const stages = [];
    const status = await auth.renewApiKey(value => stages.push(value.stage));
    assert.equal(status.status, 'valid');
    assert.equal(page.counts.accountClicks, 1);
    assert.equal(page.counts.submissions, 1);
    assert.equal(page.counts.usernameFills, 1);
    assert.equal(page.counts.passwordFills, 1);
    assert.equal(page.counts.apiKeySelected, true);
    assert.equal(page.counts.validity, '94608000');
    assert.deepEqual(page.directNavigations, [AROME_CONFIG_URL]);
    assert.deepEqual(page.configVisits, [true]);
    assert.ok(stages.indexOf('oauth_exchange_confirmed') < stages.indexOf('portal_authenticated'));
    assert.ok(stages.indexOf('portal_authenticated') < stages.indexOf('opening_configuration'));
    assert.equal(stages.filter(stage => stage === 'submitting_credentials').length, 1);
});

test('logged-out portal classification is independent of the OAuth timeout and clicks the account control once', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const page = mockPortalPage({ loginRequired: true });
    const logs = [];
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 30000, logger: message => logs.push(message), sessionFactory: async () => mockSession(page)
    });
    let classifiedAt = null;
    const started = Date.now();
    const status = await auth.renewApiKey(value => {
        if (value.stage === 'portal_state_logged_out') classifiedAt = Date.now() - started;
    });
    assert.equal(status.status, 'valid');
    assert.ok(classifiedAt !== null && classifiedAt < 2500, `logged-out classification took ${classifiedAt}ms`);
    assert.equal(page.counts.accountClicks, 1);
    assert.ok(logs.indexOf('Portal home loaded') < logs.indexOf('Portal state: logged out'));
    assert.ok(logs.indexOf('Portal state: logged out') < logs.indexOf('Opening login flow'));
    assert.ok(logs.indexOf('Opening login flow') < logs.indexOf('Login form detected'));
});

test('ambiguous localized portal homepage returns PORTAL_STATE_UNKNOWN without clicking or submitting', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ loginRequired: true, accountControlVisible: false });
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 30000, sessionFactory: async () => mockSession(page)
    });
    await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_STATE_UNKNOWN' });
    assert.equal(page.counts.accountClicks, 0);
    assert.equal(page.counts.submissions, 0);
    assert.equal(page.counts.generateClicks, 0);
});

test('renewal diagnostics show state transitions without credentials or key material', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const logs = [];
    const page = mockPortalPage({ loginRequired: true });
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, logger: message => logs.push(message), sessionFactory: async () => mockSession(page)
    });
    await auth.renewApiKey();
    for (const expected of [
        'Météo-France renewal started', 'Portal home loaded', 'Portal state: logged out', 'Opening login flow', 'Login form detected',
        'OAuth token exchange completed: HTTP 200', 'Authenticated portal state confirmed',
        'Opening AROME configuration page', 'DefaultApplication/configuration ready',
        'API Key validity field ready', 'Setting validity: 94608000 seconds',
        'API Key generation response: HTTP 200', 'Generated API Key captured',
        'API Key validated', 'API Key stored successfully'
    ]) assert.ok(logs.includes(expected), expected);
    const text = logs.join('\n');
    assert.equal(text.includes('mock-user'), false);
    assert.equal(text.includes('mock-password'), false);
    assert.equal(text.includes(MOCK_KEY), false);
});

test('failed OAuth completion during key renewal preserves the old key and does not open configuration', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const target = path.join(directory, 'api-key.json');
    const before = await fs.readFile(target, 'utf8');
    const page = mockPortalPage({ loginRequired: true, oauthStatus: 403 });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(await fs.readFile(target, 'utf8'), before);
    assert.equal(page.counts.submissions, 1);
    assert.equal(page.counts.generateClicks, 0);
    assert.deepEqual(page.configVisits, []);
});

test('missing login form and missing OAuth response return bounded renewal errors without retries', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const oldKey = record(OTHER_MOCK_KEY);
    await writeApiKeyAtomic({ root, record: oldKey, now: NOW });
    const target = path.join(directory, 'api-key.json');
    const before = await fs.readFile(target, 'utf8');

    const noFormPage = mockPortalPage({ loginRequired: true, hideLoginForm: true });
    const noFormAuth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 20, logger: () => {}, sessionFactory: async () => mockSession(noFormPage)
    });
    await assert.rejects(noFormAuth.renewApiKey(), { code: 'LOGIN_PAGE_TIMEOUT' });
    assert.equal(noFormPage.counts.accountClicks, 1);
    assert.equal(noFormPage.counts.usernameFills, 0);
    assert.equal(noFormPage.counts.submissions, 0);

    const noOauthPage = mockPortalPage({ loginRequired: true, oauthStatus: null });
    const noOauthAuth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 20, logger: () => {}, sessionFactory: async () => mockSession(noOauthPage)
    });
    await assert.rejects(noOauthAuth.renewApiKey(), { code: 'OAUTH_TIMEOUT' });
    assert.equal(noOauthPage.counts.accountClicks, 1);
    assert.equal(noOauthPage.counts.submissions, 1);
    assert.equal(noOauthPage.counts.generateClicks, 0);
    assert.equal(await fs.readFile(target, 'utf8'), before);
});

test('OAuth 200 without authenticated portal initialization stops renewal before configuration', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const page = mockPortalPage({ loginRequired: true, authApiAfterLogin: false });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(page.counts.submissions, 1);
    assert.equal(page.counts.generateClicks, 0);
    assert.deepEqual(page.configVisits, []);
});

test('a visible configuration page without authenticated application context is not ready', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ applicationContextReady: false });
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 20, sessionFactory: async () => mockSession(page)
    });
    await assert.rejects(auth.renewApiKey(), { code: 'APPLICATION_CONTEXT_TIMEOUT' });
    assert.deepEqual(page.configVisits, [true]);
    assert.equal(page.counts.generateClicks, 0);
});

test('an application response without bearer authentication does not satisfy the context gate', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ applicationContextBearer: false });
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 20, sessionFactory: async () => mockSession(page)
    });
    await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(page.counts.generateClicks, 0);
});

test('public application metadata can be followed by authenticated context without a false failure', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ applicationContextThenAuthenticated: true });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page), logger: () => {} });
    const status = await auth.renewApiKey();
    assert.equal(status.status, 'valid');
    assert.equal(page.counts.generateClicks, 1);
});

test('validity input is awaited after API Key selection and field timeout stops before generation', async t => {
    const root = await tempRoot(t);
    const page = mockPortalPage({ validityFieldAvailable: false });
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, portalAuthTimeoutMs: 20, sessionFactory: async () => mockSession(page)
    });
    await assert.rejects(auth.renewApiKey(), { code: 'API_KEY_FIELD_TIMEOUT' });
    assert.equal(page.counts.apiKeySelected, true);
    assert.equal(page.counts.generateClicks, 0);
});

test('authenticated configuration without a portal bearer stops before Generate Token', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const target = path.join(directory, 'api-key.json');
    const before = await fs.readFile(target, 'utf8');
    const page = mockPortalPage({ portalBearerAvailable: false });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(page.counts.generateClicks, 0);
    assert.equal(page.counts.submissions, 0);
    assert.equal(await fs.readFile(target, 'utf8'), before);
});

test('API-key generation 401/403 fails safely, keeps the previous key, and does not retry credentials', async t => {
    const root = await tempRoot(t);
    const directory = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    await writeApiKeyAtomic({ root, record: record(OTHER_MOCK_KEY), now: NOW });
    const target = path.join(directory, 'api-key.json');
    const before = await fs.readFile(target, 'utf8');
    for (const generateStatus of [401, 403]) {
        const page = mockPortalPage({ generateStatus });
        const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
        await assert.rejects(auth.renewApiKey(), { code: 'PORTAL_AUTH_INCOMPLETE' });
        assert.equal(page.counts.generateClicks, 1);
        assert.equal(page.counts.submissions, 0);
        assert.equal(page.counts.accountClicks, 0);
        assert.equal(await fs.readFile(target, 'utf8'), before);
    }
});

test('a logged-out explicit renewal submits credentials once and stops at MFA without retrying', async t => {
    const root = await tempRoot(t);
    const credentials = path.join(root, 'runtime', 'meteo-france');
    await fs.mkdir(credentials, { recursive: true });
    await fs.writeFile(path.join(credentials, 'credentials.json'), JSON.stringify({ username: 'mock-user', password: 'mock-password' }));
    const page = mockPortalPage({ loginRequired: true, mfaAfterSubmit: true });
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => mockSession(page) });
    let renewalError;
    try { await auth.renewApiKey(); } catch (error) { renewalError = error; }
    assert.equal(renewalError?.code, 'MFA_REQUIRED', JSON.stringify({ code: renewalError?.code, counts: page.counts }));
    assert.equal(page.counts.accountClicks, 1);
    assert.equal(page.counts.submissions, 1);
    assert.equal(page.counts.usernameFills, 1);
    assert.equal(page.counts.passwordFills, 1);
    assert.equal(page.counts.generateClicks, 0);
});

test('local status is local and the retired automatic renewal API cannot launch a portal session', async t => {
    const root = await tempRoot(t);
    let renewalCalls = 0, statusCalls = 0;
    const secret = 'mock-api-key-never-return-this-value';
    const fakeAuth = {
        async getApiKeyStatus() { statusCalls++; return { present: true, valid: true, status: 'valid', expiresAt: '2029-10-10T00:00:00.000Z', remainingDays: 1095, apiKey: secret }; },
        async renewApiKey(onStatus) { renewalCalls++; onStatus({ stage: 'generating', status: 200 }); return { present: true, valid: true, status: 'valid', expiresAt: '2029-10-10T00:00:00.000Z', remainingDays: 1095, apiKey: secret }; }
    };
    const server = createServer({ root, meteoFranceAuthenticator: fakeAuth });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const localStatusResponse = await fetch(`${base}/api/arome/api-key`);
    const localStatus = await localStatusResponse.json();
    assert.equal(localStatusResponse.status, 200);
    assert.equal(localStatus.status, 'valid');
    assert.equal(Object.hasOwn(localStatus, 'apiKey'), false);
    assert.equal(statusCalls, 1);
    assert.equal(renewalCalls, 0);

    const startResponse = await fetch(`${base}/api/arome/api-key/renew`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(startResponse.status, 404);
    assert.equal(renewalCalls, 0);
});

test('saving an API key only invokes the local save method and returns metadata', async t => {
    const root = await tempRoot(t);
    let saves = 0, statusReads = 0, sessionStarts = 0;
    const secret = 'mock-api-key-never-return-this-value';
    const fakeAuth = {
        async getApiKeyStatus() { statusReads++; return { present: false, valid: false, status: 'missing' }; },
        async saveApiKey(value) {
            saves++;
            assert.equal(value, secret);
            return { present: true, valid: true, status: 'valid', expiresAt: '2029-10-10T00:00:00.000Z', remainingDays: 1095, apiKey: secret };
        },
        async beginOperation() { sessionStarts++; throw new Error('must not launch portal authentication'); }
    };
    const server = createServer({ root, meteoFranceAuthenticator: fakeAuth });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/arome/api-key`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: secret })
    });
    const value = await response.json();
    assert.equal(response.status, 200);
    assert.equal(value.status, 'valid');
    assert.equal(Object.hasOwn(value, 'apiKey'), false);
    assert.equal(JSON.stringify(value).includes(secret), false);
    assert.equal(saves, 1);
    assert.equal(statusReads, 0);
    assert.equal(sessionStarts, 0);
});

test('retired renewal progress endpoints do not expose or run automatic login', async t => {
    const root = await tempRoot(t);
    let renewalCalls = 0;
    const server = createServer({ root, meteoFranceAuthenticator: {
        async getApiKeyStatus() { return { present: false, valid: false, status: 'missing' }; },
        async renewApiKey() { renewalCalls++; throw Object.assign(new Error('private portal details'), { code: 'PORTAL_STATE_UNKNOWN' }); }
    } });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/arome/api-key/renew`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    assert.equal(response.status, 404);
    assert.equal(renewalCalls, 0);
});

test('save endpoint rejects an invalid request shape without calling storage', async t => {
    const root = await tempRoot(t);
    let saves = 0;
    const server = createServer({ root, meteoFranceAuthenticator: {
        async getApiKeyStatus() { return { present: false, valid: false, status: 'missing' }; },
        async saveApiKey() { saves++; return { present: true, valid: true, status: 'valid' }; }
    } });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/arome/api-key`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: 'secret', extra: true })
    });
    assert.equal(response.status, 422);
    assert.equal(saves, 0);
});

/* Retired job-state API assertions were replaced with direct-save and endpoint-retirement checks above. */
