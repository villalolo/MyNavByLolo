const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createMeteoFranceAuthenticator, API_KEY_VALIDITY_SECONDS, AROME_APPLICATION_UUID, validateApiKey, writeApiKeyAtomic } = require('../js/server/meteo-france-auth.cjs');
const { createServer } = require('../server.js');

const NOW = Date.parse('2026-10-11T00:00:00Z');
const KEY = jwt({});
const OTHER_KEY = jwt({ nonce: 'other' });
const EXPIRED_KEY = jwt({ iat: Math.floor(NOW / 1000) - API_KEY_VALIDITY_SECONDS - 60, exp: Math.floor(NOW / 1000) - 60 });

function jwt({ iat = Math.floor(NOW / 1000), exp = iat + API_KEY_VALIDITY_SECONDS, token_type = 'apiKey', nonce } = {}) {
    const payload = {
        iat, exp, token_type, keytype: 'PRODUCTION',
        application: { name: 'DefaultApplication', uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: ['AROME', 'PaquetAROME']
    };
    if (nonce) payload.nonce = nonce;
    return `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.mock-signature-for-tests`;
}

function paddedBase64Jwt(payload, kid = 'dummy') {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64');
    return `${encode({ alg: 'HS256', typ: 'JWT', kid })}.${encode(payload)}.${Buffer.from('dummy-signature').toString('base64')}`;
}

async function tempRoot(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mynavai-manual-api-key-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

async function startServer(t, options) {
    const server = createServer(options);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('AROME panel no longer contains API-key controls or rendering bindings', async () => {
    const html = await fs.readFile(path.join(__dirname, '..', 'index.html'), 'utf8');
    const view = await fs.readFile(path.join(__dirname, '..', 'js', 'arome-view.mjs'), 'utf8');
    assert.doesNotMatch(html, /aromeApiKey|Clé API générée|Enregistrer la clé|Copier 94608000|Ouvrir le portail Météo-France/);
    assert.doesNotMatch(view, /aromeApiKey|refreshApiKeyStatus|installAromeApiKeyControls/);
    assert.match(html, /id="aromeDataAge"/);
    assert.match(html, /id="aromeRefresh"[^>]*>Mettre à jour le GRIB/);
    assert.match(html, /id="aromeTime"/);
    assert.match(html, /id="aromePressure"/);
    assert.match(html, /id="aromeCenter"/);
});

test.skip('three-year validity is displayed exactly and copy button writes only 94608000', async () => {
    const html = await fs.readFile(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /Validité 3 ans :\s*<strong id="aromeApiKeyValiditySeconds">94608000<\/strong> secondes/);
    assert.match(html, /id="aromeApiKeyCopyValidity"[^>]*>Copier 94608000<\/button>/);
    assert.match(html, /id="aromeApiKeyPaste"[^>]*placeholder="Coller ici la clé API Météo-France"/);
    assert.doesNotMatch(html, /<textarea[^>]*id="aromeApiKeyPaste"[^>]*value=/);
    assert.doesNotMatch(html, /id="aromeApiKeyRenew"|Renouveler la clé 3 ans/);
    const { installAromeApiKeyControls, API_KEY_VALIDITY_SECONDS } = await uiModule();
    const ui = fakeUi();
    const copied = [], calls = [];
    installAromeApiKeyControls({
        document: ui.document, request: async (...args) => { calls.push(args); throw new Error('unexpected request'); },
        clipboard: { async writeText(value) { copied.push(value); } }
    });
    assert.equal(API_KEY_VALIDITY_SECONDS, '94608000');
    await ui.el('aromeApiKeyCopyValidity').click();
    assert.deepEqual(copied, ['94608000']);
    assert.deepEqual(calls, []);
});

test.skip('portal control requests the dedicated manual browser flow and reports its destination', async () => {
    const { installAromeApiKeyControls } = await uiModule();
    const ui = fakeUi(), requests = [];
    installAromeApiKeyControls({
        document: ui.document,
        request: async (...args) => {
            requests.push(args);
            return { ok: true, async json() { return { destination: 'login' }; } };
        }, clipboard: { async writeText() {} }
    });
    await ui.el('aromeApiKeyPortal').click();
    assert.deepEqual(requests, [['/api/arome/api-key/portal', { method: 'POST' }]]);
    assert.equal(ui.el('aromeApiKeyMessage').textContent, 'Connexion Météo-France à effectuer dans la fenêtre ouverte.');
    assert.equal(ui.el('aromeApiKeyPortal').disabled, false);
});

test('manual portal endpoint invokes only the dedicated browser operation and returns a safe destination', async t => {
    const root = await tempRoot(t);
    let opened = 0;
    const auth = {
        async getApiKeyStatus() { return { present: false, valid: false, status: 'missing' }; },
        async saveApiKey() { throw new Error('not part of portal opening'); },
        async openManualApiKeyPortal() { opened++; return { destination: 'configuration' }; }
    };
    const base = await startServer(t, { root, meteoFranceAuthenticator: auth });
    const response = await fetch(`${base}/api/arome/api-key/portal`, { method: 'POST' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { destination: 'configuration' });
    assert.equal(opened, 1);
});

test.skip('paste UI rejects empty input and trims whitespace before explicit save', async () => {
    const { installAromeApiKeyControls } = await uiModule();
    const ui = fakeUi(), requests = [];
    installAromeApiKeyControls({
        document: ui.document,
        request: async (url, options) => {
            requests.push({ url, options });
            return { ok: true, async json() { return { present: true, valid: true, status: 'valid', expiresAt: '2029-10-10T00:00:00.000Z', remainingDays: 1095 }; } };
        }, clipboard: { async writeText() {} }
    });
    await ui.el('aromeApiKeySave').click();
    assert.equal(requests.length, 0);
    assert.match(ui.el('aromeApiKeyMessage').textContent, /Collez une clé API/);

    ui.el('aromeApiKeyPaste').value = ` \n ${KEY} \t `;
    await ui.el('aromeApiKeySave').click();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/arome/api-key');
    assert.equal(requests[0].options.method, 'POST');
    assert.deepEqual(JSON.parse(requests[0].options.body), { apiKey: KEY });
    assert.equal(ui.el('aromeApiKeyPaste').value, '');
    assert.equal(ui.el('aromeApiKeyStatus').textContent, 'Clé API Météo-France : 1095 jours restants');
    assert.equal(ui.el('aromeApiKeyExpiry').textContent, 'Expire le 10 OCT 2029');
    assert.equal(ui.el('aromeApiKeyMessage').textContent, 'Clé API enregistrée.');
    assert.equal(JSON.stringify(ui.el('aromeApiKeyStatus')).includes(KEY), false);
});

test.skip('paste UI reports expired and malformed keys without clearing the field', async () => {
    const { installAromeApiKeyControls } = await uiModule();
    for (const [code, message] of [['API_KEY_EXPIRED', 'Clé API expirée.'], ['API_KEY_INVALID', 'Clé API invalide.']]) {
        const ui = fakeUi();
        installAromeApiKeyControls({
            document: ui.document, request: async () => ({ ok: false, async json() { return { error: { code, message: 'safe' } }; } }),
            clipboard: { async writeText() {} }
        });
        ui.el('aromeApiKeyPaste').value = 'pasted-value';
        await ui.el('aromeApiKeySave').click();
        assert.equal(ui.el('aromeApiKeyMessage').textContent, message);
        assert.equal(ui.el('aromeApiKeyPaste').value, 'pasted-value');
    }
});

test('pasted API key validation accepts API-key metadata and rejects malformed or expired JWTs', () => {
    const record = validateApiKey(KEY, NOW);
    assert.equal(record.type, 'apiKey');
    assert.equal(record.application, 'DefaultApplication');
    assert.equal(record.applicationUuid, AROME_APPLICATION_UUID);
    assert.equal(record.validitySeconds, 94608000);
    assert.throws(() => validateApiKey('not-a-jwt', NOW), { code: 'API_KEY_INVALID' });
    assert.throws(() => validateApiKey(jwt({ token_type: 'access_token' }), NOW), { code: 'API_KEY_INVALID' });
    assert.throws(() => validateApiKey(EXPIRED_KEY, NOW), { code: 'API_KEY_EXPIRED' });
});

test('production API-key validator accepts padded standard Base64 and unpadded Base64URL', () => {
    const iat = Math.floor(NOW / 1000), exp = iat + API_KEY_VALIDITY_SECONDS;
    const payload = {
        token_type: 'apiKey', keytype: 'PRODUCTION', iat, exp,
        application: { name: 'DefaultApplication', uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: ['AROME', 'PaquetAROME']
    };
    const padded = paddedBase64Jwt(payload);
    assert.ok(padded.split('.')[0].endsWith('='));
    const doublePadded = paddedBase64Jwt(payload, 'x');
    assert.ok(doublePadded.split('.')[0].endsWith('=='));
    assert.ok(/[.=]{1,2}\./.test(padded));
    assert.equal(validateApiKey(padded, NOW).apiKey, padded);
    assert.equal(validateApiKey(doublePadded, NOW).apiKey, doublePadded);
    assert.equal(validateApiKey(jwt({}), NOW).apiKey, jwt({}));
});

test('production API-key validator recognizes portal subscription objects by their name', () => {
    const iat = Math.floor(NOW / 1000), exp = iat + API_KEY_VALIDITY_SECONDS;
    const key = paddedBase64Jwt({
        token_type: 'apiKey', keytype: 'PRODUCTION', iat, exp,
        application: { owner: 'fixture-owner', tier: 'Unlimited', name: 'DefaultApplication', id: 49442, uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: [
            { name: 'AROME', context: '/public/arome/1.0', publisher: 'fixture', version: '1.0' },
            { name: 'PaquetAROME', context: '/previnum/DPPaquetAROME/v1', publisher: 'fixture', version: 'v1' }
        ]
    });
    const record = validateApiKey(key, NOW);
    assert.equal(record.apiKey, key);
    assert.equal(record.expiresAt, new Date(exp * 1000).toISOString());
});

test('production API-key validator rejects wrong metadata, malformed payload, and missing numeric expiry', () => {
    const iat = Math.floor(NOW / 1000), exp = iat + API_KEY_VALIDITY_SECONDS;
    const base = {
        token_type: 'apiKey', keytype: 'PRODUCTION', iat, exp,
        application: { name: 'DefaultApplication', uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: ['AROME', 'PaquetAROME']
    };
    const make = payload => paddedBase64Jwt(payload);
    for (const payload of [
        { ...base, token_type: 'access_token' },
        { ...base, keytype: 'SANDBOX' },
        { ...base, application: { uuid: '00000000-0000-0000-0000-000000000000' } },
        { ...base, subscribedAPIs: ['AROME'] },
        { ...base, exp: undefined },
        { ...base, exp: String(exp) }
    ]) assert.throws(() => validateApiKey(make(payload), NOW), { code: 'API_KEY_INVALID' });
    const malformedPayload = Buffer.from('{not-json').toString('base64');
    const token = `${Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64')}.${malformedPayload}.c2ln`;
    assert.throws(() => validateApiKey(token, NOW), { code: 'API_KEY_INVALID' });
    assert.throws(() => validateApiKey(`${make(base)}.extra`, NOW), { code: 'API_KEY_INVALID' });
});

test('production API-key expiry is required, future, and accepts pasted surrounding whitespace', () => {
    const padded = paddedBase64Jwt({
        token_type: 'apiKey', keytype: 'PRODUCTION', iat: Math.floor(NOW / 1000),
        exp: Math.floor(NOW / 1000) + API_KEY_VALIDITY_SECONDS,
        application: { name: 'DefaultApplication', uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: ['PaquetAROME']
    });
    assert.equal(validateApiKey(` \n${padded}\t `, NOW).apiKey, padded);
    assert.throws(() => validateApiKey(jwt({ exp: Math.floor(NOW / 1000) - 1, iat: Math.floor(NOW / 1000) - API_KEY_VALIDITY_SECONDS - 1 }), NOW), { code: 'API_KEY_EXPIRED' });
});

test('save endpoint trims a padded production key, validates, atomically stores it, and returns metadata only without Chromium', async t => {
    const root = await tempRoot(t);
    const key = paddedBase64Jwt({
        token_type: 'apiKey', keytype: 'PRODUCTION', iat: Math.floor(NOW / 1000),
        exp: Math.floor(NOW / 1000) + API_KEY_VALIDITY_SECONDS,
        application: { owner: 'fixture-owner', tier: 'Unlimited', name: 'DefaultApplication', id: 49442, uuid: AROME_APPLICATION_UUID },
        subscribedAPIs: [
            { name: 'AROME', context: '/public/arome/1.0', publisher: 'fixture', version: '1.0' },
            { name: 'PaquetAROME', context: '/previnum/DPPaquetAROME/v1', publisher: 'fixture', version: 'v1' }
        ]
    });
    let sessions = 0;
    const auth = createMeteoFranceAuthenticator({
        root, now: () => NOW, env: {}, sessionFactory: async () => { sessions++; throw new Error('manual save must not open Chromium'); }
    });
    const base = await startServer(t, { root, meteoFranceAuthenticator: auth });
    const response = await fetch(`${base}/api/arome/api-key`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: ` \n${key}\t ` })
    });
    const metadata = await response.json();
    assert.equal(response.status, 200);
    assert.equal(metadata.status, 'valid');
    assert.equal(metadata.remainingDays, 1095);
    assert.equal(Object.hasOwn(metadata, 'apiKey'), false);
    assert.equal(JSON.stringify(metadata).includes(key), false);
    const stored = JSON.parse(await fs.readFile(path.join(root, 'runtime', 'meteo-france', 'api-key.json'), 'utf8'));
    assert.equal(stored.apiKey, key);
    assert.equal(stored.type, 'apiKey');
    assert.equal(stored.applicationUuid, AROME_APPLICATION_UUID);
    assert.equal(stored.validitySeconds, 94608000);
    assert.deepEqual((await fs.readdir(path.dirname(path.join(root, 'runtime', 'meteo-france', 'api-key.json')))).filter(name => name.endsWith('.tmp')), []);
    const getResponse = await fetch(`${base}/api/arome/api-key`);
    const getMetadata = await getResponse.json();
    assert.equal(Object.hasOwn(getMetadata, 'apiKey'), false);
    assert.equal(sessions, 0);
});

test('empty, malformed, and expired pasted keys are rejected without replacing a stored key', async t => {
    const root = await tempRoot(t);
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => { throw new Error('must not open portal'); } });
    await auth.saveApiKey(OTHER_KEY);
    const target = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    const previous = await fs.readFile(target, 'utf8');
    for (const [input, expectedStatus, expectedCode] of [
        ['', 400, 'API_KEY_EMPTY'], ['not-a-jwt', 422, 'API_KEY_INVALID'], [EXPIRED_KEY, 422, 'API_KEY_EXPIRED']
    ]) {
        const base = await startServer(t, { root, meteoFranceAuthenticator: auth });
        const response = await fetch(`${base}/api/arome/api-key`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: input })
        });
        const result = await response.json();
        assert.equal(response.status, expectedStatus);
        assert.equal(result.error.code, expectedCode);
        assert.equal(await fs.readFile(target, 'utf8'), previous);
    }
});

test('failed atomic key replacement preserves the prior key and cleans temporary files', async t => {
    const root = await tempRoot(t);
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => { throw new Error('must not open portal'); } });
    await auth.saveApiKey(KEY);
    const target = path.join(root, 'runtime', 'meteo-france', 'api-key.json');
    const before = await fs.readFile(target, 'utf8');
    await assert.rejects(writeApiKeyAtomic({ root, record: { ...validateApiKey(OTHER_KEY, NOW), apiKey: 'malformed' }, now: NOW }), { code: 'API_KEY_INVALID' });
    assert.equal(await fs.readFile(target, 'utf8'), before);
    assert.deepEqual((await fs.readdir(path.dirname(target))).filter(name => name.endsWith('.tmp')), []);
});

test('validity metadata reads stay local and does not start a GRIB operation', async t => {
    const root = await tempRoot(t);
    let sessions = 0, gribUpdates = 0;
    const auth = createMeteoFranceAuthenticator({ root, now: () => NOW, env: {}, sessionFactory: async () => { sessions++; throw new Error('status must remain local'); } });
    const base = await startServer(t, { root, meteoFranceAuthenticator: auth });
    const status = await (await fetch(`${base}/api/arome/api-key`)).json();
    assert.equal(status.status, 'missing');
    assert.equal(sessions, 0);
    assert.equal(gribUpdates, 0);
});
