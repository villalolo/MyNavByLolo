"use strict";
// CODEX-107: the served top toolbar has two rows (map controls, flight information).
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");

const ROW_MAP = ["mapBackgroundLabel", "aromeMapSelect", "zoomOut", "zoomIn", "zoomReset", "zoomIndicator",
    "centerRoute", "ignRefreshVisible", "ignCacheStatus", "ignOfflinePanel", "weatherRefresh", "notamRefresh",
    "pdfDisplayFilters", "calibrateBtn", "quitApp"];
const ROW_INFO = ["windIndicator", "fuelPlanDisplay", "passengerWeightDisplay", "status"];

async function served() {
    const server = createServer({
        root: path.join(__dirname, ".."),
        ignCachePath: path.join(os.tmpdir(), `mynavai-toolbar-served-${process.pid}.mbtiles`)
    });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const [html, css] = await Promise.all([fetch(`${base}/`), fetch(`${base}/css/style.css`)]);
        assert.equal(html.status, 200);
        assert.equal(css.status, 200);
        return { html: await html.text(), css: await css.text() };
    } finally {
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    }
}

function rowBody(html, id) {
    const start = html.indexOf(`<div class="toolbarRow" id="${id}">`);
    assert.ok(start >= 0, `${id} exists`);
    // Rows are not nested, so the row ends where the next row (or the header) starts.
    const next = html.indexOf('<div class="toolbarRow"', start + 1);
    const headerEnd = html.indexOf("</header>", start);
    return html.slice(start, next >= 0 && next < headerEnd ? next : headerEnd);
}

test("served toolbar has two rows with the intended controls, in order, each id once", async () => {
    const { html } = await served();
    const header = html.slice(html.indexOf('<header id="toolbar">'), html.indexOf("</header>"));
    assert.equal((header.match(/class="toolbarRow"/g) || []).length, 2);
    assert.ok(header.indexOf('id="toolbarRowMap"') < header.indexOf('id="toolbarRowInfo"'));
    const rowMap = rowBody(html, "toolbarRowMap"), rowInfo = rowBody(html, "toolbarRowInfo");
    assert.match(rowMap, /<strong>LoloNavLog<\/strong>/);
    for (const [ids, row, other] of [[ROW_MAP, rowMap, rowInfo], [ROW_INFO, rowInfo, rowMap]]) {
        let previous = -1;
        for (const id of ids) {
            const at = row.indexOf(`id="${id}"`);
            assert.ok(at > previous, `${id} is in its row, in order`);
            assert.ok(!other.includes(`id="${id}"`), `${id} is not in the other row`);
            previous = at;
        }
    }
    // #quitApp closes row 1; #status closes row 2.
    assert.ok(rowMap.lastIndexOf("<button") === rowMap.indexOf('<button id="quitApp"'));
    assert.ok(rowInfo.indexOf('id="status"') > rowInfo.indexOf('id="passengerWeightDisplay"'));
    for (const id of [...ROW_MAP, ...ROW_INFO, "windIndicatorText", "windIndicatorArrow"])
        assert.equal((html.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, `${id} appears once`);
    // Separators split logo | Fond | zoom | centre/contextual groups.
    assert.equal((rowMap.match(/class="toolbar-separator"/g) || []).length, 3);
});

test("toolbar CSS: shared height variable, exact remaining height, single-line status, print unchanged", async () => {
    const { css } = await served();
    assert.match(css, /--toolbar-height:\s*\d+px/);
    assert.doesNotMatch(css, /100% - 48px/, "the hard-coded toolbar height is gone");
    assert.match(css, /#toolbar\s*\{[^}]*min-height:\s*var\(--toolbar-height\)/);
    assert.match(css, /#workspace\s*\{[^}]*flex:\s*1 1 0[^}]*min-height:\s*0/);
    assert.match(css, /@media screen\s*\{\s*body:not\(\.navLogPreviewActive\)\s*\{[^}]*flex-direction:\s*column/);
    assert.match(css, /#status\s*\{[^}]*min-width:\s*0[^}]*text-overflow:\s*ellipsis/);
    assert.match(css, /#status\s*\{[^}]*white-space:\s*nowrap/);
    assert.match(css, /#toolbar \[hidden\]\s*\{\s*display:\s*none !important/);
    assert.match(css, /#toolbarRowInfo\s*\{[^}]*border-top:\s*1px solid var\(--border-subtle\)/);
    const print = css.slice(css.indexOf("@media print"));
    assert.match(print, /body > :not\(#navLogPreview\)\s*\{\s*display:\s*none !important/,
        "print still hides the toolbar along with every other body child");
});
