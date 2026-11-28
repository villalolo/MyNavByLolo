"use strict";
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const readline = require('node:readline');
const { PRESSURE_LEVELS, AROME_IP1_GROUPS, forecastHoursForGroups, validatePressure, windFromUV, routeBounds } = require('../arome.mjs');
const BASE = 'https://public-api.meteofrance.fr/previnum/DPPaquetAROME/v1';
const PACKAGE = '/models/AROME/grids/0.025/packages/IP1';
const PUBLIC_CATALOG_URL = 'https://www.data.gouv.fr/api/1/datasets/65bd12d7bfd26e26804204cb/';
const PUBLIC_OBJECT_ORIGIN = 'https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net';
const PUBLIC_RUN_ROOT = path.join('runtime','arome','cache','public-runs');
const ACTIVE_RUN_PATH = path.join('runtime','arome','active-public-run.json');
const REQUIRED_HOURS = Array.from({length:52},(_,hour)=>hour);
const PUBLIC_GROUPS = AROME_IP1_GROUPS.map(group=>group.name);
const PUBLIC_GROUP_BY_NAME = new Map(AROME_IP1_GROUPS.map(group=>[group.name,group]));
const ESTIMATED_DOWNLOAD_BYTES = 600_000_000;
// Use the provider's documented whole-second UTC query format (no .000 suffix).
const referenceTime = value => new Date(value).toISOString().replace('.000Z','Z');
class AromeError extends Error {
    constructor(code, message, status = 502) { super(message); this.code = code; this.status = status; }
}
const fail = (code, message, status) => { throw new AromeError(code, message, status); };
function safeError(error) {
    return error instanceof AromeError || (error?.code && /^(?:MANUAL_AUTH_REQUIRED|CREDENTIALS_INVALID|INVALID_CREDENTIALS|MFA_REQUIRED|PORTAL_AUTH_INCOMPLETE|PORTAL_LAYOUT_CHANGED|PORTAL_UNAVAILABLE|CHROMIUM_MISSING|CHROMIUM_UNAVAILABLE|LOGIN_FAILED|SESSION_EXPIRED|TOKEN_GENERATION_FAILED|AUTHORIZATION_FAILED)$/.test(error.code)) ? { code: error.code, message: error.message } :
        { code: 'AROME_FAILED', message: 'Traitement AROME impossible. Vérifiez le cache et le runtime wgrib2.' };
}
function parsePublicRunResources(dataset) {
    if (!dataset || dataset.organization?.slug !== 'meteo-france' || !Array.isArray(dataset.resources))
        fail('CATALOG_INVALID','Le catalogue public AROME ne présente pas les métadonnées attendues.');
    const runs = new Map();
    for (const resource of dataset.resources) {
        if (!resource || typeof resource.title !== 'string' || typeof resource.url !== 'string' ||
            String(resource.format || '').toLowerCase() !== 'grib2') continue;
        const match = /^arome__0025__IP1__(\d{2,3}H\d{2,3}H)__(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\.grib2$/i.exec(resource.title);
        if (!match) continue;
        const [,name,runTime] = match, hours = blockHours(name), parsedTime = Date.parse(runTime);
        if (!hours.length || !Number.isFinite(parsedTime)) continue;
        let url;
        try { url = new URL(resource.url); } catch { continue; }
        if (url.origin !== PUBLIC_OBJECT_ORIGIN || url.username || url.password || url.search || url.hash ||
            url.pathname !== `/pnt/${runTime}/arome/0025/IP1/${resource.title}`) continue;
        if (resource.extras?.['check:available'] === false ||
            (Number.isInteger(resource.extras?.['check:status']) && resource.extras['check:status'] !== 200)) continue;
        const key = name.toUpperCase();
        if(!PUBLIC_GROUP_BY_NAME.has(key))continue;
        const record = { name:key, hours, runTime:new Date(parsedTime).toISOString(), url:url.href,
            bytes:positiveByteCount(resource.filesize) ?? positiveByteCount(resource.extras?.['check:headers:content-length']) };
        let groups = runs.get(record.runTime);
        if (!groups) runs.set(record.runTime, groups = new Map());
        const previous = groups.get(key);
        if (!previous || (Date.parse(resource.last_modified || 0) || 0) > (Date.parse(previous.lastModified || 0) || 0))
            groups.set(key, { ...record, lastModified:resource.last_modified || null });
    }
    return [...runs].map(([runTime,groups])=>({runTime,groups:[...groups.values()].sort((a,b)=>a.hours[0]-b.hours[0])}))
        .sort((a,b)=>Date.parse(b.runTime)-Date.parse(a.runTime));
}
function positiveByteCount(value) {
    const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}
function publicRunIsComplete(groups) {
    const covered = new Set();
    for (const group of groups || []) for (const hour of group.hours || []) covered.add(hour);
    return REQUIRED_HOURS.every(hour=>covered.has(hour));
}
function publicRunTotalBytes(groups) {
    if (!Array.isArray(groups) || groups.some(group => !Number.isSafeInteger(group.bytes) || group.bytes <= 0)) return null;
    return groups.reduce((sum,group)=>sum+group.bytes,0);
}
function publicRunEstimatedBytes(groups) {
    let bytes=0,estimated=false;
    for(const group of groups||[]) {
        if(Number.isSafeInteger(group.bytes)&&group.bytes>0)bytes+=group.bytes;
        else {bytes+=ESTIMATED_DOWNLOAD_BYTES;estimated=true;}
    }
    return {bytes,estimated};
}
function latestCompletePublicRun(dataset) {
    return parsePublicRunResources(dataset).find(run=>publicRunIsComplete(run.groups)) || null;
}
function latestPublicRun(dataset) {
    return parsePublicRunResources(dataset).map(run=>({...run,groups:run.groups.filter(group=>PUBLIC_GROUP_BY_NAME.has(group.name))}))
        .find(run=>run.groups.length>0)||null;
}
function validateSelectedGroupNames(value) {
    if(!Array.isArray(value)||value.length<1||value.length>PUBLIC_GROUPS.length)
        fail('INVALID_REQUEST','Sélectionnez entre 1 et 9 périodes AROME.',422);
    if(value.some(name=>typeof name!=='string'||!PUBLIC_GROUP_BY_NAME.has(name)))
        fail('INVALID_REQUEST','Une période AROME sélectionnée est inconnue.',422);
    if(new Set(value).size!==value.length)fail('INVALID_REQUEST','La sélection contient une période AROME en double.',422);
    return [...value].sort((a,b)=>PUBLIC_GROUPS.indexOf(a)-PUBLIC_GROUPS.indexOf(b));
}
function validatePublicObjectUrl(value, {runTime, group} = {}) {
    try {
        const url = new URL(value);
        const run = new Date(runTime).toISOString().replace('.000Z','Z');
        const filename = `arome__0025__IP1__${group}__${run}.grib2`;
        if (url.origin !== PUBLIC_OBJECT_ORIGIN || url.username || url.password || url.search || url.hash ||
            url.pathname !== `/pnt/${run}/arome/0025/IP1/${filename}`) return null;
        return url;
    } catch { return null; }
}
function linkUrl(href) {
    try {
        const url = new URL(href, BASE + PACKAGE);
        if (url.origin !== new URL(BASE).origin || url.username || url.password || url.hash) return null;
        url.pathname = url.pathname.replace('/DPPaquetAROME/models/', '/DPPaquetAROME/v1/models/');
        if (![new URL(BASE + PACKAGE).pathname, new URL(BASE + PACKAGE + '/productARO').pathname].includes(url.pathname)) return null;
        return url;
    } catch { return null; }
}
function parseRuns(data) {
    const runs = (data?.links || []).flatMap(link => {
        const url = linkUrl(link.href), value = url?.searchParams.get('referencetime');
        return value && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value)) ? [new Date(value).toISOString()] : [];
    });
    return [...new Set(runs)].sort((a,b) => Date.parse(b) - Date.parse(a));
}
function blockHours(name) {
    const m = /^(\d{2,3})H(\d{2,3})H$/.exec(name || '');
    if (!m || +m[2] < +m[1] || +m[2] > 240) return [];
    return Array.from({length: +m[2] - +m[1] + 1}, (_,i) => +m[1] + i);
}
function parseBlocks(data, runTime) {
    const blocks = new Map();
    for (const link of data?.links || []) {
        const url = linkUrl(link.href);
        if (!url || !url.pathname.endsWith('/productARO') || url.searchParams.get('format') !== 'grib2' ||
            Date.parse(url.searchParams.get('referencetime')) !== Date.parse(runTime)) continue;
        const name = url.searchParams.get('time'), hours = blockHours(name);
        if (hours.length) blocks.set(name, { name, hours });
    }
    return [...blocks.values()].sort((a,b) => a.hours[0] - b.hours[0]);
}
function inventorySummary(inventory) {
    const fields = new Map();
    for (const line of inventory.split(/\r?\n/)) {
        const m = /:d=(\d{10}):(UGRD|VGRD):(\d+) mb:(anl|\d+ hour fcst):/.exec(line);
        if (!m) continue;
        const hour = m[4] === 'anl' ? 0 : Number(m[4].match(/\d+/)[0]);
        const key = `${m[1]}:${hour}:${m[3]}`, pair = fields.get(key) || new Set();
        pair.add(m[2]); fields.set(key,pair);
    }
    const complete=[...fields].filter(([,pair])=>pair.size===2).map(([key])=>key.split(':'));
    const run=[...new Set(complete.map(x=>x[0]))].sort().at(-1);
    if(!run) fail('MALFORMED_GRIB','Aucun couple UGRD/VGRD utilisable dans le GRIB local.');
    const selected=complete.filter(x=>x[0]===run);
    return {runTime:`${run.slice(0,4)}-${run.slice(4,6)}-${run.slice(6,8)}T${run.slice(8,10)}:00:00.000Z`,
        forecastHours:[...new Set(selected.map(x=>+x[1]))].sort((a,b)=>a-b),
        pressureLevels:[...new Set(selected.map(x=>+x[2]))].filter(p=>PRESSURE_LEVELS.includes(p)).sort((a,b)=>a-b)};
}
function assertPublicGroupInventory(inventory,runTime,group) {
    const expected=PUBLIC_GROUP_BY_NAME.get(group.name),stamp=new Date(runTime).toISOString().slice(0,13).replace(/[-T]/g,'');
    if(!expected)fail('CATALOG_INVALID','Groupe IP1 public invalide.');
    for(let hour=expected.firstHour;hour<=expected.lastHour;hour++)for(const pressure of PRESSURE_LEVELS)for(const field of ['UGRD','VGRD']) {
        const time=hour===0?'anl':`${hour} hour fcst`;
        if(!inventory.includes(`:d=${stamp}:${field}:${pressure} mb:${time}:`))
            fail('MALFORMED_GRIB','Paquet IP1 incomplet ou réseau incorrect : une échéance ou un niveau de vent manque.');
    }
}
function selectBlock(blocks, hour) {
    const found = Number.isInteger(hour) && blocks.find(b => b.hours.includes(hour));
    if (!found) fail('PACKAGE_UNAVAILABLE', 'Échéance ou paquet AROME indisponible.', 422);
    return found;
}
function cacheKey(runTime, block) {
    if (!Number.isFinite(Date.parse(runTime)) || !blockHours(block).length) fail('INVALID_REQUEST', 'Clé de cache AROME invalide.', 422);
    return `AROME_0.025_IP1_${new Date(runTime).toISOString().replace(/[-:.]/g,'')}_${block}.grib2`;
}
// Validate every GRIB2 message boundary without loading a 500 MB bundle into RAM.
async function validateGrib(file) {
    const handle = await fsp.open(file, 'r');
    try {
        const size = (await handle.stat()).size, header = Buffer.alloc(16), end = Buffer.alloc(4);
        let offset = 0, count = 0;
        while (offset < size) {
            if ((await handle.read(header,0,16,offset)).bytesRead !== 16 || header.toString('ascii',0,4) !== 'GRIB' || header[7] !== 2)
                fail('CACHE_CORRUPT','Fichier GRIB incomplet ou corrompu. Retirez ce paquet du cache pour le télécharger à nouveau.');
            const length = Number(header.readBigUInt64BE(8));
            if (!Number.isSafeInteger(length) || length < 20 || offset + length > size)
                fail('CACHE_CORRUPT','Fichier GRIB incomplet ou corrompu. Retirez ce paquet du cache pour le télécharger à nouveau.');
            await handle.read(end,0,4,offset + length - 4);
            if (end.toString() !== '7777') fail('CACHE_CORRUPT','Terminaison GRIB invalide dans le cache.');
            offset += length; count++;
        }
        if (!count) fail('MALFORMED_GRIB','Le fichier GRIB ne contient aucun champ.');
        return { size, count };
    } finally { await handle.close(); }
}
async function runWgrib(root, args) {
    const executable = path.join(root,'runtime','wgrib2','wgrib2.exe');
    try { await fsp.access(executable); } catch { fail('WGRIB2_MISSING','wgrib2 absent : installez runtime/wgrib2 avec toutes ses DLL.',503); }
    return new Promise((resolve,reject) => {
        const child = spawn(executable,args,{cwd:path.dirname(executable), windowsHide:true, stdio:['ignore','pipe','pipe'],
            env: { ...process.env, OMP_NUM_THREADS:'2', METEOFRANCE_AROME_TOKEN:'', METEOFRANCE_USERNAME:'', METEOFRANCE_PASSWORD:'' } });
        let output = '', overflow = false;
        const timer = setTimeout(() => child.kill(), 180000);
        child.stdout.on('data',chunk => { output += chunk; if(output.length > 2e6) {overflow=true;child.kill();} });
        child.stderr.resume(); // Never return native stderr or process/environment details to the client.
        child.on('error', () => { clearTimeout(timer); reject(new AromeError('WGRIB2_FAILED','Impossible de lancer wgrib2. Vérifiez les DLL adjacentes.')); });
        child.on('close',code => { clearTimeout(timer); code === 0 && !overflow ? resolve(output) :
            reject(new AromeError('WGRIB2_FAILED','Échec ou délai dépassé de wgrib2. Vérifiez le GRIB et les DLL adjacentes.')); });
    });
}
async function decodeCsv(file, {bounds, pressureHpa, runTime, forecastHour}) {
    const points = new Map();
    const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay:Infinity });
    const valid = Date.parse(runTime) + forecastHour * 3600000;
    for await (const line of lines) {
        const m = /^"([^"]+)","([^"]+)","(UGRD|VGRD)","([^"]+)",([^,]+),([^,]+),([^,]+)$/.exec(line);
        if (!m || m[4] !== `${pressureHpa} mb` || Date.parse(m[1].replace(' ','T')+'Z') !== Date.parse(runTime) || Date.parse(m[2].replace(' ','T')+'Z') !== valid)
            fail('MALFORMED_GRIB','Champs GRIB incompatibles avec le réseau, le niveau ou l’échéance demandés.');
        const lon = ((Number(m[5])+540)%360)-180, lat = Number(m[6]), value = Number(m[7]);
        if (![lon,lat,value].every(Number.isFinite) || Math.abs(value)>1e10) continue;
        if(lon < bounds.west-1e-7 || lon > bounds.east+1e-7 || lat < bounds.south-1e-7 || lat > bounds.north+1e-7) continue;
        const key = `${lat},${lon}`, p = points.get(key) || {lat,lon};
        p[m[3] === 'UGRD' ? 'uMs':'vMs'] = value; points.set(key,p);
    }
    const result = [...points.values()].filter(p => Number.isFinite(p.uMs) && Number.isFinite(p.vMs))
        .map(p => ({...p,...windFromUV(p.uMs,p.vMs)})).sort((a,b)=>a.lat-b.lat || a.lon-b.lon);
    if (!result.length) fail('EXTRACTION_EMPTY','Aucun vent exploitable dans cette zone au niveau demandé.');
    return { points:result };
}
async function extractWind(root, source, request, workDirectory, runner = runWgrib) {
    await fsp.mkdir(workDirectory,{recursive:true});
    const directory = await fsp.mkdtemp(path.join(workDirectory,'extract-'));
    try {
        const crop = path.join(directory,'wind.grib2'), csv = path.join(directory,'wind.csv');
        const {bounds:b,pressureHpa,forecastHour,runTime} = request;
        const stamp = new Date(runTime).toISOString().slice(0,13).replace(/[-T]/g,'');
        const match = `:d=${stamp}:(UGRD|VGRD):${pressureHpa} mb:${forecastHour === 0 ? 'anl' : forecastHour+' hour fcst'}:`;
        console.info(`AROME source: ${path.relative(root,source)}; run: ${runTime}; request: H+${forecastHour} / ${pressureHpa} hPa; bbox: west=${b.west} east=${b.east} south=${b.south} north=${b.north}`);
        const inventory = await runner(root,[source,'-match',match,'-set_grib_type','same','-small_grib',`${b.west}:${b.east}`,`${b.south}:${b.north}`,crop]);
        const uRecords=(inventory.match(/:UGRD:/g)||[]).length,vRecords=(inventory.match(/:VGRD:/g)||[]).length;
        console.info(`AROME matching records: U=${uRecords} V=${vRecords}`);
        if (uRecords !== 1 || vRecords !== 1)
            fail('EXTRACTION_FAILED','Le paquet ne contient pas la paire U/V demandée.');
        await validateGrib(crop);
        const grid = await runner(root,[crop,'-grid']);
        if (!grid.includes('lat-lon grid:') || !grid.includes('winds(N/S)'))
            fail('UNSUPPORTED_GRID','Grille ou orientation des composantes du vent non prise en charge.');
        await runner(root,[crop,'-csv',csv]);
        const decoded=await decodeCsv(csv,request);
        console.info(`AROME geographic extraction: ${decoded.points.length} paired wind points`);
        return {runTime,validTime:new Date(Date.parse(runTime)+forecastHour*3600000).toISOString(),forecastHour,pressureHpa,bounds:b,...decoded};
    } finally { await fsp.rm(directory,{recursive:true,force:true}); }
}
function createAromeProvider({root, fetchImpl = fetch, runner = runWgrib, renameImpl = fsp.rename, unlinkImpl = fsp.unlink, now = Date.now} = {}) {
    const cache = path.join(root,'runtime','arome','cache'), jobs = new Map();
    const fallback = path.join(root,'runtime','arome','arome-ip1-00H06H.grib2');
    const activeRunFile = path.join(root,ACTIVE_RUN_PATH);
    let catalog = null, catalogPending = null, publicCatalog = null, publicCatalogPending = null, queue = Promise.resolve(), sources = new Map(), cleanupPending = null;
    const HOUR_MS = 3600000, EXPIRY_GRACE_MS = 3 * HOUR_MS, CLEANUP_INTERVAL_MS = HOUR_MS;
    const utcHour = value => Math.floor(value / HOUR_MS) * HOUR_MS;
    const expiryForGroup = (runTime, name) => {
        const group = PUBLIC_GROUP_BY_NAME.get(name), runMs = Date.parse(runTime);
        return group && Number.isFinite(runMs) ? runMs + group.lastHour * HOUR_MS + EXPIRY_GRACE_MS : NaN;
    };
    function parseManagedRunDirectory(name) {
        const match = /^(\d{17})-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(name);
        if (!match) return null;
        const stamp = match[1];
        const runTime = `${stamp.slice(0,4)}-${stamp.slice(4,6)}-${stamp.slice(6,8)}T${stamp.slice(8,10)}:${stamp.slice(10,12)}:${stamp.slice(12,14)}.${stamp.slice(14)}Z`;
        return Number.isFinite(Date.parse(runTime)) ? new Date(runTime).toISOString() : null;
    }
    async function atomicWriteManifest(value) {
        const temp = `${activeRunFile}.${randomUUID()}.tmp`;
        try {
            await fsp.mkdir(path.dirname(activeRunFile), {recursive:true});
            await fsp.writeFile(temp, JSON.stringify(value), {flag:'wx'});
            await renameImpl(temp, activeRunFile);
        } finally { await fsp.rm(temp, {force:true}); }
    }
    async function fetchPublic(url, {headers={}, timeoutMs=30000, attempts=3}={}) {
        let lastError = null;
        for (let attempt=0;attempt<attempts;attempt++) {
            let response;
            try { response=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.timeout(timeoutMs)}); }
            catch (error) {
                lastError=error;
                if (attempt+1<attempts) { await new Promise(resolve=>setTimeout(resolve,250*(attempt+1))); continue; }
                fail('NETWORK_FAILED','Connexion à la source publique AROME impossible ou délai dépassé.');
            }
            if (response.ok) return response;
            if ([429,500,502,503,504].includes(response.status) && attempt+1<attempts) {
                try { await response.body?.cancel(); } catch {}
                await new Promise(resolve=>setTimeout(resolve,250*(attempt+1))); continue;
            }
            if (response.status===404) fail('PUBLIC_RESOURCE_MISSING','Une ressource de la source publique AROME est indisponible.',404);
            fail('PUBLIC_SOURCE_FAILED',`Source publique AROME indisponible (HTTP ${response.status}).`,502);
        }
        if (lastError) fail('NETWORK_FAILED','Connexion à la source publique AROME impossible ou délai dépassé.');
        fail('PUBLIC_SOURCE_FAILED','La source publique AROME est indisponible.');
    }
    async function fetchPublicCatalog(force=false) {
        if (publicCatalog && !force && now()-publicCatalog.at<300000) return publicCatalog.value;
        if (publicCatalogPending) return publicCatalogPending;
        publicCatalogPending=(async()=>{
            const response=await fetchPublic(PUBLIC_CATALOG_URL,{headers:{Accept:'application/json'}});
            let dataset;
            try { dataset=await response.json(); } catch { fail('CATALOG_INVALID','Le catalogue public AROME contient un JSON invalide.'); }
            const run=latestPublicRun(dataset);
            if (!run) fail('PUBLIC_RUN_INCOMPLETE','Aucun groupe AROME IP1 disponible dans le catalogue public.');
            const value={...run,model:'AROME',grid:'0.025',package:'IP1',forecastHours:forecastHoursForGroups(run.groups),pressureLevels:PRESSURE_LEVELS};
            publicCatalog={at:now(),value}; return value;
        })().finally(()=>{publicCatalogPending=null;});
        return publicCatalogPending;
    }
    async function inspectLocal(file,label) {
        try {
            const stat=await fsp.stat(file);if(!stat.isFile())return null;
            await validateGrib(file);
            const info=inventorySummary(await runner(root,[file,'-s']));
            const id=createHash('sha256').update(`${file}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0,24);
            return {...info,id,file,label,bytes:stat.size};
        } catch { return null; }
    }
    async function discoverLocal(force=false) {
        if(catalog&&!force&&now()-catalog.at<300000)return catalog.value;
        if(catalogPending)return catalogPending;
        catalogPending=(async()=>{
            const candidates=[];
            const publicSources=[];
            try {
                const manifest=JSON.parse(await fsp.readFile(activeRunFile,'utf8'));
                const runDirectory=path.resolve(root,manifest.directory), expectedRoot=path.resolve(root,PUBLIC_RUN_ROOT);
                if(manifest.version===1&&Number.isFinite(Date.parse(manifest.runTime))&&Array.isArray(manifest.packages)&&
                    runDirectory.startsWith(expectedRoot+path.sep)) {
                    const groups=[];
                    const names=new Set();
                    for(const item of manifest.packages) {
                        if(!item||typeof item.file!=='string'||path.basename(item.file)!==item.file||!PUBLIC_GROUP_BY_NAME.has(item.name)||names.has(item.name))throw new Error('invalid manifest');
                        names.add(item.name);
                        const file=path.resolve(runDirectory,item.file),stat=await fsp.lstat(file);
                        if(!file.startsWith(runDirectory+path.sep)||!stat.isFile()||stat.isSymbolicLink()||stat.size!==item.bytes)throw new Error('invalid package');
                        const expected=PUBLIC_GROUP_BY_NAME.get(item.name);
                        groups.push({name:item.name,hours:Array.from({length:expected.lastHour-expected.firstHour+1},(_,i)=>expected.firstHour+i),file,bytes:stat.size});
                    }
                    const ordered=groups.map(group=>group.name);
                    const forecastHours=forecastHoursForGroups(groups).filter(hour=>Date.parse(manifest.runTime)+hour*HOUR_MS>=utcHour(now()));
                    if(groups.length>0&&forecastHours.length>0&&ordered.every((name,index)=>index===0||PUBLIC_GROUPS.indexOf(name)>PUBLIC_GROUPS.indexOf(ordered[index-1]))) {
                        const id=createHash('sha256').update(JSON.stringify([manifest.runTime,groups.map(g=>[g.name,g.bytes])])).digest('hex').slice(0,24);
                        publicSources.push({id,runTime:manifest.runTime,groups,forecastHours,pressureLevels:PRESSURE_LEVELS,
                            label:'public',bytes:groups.reduce((n,g)=>n+g.bytes,0)});
                    }
                }
            } catch {}
            try { for(const name of await fsp.readdir(cache)) if(/^AROME_0\.025_IP1_.*\.grib2$/.test(name)) {
                const file=path.join(cache,name);
                try {const meta=JSON.parse(await fsp.readFile(file+'.json','utf8'));if(meta.bytes===(await fsp.stat(file)).size)candidates.push(file);}catch{}
            }} catch {}
            const available=[];
            for(const file of candidates){const item=await inspectLocal(file,'cache');if(item){item.forecastHours=item.forecastHours.filter(hour=>Date.parse(item.runTime)+hour*HOUR_MS>=utcHour(now()));if(item.forecastHours.length)available.push(item);}}
            const local=await inspectLocal(fallback,'locale');if(local){local.forecastHours=local.forecastHours.filter(hour=>Date.parse(local.runTime)+hour*HOUR_MS>=utcHour(now()));if(local.forecastHours.length)available.push(local);}
            const cached=available.filter(s=>s.label==='cache').sort((a,b)=>Date.parse(b.runTime)-Date.parse(a.runTime));
            const source=publicSources[0]||cached[0]||available.find(s=>s.label==='locale');
            if(!source)fail('LOCAL_GRIB_MISSING','Aucun GRIB AROME local valide. Utilisez « Mettre à jour le GRIB ».',503);
            sources=new Map([...available,...publicSources].map(s=>[s.id,s]));
            const value={model:'AROME',grid:'0.025',package:'IP1',runTime:source.runTime,forecastHours:source.forecastHours,
                pressureLevels:source.pressureLevels,sourceId:source.id,sourceLabel:source.label,sourceBytes:source.bytes,local:true};
            catalog={at:now(),value};return value;
        })().finally(()=>{catalogPending=null;});
        return catalogPending;
    }
    async function groupStatus(runTime, group) {
        if (expiryForGroup(runTime, group.name) <= now()) return 'expired';
        let exists = false;
        const publicRoot = path.join(root, PUBLIC_RUN_ROOT);
        try {
            const entries = await fsp.readdir(publicRoot, {withFileTypes:true});
            for (const entry of entries) {
                if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
                const directoryRun = parseManagedRunDirectory(entry.name);
                if (Date.parse(directoryRun) !== Date.parse(runTime)) continue;
                const directory = path.join(publicRoot, entry.name), file = path.join(directory, `${group.name}.grib2`);
                let dirStat, stat;
                try {
                    dirStat=await fsp.lstat(directory);
                    stat=await fsp.lstat(file);
                } catch(error) { if(error?.code!=='ENOENT')exists=true; continue; }
                if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || stat.isSymbolicLink() || !stat.isFile()) { exists = true; continue; }
                exists = true;
                try {
                    let manifest=null;
                    try { manifest=JSON.parse(await fsp.readFile(activeRunFile, 'utf8')); } catch {}
                    if (manifest && path.resolve(root, manifest.directory) === path.resolve(directory)) {
                        const receipt = manifest.packages?.find(item=>item.name===group.name&&item.file===path.basename(file));
                        if (!receipt || receipt.bytes !== stat.size) continue;
                    }
                    await validateGrib(file);
                    assertPublicGroupInventory(await runner(root, [file, '-s']), runTime, group);
                    return 'downloaded';
                } catch { exists = true; }
            }
        } catch {}
        return exists ? 'invalid' : 'not-downloaded';
    }
    async function discoverRemote(force = false) {
        const run = await fetchPublicCatalog(force);
        const operation = queue.then(()=>Promise.all(run.groups.map(async group=>({...group,status:await groupStatus(run.runTime,group)}))));
        queue = operation.catch(()=>{});
        return {...run,groups:await operation};
    }
    async function discover(force=false) {
        const operation=queue.then(()=>discoverLocal(force));
        queue=operation.catch(()=>{});
        return operation;
    }
    async function performCleanup(at = now()) {
        const expired = [], directoriesToCheck = new Set();
        const publicRoot = path.join(root, PUBLIC_RUN_ROOT);
        let activeManifest = null, activeRunDirectory = null;
        try {
            const manifest = JSON.parse(await fsp.readFile(activeRunFile, 'utf8'));
            const directory = path.resolve(root, manifest.directory), expectedRoot = path.resolve(root, PUBLIC_RUN_ROOT);
            const runDirName = path.basename(directory), parsedRun = parseManagedRunDirectory(runDirName);
            if (manifest.version === 1 && Number.isFinite(Date.parse(manifest.runTime)) && Date.parse(parsedRun) === Date.parse(manifest.runTime) &&
                Array.isArray(manifest.packages) && directory.startsWith(expectedRoot + path.sep)) {
                const dirStat = await fsp.lstat(directory);
                if (!dirStat.isSymbolicLink() && dirStat.isDirectory()) { activeManifest = manifest; activeRunDirectory = directory; }
            }
        } catch {}
        // Remove expired references first. If the atomic switch fails, no referenced GRIB is deleted.
        if (activeManifest) {
            const kept = [], expiredNames = new Set();
            for (const item of activeManifest.packages) {
                const group = item && PUBLIC_GROUP_BY_NAME.get(item.name);
                if (group && expiryForGroup(activeManifest.runTime, item.name) <= at && item.file === `${item.name}.grib2`) {
                    expiredNames.add(item.name);
                } else kept.push(item);
            }
            if (expiredNames.size) {
                const reconciled={...activeManifest,packages:kept};
                await atomicWriteManifest(reconciled);
                activeManifest=reconciled;
            }
        }
        try {
            const rootStat = await fsp.lstat(publicRoot);
            if (!rootStat.isSymbolicLink() && rootStat.isDirectory()) {
                for (const entry of await fsp.readdir(publicRoot, {withFileTypes:true})) {
                    if (!entry.isDirectory() || entry.name.startsWith('.')) continue; // staging and unknown folders are never traversed
                    const runTime = parseManagedRunDirectory(entry.name);
                    if (!runTime) continue;
                    const directory = path.join(publicRoot, entry.name), dirStat = await fsp.lstat(directory);
                    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
                    directoriesToCheck.add(directory);
                    for (const group of AROME_IP1_GROUPS) {
                        if (expiryForGroup(runTime, group.name) > at) continue;
                        const file = path.join(directory, `${group.name}.grib2`);
                        if (directory === activeRunDirectory && activeManifest?.packages.some(item=>item.file===path.basename(file)&&item.name===group.name)) continue;
                        try {
                            const stat = await fsp.lstat(file);
                            if (!stat.isSymbolicLink() && stat.isFile()) {
                                await validateGrib(file);
                                assertPublicGroupInventory(await runner(root, [file, '-s']), runTime, group);
                                expired.push(file);
                            }
                        } catch {}
                    }
                }
            }
        } catch {}
        // Legacy managed cache files require both their download receipt and an inventory that
        // agrees with the run/block identity. Unverifiable or busy files are deliberately kept.
        try {
            const cacheStat = await fsp.lstat(cache);
            if (!cacheStat.isSymbolicLink() && cacheStat.isDirectory()) for (const name of await fsp.readdir(cache)) {
                const match = /^AROME_0\.025_IP1_(\d{8}T\d{9}Z)_(\d{2,3}H\d{2,3}H)\.grib2$/.exec(name);
                if (!match) continue;
                const file = path.join(cache, name), groupHours = blockHours(match[2]);
                try {
                    const stat = await fsp.lstat(file), metaFile = file + '.json', metaStat = await fsp.lstat(metaFile);
                    if (stat.isSymbolicLink() || !stat.isFile() || metaStat.isSymbolicLink() || !metaStat.isFile() || !groupHours.length) continue;
                    const meta = JSON.parse(await fsp.readFile(metaFile, 'utf8'));
                    if (meta.bytes !== stat.size) continue;
                    await validateGrib(file);
                    const info = inventorySummary(await runner(root, [file, '-s']));
                    const stamp = new Date(info.runTime).toISOString().replace(/[-:.]/g, '');
                    if (stamp !== match[1] || info.forecastHours.length !== groupHours.length || info.forecastHours.some((hour,index)=>hour!==groupHours[index])) continue;
                    if (Date.parse(info.runTime) + info.forecastHours.at(-1) * HOUR_MS + EXPIRY_GRACE_MS <= at) expired.push(file);
                } catch {}
            }
        } catch {}
        let removed = 0, busy = 0;
        for (const file of new Set(expired)) {
            try {
                const stat = await fsp.lstat(file);
                if (stat.isSymbolicLink() || !stat.isFile()) continue;
                await unlinkImpl(file); removed++;
                if (path.dirname(file) === cache) await fsp.rm(file + '.json', {force:true});
            } catch (error) {
                if (['EBUSY','EPERM','EACCES'].includes(error?.code)) busy++;
            }
        }
        for (const directory of directoriesToCheck) {
            if (directory === activeRunDirectory) continue;
            try { await fsp.rmdir(directory); } catch {} // only removes an empty, known run directory
        }
        for (const [id, source] of sources) {
            if (Array.isArray(source.groups)) {
                const remaining=[];
                for (const group of source.groups) {
                    if (expiryForGroup(source.runTime, group.name) <= at) continue;
                    try { const stat=await fsp.lstat(group.file); if(stat.isFile()&&!stat.isSymbolicLink())remaining.push(group); } catch {}
                }
                source.groups=remaining;
                source.forecastHours=forecastHoursForGroups(remaining).filter(hour=>Date.parse(source.runTime)+hour*HOUR_MS>=utcHour(at));
                if (!remaining.length || !source.forecastHours.length) sources.delete(id);
            } else if (source.file) {
                try {
                    const stat=await fsp.lstat(source.file);
                    if(!stat.isFile()||stat.isSymbolicLink())sources.delete(id);
                    else {
                        source.forecastHours=source.forecastHours.filter(hour=>Date.parse(source.runTime)+hour*HOUR_MS>=utcHour(at));
                        if(!source.forecastHours.length)sources.delete(id);
                    }
                }
                catch { sources.delete(id); }
            }
        }
        catalog = null;
        return {removed, busy};
    }
    function cleanup() {
        if (cleanupPending) return cleanupPending;
        const operation = queue.then(()=>performCleanup());
        queue = operation.catch(error=>{console.error(`AROME cleanup failed: ${safeError(error).code} ${safeError(error).message}`);});
        cleanupPending = operation.finally(()=>{cleanupPending=null;});
        return cleanupPending;
    }
    async function downloadGroup(run, group, destination, progress, fileIndex, overallBefore, downloadGroups=run.groups) {
        const url=validatePublicObjectUrl(group.url,{runTime:run.runTime,group:group.name});
        if(!url)fail('CATALOG_INVALID','URL de ressource publique AROME invalide.');
        for(let attempt=0;attempt<2;attempt++) {
            const partial=destination+'.'+randomUUID()+'.part';let bytes=0;
            try {
                const response=await fetchPublic(url.href,{headers:{Accept:'application/octet-stream'},timeoutMs:30*60*1000,attempts:2});
                const header=response.headers.get('content-length');
                const parsedHeader=typeof header==='string'&&/^\d+$/.test(header)?Number(header):NaN;
                const headerSize=Number.isSafeInteger(parsedHeader)&&parsedHeader>0?parsedHeader:null;
                if(headerSize)group.bytes=headerSize;
                const total=headerSize||group.bytes||null;
                const displayTotal=total||ESTIMATED_DOWNLOAD_BYTES;
                const fileTotalEstimated=!total;
                const overallEstimate=publicRunEstimatedBytes(downloadGroups);
                const overallTotalBytes=overallEstimate.bytes;
                progress({state:'downloading',fileIndex,fileCount:downloadGroups.length,fileName:group.name,fileBytes:0,fileTotalBytes:displayTotal,
                    fileTotalEstimated,overallBytes:overallBefore,overallTotalBytes,overallTotalEstimated:overallEstimate.estimated});
                await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,enc,done){bytes+=chunk.length;
                    progress({state:'downloading',fileIndex,fileCount:downloadGroups.length,fileName:group.name,fileBytes:bytes,fileTotalBytes:displayTotal,
                        fileTotalEstimated,overallBytes:overallBefore+bytes,overallTotalBytes,overallTotalEstimated:overallEstimate.estimated});done(null,chunk);}}),fs.createWriteStream(partial,{flags:'wx'}));
                if(total&&bytes!==total)fail('DOWNLOAD_INCOMPLETE','Téléchargement du paquet AROME incomplet.');
                progress({state:'validating',fileIndex,fileCount:downloadGroups.length,fileName:group.name,overallBytes:overallBefore+bytes,overallTotalBytes});
                await validateGrib(partial);
                const inventory=await runner(root,[partial,'-s']);
                assertPublicGroupInventory(inventory,run.runTime,group);
                await renameImpl(partial,destination);return {name:group.name,hours:group.hours,bytes,file:path.basename(destination)};
            } catch(error) {
                if(error instanceof AromeError)throw error;
                if(attempt===0&&!['ENOSPC','EACCES','EPERM','EROFS'].includes(error?.code))continue;
                fail('DOWNLOAD_FAILED','Échec du téléchargement ou de l’écriture du cache AROME.');
            } finally {await fsp.rm(partial,{force:true});}
        }
        fail('DOWNLOAD_FAILED','Échec du téléchargement du paquet AROME.');
    }
    async function findReusableGroup(runTime,group) {
        const expected=PUBLIC_GROUP_BY_NAME.get(group.name);
        if(!expected||expiryForGroup(runTime,group.name)<=now())return null;
        let directories=[];
        try {directories=(await fsp.readdir(path.join(root,PUBLIC_RUN_ROOT),{withFileTypes:true})).filter(item=>item.isDirectory()&&!item.name.startsWith('.'));}
        catch{return null;}
        let activeDirectory=null;
        try {
            const active=JSON.parse(await fsp.readFile(activeRunFile,'utf8'));
            if(Date.parse(active.runTime)===Date.parse(runTime))activeDirectory=path.resolve(root,active.directory);
        } catch {}
        directories.sort((a,b)=>{
            const ap=activeDirectory&&path.resolve(root,PUBLIC_RUN_ROOT,a.name)===activeDirectory?1:0;
            const bp=activeDirectory&&path.resolve(root,PUBLIC_RUN_ROOT,b.name)===activeDirectory?1:0;
            return bp-ap;
        });
        for(const directory of directories) {
            const file=path.join(root,PUBLIC_RUN_ROOT,directory.name,`${group.name}.grib2`);
            try {
                const stat=await fsp.lstat(file);
                if(!stat.isFile()||stat.isSymbolicLink()||group.bytes&&stat.size!==group.bytes)continue;
                await validateGrib(file);
                assertPublicGroupInventory(await runner(root,[file,'-s']),runTime,group);
                return {file,bytes:stat.size};
            } catch {}
        }
        return null;
    }
    function start(input) {
        let bounds;
        try {validatePressure(input?.pressureHpa);bounds=routeBounds(input?.route);} catch(e){fail('INVALID_REQUEST',e.message,422);}
        if(!Number.isInteger(input.forecastHour) || !Number.isFinite(Date.parse(input.runTime))) fail('INVALID_REQUEST','Réseau ou échéance invalide.',422);
        const source=sources.get(input.sourceId);
        if(!source)fail('SOURCE_CHANGED','La source AROME locale a changé. Rechargez AROME.',409);
        if(!source.forecastHours.includes(input.forecastHour)||!source.pressureLevels.includes(input.pressureHpa))fail('INVALID_REQUEST','Échéance ou niveau absent du GRIB actif.',422);
        const group=source.groups?.find(item=>item.hours.includes(input.forecastHour));
        const sourceFile=group?.file||source.file;
        if(!sourceFile)fail('SOURCE_CHANGED','Le paquet AROME correspondant est absent. Rechargez AROME.',409);
        const key=JSON.stringify([source.id,input.forecastHour,input.pressureHpa,bounds]);
        for(const [id,job] of jobs) {
            if(Date.now()-job.updated>3600000 && ['ready','error'].includes(job.state))jobs.delete(id);
            else if(job.key===key && job.state!=='error') return {jobId:id};
        }
        if(jobs.size>=24) {
            const completed=[...jobs].find(([,j])=>['ready','error'].includes(j.state));
            if(completed)jobs.delete(completed[0]);else fail('BUSY','AROME occupé. Réessayez après le traitement en cours.',429);
        }
        const jobId=randomUUID(),job={key,state:'queued',updated:Date.now()};jobs.set(jobId,job);
        const progress=value=>{Object.assign(job,value,{updated:Date.now()});if(value.state&&value.state!=='authenticating')delete job.authStage;if(value.state&&value.state!=='downloading'){delete job.bytes;delete job.downloadedBytes;delete job.totalBytes;delete job.totalEstimated;}};
        // Serial jobs share cached bundles and avoid parallel 500 MB downloads/native processes.
        queue=queue.then(async()=>{
            progress({source:source.label,sourceRun:source.runTime,forecastHour:input.forecastHour,pressureHpa:input.pressureHpa,bounds});
            progress({state:'processing'});
            const result=await extractWind(root,sourceFile,{...input,runTime:source.runTime,bounds},cache,runner);
            progress({state:'ready',result});
        }).catch(error=>{const safe=safeError(error);console.error(`AROME job failed: ${safe.code} ${safe.message}`);progress({state:'error',error:safe});});
        return {jobId};
    }
    function job(id) {
        const item=jobs.get(id);if(!item)fail('JOB_MISSING','Traitement AROME expiré ou introuvable. Actualisez.',404);
        const {key,updated,...publicValue}=item;return publicValue;
    }
    function update(input) {
        const selectedNames=validateSelectedGroupNames(input?.groups);
        if(typeof input?.runTime!=='string'||!Number.isFinite(Date.parse(input.runTime)))
            fail('INVALID_REQUEST','Run AROME invalide. Actualisez les périodes disponibles.',422);
        if(jobs.size>=24) {
            const completed=[...jobs].find(([,j])=>['ready','error'].includes(j.state));
            if(completed)jobs.delete(completed[0]);else fail('BUSY','AROME occupé. Réessayez après le traitement en cours.',429);
        }
        const jobId=randomUUID(),job={key:`update:${jobId}`,state:'queued',updated:Date.now()};jobs.set(jobId,job);
        const progress=value=>{Object.assign(job,value,{updated:Date.now()});if(!['downloading','validating','reusing'].includes(value.state))for(const key of ['fileIndex','fileCount','fileName','fileBytes','fileTotalBytes','fileTotalEstimated','overallBytes','overallTotalBytes','overallTotalEstimated'])delete job[key];};
        queue=queue.then(async()=>{
            progress({state:'discovering'});
            const discovered=await fetchPublicCatalog(true);
            if(Date.parse(input.runTime)!==Date.parse(discovered.runTime))fail('RUN_CHANGED','Un nouveau run AROME est disponible. Actualisez les périodes avant le téléchargement.',409);
            const groups=selectedNames.map(name=>discovered.groups.find(group=>group.name===name));
            if(groups.some(group=>!group))fail('GROUP_UNAVAILABLE','Une période sélectionnée n’est plus disponible dans le catalogue public.',409);
            if(groups.some(group=>expiryForGroup(discovered.runTime,group.name)<=now()))
                fail('GROUP_EXPIRED','Une période AROME sélectionnée a expiré et ne peut plus être téléchargée.',409);
            const run={...discovered,groups};
            const reusableGroups=new Map();
            for(const group of groups)reusableGroups.set(group.name,await findReusableGroup(run.runTime,group));
            const downloadGroups=groups.filter(group=>!reusableGroups.get(group.name));
            const runId=`${run.runTime.replace(/[-:.TZ]/g,'')}-${randomUUID()}`;
            const staging=path.join(root,PUBLIC_RUN_ROOT,`.staging-${runId}`),published=path.join(root,PUBLIC_RUN_ROOT,runId);
            const manifestTemp=activeRunFile+'.'+randomUUID()+'.tmp';let publishedDirectory=false,overallBytes=0,activated=false;
            try {
                await fsp.mkdir(staging,{recursive:true});
                const packages=[];
                let downloadIndex=0;
                for(let i=0;i<run.groups.length;i++) {
                    const group=run.groups[i],destination=path.join(staging,`${group.name}.grib2`);
                    const reusable=reusableGroups.get(group.name);
                    let record;
                    if(reusable) {
                        progress({state:'reusing',fileName:group.name});
                        await fsp.copyFile(reusable.file,destination);
                        const stat=await fsp.stat(destination);
                        if(stat.size!==reusable.bytes)fail('CACHE_CORRUPT','Un groupe AROME réutilisé a changé pendant sa copie.');
                        await validateGrib(destination);
                        assertPublicGroupInventory(await runner(root,[destination,'-s']),run.runTime,group);
                        record={name:group.name,hours:group.hours,bytes:stat.size,file:path.basename(destination)};
                    } else record=await downloadGroup(run,group,destination,progress,++downloadIndex,overallBytes,downloadGroups);
                    packages.push(record);overallBytes+=record.bytes;
                }
                await fsp.mkdir(path.dirname(published),{recursive:true});await renameImpl(staging,published);publishedDirectory=true;
                const relativeDirectory=path.relative(root,published);
                const manifest={version:1,runTime:run.runTime,directory:relativeDirectory,packages};
                await fsp.writeFile(manifestTemp,JSON.stringify(manifest),{flag:'wx'});
                await renameImpl(manifestTemp,activeRunFile);
                activated=true;
                const forecastHours=forecastHoursForGroups(packages).filter(hour=>Date.parse(run.runTime)+hour*HOUR_MS>=utcHour(now()));
                const source={id:createHash('sha256').update(JSON.stringify([run.runTime,packages.map(g=>[g.name,g.bytes])])).digest('hex').slice(0,24),
                    runTime:run.runTime,groups:packages.map(group=>({...group,file:path.join(published,group.file)})),forecastHours,
                    pressureLevels:PRESSURE_LEVELS,label:'public',bytes:packages.reduce((n,g)=>n+g.bytes,0)};
                sources.set(source.id,source);
                const value={model:'AROME',grid:'0.025',package:'IP1',runTime:source.runTime,forecastHours:source.forecastHours,
                    pressureLevels:source.pressureLevels,sourceId:source.id,sourceLabel:'public',sourceBytes:source.bytes,local:true};
                catalog={at:now(),value};
                const availableGroups=await Promise.all(discovered.groups.map(async({name,hours,bytes})=>({name,hours,bytes,
                    status:await groupStatus(run.runTime,{name,hours,bytes})})));
                progress({state:'ready',result:{...source,local:false,availableGroups}});
            } catch(error) {
                await fsp.rm(staging,{recursive:true,force:true});await fsp.rm(manifestTemp,{force:true});
                if(publishedDirectory&&!activated)await fsp.rm(published,{recursive:true,force:true});
                throw error;
            }
        }).catch(error=>{const safe=safeError(error);console.error(`AROME update failed: ${safe.code} ${safe.message}`);progress({state:'error',error:safe});});
        return {jobId};
    }
    const cleanupTimer=setInterval(()=>{cleanup().catch(()=>{});},CLEANUP_INTERVAL_MS);
    cleanupTimer.unref?.();
    // Update jobs download GRIB packages; wind jobs only read local data.
    const activeUpdateJobs=()=>[...jobs.values()].filter(j=>j.key.startsWith('update:')&&!['ready','error'].includes(j.state));
    function close(){clearInterval(cleanupTimer);}
    return {discover,discoverRemote,start,job,update,cleanup,activeUpdateJobs,close};
}
module.exports={createAromeProvider,AromeError,safeError,parseRuns,parseBlocks,blockHours,selectBlock,cacheKey,validateGrib,runWgrib,extractWind,decodeCsv,inventorySummary,
    parsePublicRunResources,publicRunIsComplete,publicRunTotalBytes,latestCompletePublicRun,latestPublicRun,validateSelectedGroupNames,validatePublicObjectUrl,PUBLIC_GROUPS};
