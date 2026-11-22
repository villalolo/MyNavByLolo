export const MAP_DRAG_THRESHOLD = 4;

// The full logical map rectangle includes viewer scrolling, never a bitmap tile origin.
export function mapPointToPdf(event, rect, zoom) {
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
}

export function formatGpsCoordinates(point) {
    if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
        Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180)
        throw new RangeError("Coordonn\u00e9es GPS invalides.");
    return `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
}

async function legacyCopy(text, doc) {
    if (!doc?.body || typeof doc.createElement !== "function" || typeof doc.execCommand !== "function")
        throw new Error("Copie dans le presse-papiers indisponible.");
    const field = doc.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    field.style.pointerEvents = "none";
    const activeElement = doc.activeElement;
    doc.body.appendChild(field);
    try {
        field.focus(); field.select();
        if (!doc.execCommand("copy")) throw new Error("Copie refus\u00e9e par le navigateur.");
    } finally {
        field.remove();
        activeElement?.focus?.();
    }
}

// Call this directly from the menu click so Clipboard API and legacy fallback
// both receive the browser's user activation.
export async function copyGpsCoordinates(point, { navigatorObject = globalThis.navigator,
    documentObject = globalThis.document } = {}) {
    const text = formatGpsCoordinates(point);
    if (typeof navigatorObject?.clipboard?.writeText === "function") {
        try { await navigatorObject.clipboard.writeText(text); return text; }
        catch { /* Try the local-browser selection fallback below. */ }
    }
    await legacyCopy(text, documentObject);
    return text;
}

export function installMapInteraction({ surface, viewer, menu, createButton, toPdf,
    enabled, waypointDrag, zoomWheel, createWaypoint, measurement = null, measureButton = null,
    poiButton = null, gpsButton = null, contextStatus = null, createPOI = () => {},
    copyGPS = copyGpsCoordinates, contextTargets = [], resolveContext = null, host = window }) {
    let pan = null, contextPoint = null, contextCoordinates = null;
    const targets = [{ element: surface, enabled,
        resolve: resolveContext || (event => ({ point: toPdf(event) })) }, ...contextTargets];
    const dismiss = () => {
        menu.hidden = true; contextPoint = null; contextCoordinates = null;
        if (poiButton) poiButton.disabled = true;
        if (gpsButton) gpsButton.disabled = true;
        if (measureButton) measureButton.disabled = false;
        if (contextStatus) { contextStatus.textContent = ""; contextStatus.hidden = true; }
        if (createButton) { createButton.disabled = false; createButton.title = ""; }
    };
    function openContext(event, target) {
        dismiss();
        if (!target.enabled() || pan || (target === targets[0] &&
            (waypointDrag.isActive() || waypointDrag.hit(event)))) return;
        event.preventDefault();
        let resolved = null;
        try { resolved = target.resolve(event); } catch {}
        contextPoint = resolved?.point && Number.isFinite(resolved.point.x) && Number.isFinite(resolved.point.y)
            ? { x: resolved.point.x, y: resolved.point.y } : null;
        const candidate = resolved?.geographic;
        contextCoordinates = candidate && candidate.extrapolated !== true && Number.isFinite(candidate.latitude) &&
            Number.isFinite(candidate.longitude) && Math.abs(candidate.latitude) <= 90 && Math.abs(candidate.longitude) <= 180
            ? { latitude: candidate.latitude, longitude: candidate.longitude } : null;
        if (createButton) {
            createButton.disabled = !contextPoint;
            createButton.title = resolved?.waypointReason || "";
        }
        if (measureButton) measureButton.disabled = !contextPoint;
        if (poiButton) poiButton.disabled = !contextCoordinates;
        if (gpsButton) gpsButton.disabled = !contextCoordinates;
        if (contextStatus) {
            contextStatus.textContent = contextCoordinates ? (resolved?.waypointReason || "") :
                (resolved?.reason || "Position indisponible : impossible de déterminer des coordonnées géographiques fiables.");
            contextStatus.hidden = !contextStatus.textContent;
        }
        menu.hidden = false;
        menu.style.left = `${Math.max(0, Math.min(event.clientX, host.innerWidth - menu.offsetWidth))}px`;
        menu.style.top = `${Math.max(0, Math.min(event.clientY, host.innerHeight - menu.offsetHeight))}px`;
        if (createButton && !createButton.disabled) createButton.focus();
        else poiButton?.focus?.();
    }
    const finish = () => {
        if (!pan) return;
        const state = pan;
        pan = null;
        surface.style.cursor = state.cursor;
        if (surface.hasPointerCapture(state.id)) surface.releasePointerCapture(state.id);
    };
    surface.addEventListener('pointerdown', event => {
        dismiss();
        if (event.defaultPrevented || pan || !enabled() || waypointDrag.isActive() ||
            waypointDrag.hit(event) || event.button !== 0 || event.isPrimary === false ||
            (event.pointerType && event.pointerType !== 'mouse')) return;
        pan = { id: event.pointerId, x: event.clientX, y: event.clientY,
            left: viewer.scrollLeft, top: viewer.scrollTop, dragging: false, cursor: surface.style.cursor };
        event.preventDefault();
        surface.setPointerCapture(event.pointerId);
    });
    surface.addEventListener('pointermove', event => {
        if (!pan || event.pointerId !== pan.id) return;
        if (!enabled()) { finish(); return; }
        const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
        if (!pan.dragging && Math.hypot(dx, dy) < MAP_DRAG_THRESHOLD) return;
        pan.dragging = true;
        surface.style.cursor = 'grabbing';
        event.preventDefault();
        // Native scroll setters clamp to the logical map bounds; overscan handles rendering.
        viewer.scrollLeft = pan.left - dx;
        viewer.scrollTop = pan.top - dy;
    });
    surface.addEventListener('pointerup', event => {
        if (pan?.id !== event.pointerId) return;
        const click = event.button === 0 && !pan.dragging && enabled() &&
            Math.hypot(event.clientX - pan.x, event.clientY - pan.y) < MAP_DRAG_THRESHOLD;
        finish();
        if (click && measurement?.state.active) measurement.add(toPdf(event));
    });
    for (const name of ['pointercancel', 'lostpointercapture']) {
        surface.addEventListener(name, event => { if (pan?.id === event.pointerId) finish(); });
    }
    surface.addEventListener('wheel', event => {
        if (!enabled()) return;
        event.preventDefault();
        dismiss();
        if (!pan && !waypointDrag.isActive() && event.deltaY) zoomWheel(event);
    }, { passive: false });
    for (const target of targets) target.element.addEventListener('contextmenu', event => openContext(event, target));
    createButton.addEventListener('click', () => {
        const point = contextPoint;
        dismiss();
        if (point) createWaypoint(point);
    });
    measureButton?.addEventListener('click', () => {
        const point = contextPoint;
        dismiss();
        if (!point) return;
        if (measurement.state.active) measurement.clear();
        else measurement.start(point);
    });
    poiButton?.addEventListener('click', () => {
        const coordinates = contextCoordinates && { ...contextCoordinates };
        dismiss();
        if (coordinates) createPOI(coordinates);
    });
    gpsButton?.addEventListener('click', async () => {
        const contextToken = contextCoordinates;
        const coordinates = contextToken && { ...contextToken };
        if (!coordinates || gpsButton.disabled) return;
        gpsButton.disabled = true;
        if (contextStatus) { contextStatus.textContent = "Copie des coordonn\u00e9es GPS\u2026"; contextStatus.hidden = false; }
        try {
            await copyGPS(coordinates);
            if (menu.hidden || contextCoordinates !== contextToken) return;
            if (contextStatus) contextStatus.textContent = "Coordonn\u00e9es GPS copi\u00e9es";
            // Leave the live confirmation visible briefly; a newer menu opening
            // invalidates this timer through the captured context object.
            const copiedContext = contextToken;
            host.setTimeout?.(() => {
                if (menu.hidden || contextCoordinates !== copiedContext) return;
                dismiss();
            }, 1400);
        } catch (error) {
            if (menu.hidden || contextCoordinates !== contextToken) return;
            if (contextStatus) {
                contextStatus.textContent = `Copie GPS impossible : ${error?.message || "presse-papiers indisponible."}`;
                contextStatus.hidden = false;
            }
            gpsButton.disabled = false;
        }
    });
    host.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) dismiss(); }, true);
    host.addEventListener('contextmenu', event => {
        if (!targets.some(target => target.element.contains(event.target))) dismiss();
    }, true);
    host.addEventListener('keydown', event => { if (event.key === 'Escape') { dismiss(); finish(); } });
    host.addEventListener('blur', () => { dismiss(); finish(); });
    host.addEventListener('resize', dismiss);
    viewer.addEventListener('scroll', dismiss, { passive: true });
}
