import { moveWaypointPosition } from './waypoint-altitude.mjs';

export const WAYPOINT_DRAG_THRESHOLD = 4;
// Existing marker: radius 7 plus its 1px outer half-stroke.
export const WAYPOINT_HIT_RADIUS = 8;

export function previewWaypointDrag(overlay, points, id, position, zoom) {
    for (const node of overlay.querySelectorAll('[data-waypoint-id]')) {
        if (node.getAttribute('data-waypoint-id') !== id) continue;
        if (node.tagName.toLowerCase() === 'circle') {
            node.setAttribute('cx', position.x * zoom);
            node.setAttribute('cy', position.y * zoom);
        } else {
            node.setAttribute('x', position.x * zoom + 10);
            node.setAttribute('y', position.y * zoom - 10);
        }
    }
    const line = overlay.querySelector('[data-waypoint-route]');
    if (line) line.setAttribute('points', points.map(wp => {
        const point = wp.id === id ? position : wp;
        return `${point.x * zoom},${point.y * zoom}`;
    }).join(' '));
}

export function installWaypointDragging({ surface, getWaypoints, getZoom, toPdf,
    getBounds, enabled, preview, redraw, commit, ignoreTarget = () => false, host = window }) {
    let owned = null;
    let frame = null;
    let suppressClick = false;
    const consume = event => { event.preventDefault(); event.stopPropagation(); };
    const valid = () => owned && enabled() && getZoom() === owned.zoom &&
        getWaypoints().find(wp => wp.id === owned.waypoint.id) === owned.waypoint &&
        owned.waypoint.x === owned.x && owned.waypoint.y === owned.y;
    const hit = event => {
        const point = toPdf(event);
        if (!point) return null;
        // Reverse paint order resolves overlapping markers exactly as drawn.
        return [...getWaypoints()].reverse().find(wp =>
            Math.hypot(wp.x - point.x, wp.y - point.y) * getZoom() <= WAYPOINT_HIT_RADIUS);
    };
    const position = event => {
        const point = toPdf(event), bounds = getBounds();
        if (!point || !bounds) return null;
        return { x: Math.max(0, Math.min(bounds.width, point.x - owned.offset.x)),
            y: Math.max(0, Math.min(bounds.height, point.y - owned.offset.y)) };
    };
    const finish = (event, cancelled = false) => {
        if (!owned || (event && event.pointerId !== owned.pointerId)) return;
        if (event) consume(event);
        const state = owned;
        const final = !cancelled && valid() && state.dragging ? position(event) : null;
        owned = null;
        if (frame !== null) host.cancelAnimationFrame(frame);
        frame = null;
        surface.style.cursor = state.cursor;
        surface.style.userSelect = state.userSelect;
        suppressClick = true;
        if (surface.hasPointerCapture(state.pointerId)) surface.releasePointerCapture(state.pointerId);
        if (final && (final.x !== state.x || final.y !== state.y)) {
            moveWaypointPosition(state.waypoint, final.x, final.y);
            commit();
        } else if (state.dragging) redraw();
    };
    surface.addEventListener('pointerdown', event => {
        if (owned) { consume(event); return; }
        suppressClick = false;
        if (event.button !== 0 || event.isPrimary === false ||
            (event.pointerType && event.pointerType !== 'mouse') || !enabled() || ignoreTarget(event)) return;
        const waypoint = hit(event);
        if (!waypoint) return; // Empty map remains available to its existing click handler.
        const point = toPdf(event);
        owned = { waypoint, pointerId:event.pointerId, zoom:getZoom(), x:waypoint.x, y:waypoint.y,
            clientX:event.clientX, clientY:event.clientY,
            offset:{x:point.x-waypoint.x, y:point.y-waypoint.y}, dragging:false,
            cursor:surface.style.cursor, userSelect:surface.style.userSelect };
        consume(event);
        surface.style.userSelect = 'none';
        surface.setPointerCapture(event.pointerId);
    }, true);
    surface.addEventListener('pointermove', event => {
        if (!owned || event.pointerId !== owned.pointerId) return;
        consume(event);
        if (!valid()) { finish(event, true); return; }
        if (!owned.dragging && Math.hypot(event.clientX-owned.clientX, event.clientY-owned.clientY) < WAYPOINT_DRAG_THRESHOLD) return;
        owned.dragging = true;
        owned.position = position(event);
        surface.style.cursor = 'grabbing';
        if (frame === null) frame = host.requestAnimationFrame(() => {
            frame = null;
            if (!valid()) { finish(null, true); return; }
            if (owned.position) preview(owned.waypoint.id, owned.position);
        });
    }, true);
    surface.addEventListener('pointerup', event => finish(event), true);
    surface.addEventListener('pointercancel', event => finish(event, true), true);
    surface.addEventListener('lostpointercapture', event => finish(event, true), true);
    host.addEventListener('blur', () => finish(null, true));
    host.addEventListener('keydown', event => { if (event.key === 'Escape') finish(null, true); });
    surface.addEventListener('click', event => {
        if (ignoreTarget(event)) return;
        if (suppressClick || owned || (enabled() && hit(event))) {
            suppressClick = false;
            consume(event);
        }
    }, true);
    return { isActive: () => !!owned, hit };
}
