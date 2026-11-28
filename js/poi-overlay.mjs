import { POI_CATEGORIES } from "./poi-model.mjs";

const SYMBOLS = new Map(POI_CATEGORIES.map(category => [category.id, category.symbol]));
const validCoordinate = poi => Number.isFinite(poi?.latitude) && poi.latitude >= -90 && poi.latitude <= 90 &&
    Number.isFinite(poi?.longitude) && poi.longitude >= -180 && poi.longitude <= 180;

// Shared eligibility and projection path for screen overlays and map printing.
// The visible rectangle is [left, left + width) × [top, top + height) in the projection's own
// coordinates. Screen overlays use the default 0 origin; PDF print plans pass their crop origin
// because their overlay uses full-map coordinates (CODEX-096).
export function visiblePoiMarkers({ pois = [], project, width = 0, height = 0, left = 0, top = 0,
    visible = true, categoryVisibility = {} } = {}) {
    if (!visible || typeof project !== "function") return [];
    const markers = [];
    for (const poi of pois) {
        if (!poi?.visible || categoryVisibility[poi.category] === false || !validCoordinate(poi)) continue;
        let point;
        try { point = project(poi.latitude, poi.longitude); } catch { continue; }
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            point.x < left || point.y < top || point.x >= left + width || point.y >= top + height) continue;
        markers.push({ poi, point });
    }
    return markers;
}

export function createPoiOverlay({ element, onSelect = () => {}, toGeographic = null,
    movePOI = null, onMoveError = () => {} } = {}) {
    if (!element) throw new TypeError("Élément de superposition POI requis");
    element.classList.add("poiOverlay");
    const markers = new Map();
    let pois = [], project = null, width = 0, height = 0, globallyVisible = true, categoryVisibility = {}, selectedId = null;
    let disposed = false;

    // POI buttons are independent from the map's pan handlers. Keep the pointer
    // gesture on the marker, then let each map integration supply its own
    // screen-to-geographic conversion.
    let drag = null;
    const dragThreshold = 4;
    function pointerDown(event) {
        const marker = event.target.closest?.("button.poiMapMarker");
        if (!marker || event.button !== 0 || !toGeographic || !movePOI) return;
        const x = Number(marker.dataset.mapX), y = Number(marker.dataset.mapY);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        event.stopPropagation();
        drag = { marker, id: marker.dataset.poiId, pointerId: event.pointerId,
            startX: event.clientX, startY: event.clientY, x, y,
            offsetX: event.clientX - element.getBoundingClientRect().left - x,
            offsetY: event.clientY - element.getBoundingClientRect().top - y,
            moved: false, latest: null };
        try { marker.setPointerCapture(event.pointerId); } catch {}
    }
    function pointerMove(event) {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < dragThreshold) return;
        drag.moved = true;
        const rect = element.getBoundingClientRect();
        const position = {
            x: event.clientX - rect.left - drag.offsetX,
            y: event.clientY - rect.top - drag.offsetY
        };
        drag.latest = null;
        if (position.x < 0 || position.y < 0 || position.x >= width || position.y >= height) return;
        const geographic = toGeographic(position);
        if (!geographic || !Number.isFinite(geographic.latitude) || !Number.isFinite(geographic.longitude) ||
            Math.abs(geographic.latitude) > 90 || Math.abs(geographic.longitude) > 180) return;
        let point;
        try { point = project(geographic.latitude, geographic.longitude); } catch { point = null; }
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            point.x < 0 || point.y < 0 || point.x >= width || point.y >= height) return;
        drag.latest = geographic;
        drag.marker.dataset.mapX = String(point.x);
        drag.marker.dataset.mapY = String(point.y);
        drag.marker.style.transform = `translate(${point.x}px, ${point.y}px)`;
    }
    async function pointerUp(event) {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const completed = drag;
        drag = null;
        if (!completed.moved) return;
        completed.marker.dataset.suppressClick = "true";
        if (!completed.latest) { render(); return; }
        try { await movePOI(completed.id, completed.latest); }
        catch (error) { onMoveError(error); render(); }
    }
    function pointerCancel(event) {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        drag = null;
        render();
    }
    element.addEventListener("pointerdown", pointerDown);
    element.addEventListener("pointermove", pointerMove);
    element.addEventListener("pointerup", pointerUp);
    element.addEventListener("pointercancel", pointerCancel);

    function render() {
        if (disposed) return;
        const wanted = new Map(visiblePoiMarkers({ pois, project, width, height,
            visible: globallyVisible, categoryVisibility }).map(entry => [entry.poi.id, entry]));
        for (const [id, marker] of markers) if (!wanted.has(id)) { marker.remove(); markers.delete(id); }
        for (const [id, { poi, point }] of wanted) {
            let marker = markers.get(id);
            if (!marker) {
                marker = document.createElement("button");
                marker.type = "button";
                marker.className = "poiMapMarker";
                marker.dataset.poiId = id;
                marker.addEventListener("click", () => {
                    if (marker.dataset.suppressClick) { delete marker.dataset.suppressClick; return; }
                    onSelect(marker.dataset.poiId);
                });
                const glyph = document.createElement("span"); glyph.className = "poiMapMarkerGlyph";
                const label = document.createElement("span"); label.className = "poiMapMarkerLabel";
                marker.append(glyph, label); element.append(marker); markers.set(id, marker);
            }
            marker.style.transform = `translate(${point.x}px, ${point.y}px)`;
            marker.dataset.mapX = String(point.x);
            marker.dataset.mapY = String(point.y);
            marker.setAttribute("aria-label", `${poi.name} — ${poi.description || "Repère visuel"}`);
            marker.title = poi.description ? `${poi.name} — ${poi.description}` : poi.name;
            marker.dataset.category = poi.category;
            marker.classList.toggle("isSelected", poi.id === selectedId);
            marker.querySelector(".poiMapMarkerGlyph").textContent = SYMBOLS.get(poi.category) || "●";
            marker.querySelector(".poiMapMarkerLabel").textContent = poi.name;
        }
    }
    function update({ pois: nextPois = pois, project: nextProjection = project, width: nextWidth = width,
        height: nextHeight = height, visible: nextVisible = globallyVisible,
        categoryVisibility: nextCategories = categoryVisibility, selectedId: nextSelectedId = selectedId } = {}) {
        pois = Array.isArray(nextPois) ? nextPois.slice() : [];
        project = nextProjection;
        width = Math.max(0, Number(nextWidth) || 0); height = Math.max(0, Number(nextHeight) || 0);
        globallyVisible = Boolean(nextVisible); categoryVisibility = { ...nextCategories }; selectedId = nextSelectedId ?? null;
        render();
    }
    return {
        setPOIs(next) { pois = Array.isArray(next) ? next.slice() : []; render(); },
        setProjection(next) { project = next; render(); },
        setViewport(nextWidth, nextHeight) { width = Math.max(0, Number(nextWidth) || 0); height = Math.max(0, Number(nextHeight) || 0); render(); },
        setVisible(enabled) { globallyVisible = Boolean(enabled); render(); },
        setCategoryVisibility(next = {}) { categoryVisibility = { ...next }; render(); },
        setSelected(id) { selectedId = id ?? null; render(); },
        update,
        render,
        dispose() { disposed = true; drag = null;
            element.removeEventListener?.("pointerdown", pointerDown); element.removeEventListener?.("pointermove", pointerMove);
            element.removeEventListener?.("pointerup", pointerUp); element.removeEventListener?.("pointercancel", pointerCancel);
            for (const marker of markers.values()) marker.remove(); markers.clear(); element.classList.remove("poiOverlay"); }
    };
}
