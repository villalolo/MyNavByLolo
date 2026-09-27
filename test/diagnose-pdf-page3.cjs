"use strict";

// Diagnostic-only structural inventory for maps/marseille-2026.pdf page 3.
// PDF.js has already normalized source color spaces before exposing OPS here.
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { getDocument, OPS } = require("../node_modules/pdfjs-dist/legacy/build/pdf.mjs");
const filter = require("../js/pdf-content-filter.mjs");

const pdfPath = path.join(__dirname, "../maps/marseille-2026.pdf");
const outputPath = path.join(require("node:os").tmpdir(), "pdf-page3-inventory.json");
const nameByOp = Object.fromEntries(Object.entries(OPS).map(([name, value]) => [value, name]));
const PAINT = new Set(["fill", "eoFill", "stroke", "closeStroke", "fillStroke", "eoFillStroke",
  "closeFillStroke", "closeEOFillStroke"]);
const imageNames = new Set(["paintImageXObject", "paintImageMaskXObject", "paintImageMaskXObjectGroup",
  "paintInlineImageXObject", "paintInlineImageXObjectGroup", "paintImageXObjectRepeat",
  "paintImageMaskXObjectRepeat", "paintSolidColorImageMask"]);
const textNames = new Set(["showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"]);
const otherNames = new Set(["shadingFill", "paintXObject"]);
const rgba = c => {
  if (typeof c !== "string") return null;
  const m = c.match(/^#([0-9a-f]{6})$/i);
  if (m) return `#${m[1].toUpperCase()}`;
  const rgb = c.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/i);
  return rgb ? `#${rgb.slice(1).map(v => (+v).toString(16).padStart(2, "0")).join("").toUpperCase()}` : null;
};
function add(map, key, value = 1) { map[key] = (map[key] || 0) + value; }
function stats(a) {
  if (!a.length) return { count: 0, min: null, median: null, max: null, mean: null };
  a.sort((x, y) => x - y);
  return { count: a.length, min: a[0], median: a[Math.floor(a.length / 2)], max: a.at(-1),
    mean: +(a.reduce((s, n) => s + n, 0) / a.length).toFixed(3) };
}
function paintType(op) {
  if (["fill", "eoFill"].includes(op)) return "fill";
  if (["stroke", "closeStroke"].includes(op)) return "stroke";
  if (op?.toLowerCase().includes("fillstroke")) return "fill+stroke";
  return null;
}
function pathMetrics(data, transform) {
  const [, commands, minMax] = data;
  const kinds = [];
  for (const encoded of commands || []) {
    for (let i = 0; i < encoded.length;) {
      const op = encoded[i++];
      if (op === 0) { kinds.push("move"); i += 2; }
      else if (op === 1) { kinds.push("line"); i += 2; }
      else if (op === 2) { kinds.push("curve"); i += 6; }
      else if (op === 3 || op === 4) { kinds.push("curve"); i += 4; }
      else if (op === 5) { kinds.push("rectangle"); i += 4; }
      else if (op === 6) kinds.push("close");
      else break;
    }
  }
  if (!minMax || minMax.length < 4) return { bbox: null, kinds };
  const [x1, y1, x2, y2] = minMax;
  const pts = [[x1,y1],[x1,y2],[x2,y1],[x2,y2]].map(([x,y]) =>
    [transform[0]*x+transform[2]*y+transform[4], transform[1]*x+transform[3]*y+transform[5]]);
  const xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]);
  return { bbox: [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)], kinds };
}
async function main() {
  const started = performance.now();
  const task = getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(3);
    const viewport = page.getViewport({ scale: 1 });
    const listStarted = performance.now();
    const list = await page.getOperatorList();
    const listMs = performance.now() - listStarted;
    const opCounts = {}, familyCounts = { vectors: 0, images: 0, text: 0, other: 0, support: 0 };
    const paints = [], fillColors = {}, strokeColors = {}, textColors = {}, sourceForms = {};
    const lineWidths = {}, dashes = {}, gstates = {}, fonts = {}, images = {};
    let state = { fill: "#000000", stroke: "#000000", width: 1, cap: 0, join: 0,
      dash: "[] 0", matrix: [1, 0, 0, 1, 0, 0], alpha: 1, strokeAlpha: 1, blend: "source-over",
      smask: false, font: null, fontSize: 0, clipDepth: 0 };
    const stack = [];
    let textObject = false;
    for (let i = 0; i < list.fnArray.length; i++) {
      const op = list.fnArray[i], name = nameByOp[op] || `OPS(${op})`, args = list.argsArray[i] || [];
      add(opCounts, name); let family = "support";
      if (name === "constructPath") {
        const action = nameByOp[args[0]] || args[0];
        if (PAINT.has(action)) { family = "vectors"; }
      } else if (imageNames.has(name)) family = "images";
      else if (textNames.has(name)) family = "text";
      else if (otherNames.has(name)) family = "other";
      familyCounts[family]++;

      if (name === "save") stack.push({ ...state, matrix: [...state.matrix] });
      else if (name === "restore") state = stack.pop() || state;
      else if (name === "transform") {
        const [a,b,c,d,e,f] = args;
        const [A,B,C,D,E,F] = state.matrix;
        state.matrix = [A*a+B*c, A*b+B*d, C*a+D*c, C*b+D*d, E*a+F*c+e, E*b+F*d+f];
      } else if (name === "setFillRGBColor") state.fill = rgba(args[0]) || args[0];
      else if (name === "setStrokeRGBColor") state.stroke = rgba(args[0]) || args[0];
      else if (name === "setLineWidth") state.width = args[0];
      else if (name === "setLineCap") state.cap = args[0];
      else if (name === "setLineJoin") state.join = args[0];
      else if (name === "setDash") state.dash = JSON.stringify(args);
      else if (name === "clip") state.clipDepth++;
      else if (name === "beginText") textObject = true;
      else if (name === "endText") textObject = false;
      else if (name === "setFont") { state.font = args[0]; state.fontSize = args[1]; }
      else if (name === "setGState") for (const [key, value] of args[0] || []) {
        if (key === "ca") state.alpha = value;
        if (key === "CA") state.strokeAlpha = value;
        if (key === "BM") state.blend = value;
        if (key === "SMask") state.smask = value;
        if (["ca", "CA", "BM", "SMask", "LW", "LC", "LJ", "D"].includes(key)) add(gstates, `${key}:${JSON.stringify(value)}`);
      }
      if (name === "constructPath") {
        const action = nameByOp[args[0]] || args[0];
        const type = paintType(action), metric = pathMetrics(args, state.matrix);
        if (type) {
          const colors = type === "fill" ? [state.fill] : type === "stroke" ? [state.stroke] : [state.fill, state.stroke];
          if (type !== "stroke") add(fillColors, state.fill);
          if (type !== "fill") add(strokeColors, state.stroke);
          add(lineWidths, state.width); add(dashes, state.dash);
          const [left, top, right, bottom] = metric.bbox || [0,0,0,0];
          paints.push({ index: i, type, colors, bbox: [left, top, right, bottom].map(v => +v.toFixed(3)),
            width: +(right-left).toFixed(3), height: +(bottom-top).toFixed(3),
            area: +((right-left)*(bottom-top)).toFixed(3), rectangular: action === OPS.fill && metric.kinds.includes("rectangle") && metric.kinds.length === 1,
            rectangularCandidate: type === "fill" && (right-left) > 12 && (bottom-top) > 3 &&
              (right-left)/(bottom-top) > 1.7 && (right-left)/(bottom-top) < 15,
            curves: metric.kinds.filter(k => k === "curve").length, lines: metric.kinds.filter(k => k === "line").length,
            pathKinds: metric.kinds, fill: state.fill, stroke: state.stroke, lineWidth: state.width,
            cap: state.cap, join: state.join, dash: state.dash, alpha: state.alpha, strokeAlpha: state.strokeAlpha,
            blend: state.blend, smask: state.smask, clipDepth: state.clipDepth, textObject,
            transform: state.matrix.map(v => +v.toFixed(6)) });
        }
      } else if (family === "text") {
        add(textColors, state.fill);
        const key = JSON.stringify([state.font, state.fontSize, state.fill]);
        fonts[key] = (fonts[key] || 0) + 1;
      } else if (family === "images") {
        const id = args[0];
        const image = null;
        const dim = args.length >= 3 ? `${args[1]}x${args[2]}` : "dimensions-unknown";
        const key = `${name}:${dim}`;
        if (!images[key]) images[key] = { count: 0, ids: [], dimensions: dim, operator: name, kind: null };
        images[key].count++; if (id && images[key].ids.length < 40 && !images[key].ids.includes(id)) images[key].ids.push(id);
      }
    }
    const byColor = {};
    for (const p of paints) for (const color of new Set(p.colors)) {
      (byColor[color] ||= []).push(p);
    }
    const geometry = Object.fromEntries(Object.entries(byColor).map(([color, objects]) => [color, {
      count: objects.length, widths: stats(objects.map(x=>x.width)), heights: stats(objects.map(x=>x.height)),
      bboxAreaSum: +objects.reduce((s,x)=>s+x.area,0).toFixed(2), rectangular: objects.filter(x=>x.rectangular).length,
      fill: objects.filter(x=>x.type!=="stroke").length, stroke: objects.filter(x=>x.type!=="fill").length
    }]));
    const byType = {}; for (const p of paints) add(byType, p.type);
    const whiteMaskCandidates = paints.filter(p => p.type === "fill" && p.fill === "#FFFFFF" && p.rectangularCandidate);
    const report = { source: path.relative(process.cwd(),pdfPath), page:3,
      viewport:{width:viewport.width,height:viewport.height,view:page.view,rotation:page.rotate,userUnit:page.userUnit},
      timingsMs:{operatorList:+listMs.toFixed(1), total:+(performance.now()-started).toFixed(1)},
      totalOperators:list.fnArray.length,operatorCounts:opCounts,familyCounts,
      vectorPaintCount:paints.length,vectorPaintTypes:byType,distinctFillColors:Object.keys(fillColors).length,
      distinctStrokeColors:Object.keys(strokeColors).length,distinctTextColors:Object.keys(textColors).length,
      fillColors,strokeColors,textColors,colorGeometry:geometry,lineWidths,dashPatterns:dashes,
      graphicsStates:gstates,fonts,images:Object.fromEntries(Object.entries(images).map(([key,value])=>[key,{count:value.count,dimensions:value.dimensions,operator:value.operator}])),
      imagePaintOperations:Object.values(images).reduce((s,x)=>s+x.count,0),
      provenanceLimit:"PDF.js operator list colors are normalized RGB; original PDF color-space names and image encoding/mask resources are not exposed here.",
      whiteMaskCandidates};
    fs.mkdirSync(path.dirname(outputPath),{recursive:true});
    fs.writeFileSync(outputPath,JSON.stringify(report));
    console.log(JSON.stringify({outputPath,bytes:fs.statSync(outputPath).size,viewport:report.viewport,
      timingsMs:report.timingsMs,totalOperators:report.totalOperators,operatorCounts:report.operatorCounts,
      familyCounts,vectorPaintCount:paints.length,vectorPaintTypes:byType,fillColors,strokeColors,textColors,
      lineWidths,dashPatterns:dashes,graphicsStates:gstates,fonts,images},null,2));
  } finally { await task.destroy(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
