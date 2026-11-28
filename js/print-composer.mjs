import { MAP_PRINT_DOCUMENT_CSS } from "./map-print.mjs";
import { APPLICATION_TITLE, setTemporaryPrintTitle } from "./document-title.mjs";

export const PRINT_DOCUMENTS = Object.freeze([
    { key: "navlog", title: "Fiche de navigation / NavLog", page: "navlog" },
    { key: "weather", title: "Météo METAR / TAF", page: "portrait" },
    { key: "notam", title: "NOTAM", page: "portrait" },
    { key: "aircraft", title: "Données appareil", page: "portrait" },
    { key: "map", title: "Carte SIA", page: "map", background: "aviation-pdf" },
    { key: "satelliteMap", title: "Carte satellite IGN", page: "map", background: "ign-satellite" },
    { key: "calculations", title: "Feuille de calculs", page: "calculations" }
]);
export const PRINT_CALCULATION_SECTIONS = Object.freeze(["navigationCalculations", "fuelEstimate"]);
export const DEFAULT_PRINT_SELECTION = Object.freeze(["navlog", "map"]);
// "Carte SIA" always prints with this saved profile; it is not offered a second time as a profile map.
export const SIA_PRINT_FILTER_FILENAME = "carte-SIA.json";
export const PRINT_MAP_ANNOTATIONS = Object.freeze(["timing", "pois", "cm"]);

export function printAnnotationKey(mapKey, annotation) {
    if (!PRINT_MAP_ANNOTATIONS.includes(annotation)) throw new TypeError("Option d'annotation inconnue.");
    return `annotation:${mapKey}:${annotation}`;
}

export function printAnnotationOwner(key) {
    if (typeof key !== "string" || !key.startsWith("annotation:")) return null;
    const split = key.lastIndexOf(":");
    const annotation = key.slice(split + 1), owner = key.slice("annotation:".length, split);
    return PRINT_MAP_ANNOTATIONS.includes(annotation) && owner ? owner : null;
}

export function migrateLegacyPoiPrintSelection(selection, mapKeys = ["map", "satelliteMap"]) {
    if (!selection.has("pois")) return false;
    for (const mapKey of mapKeys) selection.add(printAnnotationKey(mapKey, "pois"));
    selection.delete("pois");
    return true;
}

// CODEX-106: « Imprimer l'aller et le retour » prints these documents twice, outbound then return.
export const PRINT_RETURN_TRIP = "returnTrip";
export const RETURN_TRIP_MIN_WAYPOINTS = 2;
export function isReturnTripDocument(key) {
    return key === "navlog" || key === "map" || key === "satelliteMap" ||
        (typeof key === "string" && key.startsWith("profile:"));
}
// The document a return (or forced-outbound) copy belongs to: "map:return" → "map".
export function printBaseKey(key) {
    return typeof key === "string" ? key.replace(/:(return|outbound)$/, "") : key;
}
// One cache entry per actual direction. Within one print context the live direction is fixed, so a
// document built in the live direction keeps its plain key: ticking the box with Route inverse off
// builds only the ":return" copies, and the outbound documents stay cached.
function directedCacheKey(key, reverse, liveReverse) {
    return reverse === liveReverse ? key : `${key}:${reverse ? "return" : "outbound"}`;
}

export function orderedPrintDocuments(selection, profiles = [], { returnTrip = selection.has(PRINT_RETURN_TRIP),
    liveReverse = false } = {}) {
    const maps = profiles.map(profile => ({ key: `profile:${profile.filename}`,
        title: `Carte — ${profile.name}`, page: "map", background: "aviation-pdf", profile }));
    const all = [...PRINT_DOCUMENTS.slice(0, 6), ...maps, PRINT_DOCUMENTS[6]];
    const selected = all.filter(item => item.key === "calculations"
        ? selection.has("calculations") || PRINT_CALCULATION_SECTIONS.some(key => selection.has(key))
        : selection.has(item.key));
    if (!returnTrip) return selected;
    // Outbound = normal stored order, return = reversed order, whatever « Route inverse » shows.
    return selected.flatMap(item => !isReturnTripDocument(item.key) ? [item] : [
        { ...item, baseKey: item.key, direction: "outbound", reverse: false,
            cacheKey: directedCacheKey(item.key, false, liveReverse) },
        { ...item, key: `${item.key}:return`, title: `${item.title} — retour`, baseKey: item.key,
            direction: "return", reverse: true, cacheKey: directedCacheKey(item.key, true, liveReverse) }
    ]);
}

// Documents whose PDF view follows the captured interactive map view (CODEX-102), both directions.
export function isViewportMapDocument(key) {
    const base = printBaseKey(key);
    return base === "map" || (typeof base === "string" && base.startsWith("profile:"));
}

export function resolvePrintMapConfiguration(item, activeBackground) {
    if (item?.profile) return { background: "aviation-pdf", profile: item.profile };
    if (item?.background === "ign-satellite" || item?.key === "satelliteMap")
        return { background: "ign-satellite", profile: null };
    if (item?.key === "map" || item?.background === "aviation-pdf" || item?.background === "active")
        return { background: "aviation-pdf", profile: null, filterFilename: SIA_PRINT_FILTER_FILENAME };
    throw new Error("Fond de carte indisponible pour cette section d'impression.");
}

export function renderPrintMapSection(configuration, renderers) {
    const renderer = renderers?.[configuration?.background];
    if (typeof renderer !== "function") throw new Error("Rendu de fond indisponible pour cette section d'impression.");
    return renderer(configuration);
}

// Keep both calculation sections in one flowing document. The legacy key is accepted
// for callers that still select the former combined worksheet option.
export function selectCalculationPrintSections(worksheet, selection) {
    const includeNavigation = selection.has("calculations") || selection.has("navigationCalculations");
    const includeFuel = selection.has("calculations") || selection.has("fuelEstimate");
    for (const child of [...worksheet.children]) {
        const section = child.dataset?.calculationPrintSection;
        if ((section === "navigation" && !includeNavigation) || (section === "fuel" && !includeFuel)) child.remove();
    }
    const first = worksheet.children[0];
    if (first) first.dataset.calculationPrintFirst = "true";
    return worksheet;
}

// Session-only selection, shared by preview and final print. No application data is held here.
export class PrintCompositionState {
    constructor() {
        this.selection = new Set([...DEFAULT_PRINT_SELECTION,
            printAnnotationKey("map", "timing"), printAnnotationKey("satelliteMap", "timing")]);
        this.profiles = [];
        this.profileAnnotationsInitialized = new Set();
        this.cache = new Map();
        this.pending = new Map();
        this.version = 0;
        this.contextKey = null;
        this.mapContextKey = undefined;
        this.result = null;
    }
    dropOwner(owner) {
        for (const store of [this.cache, this.pending])
            for (const key of [...store.keys()]) if (printBaseKey(key) === owner) store.delete(key);
    }
    select(key, included) {
        if (key === "pois") {
            const owners = ["map", "satelliteMap", ...this.profiles.map(profile => `profile:${profile.filename}`)];
            for (const owner of owners) {
                const annotationKey = printAnnotationKey(owner, "pois");
                if (included) this.selection.add(annotationKey); else this.selection.delete(annotationKey);
                this.dropOwner(owner);
            }
        } else if (included) this.selection.add(key); else this.selection.delete(key);
        const owner = printAnnotationOwner(key);
        if (owner) this.dropOwner(owner);
        this.version++;
        this.result = null;
    }
    invalidateDocument(key) {
        if (!this.selection.has(key) && !this.cache.has(key) && !this.pending.has(key)) return false;
        this.cache.delete(key); this.pending.delete(key); this.version++; this.result = null;
        return true;
    }
    reconcileProfiles(profiles) {
        this.profiles = profiles;
        for (const key of this.cache.keys()) if (key.startsWith("profile:")) this.cache.delete(key);
        for (const key of this.pending.keys()) if (key.startsWith("profile:")) this.pending.delete(key);
        const present = new Set(profiles.map(profile => `profile:${profile.filename}`));
        migrateLegacyPoiPrintSelection(this.selection, ["map", "satelliteMap", ...present]);
        for (const owner of present) {
            if (this.profileAnnotationsInitialized.has(owner)) continue;
            this.selection.add(printAnnotationKey(owner, "timing"));
            this.profileAnnotationsInitialized.add(owner);
        }
        const removed = [];
        for (const key of this.selection) {
            if (key.startsWith("profile:") && !present.has(key)) {
                removed.push(key); this.selection.delete(key); this.cache.delete(key);
            } else if (printAnnotationOwner(key)?.startsWith("profile:") &&
                !present.has(printAnnotationOwner(key))) {
                this.selection.delete(key);
            }
        }
        for (const owner of this.profileAnnotationsInitialized)
            if (!present.has(owner)) this.profileAnnotationsInitialized.delete(owner);
        this.version++;
        this.result = null;
        return removed;
    }
    invalidate(key) {
        if (this.contextKey === key) return false;
        this.contextKey = key;
        this.version++;
        this.cache.clear();
        this.pending.clear();
        this.result = null;
        return true;
    }
    // CODEX-102: the printed "current viewport" maps (Carte SIA and saved-profile maps) depend on the
    // captured map view. Their own key lets a re-framed view rebuild only those documents.
    syncMapKey(mapKey) {
        if (mapKey === undefined || mapKey === this.mapContextKey) return false;
        this.mapContextKey = mapKey;
        for (const store of [this.cache, this.pending])
            for (const key of [...store.keys()]) if (isViewportMapDocument(key)) store.delete(key);
        this.version++;
        this.result = null;
        return true;
    }
    async generate(builders, getKey, { force = false, getMapKey = null, getReturnTrip = null } = {}) {
        this.invalidate(getKey());
        if (getMapKey) this.syncMapKey(getMapKey());
        const mapKey = this.mapContextKey;
        const mapKeyCurrent = () => !getMapKey || mapKey === getMapKey();
        migrateLegacyPoiPrintSelection(this.selection,
            ["map", "satelliteMap", ...this.profiles.map(profile => `profile:${profile.filename}`)]);
        if (force) { this.cache.clear(); this.pending.clear(); }
        const token = ++this.version;
        const key = this.contextKey;
        const selection = new Set(this.selection);
        const documents = [], errors = [], removed = [];
        const trip = getReturnTrip?.() ?? { available: true, liveReverse: false };
        const order = orderedPrintDocuments(selection, this.profiles, {
            returnTrip: selection.has(PRINT_RETURN_TRIP) && trip.available !== false,
            liveReverse: Boolean(trip.liveReverse) });
        for (const item of order) {
            if (token !== this.version) return null;
            const cacheKey = item.cacheKey ?? item.key;
            try {
                let node = this.cache.get(cacheKey);
                if (!node) {
                    const builder = item.profile ? builders.profile : builders[item.baseKey ?? item.key];
                    let pending = this.pending.get(cacheKey);
                    if (!pending) {
                        pending = Promise.resolve().then(() => builder(item, selection));
                        this.pending.set(cacheKey, pending);
                    }
                    let currentPending = false;
                    try { node = await pending; currentPending = this.pending.get(cacheKey) === pending; }
                    finally { if (this.pending.get(cacheKey) === pending) this.pending.delete(cacheKey); }
                    if (currentPending && key === this.contextKey && key === getKey() &&
                        (!isViewportMapDocument(item.key) || mapKeyCurrent())) this.cache.set(cacheKey, node);
                    if (token !== this.version || key !== getKey() || !mapKeyCurrent()) return null;
                }
                documents.push({ ...item, node });
            } catch (error) {
                if (token !== this.version) return null;
                if (item.profile && error.missingProfile) {
                    const owner = item.baseKey ?? item.key;
                    if (!this.selection.has(owner)) continue; // already removed through its outbound copy
                    this.selection.delete(owner);
                    this.profiles = this.profiles.filter(p => p.filename !== item.profile.filename);
                    this.dropOwner(owner);
                    removed.push(`Carte — ${item.profile.name}`);
                } else errors.push({ ...item, message: error.message || String(error) });
            }
        }
        if (token !== this.version || key !== getKey() || !mapKeyCurrent()) return null;
        this.result = { documents, errors, removed };
        return this.result;
    }
}

// Reuse the current NavLog print CSS verbatim, including its table and ATIS geometry.
// Print rules are also applied on screen inside the isolated preview document.
export function sharedDocumentStyles(doc) {
    const text = [];
    for (const sheet of doc.styleSheets) {
        if (!sheet.href || !/\/css\/(style|calculations)\.css(?:\?|$)/.test(sheet.href)) continue;
        const calculations = /calculations\.css/.test(sheet.href);
        for (const rule of sheet.cssRules) {
            if (rule.conditionText === "print") text.push(...[...rule.cssRules].map(r => r.cssText));
            else if (rule.type === 6 || calculations) text.push(rule.cssText);
        }
    }
    return text.join("\n") + MAP_PRINT_DOCUMENT_CSS + PRINT_COMPOSITION_DOCUMENT_CSS;
}

export const PRINT_COMPOSITION_DOCUMENT_CSS = `
    @page navlog { size:A4 landscape; margin:12mm; }
    @page portrait { size:A4 portrait; margin:12mm; }
    @page map { size:A4 landscape; margin:12mm; }
    html,body { margin:0; font-family:Arial,sans-serif; line-height:normal; }
    .printDocument { box-sizing:border-box; width:273mm; margin:0 auto 24px; background:white; color:black; }
    .printDocument[data-page="portrait"], .printDocument[data-page="calculations"] { width:186mm; }
    .printDocument[data-page="navlog"] { page:navlog; }
    .printDocument[data-page="portrait"] { page:portrait; }
    .printDocument[data-page="map"] { page:map; }
    .printDocument[data-page="calculations"] { page:calculations; }
    #calculationWorksheet [data-calculation-print-first="true"] { margin-top:0 !important; }
    .printDocumentLabel { margin:0 0 12px; padding:8px; background:#eee; font-size:12pt; }
    .printWeather h1, .printAircraft h1 { font-size:16pt; margin:0 0 4mm; }
    .printWeather, .printAircraft { font-size:10pt; }
    .printWeather h2 { font-size:12pt; margin:0 0 3mm; }
    .printWeather h3 { font-size:10pt; margin:2mm 0; }
    .printWeather .weatherCard { border:1px solid #aaa; padding:3mm; margin:4mm 0; break-inside:avoid; }
    .printWeather .weatherProducts { display:block; }
    .printWeather pre { white-space:pre-wrap; overflow-wrap:anywhere; font-size:9pt; margin:2mm 0; }
    .printWeather .weatherDecoded { white-space:pre-line; line-height:1.4; }
    .printWeather .weatherRawLabel { font-size:9pt; font-weight:bold; }
    .printWeather .weatherUsedFor { font-size:9pt; }
    .printNotam { color:#111; font-size:9pt; }
    .printNotam h1 { margin:0 0 3mm; font-size:16pt; }
    .printNotam h2 { margin:0; font-size:10pt; overflow-wrap:anywhere; }
    .printNotamStale, .printNotamEmpty { margin:0 0 2mm; font-size:8.5pt; }
    .printNotamStale { font-weight:700; }
    .printNotamBlock { margin:0 0 2mm; padding:1.6mm 2mm; border:0.2mm solid #aaa; }
    .printNotamBlockHeader { break-inside:avoid; break-after:avoid; }
    .printNotamReferences { margin:0.6mm 0 1mm; font-size:8pt; font-weight:700; }
    .printNotamRaw { margin:1mm 0 0; white-space:pre-wrap; overflow-wrap:anywhere; word-break:normal; font:8pt/1.28 Consolas,monospace; orphans:3; widows:3; }
    .printAircraft dl { display:grid; grid-template-columns:1fr 1fr; gap:3mm; }
    .printAircraft dt { font-weight:bold; }
    .printAircraft dd { margin:0; }
    @media print {
        html,body { background:white; }
        .printDocument { width:auto !important; margin:0 !important; box-shadow:none; }
        .printDocument + .printDocument { break-before:page; }
        .printDocumentLabel { display:none !important; }
        .printDocument h1, .printDocument h2, .printDocument h3 { break-after:avoid; }
        .printWeather .weatherProduct, .printAircraft dl { break-inside:avoid; }
        .printNotam h1 { break-after:avoid; }
        .printNotamShort { break-inside:avoid; }
        .printNotamBlockHeader { break-inside:avoid; break-after:avoid; }
        .printNotamRaw { overflow:visible; }
    }`;

export function composePrintDocument(doc, documents, styles, documentTitle = APPLICATION_TITLE) {
    doc.documentElement.lang = "fr";
    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.title = documentTitle;
    const style = doc.createElement("style"); style.textContent = styles; doc.head.appendChild(style);
    const root = doc.createElement("section"); root.id = "navLogPreview";
    const content = doc.createElement("div"); content.id = "navLogPreviewContent";
    root.appendChild(content); doc.body.appendChild(root);
    for (const item of documents) {
        const section = doc.createElement("article");
        section.className = "printDocument"; section.dataset.printDocument = item.key; section.dataset.page = item.page;
        const label = doc.createElement("h2"); label.className = "printDocumentLabel"; label.textContent = item.title;
        section.appendChild(label);
        section.appendChild(doc.importNode(item.node, true));
        content.appendChild(section);
    }
    return root;
}

export function printComposedFrame(doc, frame, printTitle) {
    const frameWindow = frame.contentWindow;
    const frameDocument = frame.contentDocument;
    const restoreMainTitle = setTemporaryPrintTitle(doc, printTitle);
    const session = {
        active: true,
        cleanup() {
            if (!this.active) return;
            this.active = false;
            frameWindow?.removeEventListener?.("afterprint", this.cleanup);
            restoreMainTitle();
        }
    };
    session.cleanup = session.cleanup.bind(session);
    try {
        frameDocument.title = doc.title;
        frameWindow.addEventListener("afterprint", session.cleanup, { once: true });
        frameWindow.focus();
        frameWindow.print();
    } catch (error) {
        session.cleanup();
        throw error;
    }
    return session;
}

export function buildAircraftPrintSummary(doc, aircraft) {
    if (!aircraft) throw new Error("Aucun profil avion sélectionné. Sélectionnez un appareil ou retirez ce document.");
    const section = doc.createElement("section"); section.className = "printAircraft";
    const heading = doc.createElement("h1"); heading.textContent = "DONNÉES APPAREIL"; section.appendChild(heading);
    const dl = doc.createElement("dl"); section.appendChild(dl);
    for (const [label, value] of Object.entries(aircraft)) {
        const dt = doc.createElement("dt"); dt.textContent = label;
        const dd = doc.createElement("dd"); dd.textContent = value || "—";
        dl.append(dt, dd);
    }
    return section;
}

export function buildNotamPrintDocument(doc, { evaluations = [], stale = false, emptyMessage = "Aucun NOTAM correspondant aux filtres actifs." } = {}) {
    const section = doc.createElement("section"); section.className = "printNotam";
    const heading = doc.createElement("h1"); heading.textContent = "NOTAM"; section.appendChild(heading);
    if (stale) {
        const warning = doc.createElement("p"); warning.className = "printNotamStale";
        warning.textContent = "Trajet modifié — briefing NOTAM conservé sans actualisation."; section.appendChild(warning);
    }
    if (!evaluations.length) {
        const empty = doc.createElement("p"); empty.className = "printNotamEmpty"; empty.textContent = emptyMessage;
        section.appendChild(empty); return section;
    }
    for (const evaluation of evaluations) {
        const item = evaluation?.item || {};
        const block = doc.createElement("article"); block.className = "printNotamBlock";
        block.dataset.status = evaluation?.status || "visible";
        const rawText = String(item.rawText ?? "");
        if (rawText.length <= 360) block.classList.add("printNotamShort");
        const header = doc.createElement("header"); header.className = "printNotamBlockHeader";
        const id = doc.createElement("h2"); id.textContent = String(item.officialId || "NOTAM sans identifiant"); header.appendChild(id);
        const references = evaluation?.publicationReferences || [];
        if (references.length) {
            const referenceList = doc.createElement("p"); referenceList.className = "printNotamReferences";
            referenceList.textContent = references.map(reference => reference.displayReference || reference.label).filter(Boolean).join(" · ");
            if (referenceList.textContent) header.appendChild(referenceList);
        }
        block.appendChild(header);
        const raw = doc.createElement("pre"); raw.className = "printNotamRaw";
        // The original SOFIA text contains the complete official A)/Q)/D)/E)/F)/G) fields.
        // Never use the parsed single-line E) value when rawText is available.
        raw.textContent = rawText;
        block.appendChild(raw); section.appendChild(block);
    }
    return section;
}

export function installPrintComposer({ doc = document, builders, getKey, getMapKey = null, getReturnTrip = null,
    listProfiles, getPrintTitle = () => APPLICATION_TITLE }) {
    const state = new PrintCompositionState();
    const choices = doc.getElementById("printDocumentSelection"), profileChoices = doc.getElementById("printFilterProfiles");
    const status = doc.getElementById("printCompositionStatus"), errors = doc.getElementById("printCompositionErrors");
    const preview = doc.getElementById("printCompositionPreview"), printButton = doc.getElementById("printComposedDocuments");
    const refreshButton = doc.getElementById("refreshPrintPreview");
    let frame = null, ready = false, task = 0, activePrintSession = null;
    const nativeRoot = doc.createElement("section"); nativeRoot.id = "composedPrintRoot"; doc.body.appendChild(nativeRoot);
    const nativeStyle = doc.createElement("style"); nativeStyle.media = "print"; doc.head.appendChild(nativeStyle);
    const nativeOverrides = `body.printCompositionNative > :not(#composedPrintRoot) {display:none !important;}
        body.printCompositionNative > #composedPrintRoot {display:block !important;}`;
    function clearPreview(message) {
        activePrintSession?.cleanup(); activePrintSession = null;
        ready = false; printButton.disabled = true;
        preview.replaceChildren(); nativeRoot.replaceChildren(); frame = null;
        preview.style.height = "";
        status.textContent = message;
    }
    function syncReturnTripAvailability() {
        const input = choices.querySelector(`[data-print-item="${PRINT_RETURN_TRIP}"]`);
        if (!input) return;
        const available = getReturnTrip?.().available !== false;
        input.disabled = !available;
        const hint = doc.getElementById("printReturnTripHint");
        if (hint) hint.hidden = available;
    }
    function syncAnnotationAvailability() {
        for (const group of choices.querySelectorAll("[data-print-annotations-for]")) {
            const parent = [...choices.querySelectorAll("[data-print-item]")]
                .find(input => input.dataset.printItem === group.dataset.printAnnotationsFor);
            group.disabled = !parent?.checked;
        }
    }
    function paintProfileChoices() {
        profileChoices.replaceChildren();
        for (const profile of state.profiles) {
            const owner = `profile:${profile.filename}`;
            const option = doc.createElement("div"); option.className = "printProfileOption";
            const label = doc.createElement("label"), input = doc.createElement("input");
            input.type = "checkbox"; input.dataset.printItem = owner;
            input.checked = state.selection.has(input.dataset.printItem);
            label.append(input, doc.createTextNode(` Carte — ${profile.name} + navigation`)); option.appendChild(label);
            const annotations = doc.createElement("fieldset"); annotations.className = "printMapAnnotations";
            annotations.dataset.printAnnotationsFor = owner;
            const legend = doc.createElement("legend"); legend.textContent = `Annotations — ${profile.name}`;
            annotations.appendChild(legend);
            for (const [key, title] of [["timing", "Marques de temps"], ["pois", "POI"], ["cm", "Cm — Cap magnétique"]]) {
                const annotationLabel = doc.createElement("label"), annotationInput = doc.createElement("input");
                annotationInput.type = "checkbox"; annotationInput.dataset.printItem = printAnnotationKey(owner, key);
                annotationInput.checked = state.selection.has(annotationInput.dataset.printItem);
                annotationLabel.append(annotationInput, doc.createTextNode(title)); annotations.appendChild(annotationLabel);
            }
            option.appendChild(annotations); profileChoices.appendChild(option);
        }
        for (const input of choices.querySelectorAll("[data-print-item]")) input.checked = state.selection.has(input.dataset.printItem);
        syncAnnotationAvailability();
        syncReturnTripAvailability();
    }
    function fitPreview() {
        if (!frame) return;
        const width = 273 * 96 / 25.4;
        frame.style.width = `${width}px`;
        frame.style.height = "1px";
        const height = Math.ceil(Math.max(frame.contentDocument.documentElement.scrollHeight,
            frame.contentDocument.body.scrollHeight)) + 1;
        const scale = Math.min(1, preview.clientWidth / width);
        frame.style.height = `${height}px`;
        frame.style.transform = `scale(${scale})`;
        preview.style.height = `${height * scale}px`;
    }
    async function refresh({ profiles = false, force = false } = {}) {
        const localTask = ++task;
        clearPreview("Préparation de l’aperçu…"); errors.replaceChildren();
        try {
            if (profiles) {
                let result;
                try { result = await listProfiles(); }
                catch (error) {
                    const message = doc.createElement("p"); message.className = "printCompositionError";
                    message.textContent = `Liste des filtres indisponible : ${error.message}`; errors.appendChild(message);
                }
                if (localTask !== task) return;
                if (result) state.reconcileProfiles(result.profiles.filter(profile => profile.filename !== SIA_PRINT_FILTER_FILENAME));
                paintProfileChoices();
            }
            syncReturnTripAvailability();
            const result = await state.generate(builders, getKey, { force, getMapKey, getReturnTrip });
            if (localTask !== task) return;
            if (!result) { clearPreview("Les données ont changé. Actualisez l’aperçu."); return; }
            paintProfileChoices();
            for (const item of result.errors) {
                const message = doc.createElement("p"); message.className = "printCompositionError";
                message.textContent = `${item.title} : ${item.message}`; errors.appendChild(message);
            }
            if (!result.documents.length) {
                status.textContent = result.errors.length ? "Aucun document disponible. Retirez les éléments indisponibles ou actualisez leurs données." : "Sélectionnez au moins un document.";
                return;
            }
            frame = doc.createElement("iframe"); frame.title = "Aperçu du dossier sélectionné";
            frame.className = "printCompositionFrame"; preview.appendChild(frame);
            const styles = sharedDocumentStyles(doc);
            composePrintDocument(frame.contentDocument, result.documents, styles, getPrintTitle());
            await Promise.all([...frame.contentDocument.images].map(img => img.decode()));
            await frame.contentDocument.fonts.ready;
            if (localTask !== task) return;
            fitPreview();
            nativeRoot.replaceChildren(doc.importNode(frame.contentDocument.getElementById("navLogPreview"), true));
            nativeStyle.textContent = styles + nativeOverrides;
            ready = result.errors.length === 0; printButton.disabled = !ready;
            status.textContent = result.errors.length ? "Documents disponibles conservés dans l’aperçu. Retirez les éléments indisponibles avant d’imprimer." : `Aperçu à jour — ${result.documents.length} document(s) sélectionné(s).`;
            if (result.removed.length) status.textContent += ` Profils supprimés retirés : ${result.removed.join(", ")}.`;
        } catch (error) {
            if (localTask !== task) return;
            clearPreview(`Aperçu indisponible : ${error.message}`);
        }
    }
    choices.addEventListener("change", event => {
        const input = event.target;
        if (!input.dataset.printItem) return;
        state.select(input.dataset.printItem, input.checked);
        syncAnnotationAvailability();
        if (input.dataset.printItem === "navigationCalculations" || input.dataset.printItem === "fuelEstimate")
            state.invalidateDocument("calculations");
        refresh();
    });
    refreshButton.addEventListener("click", () => refresh({ profiles: true, force: true }));
    printButton.addEventListener("click", async () => {
        if (!ready || !frame || activePrintSession?.active) return;
        if (getKey() !== state.contextKey) { invalidate(); return; }
        if (getMapKey && getMapKey() !== state.mapContextKey) { refresh(); return; }
        const printingFrame = frame, printingTask = task;
        try {
            await printingFrame.contentDocument.fonts.ready;
            if (!ready || printingTask !== task || printingFrame !== frame) return;
            if (getKey() !== state.contextKey) { invalidate(); return; }
            const printTitle = getPrintTitle();
            activePrintSession = printComposedFrame(doc, printingFrame, printTitle);
            if (!activePrintSession.active) activePrintSession = null;
        } catch (error) { status.textContent = `Impression indisponible : ${error.message}`; }
    });
    function invalidateDocument(key) {
        const selected = state.selection.has(key);
        if (!state.invalidateDocument(key)) return false;
        if (selected) {
            task++;
            clearPreview("Les NOTAM filtrés ont changé. Actualisez l’aperçu avant d’imprimer.");
        }
        return true;
    }
    function invalidate() {
        if (!state.invalidate(getKey())) return;
        task++;
        clearPreview("Les données ont changé. Actualisez l’aperçu avant d’imprimer.");
    }
    doc.defaultView.addEventListener("resize", fitPreview);
    return { state, refresh, invalidate, invalidateDocument, enter: () => refresh({ profiles: true }),
        mapKeyChanged: () => Boolean(getMapKey) && getMapKey() !== state.mapContextKey,
        activateNativePrint() { doc.body.classList.add("printCompositionNative"); },
        deactivateNativePrint() { doc.body.classList.remove("printCompositionNative"); },
        get ready() { return ready; } };
}
