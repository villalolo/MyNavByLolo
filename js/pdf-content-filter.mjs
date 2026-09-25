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
            families[index] = pendingClip ? "support" : "vectors";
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

export function analyzePdfOperatorList(operatorList, classifier, resolveImage = () => null) {
    const families = classifyPdfOperatorList(operatorList, classifier);
    const subgroups = new Array(families.length).fill(null);
    const counts = Object.fromEntries(Object.keys(DEFAULT_PDF_SUBGROUPS).map(id => [id, 0]));
    const styles = Object.fromEntries(Object.keys(DEFAULT_PDF_SUBGROUPS).map(id => [id, new Set()]));
    let state = { stroke: "#000000", fill: "#000000", lineWidth: 1 };
    const stack = [];
    for (let index = 0; index < operatorList.fnArray.length; index++) {
        const operation = operatorList.fnArray[index];
        const args = operatorList.argsArray[index] ?? [];
        if (operation === classifier.ops.save) stack.push({ ...state });
        else if (operation === classifier.ops.restore) state = stack.pop() ?? state;
        else if (operation === classifier.ops.setStrokeRGBColor) state.stroke = args[0];
        else if (operation === classifier.ops.setFillRGBColor) state.fill = args[0];
        else if (operation === classifier.ops.setLineWidth) state.lineWidth = args[0];

        let subgroup = null;
        if (families[index] === "images") {
            const image = resolveImage(args[0]);
            subgroup = image && image.width <= 64 && image.height <= 64 ? "image-tiles" : "image-large";
            styles[subgroup].add(image ? `${image.width}x${image.height}` : "dimensions inconnues");
        } else if (families[index] === "vectors") {
            const pathOperations = args[0];
            const paintOperation = Array.isArray(pathOperations) ? pathOperations.at(-1) : pathOperations;
            const strokePaint = paintOperation === classifier.ops.stroke || paintOperation === classifier.ops.closeStroke;
            const color = strokePaint ? state.stroke : state.fill;
            subgroup = colorSubgroup(color, VECTOR_COLORS, "vector-other");
            styles[subgroup].add(`${color} / ${strokePaint ? "trait" : "remplissage"} / ${state.lineWidth}`);
        } else if (families[index] === "text") {
            subgroup = colorSubgroup(state.fill, TEXT_COLORS, "text-warm");
            styles[subgroup].add(state.fill);
        }
        if (subgroup) {
            subgroups[index] = subgroup;
            counts[subgroup]++;
        }
    }
    return { families, subgroups, counts,
        styles: Object.fromEntries(Object.entries(styles).map(([id, values]) => [id, [...values].sort()])) };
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
