// Startup preview for the vector PDF chart.
// A 100% JPEG of the page is displayed beneath the PDF.js tiles so the chart is visible
// immediately; the detailed tiles then cover it as they finish. The image is a disposable
// display cache: it never changes coordinates, filters, routes or calibration.

export const MAP_PREVIEW_QUALITY = 0.85;
export const MAP_PREVIEW_URL = "/api/map-preview";

/** Startup background identity: the plain PDF, or the PDF with a saved filter profile. */
export function mapPreviewBackgroundKey(profileFilename) {
    return profileFilename ? `pdf-profile:${profileFilename}` : "pdf";
}

export function createMapStartupPreview({ host, documentRef = globalThis.document, fetchImpl = (...args) => fetch(...args),
    url = globalThis.URL } = {}) {
    let image = null;
    let imageUrl = null;
    let filterKey = null;
    let currentKey = null;

    function sync() {
        // Until the PDF analysis gives a signature, trust the stored preview for the startup background.
        if (image) image.hidden = currentKey !== null && currentKey !== filterKey;
    }

    async function install(blob, key) {
        const nextUrl = url.createObjectURL(blob);
        const next = documentRef.createElement("img");
        next.id = "mapStartupPreview";
        next.alt = "";
        next.draggable = false;
        next.decoding = "async";
        next.setAttribute("aria-hidden", "true");
        next.src = nextUrl;
        try { await next.decode(); }
        catch (error) { url.revokeObjectURL(nextUrl); throw error; }
        if (image) image.remove();
        if (imageUrl) url.revokeObjectURL(imageUrl);
        image = next;
        imageUrl = nextUrl;
        filterKey = key;
        host.prepend(next);
        sync();
        return { width: next.naturalWidth, height: next.naturalHeight };
    }

    /** Show the stored preview for this background. Resolves null when none is available. */
    async function load(background) {
        let response;
        try { response = await fetchImpl(`${MAP_PREVIEW_URL}?background=${encodeURIComponent(background)}`, { cache: "no-store" }); }
        catch { return null; }
        if (response.status !== 200) return null;
        const key = response.headers.get("X-Map-Preview-Filter");
        if (!key) return null;
        try { return await install(await response.blob(), key); }
        catch { return null; }
    }

    /** Update visibility for the PDF filter signature currently applied to the tiles. */
    function setFilterKey(key) {
        currentKey = key ?? null;
        sync();
    }

    const matches = key => Boolean(image) && filterKey === key;

    /** Encode a rendered 100% page canvas, persist it, and use it immediately as the backdrop. */
    async function store({ background, key, canvas, quality = MAP_PREVIEW_QUALITY }) {
        const blob = await new Promise((resolve, reject) => canvas.toBlob(
            result => result ? resolve(result) : reject(new Error("Encodage JPEG impossible")), "image/jpeg", quality));
        const response = await fetchImpl(`${MAP_PREVIEW_URL}?background=${encodeURIComponent(background)}`, {
            method: "PUT", headers: { "Content-Type": "image/jpeg", "X-Map-Preview-Filter": key }, body: blob });
        if (!response.ok) throw new Error(`Sauvegarde de l'aperçu : HTTP ${response.status}`);
        await install(blob, key);
        return blob.size;
    }

    return { load, setFilterKey, matches, store, element: () => image };
}
