// PDF.js 6.3.289 content-family classification for Marseille chart page 3.
// Classification uses exported OPS names; it never depends on numeric opcode values.
export const DEFAULT_PDF_FILTERS = Object.freeze({ images: true, vectors: true, text: true, other: true });
export const PDF_SUBGROUPS = Object.freeze({
    images: Object.freeze([
        Object.freeze({ id: "image-tiles", label: "Fond raster principal" }),
        Object.freeze({ id: "image-large", label: "Raster secondaire" })
    ]),
    vectors: Object.freeze([
        Object.freeze({ id: "vector-neutral", label: "Noir / gris" }),
        Object.freeze({ id: "vector-blue", label: "Bleu / cyan" }),
        Object.freeze({ id: "vector-red", label: "Magenta / rouge" }),
        Object.freeze({ id: "vector-green", label: "Vert" }),
        Object.freeze({ id: "vector-other", label: "Autres vecteurs" })
    ]),
    text: Object.freeze([
        Object.freeze({ id: "text-neutral", label: "Texte noir / gris" }),
        Object.freeze({ id: "text-blue-green", label: "Texte bleu / vert" }),
        Object.freeze({ id: "text-warm", label: "Texte rouge / brun" })
    ]),
    other: Object.freeze([])
});

export const DEFAULT_PDF_SUBGROUPS = Object.freeze(Object.fromEntries(
    Object.values(PDF_SUBGROUPS).flat().map(group => [group.id, true])
));

export function normalizePdfColor(color) {
    if (typeof color !== "string") return null;
    const hex = color.match(/^#?([0-9a-f]{6})$/i)?.[1];
    if (hex) return `#${hex.toUpperCase()}`;
    const rgb = color.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
    if (!rgb) return null;
    const values = rgb.slice(1).map(Number);
    if (values.some(value => value > 255)) return null;
    return `#${values.map(value => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

const VECTOR_COLORS = Object.freeze({
    "vector-neutral": new Set(["#141413", "#2c2e35", "#595b61", "#65676c", "#6f7176",
        "#707276", "#7a7c80", "#85878b", "#9b9ca0", "#b0b1b3", "#d8d9da", "#f5f5f6", "#ffffff"]),
    "vector-blue": new Set(["#0089cf", "#00a5e2", "#0065b7", "#0074c0", "#034eaa",
        "#288acc", "#74b9e3", "#9ce3f3", "#a8e8fb", "#abceeb"]),
    "vector-red": new Set(["#a243a2", "#ad44a2", "#f4dae6", "#f5dce9", "#ff2e17",
        "#ff2e37", "#ff2e3e", "#ff7d24", "#ffbfaa"]),
    "vector-green": new Set(["#005828", "#005d29", "#00ab4f", "#36b64b", "#afe1c3", "#dff2e1"])
});

const TEXT_COLORS = Object.freeze({
    "text-neutral": new Set(["#2c2e35", "#595b61", "#6f7176", "#b0b1b3", "#ffffff"]),
    "text-blue-green": new Set(["#005d29", "#0065b7", "#0089cf", "#034eaa"])
});

function colorSubgroup(color, groups, fallback) {
    const normalized = typeof color === "string" ? color.toLowerCase() : "#000000";
    for (const [group, colors] of Object.entries(groups)) {
        if (colors.has(normalized)) return group;
    }
    return fallback;
}

const IMAGE_NAMES = Object.freeze([
    "paintImageMaskXObject", "paintImageMaskXObjectGroup", "paintImageXObject",
    "paintInlineImageXObject", "paintInlineImageXObjectGroup", "paintImageXObjectRepeat",
    "paintImageMaskXObjectRepeat", "paintSolidColorImageMask"
]);

const VECTOR_PAINT_NAMES = Object.freeze([
    "moveTo", "lineTo", "curveTo", "curveTo2", "curveTo3", "closePath", "rectangle",
    "stroke", "closeStroke", "fill", "eoFill", "fillStroke", "eoFillStroke",
    "closeFillStroke", "closeEOFillStroke", "rawFillPath"
]);

const TEXT_PAINT_NAMES = Object.freeze([
    "showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"
]);

// These are independently visible paint operations when present. Form/group,
// annotation, marked-content, graphics-state, color and clipping operations are support.
const OTHER_VISIBLE_NAMES = Object.freeze(["shadingFill", "paintXObject"]);

function values(ops, names) {
    return new Set(names.map(name => ops[name]).filter(Number.isInteger));
}

export function createPdfOperationClassifier(ops) {
    return {
        ops,
        imageOps: values(ops, IMAGE_NAMES),
        vectorPaintOps: values(ops, VECTOR_PAINT_NAMES),
        textPaintOps: values(ops, TEXT_PAINT_NAMES),
        otherVisibleOps: values(ops, OTHER_VISIBLE_NAMES),
        constructPath: ops.constructPath,
        clipOps: values(ops, ["clip", "eoClip"])
    };
}

export function classifyPdfOperatorList(operatorList, classifier) {
    const families = new Array(operatorList.fnArray.length).fill("support");
    let pendingClip = false;
    for (let index = 0; index < operatorList.fnArray.length; index++) {
        const operation = operatorList.fnArray[index];
        if (classifier.clipOps.has(operation)) {
            pendingClip = true;
            continue;
        }
        if (operation === classifier.constructPath) {
            const args = operatorList.argsArray[index] ?? [];
            const pathPaint = paintKind(args[0], classifier.ops);
            families[index] = !pendingClip && (pathPaint || args.length === 0) ? "vectors" : "support";
            pendingClip = false;
        } else if (classifier.imageOps.has(operation)) {
            families[index] = "images";
        } else if (classifier.vectorPaintOps.has(operation)) {
            families[index] = "vectors";
        } else if (classifier.textPaintOps.has(operation)) {
            families[index] = "text";
        } else if (classifier.otherVisibleOps.has(operation)) {
            families[index] = "other";
        }
    }
    return families;
}

function paintKind(operation, ops) {
    if (Array.isArray(operation)) operation = operation.at(-1);
    if ([ops.fill, ops.eoFill, ops.rawFillPath].includes(operation)) return "fill";
    if ([ops.stroke, ops.closeStroke].includes(operation)) return "stroke";
    if ([ops.fillStroke, ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke].includes(operation)) return "fill+stroke";
    return null;
}

export function analyzePdfOperatorList(operatorList, classifier, resolveImage = () => null) {
    const families = classifyPdfOperatorList(operatorList, classifier);
    const subgroups = new Array(families.length).fill(null);
    const counts = Object.fromEntries(Object.keys(DEFAULT_PDF_SUBGROUPS).map(id => [id, 0]));
    const styles = Object.fromEntries(Object.keys(DEFAULT_PDF_SUBGROUPS).map(id => [id, new Set()]));
    const paintTypes = new Array(families.length).fill(null);
    const paintColors = new Array(families.length).fill(null);
    const paintCounts = { fills: {}, strokes: {}, text: {} };
    let state = { stroke: "#000000", fill: "#000000", lineWidth: 1 };
    const stack = [];
    for (let index = 0; index < operatorList.fnArray.length; index++) {
        const operation = operatorList.fnArray[index];
        const args = operatorList.argsArray[index] ?? [];
        if (operation === classifier.ops.save) stack.push({ ...state });
        else if (operation === classifier.ops.restore) state = stack.pop() ?? state;
        else if (operation === classifier.ops.setStrokeRGBColor) state.stroke = normalizePdfColor(args[0]) ?? args[0];
        else if (operation === classifier.ops.setFillRGBColor) state.fill = normalizePdfColor(args[0]) ?? args[0];
        else if (operation === classifier.ops.setLineWidth) state.lineWidth = args[0];

        let subgroup = null;
        if (families[index] === "images") {
            const image = resolveImage(args[0]);
            subgroup = image && image.width <= 64 && image.height <= 64 ? "image-tiles" : "image-large";
            styles[subgroup].add(image ? `${image.width}x${image.height}` : "dimensions inconnues");
        } else if (families[index] === "vectors") {
            const kind = operation === classifier.constructPath ? paintKind(args[0], classifier.ops) : paintKind(operation, classifier.ops);
            if (!kind) continue;
            const fillColor = state.fill, strokeColor = state.stroke;
            const color = kind === "stroke" ? strokeColor : fillColor;
            subgroup = colorSubgroup(color, VECTOR_COLORS, "vector-other");
            paintTypes[index] = kind;
            paintColors[index] = { fill: kind !== "stroke" ? fillColor : null,
                stroke: kind !== "fill" ? strokeColor : null };
            if (kind !== "stroke") addColorCount(paintCounts.fills, fillColor);
            if (kind !== "fill") addColorCount(paintCounts.strokes, strokeColor);
            styles[subgroup].add(`${color} / ${kind} / ${state.lineWidth}`);
        } else if (families[index] === "text") {
            const color = normalizePdfColor(state.fill) ?? state.fill;
            subgroup = colorSubgroup(color, TEXT_COLORS, "text-warm");
            paintTypes[index] = "text";
            paintColors[index] = { text: color };
            addColorCount(paintCounts.text, color);
            styles[subgroup].add(color);
        }
        if (subgroup) {
            subgroups[index] = subgroup;
            counts[subgroup]++;
        }
    }
    return { families, subgroups, counts, paintTypes, paintColors, paintCounts,
        styles: Object.fromEntries(Object.entries(styles).map(([id, values]) => [id, [...values].sort()])) };
}

function addColorCount(counts, color) {
    if (color) counts[color] = (counts[color] ?? 0) + 1;
}

export function createDetailedPdfFilterState(analysis) {
    const all = colors => Object.fromEntries(Object.keys(colors ?? {}).sort().map(color => [color, true]));
    return { masters: { ...DEFAULT_PDF_FILTERS }, subgroups: { ...DEFAULT_PDF_SUBGROUPS },
        fills: all(analysis.paintCounts.fills), strokes: all(analysis.paintCounts.strokes),
        text: all(analysis.paintCounts.text) };
}

function bitsetSignature(values) {
    const entries = Object.entries(values ?? {}).sort(([a], [b]) => a.localeCompare(b));
    let bits = 0n;
    entries.forEach(([, enabled], index) => { if (enabled !== false) bits |= 1n << BigInt(index); });
    return `${entries.length}:${bits.toString(16)}`;
}

export function detailedPdfFilterSignature(state) {
    return ["pdf1", bitsetSignature(state.masters), bitsetSignature(state.subgroups),
        bitsetSignature(state.fills), bitsetSignature(state.strokes), bitsetSignature(state.text)].join("|");
}

export function createDetailedPdfOperationsFilter(analysis, state) {
    // Freeze a render's filter semantics even if the user changes controls while a tile is queued.
    state = Object.fromEntries(Object.entries(state).map(([key, value]) =>
        [key, value && typeof value === "object" ? { ...value } : value]));
    const allEnabled = Object.values(state.masters).every(Boolean) && Object.values(state.subgroups).every(Boolean) &&
        [state.fills, state.strokes, state.text].every(colors => Object.values(colors).every(Boolean));
    if (allEnabled) return null;
    const enabledColor = (kind, color) => {
        const detailed = kind === "fill" ? state.fills : kind === "stroke" ? state.strokes : state.text;
        if (kind === "fill" || kind === "stroke") {
            const group = colorSubgroup(color, VECTOR_COLORS, "vector-other");
            return state.masters.vectors !== false && state.subgroups[group] !== false && detailed[color] !== false;
        }
        const group = colorSubgroup(color, TEXT_COLORS, "text-warm");
        return state.masters.text !== false && state.subgroups[group] !== false && detailed[color] !== false;
    };
    return index => {
        const family = analysis.families[index];
        if (family === "support") return true;
        if (family === "images") {
            if (state.masters.images === false) return false;
            const subgroup = analysis.subgroups[index];
            return !subgroup || state.subgroups[subgroup] !== false;
        }
        if (family === "other") return state.masters.other !== false;
        if (family === "vectors") {
            if (state.masters.vectors === false) return false;
            const colors = analysis.paintColors[index] ?? {};
            const allowed = [];
            if (colors.fill) allowed.push(enabledColor("fill", colors.fill));
            if (colors.stroke) allowed.push(enabledColor("stroke", colors.stroke));
            return allowed.length ? allowed.every(Boolean) : true;
        }
        if (family === "text") return enabledColor("text", analysis.paintColors[index]?.text);
        return true;
    };
}

export function createPdfOperationsFilter(families, enabled, subgroups = null,
    enabledSubgroups = DEFAULT_PDF_SUBGROUPS) {
    if (enabled.images && enabled.vectors && enabled.text && enabled.other &&
        Object.values(enabledSubgroups).every(Boolean)) return null;
    return index => families[index] === "support" ||
        enabled[families[index]] !== false && (!subgroups?.[index] || enabledSubgroups[subgroups[index]] !== false);
}

export function summarizePdfOperators(operatorList, families, ops) {
    const counts = { images: 0, vectors: 0, text: 0, other: 0, support: 0 };
    for (const family of families) counts[family]++;
    const namesByCode = Object.fromEntries(Object.entries(ops).map(([name, code]) => [code, name]));
    const operations = {};
    for (const operation of operatorList.fnArray) {
        const name = namesByCode[operation] ?? `OPS(${operation})`;
        operations[name] = (operations[name] ?? 0) + 1;
    }
    return { total: operatorList.fnArray.length, ...counts, operations };
}
