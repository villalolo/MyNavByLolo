"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const filter = require("../js/pdf-content-filter.mjs");
const { OPS } = require("../node_modules/pdfjs-dist/legacy/build/pdf.mjs");

const colorFixture = () => ({
    fnArray: [OPS.setFillRGBColor, OPS.setStrokeRGBColor,
        OPS.constructPath, OPS.constructPath, OPS.showText],
    argsArray: [["#ffffff"], ["#ffffff"], [OPS.fill, [], new Float32Array([0, 0, 2, 2])],
        [OPS.stroke, [], new Float32Array([0, 0, 2, 2])], []]
});
function analyzed() {
    return filter.analyzePdfOperatorList(colorFixture(), filter.createPdfOperationClassifier(OPS));
}

test("normalized effective RGB has one deterministic uppercase hex representation", () => {
    assert.equal(filter.normalizePdfColor("#ffffff"), "#FFFFFF");
    assert.equal(filter.normalizePdfColor("rgb(0, 111, 185)"), "#006FB9");
    assert.equal(filter.normalizePdfColor("#GFFFFF"), null);
});

test("fill, stroke, and text controls are independent even for the same RGB", () => {
    const analysis = analyzed();
    assert.deepEqual(analysis.paintCounts, {
        fills: { "#FFFFFF": 1 }, strokes: { "#FFFFFF": 1 }, text: { "#FFFFFF": 1 }
    });
    const state = filter.createDetailedPdfFilterState(analysis);
    state.fills["#FFFFFF"] = false;
    const accepts = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(accepts(2), false);
    assert.equal(accepts(3), true);
    assert.equal(accepts(4), true);
    state.fills["#FFFFFF"] = true;
    state.strokes["#FFFFFF"] = false;
    const strokeOnly = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(strokeOnly(2), true);
    assert.equal(strokeOnly(3), false);
    assert.equal(strokeOnly(4), true);
    state.strokes["#FFFFFF"] = true;
    state.text["#FFFFFF"] = false;
    const textOnly = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(textOnly(2), true);
    assert.equal(textOnly(3), true);
    assert.equal(textOnly(4), false);
});

test("vector master gates fills and strokes without changing remembered detail", () => {
    const analysis = analyzed();
    const state = filter.createDetailedPdfFilterState(analysis);
    state.fills["#FFFFFF"] = false;
    state.masters.vectors = false;
    let accepts = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(accepts(2), false);
    assert.equal(accepts(3), false);
    state.masters.vectors = true;
    accepts = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(accepts(2), false);
    assert.equal(accepts(3), true);
    assert.equal(state.fills["#FFFFFF"], false);
});

test("a queued render filter snapshots state instead of following later UI mutations", () => {
    const analysis = analyzed();
    const state = filter.createDetailedPdfFilterState(analysis);
    state.masters.other = false;
    const accepts = filter.createDetailedPdfOperationsFilter(analysis, state);
    state.fills["#FFFFFF"] = false;
    assert.equal(accepts(2), true);
});

test("unchanged effective defaults bypass filtering; signatures are compact and deterministic", () => {
    const analysis = analyzed();
    const first = filter.createDetailedPdfFilterState(analysis);
    const second = filter.createDetailedPdfFilterState(analysis);
    assert.equal(filter.createDetailedPdfOperationsFilter(analysis, first), null);
    assert.equal(filter.detailedPdfFilterSignature(first), filter.detailedPdfFilterSignature(second));
    first.fills["#FFFFFF"] = false;
    assert.notEqual(filter.detailedPdfFilterSignature(first), filter.detailedPdfFilterSignature(second));
    first.fills["#FFFFFF"] = true;
    first.strokes["#FFFFFF"] = false;
    assert.notEqual(filter.detailedPdfFilterSignature(first), filter.detailedPdfFilterSignature(second));
});

test("CODEX-025 tile identity isolates detailed color combinations", async () => {
    const { tileKey } = await import("../js/pdf-tile-renderer.mjs");
    const analysis = analyzed();
    const first = filter.createDetailedPdfFilterState(analysis);
    const second = filter.createDetailedPdfFilterState(analysis);
    const view = { documentId: "chart", page: 3, zoom: 1, width: 2863, height: 1871,
        filterKey: filter.detailedPdfFilterSignature(first) };
    const original = tileKey(view, 0, 0);
    second.fills["#FFFFFF"] = false;
    assert.notEqual(tileKey({ ...view,
        filterKey: filter.detailedPdfFilterSignature(second) }, 0, 0), original);
    assert.equal(tileKey({ ...view,
        filterKey: filter.detailedPdfFilterSignature(first) }, 0, 0), original);
});

test("exact color filters retain support operators and respect simplified-family gates", () => {
    const list = { fnArray: [OPS.save, OPS.setFillRGBColor, OPS.constructPath, OPS.restore],
        argsArray: [null, ["#F5DCE9"], [OPS.fill, [], new Float32Array([0, 0, 2, 2])], null] };
    const analysis = filter.analyzePdfOperatorList(list, filter.createPdfOperationClassifier(OPS));
    const state = filter.createDetailedPdfFilterState(analysis);
    state.subgroups["vector-red"] = false;
    const accepts = filter.createDetailedPdfOperationsFilter(analysis, state);
    assert.equal(accepts(0), true);
    assert.equal(accepts(2), false);
    assert.equal(accepts(3), true);
});
