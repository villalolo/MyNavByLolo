const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createMeteoFranceAuthenticator, createBrowserSession, isLoggedOutPortalHomepage, classifyPortalHomeState, AROME_CONFIG_URL, SAFETY_MARGIN_MS } = require('../js/server/meteo-france-auth.cjs');

function fakePage(responses, { mfa = false, mfaAfterSubmit = false, keepLoginForm = false, invalidCredentials = false,
    initialUrl = 'https://portail-api.meteofrance.fr/web/en/', authenticatedIndicator = false, configPageReady = true,
    oauthResponseStatus = 200, authApiAfterLogin = true, intermediateOAuthRedirect = false,
    applicationContextReady = true, applicationContextBearer = true, applicationBadge = false, hideLoginForm = false,
    authenticatedGreeting = false, accountControlVisible = true } = {}) {
    let submissions = 0, accountClicks = 0, usernameFills = 0, passwordFills = 0, outcomeWaits = 0, configWaits = 0, authStateWaits = 0;
    const directNavigations = [], evaluatedUrls = [];
    let currentUrl = mfa && !mfaAfterSubmit ? 'https://login.meteofrance.fr/otp' : initialUrl;
    const observedUrls = [currentUrl], waiters = [], listeners = new Map();
    let authenticatedApiReady = false;
    const emit = (name, value) => { for (const listener of [...(listeners.get(name) || [])]) listener(value); };
    const response = (url, method, status, bearer = url.includes('/api/')) => ({
        url: () => url,
        status: () => status,
        request: () => ({ method: () => method, headers: () => bearer ? { authorization: 'Bearer fake-session-token' } : {} })
    });
    const emitResponse = (url, method, status, bearer = url.includes('/api/')) => {
        emit('response', response(url, method, status, bearer));
        if (url.includes('/api/') && bearer && status >= 200 && status < 300) authenticatedApiReady = true;
    };
    const setUrl = value => {
        currentUrl = value; observedUrls.push(value);
        emit('framenavigated', {});
        emit('domcontentloaded', {});
        for (let i=waiters.length-1;i>=0;i--) if (waiters[i].predicate(new URL(value))) {
            clearTimeout(waiters[i].timer);waiters[i].resolve();waiters.splice(i,1);
        }
    };
    const isLogin = () => new URL(currentUrl).pathname.includes('/authenticationendpoint/login.do');
    const loginFormVisible = () => isLogin() && !hideLoginForm && (submissions===0 || keepLoginForm || invalidCredentials);
    const isMfaPage = () => currentUrl.includes('/otp');
    const makeLocator = (selector, formIndex = null) => ({
        first() { return this; },
        nth(index) { return makeLocator(selector,index); },
        locator(child) { return makeLocator(child,formIndex); },
        async count() { return selector==='form' ? (isLogin()?2:0) : 1; },
        async isVisible() {
            if (formIndex!==null) return formIndex===0&&loginFormVisible();
            if (selector==='form') return false;
            if (selector==='body') return true;
            if (isMfaPage()) return selector.includes('one-time-code')||selector.includes('otp')||selector.includes('code');
            if (selector.includes('logout')||selector.includes('sign out')||selector.includes('déconnexion')||selector.includes('Se déconnecter')||selector.includes('Log out')) return authenticatedIndicator;
            if (selector.includes('accessible-account-control') || selector.includes('aria-label')||selector.includes('title')||selector.includes('href*="/login')||selector.includes('href*="/account'))
                return /^https:\/\/portail-api\.meteofrance\.fr\/web\/(?:en|fr)\/?$/i.test(currentUrl)&&accountControlVisible&&!mfa&&!selector.includes('logout')&&!selector.includes('sign out')&&(/account|user|profile|compte/i.test(selector));
            if (/one-time-code|otp|name\*="code"/i.test(selector)) return false;
            if (selector.includes('autocomplete="username"')) return false;
            if (selector.includes('password')) return loginFormVisible();
            if (/username|user|email|type="text"/i.test(selector)) return loginFormVisible();
            if (selector.includes('submit')) return loginFormVisible();
            if (selector.includes('tokenType')) return configPageReady&&currentUrl.includes('/web/en/api/test/');
            if (selector.includes('validityPeriod')) return configPageReady&&currentUrl.includes('/web/en/api/test/');
            if (selector.includes('Generate Token')) return configPageReady&&currentUrl.includes('/web/en/api/test/');
            return false;
        },
        async fill() {
            if (!loginFormVisible()) throw new Error('Credential fields were used before the login form was ready');
            if (/password/i.test(selector)) passwordFills++; else usernameFills++;
        },
        async click() {
            if (/account|user|profile|compte/i.test(selector)) {
                accountClicks++;
                setUrl('https://portail-api.meteofrance.fr/oauth2/authorize?client_id=dynamic&state=dynamic');
                setTimeout(()=>setUrl('https://portail-api.meteofrance.fr/authenticationendpoint/login.do?state=dynamic&authenticators=BasicAuthenticator%3ALOCAL'),0);
                return;
            }
            submissions++;
            if (mfaAfterSubmit) setUrl('https://login.meteofrance.fr/otp');
            else if (intermediateOAuthRedirect) setUrl('https://portail-api.meteofrance.fr/oauth2/authorize?state=dynamic');
            else if (!keepLoginForm&&!invalidCredentials) {
                setUrl('https://portail-api.meteofrance.fr/web/en/');
                if (oauthResponseStatus !== null) emitResponse('https://portail-api.meteofrance.fr/oauth2/token', 'POST', oauthResponseStatus);
                if (oauthResponseStatus === 200 && authApiAfterLogin)
                    emitResponse('https://portail-api.meteofrance.fr/api/am/devportal/session', 'GET', 200);
            } else emitResponse('https://portail-api.meteofrance.fr/commonauth', 'POST', 401);
        },
        async innerText() {
            if (isMfaPage()||mfa) return 'One-time verification code';
            if (selector === 'accessible-account-control') return 'account of current user';
            if (authenticatedGreeting && /^https:\/\/portail-api\.meteofrance\.fr\/web\/(?:en|fr)\/?$/i.test(currentUrl)) return 'Hello Laurent Villalongue';
            if (invalidCredentials&&isLogin()) return 'Invalid username or password';
            if (currentUrl.includes('/web/en/api/test/')) {
                configWaits++;
                return configPageReady ? 'CONFIGURE API AROME MODEL OAuth2 API Key Generate Token' + (applicationBadge ? ' DefaultApplication' : '') : '';
            }
            return '';
        }
    });
    return {
        url: () => currentUrl,
        on(name, listener) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
        off(name, listener) { listeners.get(name)?.delete(listener); },
        async evaluate() { evaluatedUrls.push(currentUrl); return responses.shift() || { status: 401 }; },
        async goto(url) {
            directNavigations.push(url); setUrl(url);
            if (url===AROME_CONFIG_URL&&applicationContextReady)
                emitResponse('https://portail-api.meteofrance.fr/api/am/devportal/v3/applications/' + require('../js/server/meteo-france-auth.cjs').AROME_APPLICATION_UUID, 'GET', 200, applicationContextBearer);
        },
        async waitForLoadState() {},
        async waitForURL(predicate,{timeout=30000}={}) {
            if (predicate(new URL(currentUrl))) return;
            return new Promise((resolve,reject)=>{
                const timer=setTimeout(()=>{const index=waiters.findIndex(item=>item.resolve===resolve);if(index>=0)waiters.splice(index,1);reject(new Error('Navigation timeout'));},timeout);
                waiters.push({predicate,resolve,reject,timer});
            });
        },
        async waitForFunction() {
            if (currentUrl.includes('/web/en/api/test/')) {
                configWaits++;
                if (!configPageReady) throw new Error('Configuration controls did not appear');
                return;
            }
            outcomeWaits++;
        },
        async waitForAuthenticatedPortalState() { authStateWaits++; return authenticatedApiReady||authenticatedIndicator; },
        locator(selector) { return makeLocator(selector); },
        getByRole(role, options) {
            if (['button', 'link'].includes(role) && options?.name?.test?.('account of current user'))
                return makeLocator('accessible-account-control');
            return null;
        },
        get submissions() { return submissions; },
        get accountClicks() { return accountClicks; },
        get credentialFills() { return { username:usernameFills,password:passwordFills }; },
        get outcomeWaits() { return outcomeWaits; },
        get observedUrls() { return observedUrls; },
        get directNavigations() { return directNavigations; },
        get evaluatedUrls() { return evaluatedUrls; },
        get configWaits() { return configWaits; },
        get authStateWaits() { return authStateWaits; }
    };
}

async function fixture(t, responses, options = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-auth-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    if (options.credentials) {
        const dir = path.join(root, 'runtime', 'meteo-france');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, 'credentials.json'), JSON.stringify({ username: 'local-user', password: 'local-password' }));
    }
    const page = fakePage(responses, options);
    let sessions = 0;
    const auth = createMeteoFranceAuthenticator({ root, now: () => options.now ?? 1000000, portalAuthTimeoutMs: options.portalAuthTimeoutMs,
        env: {}, sessionFactory: async () => { sessions++; return { page, getBearer: () => null,
            waitForAuthenticatedPortalState: options.waitForAuthenticatedPortalState || (value => page.waitForAuthenticatedPortalState(value)) }; }, logger: () => {} });
    return { auth, page, get sessions() { return sessions; } };
}

test('public English and French portal homepages with the generic account control are logged out',async()=>{
    for(const locale of ['en','fr']) {
        const page=fakePage([],{initialUrl:`https://portail-api.meteofrance.fr/web/${locale}/`});
        assert.equal(await isLoggedOutPortalHomepage(page),true,locale);
        assert.equal(await classifyPortalHomeState(page), 'logged_out', locale);
        assert.equal(await classifyPortalHomeState(page, {
            hasAuthenticatedPortalEvidence: () => false,
            hasPendingAuthenticatedApiRequests: () => true
        }), 'logged_out', 'the visible generic account control resolves the public homepage state');
    }
    const configurationPage=fakePage([],{initialUrl:AROME_CONFIG_URL});
    assert.equal(await isLoggedOutPortalHomepage(configurationPage),false);
    const signedIn=fakePage([],{initialUrl:'https://portail-api.meteofrance.fr/web/en/',authenticatedIndicator:true});
    assert.equal(await isLoggedOutPortalHomepage(signedIn),false);
});

test('a named authenticated greeting on the localized homepage classifies as authenticated', async () => {
    const page = fakePage([], { initialUrl: 'https://portail-api.meteofrance.fr/web/fr/', authenticatedGreeting: true });
    assert.equal(await classifyPortalHomeState(page), 'authenticated');
    assert.equal(await isLoggedOutPortalHomepage(page), false);
});

test('a localized homepage without identity or an account control remains unknown', async () => {
    const page = fakePage([], { initialUrl: 'https://portail-api.meteofrance.fr/web/en/', accountControlVisible: false });
    assert.equal(await classifyPortalHomeState(page), 'unknown');
});

test('manual portal opening recognizes both localized logged-out pages, clicks once, and stops at the visible login form', async t => {
    for (const locale of ['en', 'fr']) {
        const f = await fixture(t, [], { initialUrl: `https://portail-api.meteofrance.fr/web/${locale}/` });
        const result = await f.auth.openManualApiKeyPortal();
        assert.deepEqual(result, { destination: 'login' }, locale);
        assert.equal(f.page.accountClicks, 1, locale);
        assert.equal(f.page.submissions, 0, locale);
        assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 }, locale);
        assert.ok(f.page.observedUrls.some(value => value.includes('/authenticationendpoint/login.do')), locale);
        assert.equal(f.page.directNavigations.includes(AROME_CONFIG_URL), false, locale);
        assert.equal(f.page.evaluatedUrls.length, 0, `${locale}: no automatic key-generation request`);
        assert.equal(f.page.authStateWaits, 0, `${locale}: does not wait for OAuth completion`);
        assert.deepEqual(await f.auth.openManualApiKeyPortal(), { destination: 'login' }, locale);
        assert.equal(f.page.accountClicks, 1, `${locale}: reuses the existing browser at the login form`);
        assert.equal(f.sessions, 1, `${locale}: does not launch a duplicate session`);
    }
});

test('manual portal opening waits for visible login controls and never submits credentials', async t => {
    const f = await fixture(t, [], { initialUrl: 'https://portail-api.meteofrance.fr/web/en/', hideLoginForm: true, portalAuthTimeoutMs: 25 });
    await assert.rejects(f.auth.openManualApiKeyPortal(), { code: 'LOGIN_FORM_TIMEOUT' });
    assert.equal(f.page.accountClicks, 1);
    assert.equal(f.page.submissions, 0);
    assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 });
});

test('manual portal opening accepts the login.do path with dynamic parameters and a visible form', async t => {
    const f = await fixture(t, [], { initialUrl: 'https://login.meteofrance.fr/authenticationendpoint/login.do?state=dynamic' });
    assert.deepEqual(await f.auth.openManualApiKeyPortal(), { destination: 'login' });
    assert.equal(f.page.accountClicks, 0);
    assert.equal(f.page.submissions, 0);
    assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 });
});

test('manual portal opening sends an authenticated profile directly to the key configuration page', async t => {
    const f = await fixture(t, [], { initialUrl: 'https://portail-api.meteofrance.fr/web/fr/', authenticatedIndicator: true });
    const result = await f.auth.openManualApiKeyPortal();
    assert.deepEqual(result, { destination: 'configuration' });
    assert.deepEqual(f.page.directNavigations, [AROME_CONFIG_URL]);
    assert.equal(f.page.accountClicks, 0);
    assert.equal(f.page.submissions, 0);
    assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 });
    assert.equal(f.page.evaluatedUrls.length, 0);
});

test('manual portal opening does not click an ambiguous account-less page', async t => {
    const f = await fixture(t, [], { initialUrl: 'https://portail-api.meteofrance.fr/web/en/', accountControlVisible: false });
    await assert.rejects(f.auth.openManualApiKeyPortal(), { code: 'PORTAL_STATE_UNKNOWN' });
    assert.equal(f.page.accountClicks, 0);
    assert.equal(f.page.submissions, 0);
    assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 });
});

test('valid cached AROME token is reused without another Chromium session or token generation', async t => {
    const f = await fixture(t, [{ status: 200, accessToken: 'app-token-A', validityTime: 3600 }]);
    assert.equal(await f.auth.beginOperation().getToken(), 'app-token-A');
    assert.equal(await f.auth.beginOperation().getToken(), 'app-token-A');
    assert.equal(f.sessions, 1);
});

test('expired API token is regenerated through an authenticated portal session', async t => {
    let now = 1000000;
    const f = await fixture(t, [{ status: 200, accessToken: 'token-one', validityTime: 3600 },
        { status: 200, accessToken: 'token-two', validityTime: 3600 }]);
    f.auth = createMeteoFranceAuthenticator({ root: 'unused', now: () => now, sessionFactory: async () => ({ page: fakePage([
        { status: 200, accessToken: 'token-one', validityTime: 3600 }, { status: 200, accessToken: 'token-two', validityTime: 3600 }]), getBearer: () => null }), env: {} });
    const op = f.auth.beginOperation();
    assert.equal(await op.getToken(), 'token-one');
    now += 3600 * 1000 - SAFETY_MARGIN_MS;
    assert.equal(await op.getToken(), 'token-two');
});

test('expired browser session logs in once and continues token generation from the known AROME configuration page', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 200, accessToken: 'fresh-token', validityTime: 3600 }], { credentials: true });
    const stages = [];
    assert.equal(await f.auth.beginOperation(value => stages.push(value.stage)).getToken(), 'fresh-token');
    assert.equal(f.page.submissions, 1);
    assert.equal(f.page.accountClicks,1);
    assert.deepEqual(f.page.credentialFills,{username:1,password:1});
    assert.equal(f.page.authStateWaits,1);
    assert.ok(f.page.configWaits > 0);
    assert.deepEqual(f.page.directNavigations,[AROME_CONFIG_URL]);
    assert.ok(f.page.evaluatedUrls.includes(AROME_CONFIG_URL));
    assert.ok(f.page.observedUrls.some(value=>value.includes('/oauth2/authorize')));
    assert.ok(f.page.observedUrls.some(value=>value.includes('/authenticationendpoint/login.do')&&value.includes('BasicAuthenticator%3ALOCAL')));
    assert.ok(stages.indexOf('oauth_exchange_confirmed') < stages.indexOf('portal_authenticated'));
    assert.ok(stages.indexOf('portal_authenticated') < stages.indexOf('login_succeeded'));
    assert.ok(stages.includes('waiting_for_oauth'));
});

test('login does not navigate to AROME configuration when the OAuth token exchange is rejected', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 200, accessToken: 'must-not-be-used' }], {
        credentials: true, oauthResponseStatus: 403
    });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(f.page.submissions, 1);
    assert.equal(f.page.authStateWaits, 0);
    assert.deepEqual(f.page.directNavigations, []);
    assert.equal(f.page.evaluatedUrls.length, 1);
});

test('login waits for authenticated portal initialization after the OAuth exchange', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 200, accessToken: 'must-not-be-used' }], {
        credentials: true, oauthResponseStatus: 200, authApiAfterLogin: false
    });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(f.page.submissions, 1);
    assert.equal(f.page.authStateWaits, 1);
    assert.deepEqual(f.page.directNavigations, []);
    assert.equal(f.page.evaluatedUrls.length, 1);
});

test('login.do must expose username, password, and submit controls before any credential fill', async t => {
    const f = await fixture(t, [{ status: 401 }], { credentials: true, hideLoginForm: true, portalAuthTimeoutMs: 20 });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_LAYOUT_CHANGED' });
    assert.equal(f.page.accountClicks, 1);
    assert.deepEqual(f.page.credentialFills, { username: 0, password: 0 });
    assert.equal(f.page.submissions, 0);
});

test('returning to the portal homepage without an OAuth response is not login success', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 200, accessToken: 'must-not-be-used' }], {
        credentials: true, oauthResponseStatus: null, portalAuthTimeoutMs: 15
    });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(f.page.submissions, 1);
    assert.equal(f.page.authStateWaits, 0);
    assert.deepEqual(f.page.directNavigations, []);
    assert.equal(f.page.evaluatedUrls.length, 1);
});

test('an intermediate OAuth authorize redirect without token exchange is not login success', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 200, accessToken: 'must-not-be-used' }], {
        credentials: true, oauthResponseStatus: null, intermediateOAuthRedirect: true, portalAuthTimeoutMs: 15
    });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_AUTH_INCOMPLETE' });
    assert.equal(f.page.submissions, 1);
    assert.equal(f.page.authStateWaits, 0);
    assert.deepEqual(f.page.directNavigations, []);
});

test('token generation stops when the known AROME configuration controls are missing', async t => {
    const f = await fixture(t, [{ status: 401 }], { credentials: true, configPageReady: false, portalAuthTimeoutMs: 20 });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'PORTAL_LAYOUT_CHANGED' });
    assert.deepEqual(f.page.directNavigations,[AROME_CONFIG_URL]);
    assert.equal(f.page.submissions,1);
    assert.equal(f.page.evaluatedUrls.length,1);
});

test('failed credential login does not submit a second time in the same update operation', async t => {
    const f = await fixture(t, [{ status: 401 }, { status: 401 }], { credentials: true, keepLoginForm: true });
    const op = f.auth.beginOperation();
    await assert.rejects(op.getToken(), { code: 'LOGIN_FAILED' });
    await assert.rejects(op.getToken(), { code: 'SESSION_EXPIRED' });
    assert.equal(f.page.submissions, 1);
});

test('invalid credentials are classified without retrying the login form', async t => {
    const f = await fixture(t, [{ status: 401 }], { credentials: true, keepLoginForm: true, invalidCredentials: true });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'INVALID_CREDENTIALS' });
    assert.equal(f.page.submissions, 1);
});

test('MFA stops cleanly and asks for manual authentication', async t => {
    const f = await fixture(t, [{ status: 401 }], { credentials: true, mfa: true });
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'MFA_REQUIRED' });
    assert.equal(f.page.submissions, 0);
});

test('MFA challenge after one credential submission stops without retrying',async t=>{
    const f=await fixture(t,[{status:401}],{credentials:true,mfaAfterSubmit:true});
    await assert.rejects(f.auth.beginOperation().getToken(),{code:'MFA_REQUIRED'});
    assert.equal(f.page.accountClicks,1);assert.equal(f.page.submissions,1);
});

test('unknown portal structure remains PORTAL_STATE_UNKNOWN without filling or submitting',async t=>{
    const f=await fixture(t,[{status:401}],{credentials:true,initialUrl:'https://portail-api.meteofrance.fr/unexpected'});
    await assert.rejects(f.auth.beginOperation().getToken(),{code:'PORTAL_STATE_UNKNOWN'});
    assert.equal(f.page.accountClicks,0);assert.equal(f.page.submissions,0);
    assert.deepEqual(f.page.credentialFills,{username:0,password:0});
});

test('authenticated portal state is recognized separately from an unknown layout',async t=>{
    const f=await fixture(t,[{status:401}],{credentials:true,initialUrl:'https://portail-api.meteofrance.fr/web/en/account',authenticatedIndicator:true});
    await assert.rejects(f.auth.beginOperation().getToken(),{code:'SESSION_EXPIRED'});
    assert.equal(f.page.accountClicks,0);assert.equal(f.page.submissions,0);
});

test('missing local credentials produces a manual-authentication status without leaking values', async t => {
    const f = await fixture(t, [{ status: 401 }]);
    await assert.rejects(f.auth.beginOperation().getToken(), { code: 'MANUAL_AUTH_REQUIRED' });
});

test('generated token is cached with returned lifetime and refreshed inside the five-minute margin', async t => {
    let now = 1000000;
    const responses = [{ status: 200, accessToken: 'token-one', validityTime: 3600 }, { status: 200, accessToken: 'token-two', validityTime: 3600 }];
    const page = fakePage(responses);
    const auth = createMeteoFranceAuthenticator({ root: 'unused', now: () => now, env: {}, sessionFactory: async () => ({ page, getBearer: () => null }) });
    assert.equal(await auth.beginOperation().getToken(), 'token-one');
    now += 3600 * 1000 - SAFETY_MARGIN_MS + 1;
    assert.equal(await auth.beginOperation().getToken(), 'token-two');
});

test('credential and token values never appear in serialized public authentication errors', async t => {
    const f = await fixture(t, [{ status: 401 }]);
    const { safeError } = require('../js/server/arome-provider.cjs');
    let error;
    try { await f.auth.beginOperation().getToken(); } catch (e) { error = e; }
    assert.equal(error.code, 'MANUAL_AUTH_REQUIRED');
    assert.ok(!JSON.stringify(safeError(error)).includes('local-password'));
    assert.ok(!JSON.stringify(safeError(error)).includes('accessToken'));
    assert.equal(safeError(Object.assign(new Error('safe login failure'), { code: 'PORTAL_AUTH_INCOMPLETE' })).code, 'PORTAL_AUTH_INCOMPLETE');
});

test('browser session uses the dedicated persistent profile and strips credential environment values', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-profile-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const executable = path.join(root, 'runtime', 'chromium', 'chrome-win64', 'chrome.exe');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(executable, 'test executable placeholder');
    let launches = 0, launchOptions, userDataDir;
    const page = { on() {}, async goto(url) { assert.equal(url, 'https://portail-api.meteofrance.fr/'); }, async evaluate() { return null; } };
    const context = { pages: () => [], newPage: async () => page };
    const openSession = createBrowserSession({ root, env: { LOLONAVLOG_CHROME_PATH: executable }, browserEngine: {
        async launchPersistentContext(directory, options) { launches++; userDataDir = directory; launchOptions = options; return context; }
    } });
    const first = await openSession(), second = await openSession();
    assert.equal(first, second);assert.equal(launches, 1);
    assert.equal(userDataDir, path.join(root, 'runtime', 'meteo-france', 'chromium-profile'));
    assert.equal(launchOptions.headless, true);
    assert.equal(launchOptions.env.METEOFRANCE_USERNAME, '');assert.equal(launchOptions.env.METEOFRANCE_PASSWORD, '');
});

test('manual browser session forces the dedicated Météo-France profile to launch visibly', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-visible-profile-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const executable = path.join(root, 'runtime', 'chromium', 'chrome-win64', 'chrome.exe');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(executable, 'test executable placeholder');
    let launchOptions, userDataDir;
    const page = { on() {}, async goto() {}, async evaluate() { return null; } };
    const context = { pages: () => [page] };
    const openSession = createBrowserSession({ root, forceVisible: true, env: { LOLONAVLOG_CHROME_PATH: executable }, browserEngine: {
        async launchPersistentContext(directory, options) { userDataDir = directory; launchOptions = options; return context; }
    } });
    const session = await openSession();
    assert.equal(launchOptions.headless, false);
    assert.equal(session.visible, true);
    assert.equal(userDataDir, path.join(root, 'runtime', 'meteo-france', 'chromium-profile'));
});

test('browser session can relaunch its dedicated profile after the user closes its Chromium window', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-closed-window-profile-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const executable = path.join(root, 'runtime', 'chromium', 'chrome-win64', 'chrome.exe');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(executable, 'test executable placeholder');
    let launches = 0, closeHandler, lastSession;
    const browserEngine = {
        async launchPersistentContext() {
            launches++;
            const page = { on() {}, async goto() {}, async evaluate() { return null; } };
            const context = { pages: () => [page], on(event, handler) { if (event === 'close') closeHandler = handler; } };
            return context;
        }
    };
    const openSession = createBrowserSession({ root, env: { LOLONAVLOG_CHROME_PATH: executable }, browserEngine });
    lastSession = await openSession();
    closeHandler();
    const nextSession = await openSession();
    assert.equal(launches, 2);
    assert.notEqual(nextSession, lastSession);
});

test('manual portal button launches visibly without METEOFRANCE_HEADFUL and uses the dedicated profile', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-manual-visible-flow-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const executable = path.join(root, 'runtime', 'chromium', 'chrome-win64', 'chrome.exe');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(executable, 'test executable placeholder');
    const page = fakePage([]);
    const context = { pages: () => [page], async close() {} };
    let launchCount = 0, launchOptions, userDataDir;
    const browserEngine = {
        async launchPersistentContext(directory, options) {
            launchCount++; userDataDir = directory; launchOptions = options; return context;
        }
    };
    const sessionFactory = createBrowserSession({ root, browserEngine, env: { LOLONAVLOG_CHROME_PATH: executable } });
    const manualSessionFactory = createBrowserSession({ root, browserEngine, env: { LOLONAVLOG_CHROME_PATH: executable }, forceVisible: true });
    const auth = createMeteoFranceAuthenticator({ root, browserEngine, env: { LOLONAVLOG_CHROME_PATH: executable }, sessionFactory, manualSessionFactory });
    assert.deepEqual(await auth.openManualApiKeyPortal(), { destination: 'login' });
    assert.equal(launchCount, 1);
    assert.equal(launchOptions.headless, false);
    assert.equal(userDataDir, path.join(root, 'runtime', 'meteo-france', 'chromium-profile'));
    assert.equal(page.accountClicks, 1);
    assert.equal(page.submissions, 0);
    assert.deepEqual(page.credentialFills, { username: 0, password: 0 });
});

test('manual portal opening replaces only the authenticator-owned headless context with a visible one', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-manual-upgrade-profile-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const page = fakePage([{ status: 200, accessToken: 'manual-headless-test', validityTime: 3600 }]);
    let closed = 0, visibleLaunches = 0;
    const headlessSession = { page, visible: false, getBearer: async () => null, context: { async close() { closed++; } } };
    const visibleSession = { page, visible: true, getBearer: async () => null, context: { async close() {} } };
    const auth = createMeteoFranceAuthenticator({ root, env: {}, sessionFactory: async () => headlessSession,
        manualSessionFactory: async () => { visibleLaunches++; return visibleSession; }, logger: () => {} });
    await auth.beginOperation().getToken();
    assert.deepEqual(await auth.openManualApiKeyPortal(), { destination: 'login' });
    assert.equal(closed, 1);
    assert.equal(visibleLaunches, 1);
    assert.equal(page.accountClicks, 1);
    assert.equal(page.submissions, 0);
});

test('browser session requires a successful OAuth exchange followed by a successful bearer-authenticated portal API response', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-auth-monitor-test-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const executable = path.join(root, 'runtime', 'chromium', 'chrome-win64', 'chrome.exe');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(executable, 'test executable placeholder');
    const listeners = new Map();
    const page = {
        on(name, handler) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(handler); },
        off(name, handler) { listeners.get(name)?.delete(handler); },
        emit(name, value) { for (const handler of [...(listeners.get(name) || [])]) handler(value); },
        async goto() {}, async evaluate() { return false; }
    };
    const context = { pages: () => [page] };
    const openSession = createBrowserSession({ root, env: { LOLONAVLOG_CHROME_PATH: executable }, browserEngine: {
        async launchPersistentContext() { return context; }
    } });
    const session = await openSession();
    const makeResponse = (url, method, status, request = null) => ({
        url: () => url, status: () => status,
        request: () => request || ({ method: () => method })
    });
    const authenticatedRequest = status => {
        const request = {
            url: () => 'https://portail-api.meteofrance.fr/api/am/devportal/session',
            method: () => 'GET',
            headers: () => ({ Authorization: 'Bearer mock-session-value' })
        };
        page.emit('request', request);
        page.emit('response', makeResponse(request.url(), 'GET', status, request));
    };

    authenticatedRequest(200);
    const requestStartedBeforeOAuth = {
        url: () => 'https://portail-api.meteofrance.fr/api/am/devportal/session',
        method: () => 'GET',
        headers: () => ({ Authorization: 'Bearer mock-session-value' })
    };
    page.emit('request', requestStartedBeforeOAuth);
    page.emit('response', makeResponse('https://portail-api.meteofrance.fr/oauth2/token', 'POST', 200));
    let settled = false;
    const wait = session.waitForAuthenticatedPortalState({ timeout: 500 }).then(value => { settled = true; return value; });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(settled, false, 'an authenticated API response that predates the OAuth exchange is not sufficient');
    page.emit('response', makeResponse(requestStartedBeforeOAuth.url(), 'GET', 200, requestStartedBeforeOAuth));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(settled, false, 'a bearer request started before the OAuth exchange is not sufficient even if its response arrives later');
    authenticatedRequest(401);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(settled, false, 'a rejected authenticated API response is not sufficient');
    authenticatedRequest(200);
    assert.equal(await wait, true);
});
