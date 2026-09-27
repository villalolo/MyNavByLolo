import { pdfToGeographic, geographicDistanceNM } from './geography.mjs';
import { distanceFromNM } from './navigation-sheet.mjs';

// No PDF-scale distance fallback: unavailable geography must not look like zero.
export function measurementDistanceNM(points, transform) {
    const positions = points.map(p => pdfToGeographic(transform, p.x, p.y));
    if (positions.some(p => !p)) return null;
    let total = 0;
    for (let i = 1; i < positions.length; i++) {
        const segment = geographicDistanceNM(positions[i - 1], positions[i]);
        if (!Number.isFinite(segment)) return null;
        total += segment;
    }
    return total;
}

export function formatMeasurementDistance(totalNM, unit) {
    return Number.isFinite(totalNM) ? `${distanceFromNM(totalNM, unit).toFixed(1)} ${unit}`
        : 'Distance indisponible';
}

export function createMapMeasurement({ overlay, button, getTransform, getUnit, getZoom }) {
    const state = { active: false, points: [] };
    const render = () => {
        overlay.replaceChildren();
        button.textContent = state.active ? 'Fin mesure' : 'Mesurer';
        if (!state.active) return;
        const zoom = getZoom();
        const append = (tag, attributes) => {
            const node = overlay.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
            for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
            overlay.appendChild(node);
            return node;
        };
        if (state.points.length > 1) append('polyline', {
            points: state.points.map(p => `${p.x * zoom},${p.y * zoom}`).join(' ')
        });
        for (const point of state.points) append('circle', { cx: point.x * zoom, cy: point.y * zoom, r: 4 });
        // The first point is an origin marker only; totals appear from the first segment.
        if (state.points.length > 1) {
            const last = state.points.at(-1);
            const label = append('text', { x: last.x * zoom + 10, y: last.y * zoom - 12 });
            label.textContent = formatMeasurementDistance(measurementDistanceNM(state.points, getTransform()), getUnit());
        }
    };
    const copy = point => ({ x: point.x, y: point.y });
    return {
        state,
        render,
        start(point) { state.active = true; state.points = [copy(point)]; render(); },
        add(point) { if (state.active) { state.points.push(copy(point)); render(); } },
        clear() { state.active = false; state.points = []; render(); }
    };
}
