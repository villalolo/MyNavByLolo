// Native AROME IP1 levels; no vertical or temporal interpolation.
export const PRESSURE_LEVELS = Object.freeze([100,125,150,175,200,225,250,275,300,350,400,450,500,550,600,650,700,750,800,850,900,925,950,1000]);
export const AROME_IP1_GROUPS = Object.freeze([
    Object.freeze({name:'00H06H',firstHour:0,lastHour:6}),
    Object.freeze({name:'07H12H',firstHour:7,lastHour:12}),
    Object.freeze({name:'13H18H',firstHour:13,lastHour:18}),
    Object.freeze({name:'19H24H',firstHour:19,lastHour:24}),
    Object.freeze({name:'25H30H',firstHour:25,lastHour:30}),
    Object.freeze({name:'31H36H',firstHour:31,lastHour:36}),
    Object.freeze({name:'37H42H',firstHour:37,lastHour:42}),
    Object.freeze({name:'43H48H',firstHour:43,lastHour:48}),
    Object.freeze({name:'49H51H',firstHour:49,lastHour:51})
]);
const AROME_GROUP_BY_NAME = new Map(AROME_IP1_GROUPS.map(group=>[group.name,group]));
export function forecastGroupHours(name) {
    const group=AROME_GROUP_BY_NAME.get(name);
    return group?Array.from({length:group.lastHour-group.firstHour+1},(_,index)=>group.firstHour+index):[];
}
export function forecastGroupInterval(runTime,name) {
    const group=AROME_GROUP_BY_NAME.get(name),runMs=Date.parse(runTime);
    if(!group||!Number.isFinite(runMs))return null;
    return {name,start:new Date(runMs+group.firstHour*3600000).toISOString(),end:new Date(runMs+group.lastHour*3600000).toISOString(),
        firstHour:group.firstHour,lastHour:group.lastHour};
}
export function forecastGroupUTCLabel(runTime,name) {
    const interval=forecastGroupInterval(runTime,name);
    if(!interval)return '';
    const start=utcLabel(interval.start).replace(/ UTC$/,'');
    const end=utcLabel(interval.end).replace(/ UTC$/,'');
    return `${start}–${end} UTC (H+${interval.firstHour}–${interval.lastHour})`;
}
export function defaultForecastGroup(runTime,groups,now=Date.now()) {
    const runMs=Date.parse(runTime),nowMs=typeof now==='number'?now:Date.parse(now);
    if(!Number.isFinite(runMs)||!Number.isFinite(nowMs))return null;
    for(const group of groups||[]) {
        const interval=forecastGroupInterval(runTime,group.name);
        if(interval&&interval.lastHour>=interval.firstHour&&runMs+interval.lastHour*3600000>nowMs)return group.name;
    }
    return null;
}
export function reconcileForecastGroupSelection({runTime,groups,currentRunTime=null,selected=[],edited=false,now=Date.now()}={}) {
    const available=new Set((groups||[]).map(group=>group.name));
    const retained=[...new Set((selected||[]).filter(name=>available.has(name)))];
    if(edited)return retained;
    if(currentRunTime!==runTime||retained.length===0) {
        const preferred=defaultForecastGroup(runTime,groups,now);
        return preferred?[preferred]:[];
    }
    return retained;
}
export function forecastHoursForGroups(groups) {
    return [...new Set((groups||[]).flatMap(group=>forecastGroupHours(group.name)))].sort((a,b)=>a-b);
}
export function nearestForecastHour(hours,currentHour) {
    if(!Array.isArray(hours)||!hours.length)return null;
    if(hours.includes(currentHour))return currentHour;
    return hours.find(hour=>hour>currentHour) ?? hours.reduce((nearest,hour)=>
        Math.abs(hour-currentHour)<Math.abs(nearest-currentHour)?hour:nearest,hours[0]);
}
export function validatePressure(value) {
    if (!PRESSURE_LEVELS.includes(value)) throw new Error("Niveau AROME natif invalide");
    return value;
}
export function windFromUV(uMs, vMs) {
    const speedKt = Math.hypot(uMs, vMs) * 3600 / 1852;
    return { speedKt, directionDeg: speedKt === 0 ? 0 : (Math.atan2(-uMs, -vMs) * 180 / Math.PI + 360) % 360 };
}
export const WIND_BARB_SPACING_PX = 52;
export function samplingRequestIsCurrent(request, current) {
    return request?.selectionRevision === current?.selectionRevision && request?.viewportRevision === current?.viewportRevision;
}

// Screen and SVG coordinates are CSS pixels; devicePixelRatio is intentionally not applied.
export function screenSamplingGrid({ scrollLeft, scrollTop, clientWidth, clientHeight, mapWidth, mapHeight,
    zoom, spacing = WIND_BARB_SPACING_PX }) {
    if (![scrollLeft, scrollTop, clientWidth, clientHeight, mapWidth, mapHeight, zoom, spacing].every(Number.isFinite) ||
        clientWidth <= 0 || clientHeight <= 0 || mapWidth <= 0 || mapHeight <= 0 || zoom <= 0 || spacing <= 0) return [];
    const left = Math.max(0, scrollLeft), top = Math.max(0, scrollTop);
    const right = Math.min(mapWidth, scrollLeft + clientWidth), bottom = Math.min(mapHeight, scrollTop + clientHeight);
    if (right < left || bottom < top) return [];
    const points = [];
    for (let y = Math.ceil(top / spacing) * spacing; y <= bottom + 1e-7; y += spacing) {
        for (let x = Math.ceil(left / spacing) * spacing; x <= right + 1e-7; x += spacing) {
            points.push({ screenX: x - scrollLeft, screenY: y - scrollTop, mapX: x / zoom, mapY: y / zoom });
        }
    }
    return points;
}

function axisBracket(values, value, resolution) {
    if (!values.length || value < values[0] - 1e-7 || value > values.at(-1) + 1e-7) return null;
    let low = 0, high = values.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (values[middle] < value) low = middle + 1;
        else high = middle;
    }
    if (low < values.length && Math.abs(values[low] - value) <= 1e-7) return [low, low];
    if (low > 0 && Math.abs(values[low - 1] - value) <= 1e-7) return [low - 1, low - 1];
    if (low === 0 || low === values.length || values[low] - values[low - 1] > resolution * 1.5 + 1e-7) return null;
    return [low - 1, low];
}

function coordinateKey(lat, lon) { return `${lat.toFixed(6)},${lon.toFixed(6)}`; }
function minimumStep(values) {
    let step = Infinity;
    for (let i = 1; i < values.length; i++) {
        const delta = values[i] - values[i - 1];
        if (delta > 1e-7) step = Math.min(step, delta);
    }
    return step;
}

export function createWindGrid(points = []) {
    const nodes = new Map(), latitudes = new Set(), longitudes = new Set();
    for (const point of points) {
        if (![point.lat, point.lon, point.uMs, point.vMs].every(Number.isFinite)) continue;
        const key = coordinateKey(point.lat, point.lon);
        nodes.set(key, point); latitudes.add(Number(point.lat.toFixed(6))); longitudes.add(Number(point.lon.toFixed(6)));
    }
    const lats = [...latitudes].sort((a, b) => a - b), lons = [...longitudes].sort((a, b) => a - b);
    return { nodes, latitudes: lats, longitudes: lons, latStep: minimumStep(lats), lonStep: minimumStep(lons) };
}

// Bilinear U/V interpolation requires every contributing native grid node; it never extrapolates.
export function sampleWindGrid(grid, lat, lon) {
    if (!grid || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(grid.latStep) || !Number.isFinite(grid.lonStep)) return null;
    const latBracket = axisBracket(grid.latitudes, lat, grid.latStep), lonBracket = axisBracket(grid.longitudes, lon, grid.lonStep);
    if (!latBracket || !lonBracket) return null;
    const [lat0, lat1] = latBracket, [lon0, lon1] = lonBracket;
    const latWeight = lat0 === lat1 ? 0 : (lat - grid.latitudes[lat0]) / (grid.latitudes[lat1] - grid.latitudes[lat0]);
    const lonWeight = lon0 === lon1 ? 0 : (lon - grid.longitudes[lon0]) / (grid.longitudes[lon1] - grid.longitudes[lon0]);
    let uMs = 0, vMs = 0;
    for (const [i, j, weight] of [[lat0, lon0, (1 - latWeight) * (1 - lonWeight)],
        [lat0, lon1, (1 - latWeight) * lonWeight], [lat1, lon0, latWeight * (1 - lonWeight)],
        [lat1, lon1, latWeight * lonWeight]]) {
        if (weight <= 1e-12) continue;
        const point = grid.nodes.get(coordinateKey(grid.latitudes[i], grid.longitudes[j]));
        if (!point) return null;
        uMs += point.uMs * weight; vMs += point.vMs * weight;
    }
    return { lat, lon, uMs, vMs, ...windFromUV(uMs, vMs) };
}

export function mergeWindCoverage(previous, next) {
    if (!previous) return next;
    if (!next || ['sourceId', 'runTime', 'forecastHour', 'pressureHpa'].some(key => previous[key] !== next[key])) return next;
    const points = new Map();
    for (const point of [...(previous.points || []), ...(next.points || [])]) points.set(coordinateKey(point.lat, point.lon), point);
    const coverageBounds = [...(previous.coverageBounds || [previous.bounds]), ...(next.coverageBounds || [next.bounds])];
    return { ...next, bounds: { west: Math.min(previous.bounds.west, next.bounds.west), east: Math.max(previous.bounds.east, next.bounds.east),
        south: Math.min(previous.bounds.south, next.bounds.south), north: Math.max(previous.bounds.north, next.bounds.north) }, coverageBounds, points: [...points.values()] };
}

export function routeBounds(route) {
    if (!Array.isArray(route) || !route.length || route.length > 2000 || route.some(p =>
        !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) >= 85 || Math.abs(p.lon) > 180))
        throw new Error("Une route avec des coordonnées géographiques valides est nécessaire.");
    const west = Math.min(...route.map(p => p.lon)), east = Math.max(...route.map(p => p.lon));
    const south = Math.min(...route.map(p => p.lat)), north = Math.max(...route.map(p => p.lat));
    if (east - west > 30 || north - south > 20) throw new Error("Étendue de route non prise en charge par AROME V1.");
    const dx = Math.max(.25, (east - west) * .15), dy = Math.max(.2, (north - south) * .15);
    return { west: Math.max(-180, west - dx), east: Math.min(180, east + dx), south: south - dy, north: north + dy };
}
const UTC_MONTHS = Object.freeze(['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC']);
export function utcLabel(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '—';
    return `${String(date.getUTCDate()).padStart(2,'0')} ${UTC_MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).padStart(4,'0')} ${String(date.getUTCHours()).padStart(2,'0')}:${String(date.getUTCMinutes()).padStart(2,'0')} UTC`;
}
export function formatDataAge(runTime, now = Date.now()) {
    const runMs = Date.parse(runTime), nowMs = typeof now === 'number' ? now : Date.parse(now);
    if (!Number.isFinite(runMs) || !Number.isFinite(nowMs)) return '—';
    const minutes = Math.max(0, Math.floor((nowMs - runMs) / 60000));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h`;
    const days = Math.floor(hours / 24), remainingHours = hours % 24;
    return remainingHours ? `${days} j ${remainingHours} h` : `${days} j`;
}
export function forecastTimeLabel(runTime, hour) {
    return `H+${hour} · ${utcLabel(Date.parse(runTime) + Number(hour) * 3600000)}`;
}
export function downloadProgressLabel(progress = {}) {
    if (Number.isFinite(Number(progress.fileIndex)) && Number.isFinite(Number(progress.fileCount))) {
        const fileBytes=Math.max(0,Number(progress.fileBytes)||0),fileTotal=Number(progress.fileTotalBytes);
        const overall=Math.max(0,Number(progress.overallBytes)||0),overallTotal=Number(progress.overallTotalBytes);
        let label=`Téléchargement du GRIB ${progress.fileIndex}/${progress.fileCount} (${progress.fileName||'paquet'})… ${Math.round(fileBytes/1_000_000)} MB`;
        if(Number.isFinite(fileTotal)&&fileTotal>0)label+=` / ${progress.fileTotalEstimated?'~':''}${Math.round(fileTotal/1_000_000)} MB`;
        label+=` · total ${Math.round(overall/1_000_000)} MB`;
        if(Number.isFinite(overallTotal)&&overallTotal>0)label+=` / ${progress.overallTotalEstimated?'~':''}${Math.round(overallTotal/1_000_000)} MB`;
        return label;
    }
    const bytes = Number.isFinite(Number(progress.downloadedBytes ?? progress.bytes))
        ? Math.max(0, Number(progress.downloadedBytes ?? progress.bytes)) : 0;
    const total = Number(progress.totalBytes);
    const estimated = progress.totalEstimated === true;
    let label = `Téléchargement du GRIB… ${Math.round(bytes / 1_000_000)}`;
    if (Number.isFinite(total) && total > 0) {
        label += ` / ${estimated ? '~' : ''}${Math.round(total / 1_000_000)} MB`;
        if (!estimated || bytes <= total) label += ` (${Math.min(100, Math.round(bytes / total * 100))} %)`;
    } else label += ' MB';
    return label;
}
export function barbParts(speedKt) {
    let units = Math.round(speedKt / 5);
    const pennants = Math.floor(units / 10); units %= 10;
    return { pennants, full: Math.floor(units / 2), half: units % 2 };
}
export function windColor(speedKt) {
    const colors = [[105,191,244],[35,115,223],[70,65,185],[143,48,201]];
    const t = Math.max(0, Math.min(3, speedKt / 20)), i = Math.min(2, Math.floor(t)), f = t - i;
    return `rgb(${colors[i].map((v,j) => Math.round(v + (colors[i+1][j] - v) * f)).join(',')})`;
}
// Invert the existing calibrated affine transform for display only.
export function geographicToMap(t, lat, lon) {
    if (!t) return null;
    const east = ((lon - t.lon0 + 540) % 360 - 180) * t.cosLatitude, north = lat - t.lat0;
    if (Math.abs(lat - t.lat0) > 10 || Math.abs(east / t.cosLatitude) > 10) return null;
    const det = t.east[0] * t.north[1] - t.east[1] * t.north[0];
    return { x: t.x0 + t.scale * (east * t.north[1] - t.east[1] * north) / det,
        y: t.y0 + t.scale * (t.east[0] * north - east * t.north[0]) / det };
}
