import { MAP_PRINT_DOCUMENT_CSS } from "./map-print.mjs";
import { APPLICATION_TITLE } from "./document-title.mjs";

export const PRINT_DOCUMENTS = Object.freeze([
    { key: "navlog", title: "Fiche de navigation / NavLog", page: "navlog" },
    { key: "weather", title: "Météo METAR / TAF", page: "portrait" },
    { key: "aircraft", title: "Données appareil", page: "portrait" },
    { key: "map", title: "Carte principale / état actuel", page: "map" },
    { key: "calculations", title: "Feuille de calculs", page: "calculations" }
]);
export const DEFAULT_PRINT_SELECTION = Object.freeze(["navlog", "map"]);

export function orderedPrintDocuments(selection, profiles = []) {
    const maps = profiles.map(profile => ({ key: `profile:${profile.filename}`,
        title: `Carte — ${profile.name}`, page: "map", profile }));
    const all = [...PRINT_DOCUMENTS.slice(0, 4), ...maps, PRINT_DOCUMENTS[4]];
    return all.filter(item => selection.has(item.key));
}

// Session-only selection, shared by preview and final print. No application data is held here.
export class PrintCompositionState {
    constructor() {
        this.selection = new Set(DEFAULT_PRINT_SELECTION);
        this.profiles = [];
        this.cache = new Map();
        this.pending = new Map();
        this.version = 0;
        this.contextKey = null;
        this.result = null;
    }
    select(key, included) {
        if (included) this.selection.add(key); else this.selection.delete(key);
        this.version++;
        this.result = null;
    }
    reconcileProfiles(profiles) {
        this.profiles = profiles;
        for (const key of this.cache.keys()) if (key.startsWith("profile:")) this.cache.delete(key);
        for (const key of this.pending.keys()) if (key.startsWith("profile:")) this.pending.delete(key);
        const present = new Set(profiles.map(profile => `profile:${profile.filename}`));
        const removed = [];
        for (const key of this.selection) {
            if (key.startsWith("profile:") && !present.has(key)) {
                removed.push(key); this.selection.delete(key); this.cache.delete(key);
            }
        }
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
    async generate(builders, getKey, { force = false } = {}) {
        this.invalidate(getKey());
        if (force) { this.cache.clear(); this.pending.clear(); }
        const token = ++this.version;
        const key = this.contextKey;
        const documents = [], errors = [], removed = [];
        for (const item of orderedPrintDocuments(this.selection, this.profiles)) {
            if (token !== this.version) return null;
            try {
                let node = this.cache.get(item.key);
                if (!node) {
                    const builder = item.profile ? builders.profile : builders[item.key];
                    let pending = this.pending.get(item.key);
                    if (!pending) {
                        pending = Promise.resolve().then(() => builder(item));
                        this.pending.set(item.key, pending);
                    }
                    let currentPending = false;
                    try { node = await pending; currentPending = this.pending.get(item.key) === pending; }
                    finally { if (this.pending.get(item.key) === pending) this.pending.delete(item.key); }
                    if (currentPending && key === this.contextKey && key === getKey()) this.cache.set(item.key, node);
                    if (token !== this.version || key !== getKey()) return null;
                }
                documents.push({ ...item, node });
            } catch (error) {
                if (token !== this.version) return null;
                if (item.profile && error.missingProfile) {
                    this.selection.delete(item.key);
                    this.profiles = this.profiles.filter(p => p.filename !== item.profile.filename);
                    this.cache.delete(item.key);
                    removed.push(item.title);
                } else errors.push({ ...item, message: error.message || String(error) });
            }
        }
        if (token !== this.version || key !== getKey()) return null;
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
    }`;

export function composePrintDocument(doc, documents, styles, documentTitle = APPLICATION_TITLE) {
    doc.documentElement.lang = "fr";
    doc.title = documentTitle;
    doc.head.replaceChildren();
    doc.body.replaceChildren();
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

export function installPrintComposer({ doc = document, builders, getKey, listProfiles, getPrintTitle = () => APPLICATION_TITLE }) {
    const state = new PrintCompositionState();
    const choices = doc.getElementById("printDocumentSelection"), profileChoices = doc.getElementById("printFilterProfiles");
    const status = doc.getElementById("printCompositionStatus"), errors = doc.getElementById("printCompositionErrors");
    const preview = doc.getElementById("printCompositionPreview"), printButton = doc.getElementById("printComposedDocuments");
    const refreshButton = doc.getElementById("refreshPrintPreview");
    let frame = null, ready = false, task = 0;
    const nativeRoot = doc.createElement("section"); nativeRoot.id = "composedPrintRoot"; doc.body.appendChild(nativeRoot);
    const nativeStyle = doc.createElement("style"); nativeStyle.media = "print"; doc.head.appendChild(nativeStyle);
    const nativeOverrides = `body.printCompositionNative > :not(#composedPrintRoot) {display:none !important;}
        body.printCompositionNative > #composedPrintRoot {display:block !important;}`;
    function clearPreview(message) {
        ready = false; printButton.disabled = true;
        preview.replaceChildren(); nativeRoot.replaceChildren(); frame = null;
        preview.style.height = "";
        status.textContent = message;
    }
    function paintProfileChoices() {
        profileChoices.replaceChildren();
        for (const profile of state.profiles) {
            const label = doc.createElement("label"), input = doc.createElement("input");
            input.type = "checkbox"; input.dataset.printItem = `profile:${profile.filename}`;
            input.checked = state.selection.has(input.dataset.printItem);
            label.append(input, doc.createTextNode(` Carte — ${profile.name} + navigation`)); profileChoices.appendChild(label);
        }
        for (const input of choices.querySelectorAll("[data-print-item]")) input.checked = state.selection.has(input.dataset.printItem);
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
                if (result) state.reconcileProfiles(result.profiles);
                paintProfileChoices();
            }
            const result = await state.generate(builders, getKey, { force });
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
        refresh();
    });
    refreshButton.addEventListener("click", () => refresh({ profiles: true, force: true }));
    printButton.addEventListener("click", async () => {
        if (!ready || !frame) return;
        if (getKey() !== state.contextKey) { invalidate(); return; }
        const printingFrame = frame, printingTask = task;
        try {
            await printingFrame.contentDocument.fonts.ready;
            if (!ready || printingTask !== task || printingFrame !== frame) return;
            if (getKey() !== state.contextKey) { invalidate(); return; }
            printingFrame.contentDocument.title = getPrintTitle();
            printingFrame.contentWindow.focus(); printingFrame.contentWindow.print();
        } catch (error) { status.textContent = `Impression indisponible : ${error.message}`; }
    });
    function invalidate() {
        if (!state.invalidate(getKey())) return;
        task++;
        clearPreview("Les données ont changé. Actualisez l’aperçu avant d’imprimer.");
    }
    doc.defaultView.addEventListener("resize", fitPreview);
    return { state, refresh, invalidate, enter: () => refresh({ profiles: true }),
        activateNativePrint() { doc.body.classList.add("printCompositionNative"); },
        deactivateNativePrint() { doc.body.classList.remove("printCompositionNative"); },
        get ready() { return ready; } };
}
