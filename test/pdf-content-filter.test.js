"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const filter = require("../js/pdf-content-filter.mjs");
const { OPS } = require("../node_modules/pdfjs-dist/legacy/build/pdf.mjs");

test("all PDF content filters default enabled and bypass filtering", () => {
    assert.deepEqual(filter.DEFAULT_PDF_FILTERS,
        { images: true, vectors: true, text: true, other: true });
    assert.equal(filter.createPdfOperationsFilter(["images"], filter.DEFAULT_PDF_FILTERS), null);
});

test("families suppress only their visible paint operations and retain support", () => {
    const operatorList = { fnArray: [
        OPS.save, OPS.clip, OPS.constructPath, OPS.paintImageXObject,
        OPS.constructPath, OPS.showText, OPS.shadingFill, OPS.restore
    ], argsArray: new Array(8).fill(null) };
    const families = filter.classifyPdfOperatorList(operatorList,
        filter.createPdfOperationClassifier(OPS));
    assert.deepEqual(families,
        ["support", "support", "support", "images", "vectors", "text", "other", "support"]);
    for (const family of ["images", "vectors", "text", "other"]) {
        const enabled = { ...filter.DEFAULT_PDF_FILTERS, [family]: false };
        const accepts = filter.createPdfOperationsFilter(families, enabled);
        assert.equal(accepts(families.indexOf(family)), false);
        assert.equal(accepts(0), true);
        assert.equal(accepts(1), true);
        assert.equal(accepts(2), true);
        assert.equal(accepts(7), true);
    }
});

test("stateful subgroups classify effective colors and image dimensions", () => {
    const operatorList = { fnArray: [
        OPS.save, OPS.setStrokeRGBColor, OPS.constructPath, OPS.restore,
        OPS.setFillRGBColor, OPS.showText, OPS.paintImageXObject, OPS.paintImageXObject
    ], argsArray: [null, ["#0065b7"], [[OPS.stroke], []], null,
        ["#ff2e37"], [], ["tile"], ["large"]] };
    const analysis = filter.analyzePdfOperatorList(operatorList,
        filter.createPdfOperationClassifier(OPS), id => id === "tile"
            ? { width: 64, height: 64 } : { width: 1492, height: 1420 });
    assert.equal(analysis.subgroups[2], "vector-blue");
    assert.equal(analysis.subgroups[5], "text-warm");
    assert.equal(analysis.subgroups[6], "image-tiles");
    assert.equal(analysis.subgroups[7], "image-large");
    const subgroupState = { ...filter.DEFAULT_PDF_SUBGROUPS, "vector-blue": false };
    const accepts = filter.createPdfOperationsFilter(analysis.families,
        filter.DEFAULT_PDF_FILTERS, analysis.subgroups, subgroupState);
    assert.equal(accepts(2), false);
    assert.equal(accepts(1), true);
    assert.equal(accepts(5), true);
});

test("master switches override subgroups and all masters off suppresses every visible paint", () => {
    const families = ["support", "images", "vectors", "text", "other"];
    const subgroups = [null, "image-tiles", "vector-blue", "text-neutral", null];
    const enabled = { images: false, vectors: false, text: false, other: false };
    const accepts = filter.createPdfOperationsFilter(families, enabled, subgroups);
    assert.deepEqual(families.map((_, index) => accepts(index)), [true, false, false, false, false]);
});

test("page 3 operator families match the inspected PDF.js 6.3.289 stream", async () => {
    const { getDocument } = require("../node_modules/pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(fs.readFileSync(
        path.join(__dirname, "../maps/marseille-2026.pdf"))) });
    try {
        const pdf = await task.promise;
        const page = await pdf.getPage(3);
        const operatorList = await page.getOperatorList();
        const families = filter.classifyPdfOperatorList(operatorList,
            filter.createPdfOperationClassifier(OPS));
        const summary = filter.summarizePdfOperators(operatorList, families, OPS);
        assert.deepEqual({ total: summary.total, images: summary.images, vectors: summary.vectors,
            text: summary.text, other: summary.other, support: summary.support },
        { total: 299804, images: 5840, vectors: 46738, text: 5471, other: 0, support: 241755 });
        assert.equal(summary.operations.clip, 6107);
        assert.equal(summary.operations.constructPath, 52845);
        assert.equal(summary.operations.paintImageXObject, 5840);
        assert.equal(summary.operations.showText, 5471);
        const analysis = filter.analyzePdfOperatorList(operatorList,
            filter.createPdfOperationClassifier(OPS));
        assert.deepEqual({ fills: Object.keys(analysis.paintCounts.fills).length,
            fillPaints: Object.values(analysis.paintCounts.fills).reduce((sum, count) => sum + count, 0),
            strokes: Object.keys(analysis.paintCounts.strokes).length,
            strokePaints: Object.values(analysis.paintCounts.strokes).reduce((sum, count) => sum + count, 0),
            textColors: Object.keys(analysis.paintCounts.text).length,
            textPaints: Object.values(analysis.paintCounts.text).reduce((sum, count) => sum + count, 0) },
        { fills: 28, fillPaints: 16599, strokes: 20, strokePaints: 30139, textColors: 15, textPaints: 5471 });
    } finally {
        await task.destroy();
    }
});
