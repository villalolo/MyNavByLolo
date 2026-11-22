export const IGN_BD_ORTHO = Object.freeze({
    provider: 'IGN Géoplateforme', layer: 'HR.ORTHOIMAGERY.ORTHOPHOTOS',
    matrixSet: 'PM_6_19', crs: 'EPSG:3857', format: 'image/jpeg',
    tileWidth: 256, tileHeight: 256, minZoom: 6, maxZoom: 19,
    attribution: '© IGN — BD ORTHO® · Licence Ouverte 2.0'
});
// Exact TILEROW limits advertised by this layer's PM_6_19 TileMatrixSetLink.
export const IGN_BD_ORTHO_ROW_LIMITS = Object.freeze({
    6:[7,56],7:[14,113],8:[28,227],9:[57,454],10:[114,909],11:[229,1818],
    12:[459,3636],13:[919,7272],14:[1839,14544],15:[3678,29089],
    16:[7357,58178],17:[14714,116357],18:[29428,232715],19:[58856,465431]
});

const WORLD = IGN_BD_ORTHO.tileWidth;
const MAX_LAT = 85.0511287798;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function webMercatorProject(latitude, longitude, zoom) {
    if (![latitude, longitude, zoom].every(Number.isFinite) || zoom < 0 || zoom > 30 || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    const size = WORLD * 2 ** zoom, phi = clamp(latitude, -MAX_LAT, MAX_LAT) * Math.PI / 180;
    return { x: (longitude + 180) / 360 * size,
        y: (1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2 * size };
}

export function webMercatorUnproject(x, y, zoom) {
    if (![x, y, zoom].every(Number.isFinite) || zoom < 0 || zoom > 30) return null;
    const size = WORLD * 2 ** zoom;
    return { longitude: x / size * 360 - 180,
        latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI };
}

export function satelliteTileForCoordinate(latitude, longitude, zoom) {
    if (!Number.isInteger(zoom) || zoom < IGN_BD_ORTHO.minZoom || zoom > IGN_BD_ORTHO.maxZoom) return null;
    const point = webMercatorProject(latitude, longitude, zoom);
    if (!point) return null;
    const count = 2 ** zoom;
    const tile={ z: zoom, x: Math.min(count - 1, Math.max(0, Math.floor(point.x / WORLD))),
        y: Math.min(count - 1, Math.max(0, Math.floor(point.y / WORLD))) };
    const [minRow,maxRow]=IGN_BD_ORTHO_ROW_LIMITS[zoom];
    return tile.y>=minRow&&tile.y<=maxRow?tile:null;
}

export function mbtilesRowFromXYZ(zoom, y) {
    return Number.isInteger(zoom) && zoom >= 0 && zoom <= 30 && Number.isInteger(y) && y >= 0 && y < 2 ** zoom
        ? 2 ** zoom - 1 - y : null;
}
