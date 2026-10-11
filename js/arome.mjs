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
export function utcDateLabel(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '—';
    return `${String(date.getUTCDate()).padStart(2,'0')} ${UTC_MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).padStart(4,'0')}`;
}
export function apiKeyValidityLabel(status = {}) {
    const detail = status.status === 'valid' && Number.isInteger(status.remainingDays) && status.remainingDays >= 0 ?
        `${status.remainingDays} jours restants` :
        ({missing:'absente',expired:'expirée',invalid:'invalide'})[status.status] || 'indisponible';
    return `Clé API Météo-France : ${detail}`;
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
