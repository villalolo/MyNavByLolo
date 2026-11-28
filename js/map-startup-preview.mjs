// Startup preview for the vector PDF chart.
// A 100% JPEG of the page is displayed beneath the PDF.js tiles so the chart is visible
// immediately; the detailed tiles then cover it as they finish, and once the tiles cover the
// current view the JPEG fades out and is removed for the rest of the session. The image is a
// disposable display cache: it never changes coordinates, filters, routes or calibration.

export const MAP_PREVIEW_QUALITY = 0.85;
export const MAP_PREVIEW_URL = "/api/map-preview";
export const MAP_PREVIEW_FADE_MS = 300;
export const MAP_PREVIEW_QUIET_MS = 2000;

/** Startup background identity: the plain PDF, or the PDF with a saved filter profile. */
export function mapPreviewBackgroundKey(profileFilename) {
    return profileFilename ? `pdf-profile:${profileFilename}` : "pdf";
}

/**
 * Resolve once the tile renderer is idle AND no map interaction happened for quietMs.
 * Each interaction pushes the deadline back, so heavy work never competes with the user.
 */
export async function waitForQuietIdle({ waitForIdle, lastInteraction, quietMs = MAP_PREVIEW_QUIET_MS,
    now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    for (;;) {
        await waitForIdle();
        const remaining = lastInteraction() + quietMs - now();
        if (remaining <= 0) return;
        await sleep(remaining);
    }
}

export function createMapStartupPreview({ host, documentRef = globalThis.document, fetchImpl = (...args) => fetch(...args),
    url = globalThis.URL, setTimeoutImpl = (...args) => setTimeout(...args), fadeMs = MAP_PREVIEW_FADE_MS } = {}) {
    let image = null;
    let imageUrl = null;
    let filterKey = null;   // signature of the stored JPEG, kept after retirement
    let currentKey = null;
    let retired = false;

    function sync() {
        // Until the PDF analysis gives a signature, trust the stored preview for the startup background.
        if (image) image.hidden = currentKey !== null && currentKey !== filterKey;
    }

    async function install(blob, key) {
        if (retired) { filterKey = key; return null; }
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
        filterKey = key;
        if (retired) { url.revokeObjectURL(nextUrl); return null; }
        if (image) image.remove();
        if (imageUrl) url.revokeObjectURL(imageUrl);
        image = next;
        imageUrl = nextUrl;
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

    /** True when the stored JPEG (shown or already retired) matches this filter signature. */
    const matches = key => filterKey !== null && filterKey === key;

    /** The detailed tiles cover the view: fade the JPEG out, then remove it and free its URL. */
    function retire() {
        if (retired) return;
        retired = true;
        const old = image, oldUrl = imageUrl;
        image = null;
        imageUrl = null;
        if (!old) return;
        old.classList?.add("mapStartupPreviewRetiring");
        setTimeoutImpl(() => {
            old.remove();
            if (oldUrl) url.revokeObjectURL(oldUrl);
        }, fadeMs);
    }

    /** Encode a rendered 100% page canvas and persist it; it becomes the backdrop unless retired. */
    async function store({ background, key, canvas, quality = MAP_PREVIEW_QUALITY }) {
        const blob = await new Promise((resolve, reject) => canvas.toBlob(
            result => result ? resolve(result) : reject(new Error("Encodage JPEG impossible")), "image/jpeg", quality));
        const response = await fetchImpl(`${MAP_PREVIEW_URL}?background=${encodeURIComponent(background)}`, {
            method: "PUT", headers: { "Content-Type": "image/jpeg", "X-Map-Preview-Filter": key }, body: blob });
        if (!response.ok) throw new Error(`Sauvegarde de l'aperçu : HTTP ${response.status}`);
        await install(blob, key);
        return blob.size;
    }

    return { load, setFilterKey, matches, store, retire, retired: () => retired, element: () => image };
}
