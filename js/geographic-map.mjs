import { webMercatorProject as project, webMercatorUnproject as unproject, IGN_BD_ORTHO_ROW_LIMITS } from './satellite-map.mjs';

const WORLD = 256;
const MAX_LAT = 85.0511287798;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function summarizeTileReadiness(requiredTiles, tileStates, unsupported = 0) {
    const loaded = requiredTiles.filter(tile => tileStates.get(`${tile.z}/${tile.x}/${tile.y}/${tile.displayX}`) === 'ready').length;
    const failed = requiredTiles.length - loaded;
    return { total: requiredTiles.length + unsupported, loaded, missing: failed + unsupported, failed, unsupported };
}

export function createGeographicMap({ element, onStatus = () => {}, onViewChange = () => {}, center = { latitude: 43.6, longitude: 3.88 }, zoom = 13 } = {}) {
    if (!element) throw new TypeError('Geographic map element is required');
    element.replaceChildren(); element.classList.add('geographicMap'); element.tabIndex = 0;
    const tilesNode = document.createElement('div'); tilesNode.className = 'geographicMapTiles';
    const overlayNode = document.createElement('div'); overlayNode.className = 'geographicMapOverlays';
    element.append(tilesNode, overlayNode);
    const images = new Map(), tileTasks = new Map(), tileStates = new Map(), pointers = new Map();
    let mapCenter = { ...center }, currentZoom = clamp(zoom, 6, 19), requestFrame = 0, panAnchor = null, pinchAnchor = null;
    let size = { width: 0, height: 0 }, visible = [], unsupportedVisibleTiles = 0, disposed = false;

    function viewportSize() { const rect = element.getBoundingClientRect(); return { width: rect.width, height: rect.height }; }
    function worldScale(z) { const tileZoom = Math.round(clamp(z, 6, 19)); return { z: tileZoom, scale: 2 ** (z - tileZoom) }; }
    function worldCenter() { const { z, scale } = worldScale(currentZoom), p = project(mapCenter.latitude, mapCenter.longitude, z); return { z, scale, x: p.x * scale, y: p.y * scale }; }
    function screenToGeographic(x, y) {
        const c = worldCenter(); return unproject(c.x + x - size.width / 2, c.y + y - size.height / 2, c.z + Math.log2(c.scale));
    }
    function geographicToScreen(latitude, longitude) {
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        const c = worldCenter(), p = project(latitude, longitude, c.z);
        let dx = p.x * c.scale - c.x;
        const world = WORLD * 2 ** c.z * c.scale;
        if (dx > world / 2) dx -= world;
        if (dx < -world / 2) dx += world;
        return { x: size.width / 2 + dx, y: size.height / 2 + p.y * c.scale - c.y };
    }
    function visibleTileWindow(overscan = 0) {
        const { z, scale } = worldScale(currentZoom), c = worldCenter(), left = c.x - size.width / 2,
            top = c.y - size.height / 2, right = left + size.width, bottom = top + size.height;
        const tilePixels = WORLD * scale, n = 2 ** z;
        const x0 = Math.floor(left / tilePixels) - overscan, x1 = Math.floor((right - 1) / tilePixels) + overscan;
        const y0 = Math.floor(top / tilePixels) - overscan, y1 = Math.floor((bottom - 1) / tilePixels) + overscan;
        const result = []; let unsupported = 0;
        for (let rawX = x0; rawX <= x1; rawX++) for (let y = y0; y <= y1; y++) {
            const [minRow,maxRow]=IGN_BD_ORTHO_ROW_LIMITS[z];
            if (y < minRow || y > maxRow || y >= n) { unsupported++; continue; }
            const x = ((rawX % n) + n) % n;
            result.push({ z, x, y, displayX: rawX });
        }
        return { tiles: result, unsupported };
    }
    function update() {
        if (disposed) return;
        size = viewportSize();
        element.style.touchAction = 'none';
        const { z, scale } = worldScale(currentZoom), c = worldCenter(), tilePixels = WORLD * scale;
        visible = visibleTileWindow(1).tiles;
        const keep = new Set(visible.map(t => `${t.z}/${t.x}/${t.y}/${t.displayX}`));
        for (const [key, node] of images) if (!keep.has(key)) { const image=node.querySelector('img');if(image?.dataset.objectUrl)URL.revokeObjectURL(image.dataset.objectUrl);node.remove(); images.delete(key); tileTasks.delete(key); tileStates.delete(key); }
        for (const tile of visible) {
            const key = `${tile.z}/${tile.x}/${tile.y}/${tile.displayX}`;
            let cell = images.get(key);
            if (!cell) {
                cell = document.createElement('div'); cell.className = 'geographicMapTile';
                const image = document.createElement('img'); image.alt = ''; image.draggable = false;
                const placeholder = document.createElement('span'); placeholder.textContent = 'Image indisponible';
                image.addEventListener('load', () => { placeholder.hidden = true; });
                cell.append(image, placeholder); tilesNode.append(cell); images.set(key, cell);
                tileStates.set(key, 'loading');
                const tileTask = fetch(`/api/ign/tiles/${tile.z}/${tile.x}/${tile.y}`,{cache:'no-store'}).then(async response=>{
                    if(!response.ok){const detail=await response.json().catch(()=>({}));const code=detail.error?.code;
                        const message=response.status===507?'Limite du cache IGN atteinte — les tuiles existantes sont conservées.':
                            response.status===422?'En dehors des limites WMTS annoncées.':'IGN indisponible — aucune image locale pour cette tuile.';
                        throw Object.assign(new Error(message),{code});}
                    return response.blob();
                }).then(async blob=>{const url=URL.createObjectURL(blob);if(!cell.isConnected){URL.revokeObjectURL(url);return;}
                    image.dataset.objectUrl=url;image.src=url;
                    if (typeof image.decode === 'function') await image.decode();
                    if (!image.complete || !image.naturalWidth) throw new Error('Tuile IGN illisible après décodage.');
                    tileStates.set(key, 'ready');
                }).catch(error=>{if(!cell.isConnected)return;
                    if (image.dataset.objectUrl) { URL.revokeObjectURL(image.dataset.objectUrl); delete image.dataset.objectUrl; image.removeAttribute('src'); }
                    tileStates.set(key, 'missing'); placeholder.textContent=error.message;placeholder.hidden=false;onStatus(error.message);});
                tileTasks.set(key, tileTask);
            }
            cell.style.width = `${tilePixels}px`; cell.style.height = `${tilePixels}px`;
            cell.style.transform = `translate(${tile.displayX * tilePixels - (c.x - size.width / 2)}px,${tile.y * tilePixels - (c.y - size.height / 2)}px)`;
        }
        const required = visibleTileWindow(0);
        unsupportedVisibleTiles = required.unsupported;
        visible = required.tiles.filter((tile, i, all) => all.findIndex(other =>
            other.z === tile.z && other.x === tile.x && other.y === tile.y && other.displayX === tile.displayX) === i);
        onViewChange({ center: { ...mapCenter }, zoom: currentZoom, visibleTiles: [...visible], geoToScreen: geographicToScreen, screenToGeo: screenToGeographic, width: size.width, height: size.height });
    }
    async function waitForVisibleTiles() {
        const required = visibleTileWindow(0);
        const requiredKeys = required.tiles.map(tile => `${tile.z}/${tile.x}/${tile.y}/${tile.displayX}`);
        await Promise.allSettled(requiredKeys.map(key => tileTasks.get(key)).filter(Boolean));
        const summary = summarizeTileReadiness(required.tiles, tileStates, required.unsupported);
        return summary;
    }
    function schedule() { if (requestFrame) return; requestFrame = requestAnimationFrame(() => { requestFrame = 0; update(); }); }
    function setView(nextCenter, nextZoom = currentZoom) {
        if (nextCenter && Number.isFinite(nextCenter.latitude) && Number.isFinite(nextCenter.longitude)) mapCenter = { latitude: clamp(nextCenter.latitude, -MAX_LAT, MAX_LAT), longitude: nextCenter.longitude };
        currentZoom = clamp(nextZoom, 6, 19); update();
    }
    function zoomAt(nextZoom, x, y) {
        const anchor = screenToGeographic(x, y); currentZoom = clamp(nextZoom, 6, 19);
        const p = project(anchor.latitude, anchor.longitude, currentZoom);
        const target = unproject(p.x - (x - size.width / 2), p.y - (y - size.height / 2), currentZoom);
        mapCenter = { latitude: target.latitude, longitude: target.longitude }; update();
    }
    function reloadVisible() {
        for (const tile of visible) {
            const keyPrefix = `${tile.z}/${tile.x}/${tile.y}/`;
            for (const [key, node] of images) if (key.startsWith(keyPrefix)) { const image=node.querySelector('img');if(image?.dataset.objectUrl)URL.revokeObjectURL(image.dataset.objectUrl);node.remove(); images.delete(key); tileTasks.delete(key); tileStates.delete(key); }
        }
        update();
    }
    element.addEventListener('wheel', event => { event.preventDefault(); event.stopPropagation(); const rect = element.getBoundingClientRect();
        zoomAt(currentZoom + (event.deltaY < 0 ? .5 : -.5), event.clientX - rect.left, event.clientY - rect.top); }, { passive: false });
    element.addEventListener('pointerdown', event => {
        event.stopPropagation();
        element.setPointerCapture(event.pointerId); pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 1) panAnchor = { x: event.clientX, y: event.clientY, geo: screenToGeographic(size.width / 2, size.height / 2) };
        else if (pointers.size === 2) { const p = [...pointers.values()]; pinchAnchor = { distance: Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y), zoom: currentZoom, mid: { x:(p[0].x+p[1].x)/2, y:(p[0].y+p[1].y)/2 } }; }
    });
    element.addEventListener('pointermove', event => {
        event.stopPropagation();
        if (!pointers.has(event.pointerId)) return; pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const rect = element.getBoundingClientRect();
        if (pointers.size >= 2 && pinchAnchor) { const p = [...pointers.values()], distance = Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y);
            zoomAt(pinchAnchor.zoom + Math.log2(Math.max(1,distance) / Math.max(1,pinchAnchor.distance)), (p[0].x+p[1].x)/2-rect.left, (p[0].y+p[1].y)/2-rect.top); }
        else if (panAnchor) { const p = project(panAnchor.geo.latitude, panAnchor.geo.longitude, currentZoom);
            const target = unproject(p.x - (event.clientX-panAnchor.x), p.y - (event.clientY-panAnchor.y), currentZoom); mapCenter = target; schedule(); }
    });
    const finish = event => { event.stopPropagation(); pointers.delete(event.pointerId); if (!pointers.size) { panAnchor = null; pinchAnchor = null; } else { const p=[...pointers.values()][0]; panAnchor={x:p.x,y:p.y,geo:screenToGeographic(size.width/2,size.height/2)};pinchAnchor=null; } };
    for (const type of ['pointerup','pointercancel','lostpointercapture']) element.addEventListener(type, finish);
    const observer = new ResizeObserver(schedule); observer.observe(element); update();
    return { setView, getView: () => ({ center: { ...mapCenter }, zoom: currentZoom }), zoomBy: factor => zoomAt(currentZoom + factor, size.width/2, size.height/2),
        geoToScreen: geographicToScreen, screenToGeo: screenToGeographic, visibleTiles: () => [...visible], update: schedule, reloadVisible, overlay: overlayNode,
        waitForVisibleTiles,
        destroy() { disposed = true; observer.disconnect(); cancelAnimationFrame(requestFrame); element.replaceChildren(); images.clear(); } };
}
