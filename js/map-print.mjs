export const MAP_PRINT_DPI = 300;

// DOM rectangles include scroll displacement. clientWidth/Height exclude borders
// and scrollbars; subtracting the map origin also handles map offsets/gutters.
export function visibleMapPrintPlan(viewer, map, zoom) {
    const frame = viewer.getBoundingClientRect();
    const origin = map.getBoundingClientRect();
    const width = viewer.clientWidth, height = viewer.clientHeight;
    if (![width, height, zoom].every(Number.isFinite) || width <= 0 || height <= 0 || zoom <= 0)
        throw new Error("Zone de carte indisponible pour l'impression.");
    const left = frame.left + viewer.clientLeft - origin.left;
    const top = frame.top + viewer.clientTop - origin.top;
    const mmPerPixel = Math.min(273 / width, 170 / height);
    const scale = mmPerPixel * MAP_PRINT_DPI / 25.4;
    return { left, top, width, height, zoom, scale,
        widthMm: width * mmPerPixel, heightMm: height * mmPerPixel,
        pixelWidth: Math.ceil(width * scale), pixelHeight: Math.ceil(height * scale),
        transform: [1, 0, 0, 1, -left * scale, -top * scale] };
}

export function printOverlayCopy(overlay, plan) {
    const copy = overlay.cloneNode(true);
    const originals = [...overlay.querySelectorAll("*")];
    const clones = [...copy.querySelectorAll("*")];
    originals.forEach((element, index) => {
        const style = getComputedStyle(element);
        const target = clones[index];
        // Inline screen-sized geometry/font styling, including timer CSS classes.
        for (const property of ["stroke-width", "stroke-linecap", "stroke-linejoin",
            "stroke-dasharray", "font-family", "font-size", "font-weight", "paint-order",
            "text-anchor", "dominant-baseline", "opacity", "visibility", "display"])
            target.style.setProperty(property, style.getPropertyValue(property));
        target.style.fill = style.fill === "none" ? "none" : "black";
        // Keep light text/marker halos for legibility; all navigation ink is black.
        const halo = ["text", "circle"].includes(element.localName);
        target.style.stroke = style.stroke === "none" ? "none" : halo ? "white" : "black";
        target.removeAttribute("id");
    });
    copy.removeAttribute("id");
    copy.removeAttribute("style");
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("width", plan.pixelWidth);
    copy.setAttribute("height", plan.pixelHeight);
    copy.setAttribute("preserveAspectRatio", "none");
    // Pixel rounding is at most one output pixel; PDF and SVG use the same scale.
    copy.setAttribute("viewBox", `${plan.left} ${plan.top} ${plan.pixelWidth / plan.scale} ${plan.pixelHeight / plan.scale}`);
    return copy;
}

export async function renderVisibleMap({ page, plan, operationsFilter, overlayCopy, mapWidth, mapHeight }) {
    const canvas = document.createElement("canvas");
    canvas.width = plan.pixelWidth;
    canvas.height = plan.pixelHeight;
    const context = canvas.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.beginPath();
    context.rect(-plan.left * plan.scale, -plan.top * plan.scale,
        mapWidth * plan.scale, mapHeight * plan.scale);
    context.clip();
    await page.render({ canvasContext: context, viewport: page.getViewport({ scale: plan.zoom * plan.scale }),
        transform: plan.transform, operationsFilter }).promise;
    context.restore();
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(overlayCopy)],
        { type: "image/svg+xml;charset=utf-8" }));
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        context.drawImage(image, 0, 0);
    } finally { URL.revokeObjectURL(url); }
    return canvas;
}

export const MAP_PRINT_DOCUMENT_CSS = `
    .mapPrintDocument { width:273mm; height:185mm; display:flex; flex-direction:column; align-items:center; }
    .mapPrintDocument h1 { font-size:12pt; margin:0 0 3mm; line-height:1.2; width:100%; overflow-wrap:anywhere; }
    .mapPrintDocument .map { flex:1; display:flex; align-items:center; justify-content:center; }
    .mapPrintDocument img { display:block; print-color-adjust:exact; -webkit-print-color-adjust:exact; }`;

// One map-document renderer for standalone printing and composed preview/print.
export function buildMapPrintDocument(canvas, plan, title, doc = document) {
    const main = doc.createElement("main"), heading = doc.createElement("h1");
    main.className = "mapPrintDocument";
    heading.textContent = title;
    const slot = doc.createElement("div");
    slot.className = "map";
    const image = doc.createElement("img");
    image.alt = title;
    image.src = canvas.toDataURL("image/png");
    image.style.width = `${plan.widthMm}mm`;
    image.style.height = `${plan.heightMm}mm`;
    slot.appendChild(image);
    main.append(heading, slot);
    return main;
}

// Retained utility for map integrations; the application entry point is Imprimer.
export async function printMapCanvas(canvas, plan, title, documentTitle = title) {
    const frame = document.createElement("iframe");
    frame.title = "Impression de la carte";
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1100px;height:800px;border:0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const style = doc.createElement("style");
    style.textContent = `@page { size: A4 landscape; margin: 12mm; }
        html,body { margin:0; background:white; color:black; font-family:Arial,sans-serif; }
        ${MAP_PRINT_DOCUMENT_CSS}`;
    doc.head.appendChild(style);
    doc.title = documentTitle;
    const main = buildMapPrintDocument(canvas, plan, title, doc);
    doc.body.appendChild(main);
    try {
        await main.querySelector("img").decode();
        await doc.fonts.ready;
        frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
        frame.contentWindow.focus();
        frame.contentWindow.print();
    } catch (error) { frame.remove(); throw error; }
}

export function installMapPrinting({ button, viewer, map, overlay, routeName, reverseRoute,
    getPage, getZoom, waitForRenderIdle, getOperationsFilter, status, getPrintTitle }) {
    button.addEventListener("click", async () => {
        if (button.disabled) return;
        button.disabled = true;
        try {
            await waitForRenderIdle();
            const page = getPage();
            if (!page) throw new Error("La carte n'est pas encore chargée.");
            const plan = visibleMapPrintPlan(viewer, map, getZoom());
            const operationsFilter = getOperationsFilter();
            const overlayCopy = printOverlayCopy(overlay, plan);
            const title = `NAVIGATION — ${routeName.value.trim() || "Route sans nom"}` +
                (reverseRoute.checked ? " — ROUTE RETOUR" : "");
            status.textContent = "Préparation de la carte à imprimer…";
            const canvas = await renderVisibleMap({ page, plan, operationsFilter, overlayCopy,
                mapWidth: map.clientWidth, mapHeight: map.clientHeight });
            await printMapCanvas(canvas, plan, title, getPrintTitle?.() || title);
            status.textContent = "Carte préparée pour l'impression";
        } catch (error) {
            console.error(error);
            status.textContent = "Impression carte : " + error.message;
        } finally { button.disabled = false; }
    });
}
