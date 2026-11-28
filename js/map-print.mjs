import { POI_CATEGORIES } from "./poi-model.mjs";
import { webMercatorProject, webMercatorUnproject } from "./satellite-map.mjs";
import { timerTickGeometry } from "./route-time-markers.mjs";

export const MAP_PRINT_DPI = 300;

export function requireCompleteTileCoverage(readiness) {
    if (!readiness?.total) throw new Error("Aucune tuile satellite n'est disponible pour la zone imprimée.");
    if (readiness.missing) throw new Error(`Carte satellite incomplète : ${readiness.missing} tuile(s) indisponible(s) sur ${readiness.total}. Vérifiez la couverture IGN ou réessayez.`);
    return readiness;
}

export function fitSatelliteView(points, width, height, padding = 48) {
    if (!Array.isArray(points) || !points.length || ![width, height, padding].every(Number.isFinite) ||
        width <= padding * 2 || height <= padding * 2) throw new Error("Route indisponible pour cadrer la carte satellite.");
    const first = points[0];
    const valid = points.map(point => {
        const projected = webMercatorProject(point.latitude, point.longitude, 0);
        if (!projected) throw new Error("Calibration géographique invalide pour la carte satellite.");
        let x = projected.x;
        const firstX = webMercatorProject(first.latitude, first.longitude, 0).x;
        while (x - firstX > 128) x -= 256;
        while (x - firstX < -128) x += 256;
        return { x, y: projected.y };
    });
    const xs = valid.map(point => point.x), ys = valid.map(point => point.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 256 / 2 ** 13), spanY = Math.max(maxY - minY, 256 / 2 ** 13);
    const fitZoom = Math.log2(Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY));
    if (fitZoom < 6) throw new Error("La route est trop étendue pour une seule carte satellite à une échelle exploitable.");
    const zoom = Math.min(19, fitZoom);
    const centerWorld = webMercatorUnproject((minX + maxX) / 2, (minY + maxY) / 2, 0);
    const longitude = ((centerWorld.longitude + 540) % 360) - 180;
    return { center: { latitude: centerWorld.latitude, longitude }, zoom };
}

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
    return createMapPrintPlan({ width, height, left, top, zoom });
}

export function createMapPrintPlan({ width, height, left, top, zoom }) {
    if (![width, height, left, top, zoom].every(Number.isFinite) || width <= 0 || height <= 0 || zoom <= 0)
        throw new Error("Zone de carte indisponible pour l'impression.");
    const mmPerPixel = Math.min(273 / width, 170 / height);
    const scale = mmPerPixel * MAP_PRINT_DPI / 25.4;
    return { left, top, width, height, zoom, scale,
        widthMm: width * mmPerPixel, heightMm: height * mmPerPixel,
        pixelWidth: Math.ceil(width * scale), pixelHeight: Math.ceil(height * scale),
        transform: [1, 0, 0, 1, -left * scale, -top * scale] };
}

export function fitPdfRoutePrintPlan(points, pageWidth, pageHeight, width, height, padding = 48) {
    if (![pageWidth, pageHeight, width, height, padding].every(Number.isFinite) ||
        pageWidth <= 0 || pageHeight <= 0 || width <= padding * 2 || height <= padding * 2)
        throw new Error("Zone PDF indisponible pour cadrer la route.");
    const valid = (points || []).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
    let centerX, centerY, zoom;
    if (valid.length) {
        const xs = valid.map(point => point.x), ys = valid.map(point => point.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
        const spanX = Math.max(maxX - minX, 100), spanY = Math.max(maxY - minY, 100);
        zoom = Math.min(5, Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY));
        centerX = (minX + maxX) / 2; centerY = (minY + maxY) / 2;
    } else {
        zoom = Math.min(5, (width - padding * 2) / pageWidth, (height - padding * 2) / pageHeight);
        centerX = pageWidth / 2; centerY = pageHeight / 2;
    }
    if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("Échelle PDF invalide pour l'impression.");
    return createMapPrintPlan({ width, height, zoom,
        left: centerX * zoom - width / 2, top: centerY * zoom - height / 2 });
}

export function appendPdfNavigationGeometry(svg, waypoints, zoom, doc = document) {
    const namespace = "http://www.w3.org/2000/svg";
    const points = waypoints.map(point => ({ x: point.x * zoom, y: point.y * zoom }));
    if (points.length > 1) {
        const route = doc.createElementNS(namespace, "polyline");
        route.setAttribute("points", points.map(point => `${point.x},${point.y}`).join(" "));
        route.setAttribute("fill", "none"); route.setAttribute("stroke", "#d00000");
        route.setAttribute("stroke-width", "3"); route.setAttribute("data-waypoint-route", "");
        svg.append(route);
    }
    waypoints.forEach((waypoint, index) => {
        const point = points[index], marker = doc.createElementNS(namespace, "circle");
        marker.setAttribute("cx", point.x); marker.setAttribute("cy", point.y); marker.setAttribute("r", 7);
        marker.setAttribute("fill", "#ff0000"); marker.setAttribute("stroke", "white"); marker.setAttribute("stroke-width", 2);
        marker.setAttribute("data-waypoint-id", waypoint.id); svg.append(marker);
        const label = doc.createElementNS(namespace, "text");
        label.setAttribute("x", point.x + 10); label.setAttribute("y", point.y - 10);
        label.setAttribute("font-size", 16); label.setAttribute("font-weight", "bold");
        label.setAttribute("fill", "#d00000"); label.setAttribute("paint-order", "stroke");
        label.setAttribute("stroke", "white"); label.setAttribute("stroke-width", 3);
        label.setAttribute("data-waypoint-id", waypoint.id);
        label.textContent = waypoint.formattedAltitude ? `${waypoint.name} — ${waypoint.formattedAltitude}` : waypoint.name;
        svg.append(label);
    });
    return svg;
}

export function appendPrintTimingMarks(svg, { markers = [], waypoints = [], project, projectMarker,
    pdfZoom = null, scale = 1, doc = document } = {}) {
    const namespace = "http://www.w3.org/2000/svg";
    if (typeof project !== "function" || typeof projectMarker !== "function" || !Number.isFinite(scale) || scale <= 0)
        return svg;
    for (const [index, marker] of markers.entries()) {
        const from = waypoints[marker.legIndex], to = waypoints[marker.legIndex + 1];
        if (!from || !to || !Number.isFinite(marker.elapsedMinutes)) continue;
        const a = project(from), b = project(to), point = projectMarker(marker, from, to);
        if (![a?.x, a?.y, b?.x, b?.y, point?.x, point?.y].every(Number.isFinite)) continue;
        const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
        if (!length) continue;
        const emphasized = (index + 1) % 5 === 0;
        const nx = -dy / length, ny = dx / length;
        const side = ny < 0 || (ny === 0 && nx > 0) ? -1 : 1;
        const halfLength = emphasized ? 10 : 5;
        const sharedGeometry = Number.isFinite(pdfZoom)
            ? timerTickGeometry(marker, waypoints, pdfZoom, emphasized) : null;
        const lineGeometry = sharedGeometry || { x1: point.x - nx * halfLength, y1: point.y - ny * halfLength,
            x2: point.x + nx * halfLength, y2: point.y + ny * halfLength };
        const group = doc.createElementNS(namespace, "g");
        group.setAttribute("data-print-timing-marker", String(marker.elapsedMinutes));
        const halo = doc.createElementNS(namespace, "line");
        halo.setAttribute("x1", lineGeometry.x1); halo.setAttribute("y1", lineGeometry.y1);
        halo.setAttribute("x2", lineGeometry.x2); halo.setAttribute("y2", lineGeometry.y2);
        halo.setAttribute("fill", "none"); halo.setAttribute("stroke", "#fff"); halo.setAttribute("stroke-width", emphasized ? 4 : 3);
        halo.setAttribute("stroke-linecap", "round"); group.appendChild(halo);
        const tick = doc.createElementNS(namespace, "line");
        tick.setAttribute("x1", lineGeometry.x1); tick.setAttribute("y1", lineGeometry.y1);
        tick.setAttribute("x2", lineGeometry.x2); tick.setAttribute("y2", lineGeometry.y2);
        tick.setAttribute("fill", "none"); tick.setAttribute("stroke", "#111"); tick.setAttribute("stroke-width", emphasized ? 2 : 1.5);
        tick.setAttribute("stroke-linecap", "round"); group.appendChild(tick);
        if (emphasized) {
            const label = doc.createElementNS(namespace, "text");
            label.setAttribute("x", sharedGeometry?.labelX ?? point.x + side * nx * 18);
            label.setAttribute("y", sharedGeometry?.labelY ?? point.y + side * ny * 18);
            label.setAttribute("text-anchor", sharedGeometry?.labelAnchor ?? (side * nx > 0.01 ? "start" : side * nx < -0.01 ? "end" : "middle"));
            label.setAttribute("dominant-baseline", "middle"); label.setAttribute("font-family", "Arial,sans-serif");
            label.setAttribute("font-size", 12); label.setAttribute("font-weight", "bold");
            label.setAttribute("fill", "#111"); label.setAttribute("stroke", "#fff");
            label.setAttribute("stroke-width", 3); label.setAttribute("paint-order", "stroke");
            label.textContent = `t=${marker.elapsedMinutes}`; group.appendChild(label);
        }
        svg.appendChild(group);
    }
    return svg;
}

// CODEX-096: Cm labels are printed 3× larger than the original 8 pt, with a halo scaled the same way.
// CODEX-099: the label is centred on the leg midpoint (no perpendicular offset); the white halo
// masks the route line under the text.
export const CM_LABEL_SCALE = 3;
export const CM_LABEL_BASE = Object.freeze({ fontSizePrintPx: 8 * 300 / 72, haloPrintPx: 8 });

// CODEX-099: printed magnetic course text, value only. Switch to padStart(3, "0") for "099°".
export function formatPrintedMagneticCourse(course) {
    return `${Math.round(course) % 360}°`;
}

export function appendMagneticCourseAnnotations(svg, { waypoints = [], project, scale = 1, doc = document } = {}) {
    const namespace = "http://www.w3.org/2000/svg";
    if (typeof project !== "function" || !Number.isFinite(scale) || scale <= 0) return svg;
    // Values are in printed pixels at MAP_PRINT_DPI, divided by the plan scale (print-scale compensation).
    const fontSize = CM_LABEL_SCALE * CM_LABEL_BASE.fontSizePrintPx / scale;
    const haloWidth = CM_LABEL_SCALE * CM_LABEL_BASE.haloPrintPx / scale;
    for (let index = 0; index < waypoints.length - 1; index++) {
        const from = waypoints[index], to = waypoints[index + 1], course = from.magneticHeading;
        if (!Number.isFinite(course) || course < 0 || course >= 360) continue;
        const a = project(from), b = project(to);
        if (![a?.x, a?.y, b?.x, b?.y].every(Number.isFinite)) continue;
        if (!Math.hypot(b.x - a.x, b.y - a.y)) continue;
        const label = doc.createElementNS(namespace, "text");
        label.setAttribute("data-print-cm-leg", String(index));
        label.setAttribute("x", (a.x + b.x) / 2);
        label.setAttribute("y", (a.y + b.y) / 2);
        label.setAttribute("text-anchor", "middle"); label.setAttribute("dominant-baseline", "middle");
        label.setAttribute("font-family", "Arial,sans-serif"); label.setAttribute("font-size", fontSize);
        label.setAttribute("font-weight", "bold"); label.setAttribute("fill", "#111");
        label.setAttribute("stroke", "#fff"); label.setAttribute("stroke-width", haloWidth);
        label.setAttribute("paint-order", "stroke");
        label.textContent = formatPrintedMagneticCourse(course);
        svg.appendChild(label);
    }
    return svg;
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
        target.style.fill = element.getAttribute?.("fill") === "none" || style.fill === "none" ? "none" : "black";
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

function satelliteOverlayCopy(overlay, plan) {
    const copy = overlay.cloneNode(true);
    const originals = [...overlay.querySelectorAll("*")], clones = [...copy.querySelectorAll("*")];
    originals.forEach((element, index) => {
        const computed = getComputedStyle(element), target = clones[index];
        for (const property of ["stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray",
            "font-family", "font-size", "font-weight", "paint-order", "text-anchor", "dominant-baseline",
            "opacity", "visibility", "display"])
            target.style.setProperty(property, computed.getPropertyValue(property));
        target.style.setProperty("fill", element.getAttribute("fill") === "none" ? "none" : computed.fill);
        target.style.setProperty("stroke", computed.stroke === "none" ? (element.getAttribute("stroke") || "none") : computed.stroke);
        target.removeAttribute("id");
    });
    copy.removeAttribute("id"); copy.removeAttribute("style");
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("width", plan.pixelWidth); copy.setAttribute("height", plan.pixelHeight);
    copy.setAttribute("preserveAspectRatio", "none");
    copy.setAttribute("viewBox", `${plan.left} ${plan.top} ${plan.pixelWidth / plan.scale} ${plan.pixelHeight / plan.scale}`);
    return copy;
}

export function appendSatelliteRouteGeometry(svg, segments, project, doc = document) {
    const namespace = "http://www.w3.org/2000/svg";
    for (const segment of segments) {
        const points = segment.map(waypoint => ({ waypoint, point: project(waypoint.latitude, waypoint.longitude) }))
            .filter(value => value.point);
        if (points.length > 1) {
            for (const [stroke, width, className] of [["#7c351d", 5, ""], ["#ffe0a6", 2, "satelliteRouteHighlight"]]) {
                const path = doc.createElementNS(namespace, "path");
                path.setAttribute("d", points.map(({ point }, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join(" "));
                path.setAttribute("fill", "none"); path.setAttribute("stroke", stroke);
                path.setAttribute("stroke-width", width); path.setAttribute("stroke-linecap", "round");
                path.setAttribute("stroke-linejoin", "round");
                if (className) path.setAttribute("class", className);
                svg.append(path);
            }
        }
        for (const { waypoint, point } of points) {
            const marker = doc.createElementNS(namespace, "circle");
            marker.setAttribute("cx", point.x); marker.setAttribute("cy", point.y); marker.setAttribute("r", 7);
            marker.setAttribute("fill", "#f34132"); marker.setAttribute("stroke", "white"); marker.setAttribute("stroke-width", 2);
            svg.append(marker);
            const label = doc.createElementNS(namespace, "text");
            label.setAttribute("x", point.x + 10); label.setAttribute("y", point.y - 10);
            label.setAttribute("fill", "#fff"); label.setAttribute("stroke", "#222"); label.setAttribute("stroke-width", 3);
            label.setAttribute("paint-order", "stroke"); label.setAttribute("font-family", "Arial,sans-serif");
            label.setAttribute("font-size", 14); label.setAttribute("font-weight", "bold"); label.textContent = waypoint.name;
            svg.append(label);
        }
    }
    return svg;
}

export function appendIgnPrintAttribution(svg, width, height, doc = document) {
    const namespace = "http://www.w3.org/2000/svg", group = doc.createElementNS(namespace, "g");
    group.setAttribute("aria-label", "Attribution IGN");
    const label = "© IGN — BD ORTHO® · Licence Ouverte 2.0";
    const background = doc.createElementNS(namespace, "rect");
    background.setAttribute("x", width - 267); background.setAttribute("y", height - 26);
    background.setAttribute("width", 261); background.setAttribute("height", 20);
    background.setAttribute("rx", 3); background.setAttribute("fill", "#ffffff"); background.setAttribute("fill-opacity", ".9");
    group.append(background);
    const text = doc.createElementNS(namespace, "text");
    text.setAttribute("x", width - 8); text.setAttribute("y", height - 12); text.setAttribute("text-anchor", "end");
    text.setAttribute("font-family", "Arial,sans-serif"); text.setAttribute("font-size", 11);
    text.setAttribute("fill", "#202124"); text.textContent = label; group.append(text); svg.append(group);
    return svg;
}

export function appendPoiPrintMarkers(svg, entries = [], doc = document) {
    const symbols = new Map(POI_CATEGORIES.map(category => [category.id, category.symbol]));
    const namespace = "http://www.w3.org/2000/svg";
    for (const { poi, point } of entries) {
        const marker = doc.createElementNS(namespace, "g");
        marker.setAttribute("transform", `translate(${point.x} ${point.y})`);
        marker.setAttribute("aria-label", poi.name);
        const halo = doc.createElementNS(namespace, "circle");
        halo.setAttribute("r", "9"); halo.setAttribute("fill", "#fff4c2"); halo.setAttribute("stroke", "#111");
        halo.setAttribute("stroke-width", "1.5"); marker.append(halo);
        const glyph = doc.createElementNS(namespace, "text");
        glyph.setAttribute("text-anchor", "middle"); glyph.setAttribute("dominant-baseline", "central");
        glyph.setAttribute("font-size", "10"); glyph.setAttribute("fill", "#111");
        glyph.textContent = symbols.get(poi.category) || "●"; marker.append(glyph);
        const label = doc.createElementNS(namespace, "text");
        label.setAttribute("x", "12"); label.setAttribute("y", "4"); label.setAttribute("font-size", "12");
        label.setAttribute("font-weight", "600"); label.setAttribute("fill", "#111");
        label.setAttribute("stroke", "white"); label.setAttribute("stroke-width", "3");
        label.setAttribute("paint-order", "stroke"); label.textContent = poi.name; marker.append(label);
        svg.append(marker);
    }
    return svg;
}

export function satellitePrintOverlayCopy(overlay, plan, poiMarkers = [], includePois = false, doc = document) {
    const copy = satelliteOverlayCopy(overlay, plan);
    if (includePois) appendPoiPrintMarkers(copy, poiMarkers, doc);
    appendIgnPrintAttribution(copy, plan.width, plan.height, doc);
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

export async function renderPdfMapPrintDocument({ page, plan, operationsFilter, overlayCopy, mapWidth, mapHeight,
    title, profileFilename = null, doc = document }) {
    const canvas = await renderVisibleMap({ page, plan, operationsFilter, overlayCopy, mapWidth, mapHeight });
    const node = buildMapPrintDocument(canvas, plan, title, doc, { background: "aviation-pdf" });
    if (profileFilename) node.dataset.pdfFilterProfile = profileFilename;
    canvas.width = canvas.height = 0;
    return node;
}

// Snapshot the already-rendered IGN tile DOM before the satellite host is hidden
// by PRINT. Tile placement is read from live layout so pan, zoom, and CSS scaling
// stay aligned with the route SVG and projected POI markers.
export function captureSatelliteMapBackground(surface, plan, doc = document) {
    const canvas = doc.createElement("canvas");
    canvas.width = plan.pixelWidth; canvas.height = plan.pixelHeight;
    const context = canvas.getContext("2d"), origin = surface.getBoundingClientRect();
    context.fillStyle = "#d7dce0"; context.fillRect(0, 0, canvas.width, canvas.height);
    for (const image of surface.querySelectorAll(".geographicMapTile img")) {
        if (!image.complete || !image.naturalWidth) continue;
        const tile = image.parentElement?.getBoundingClientRect();
        if (!tile) continue;
        const x = tile.left - origin.left - plan.left, y = tile.top - origin.top - plan.top;
        context.drawImage(image, x * plan.scale, y * plan.scale, tile.width * plan.scale, tile.height * plan.scale);
    }
    return canvas;
}

export async function renderSatelliteMapSnapshot({ backgroundCanvas, plan, overlayCopy, doc = document }) {
    const canvas = doc.createElement("canvas");
    canvas.width = plan.pixelWidth; canvas.height = plan.pixelHeight;
    const context = canvas.getContext("2d");
    context.drawImage(backgroundCanvas, 0, 0);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(overlayCopy)],
        { type: "image/svg+xml;charset=utf-8" }));
    try {
        const image = new Image(); image.src = url; await image.decode();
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
export function buildMapPrintDocument(canvas, plan, title, doc = document, { background = "unknown" } = {}) {
    const main = doc.createElement("main"), heading = doc.createElement("h1");
    main.className = "mapPrintDocument";
    main.dataset.mapBackground = background;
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
