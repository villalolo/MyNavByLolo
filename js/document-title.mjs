export const APPLICATION_TITLE = "LoloNavLog";

export function sanitizeDocumentTitle(value) {
    return String(value ?? "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
}

export function formatPrintDate(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}${month}${day}`;
}

export function printEndpointName(waypoint, resolveAerodrome) {
    const fallback = sanitizeDocumentTitle(waypoint?.name);
    const resolved = typeof resolveAerodrome === "function" ? resolveAerodrome(waypoint) : null;
    const aerodrome = resolved?.aerodrome;
    const identifier = sanitizeDocumentTitle(resolved?.identifier);
    const name = sanitizeDocumentTitle(aerodrome?.shortName || aerodrome?.cartographicName || aerodrome?.name);
    return name && identifier ? `${name}(${identifier})` : fallback;
}

export function aircraftPrintSuffix({ registration, name } = {}) {
    return sanitizeDocumentTitle(registration) || sanitizeDocumentTitle(name);
}

export function buildNavigationDocumentTitle({ date = new Date(), waypoints = [], resolveAerodrome, registration, aircraftName } = {}) {
    const origin = printEndpointName(waypoints[0], resolveAerodrome);
    const destination = printEndpointName(waypoints.at(-1), resolveAerodrome);
    const route = origin && destination ? `${origin} - ${destination}` : origin || destination || "Navigation";
    const suffix = aircraftPrintSuffix({ registration, name: aircraftName });
    return sanitizeDocumentTitle([formatPrintDate(date), route, suffix].filter(Boolean).join(" "));
}

export function setTemporaryPrintTitle(doc, title) {
    const previous = doc.title;
    doc.title = sanitizeDocumentTitle(title) || APPLICATION_TITLE;
    let restored = false;
    return () => {
        if (restored) return;
        restored = true;
        doc.title = previous || APPLICATION_TITLE;
    };
}
