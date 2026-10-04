"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer, validatePdfFilterProfile } = require("../server.js");

const filterState = (overrides = {}) => ({
    masters: { images: true, vectors: true, text: true, other: true, ...overrides.masters },
    subgroups: { "image-tiles": true, "image-large": true, "vector-neutral": true, "vector-blue": true,
        "vector-red": true, "vector-green": true, "vector-other": true, "text-neutral": true,
        "text-blue-green": true, "text-warm": true, ...overrides.subgroups },
    fills: { "#FFFFFF": true, ...overrides.fills }, strokes: { "#141413": true, ...overrides.strokes },
    text: { "#2C2E35": true, ...overrides.text }
});
const profile = (name = "My Filter", state = filterState()) =>
    ({ format: "mynavai-pdf-filter-profile", version: 1, name, filterState: state });

async function fixture(t) {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "mynavai-filter-test-"));
    const server = createServer({ root });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        fs.rmSync(root, { recursive: true, force: true });
    });
    const request = async (url, options = {}) => {
        const response = await fetch(base + url, { ...options,
            headers: { Connection: "close", ...options.headers } });
        return { status: response.status, data: await response.json() };
    };
    const save = value => request("/api/pdf-filter-profiles", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: value }) });
    return { root, server, base, request, save };
}

test("PDF filter profiles save, load, explicitly update, delete, and persist across restart", async t => {
    const f = await fixture(t);
    const original = profile("My Filter", filterState({ masters: { images: false }, fills: { "#FFFFFF": false },
        strokes: { "#141413": false }, text: { "#2C2E35": false } }));
    const saved = await f.save(original);
    assert.equal(saved.status, 200);
    assert.equal((await f.save(original)).status, 409, "new save never silently overwrites");
    const filename = saved.data.filename;
    assert.deepEqual((await f.request(`/api/pdf-filter-profiles/${filename}`)).data.filterState, original.filterState);

    const liveEdit = profile("My Filter", filterState({ masters: { images: true, vectors: false },
        subgroups: { "vector-blue": false }, fills: { "#FFFFFF": true }, strokes: { "#141413": false },
        text: { "#2C2E35": true } }));
    assert.deepEqual((await f.request(`/api/pdf-filter-profiles/${filename}`)).data.filterState, original.filterState,
        "editing a live client state cannot alter stored data before PUT");
    assert.equal((await f.request(`/api/pdf-filter-profiles/${filename}`, { method: "PUT",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: liveEdit }) })).status, 200);
    assert.deepEqual((await f.request(`/api/pdf-filter-profiles/${filename}`)).data.filterState, liveEdit.filterState);

    const second = await f.save(profile("My Filter 2", filterState({ text: { "#2C2E35": false } })));
    assert.equal(second.status, 200);
    assert.equal((await f.request("/api/pdf-filter-profiles")).data.profiles.length, 2);
    await new Promise(resolve => { f.server.close(resolve); f.server.closeAllConnections(); });
    await new Promise(resolve => f.server.listen(Number(new URL(f.base).port), "127.0.0.1", resolve));
    assert.equal((await f.request("/api/pdf-filter-profiles")).data.profiles.length, 2);
    assert.equal((await f.request(`/api/pdf-filter-profiles/${filename}`, { method: "DELETE" })).status, 200);
    const remaining = (await f.request("/api/pdf-filter-profiles")).data.profiles;
    assert.deepEqual(remaining.map(item => item.name), ["My Filter 2"]);
});

test("PDF profile validation accepts stable dynamic colors and rejects incomplete or unsafe logical state", () => {
    assert.deepEqual(validatePdfFilterProfile(profile()).filterState, filterState());
    assert.throws(() => validatePdfFilterProfile(profile("x", { ...filterState(), fills: { "#fff": false } })));
    assert.throws(() => validatePdfFilterProfile(profile("x", { ...filterState(), masters: { images: true } })));
    assert.throws(() => validatePdfFilterProfile(profile("x", { ...filterState(), subgroups: { ...filterState().subgroups,
        "vector-blue": "false" } })));
});
