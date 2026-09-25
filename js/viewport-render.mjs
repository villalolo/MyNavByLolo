export function calculateRenderRegion({ scrollLeft, scrollTop, clientWidth, clientHeight,
    mapWidth, mapHeight, overscanFactor = 0.5 }) {
    if (![scrollLeft, scrollTop, clientWidth, clientHeight, mapWidth, mapHeight, overscanFactor]
        .every(Number.isFinite) || clientWidth <= 0 || clientHeight <= 0 ||
        mapWidth <= 0 || mapHeight <= 0 || overscanFactor < 0) return null;
    const extraX = clientWidth * overscanFactor;
    const extraY = clientHeight * overscanFactor;
    const left = Math.max(0, Math.floor(scrollLeft - extraX));
    const top = Math.max(0, Math.floor(scrollTop - extraY));
    const right = Math.min(mapWidth, Math.ceil(scrollLeft + clientWidth + extraX));
    const bottom = Math.min(mapHeight, Math.ceil(scrollTop + clientHeight + extraY));
    return { left, top, right, bottom, width: right - left, height: bottom - top, mapWidth, mapHeight };
}

export function regionContainsViewport(region, scrollLeft, scrollTop, clientWidth, clientHeight) {
    return !!region && scrollLeft >= region.left && scrollTop >= region.top &&
        Math.min(scrollLeft + clientWidth, region.mapWidth) <= region.right &&
        Math.min(scrollTop + clientHeight, region.mapHeight) <= region.bottom;
}

export function zoomCenterPosition({ scrollLeft, scrollTop, clientWidth, clientHeight,
    oldZoom, newZoom, mapWidth, mapHeight }) {
    if (![scrollLeft, scrollTop, clientWidth, clientHeight, oldZoom, newZoom, mapWidth, mapHeight]
        .every(Number.isFinite) || oldZoom <= 0 || newZoom <= 0) return null;
    const centerX = (scrollLeft + clientWidth / 2) / oldZoom;
    const centerY = (scrollTop + clientHeight / 2) / oldZoom;
    const clamp = (value, maximum) => Math.max(0, Math.min(Math.max(0, maximum), value));
    return {
        left: clamp(centerX * newZoom - clientWidth / 2, mapWidth - clientWidth),
        top: clamp(centerY * newZoom - clientHeight / 2, mapHeight - clientHeight)
    };
}

export function canvasPointToPdf(localX, localY, region, zoom) {
    if (![localX, localY, zoom].every(Number.isFinite) || zoom <= 0) return null;
    return { x: (localX + (region?.left || 0)) / zoom,
        y: (localY + (region?.top || 0)) / zoom };
}
