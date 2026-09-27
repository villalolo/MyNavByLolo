export const MAP_DRAG_THRESHOLD = 4;

// The full logical map rectangle includes viewer scrolling, never a bitmap tile origin.
export function mapPointToPdf(event, rect, zoom) {
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom };
}

export function installMapInteraction({ surface, viewer, menu, createButton, toPdf,
    enabled, waypointDrag, zoomWheel, createWaypoint, measurement = null, measureButton = null, host = window }) {
    let pan = null, contextPoint = null;
    const dismiss = () => { menu.hidden = true; contextPoint = null; };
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
    surface.addEventListener('contextmenu', event => {
        dismiss();
        if (!enabled() || pan || waypointDrag.isActive() || waypointDrag.hit(event)) return;
        event.preventDefault();
        contextPoint = { ...toPdf(event) };
        menu.hidden = false;
        menu.style.left = `${Math.max(0, Math.min(event.clientX, host.innerWidth - menu.offsetWidth))}px`;
        menu.style.top = `${Math.max(0, Math.min(event.clientY, host.innerHeight - menu.offsetHeight))}px`;
        createButton.focus();
    });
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
    host.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) dismiss(); }, true);
    host.addEventListener('contextmenu', event => { if (!surface.contains(event.target)) dismiss(); }, true);
    host.addEventListener('keydown', event => { if (event.key === 'Escape') { dismiss(); finish(); } });
    host.addEventListener('blur', () => { dismiss(); finish(); });
    host.addEventListener('resize', dismiss);
    viewer.addEventListener('scroll', dismiss, { passive: true });
}
