"use strict";

const { SOURCE, validateTile } = require("./ign-tile-cache.cjs");
const R = 6371008.8;
const DEFAULT_WIDTH_KM = 20;
const MAX_WIDTH_KM = 100;
const MAX_TILES = 250000;

const finite = Number.isFinite;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function validateRequest({ route, corridorKm = DEFAULT_WIDTH_KM, zooms }) {
    if (!Array.isArray(route) || route.length < 1 || route.length > 2000) throw Object.assign(new Error("Route invalide : 1 à 2000 points géographiques sont requis."), { code: "INVALID_ROUTE" });
    if (!finite(corridorKm) || corridorKm < 1 || corridorKm > MAX_WIDTH_KM) throw Object.assign(new Error(`Le couloir doit mesurer entre 1 et ${MAX_WIDTH_KM} km de chaque côté.`), { code: "INVALID_WIDTH" });
    if (!Array.isArray(zooms) || !zooms.length || zooms.length > SOURCE.maxZoom-SOURCE.minZoom+1 || zooms.some(z => !Number.isInteger(z) || z < SOURCE.minZoom || z > SOURCE.maxZoom) || new Set(zooms).size !== zooms.length)
        throw Object.assign(new Error(`Choisissez des niveaux distincts entre ${SOURCE.minZoom} et ${SOURCE.maxZoom}.`), { code: "INVALID_ZOOMS" });
    for (const p of route) if (!p || !finite(p.latitude) || Math.abs(p.latitude) > 85 || !finite(p.longitude) || Math.abs(p.longitude) > 180)
        throw Object.assign(new Error("La route contient une position géographique manquante ou invalide."), { code: "INVALID_ROUTE" });
    if (route.length > 1 && route.every(p => p.latitude === route[0].latitude && p.longitude === route[0].longitude))
        throw Object.assign(new Error("Les waypoints doivent définir au moins un segment distinct."), { code: "INVALID_ROUTE" });
    return { route, corridorKm, zooms: [...zooms].sort((a,b)=>a-b) };
}
function unwrapLongitudes(route) {
    const result = [{ ...route[0], longitude: route[0].longitude }];
    for (let i=1;i<route.length;i++) {
        let longitude=route[i].longitude, prior=result[i-1].longitude;
        while(longitude-prior>180) longitude-=360;
        while(longitude-prior< -180) longitude+=360;
        result.push({ ...route[i], longitude });
    }
    return result;
}
function distPointSegment(p,a,b) {
    const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;
    const t=l?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/l,0,1):0;
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
function orient(a,b,c) { return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x); }
function onSegment(a,b,p) { return Math.min(a.x,b.x)-1e-6<=p.x&&p.x<=Math.max(a.x,b.x)+1e-6&&Math.min(a.y,b.y)-1e-6<=p.y&&p.y<=Math.max(a.y,b.y)+1e-6; }
function segmentsIntersect(a,b,c,d) {
    const o1=orient(a,b,c),o2=orient(a,b,d),o3=orient(c,d,a),o4=orient(c,d,b);
    return (o1===0&&onSegment(a,b,c))||(o2===0&&onSegment(a,b,d))||(o3===0&&onSegment(c,d,a))||(o4===0&&onSegment(c,d,b))||((o1>0)!==(o2>0)&&(o3>0)!==(o4>0));
}
function pointInPolygon(p,poly) {
    let inside=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++) {
        const a=poly[i],b=poly[j]; if(orient(a,b,p)===0&&onSegment(a,b,p))return true;
        if(((a.y>p.y)!==(b.y>p.y))&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
    }
    return inside;
}
function segmentPolygonDistance(a,b,poly) {
    if(pointInPolygon(a,poly)||pointInPolygon(b,poly))return 0;
    let best=Infinity;
    for(let i=0;i<poly.length;i++) {
        const c=poly[i],d=poly[(i+1)%poly.length];
        if(segmentsIntersect(a,b,c,d))return 0;
        best=Math.min(best,distPointSegment(a,c,d),distPointSegment(b,c,d),distPointSegment(c,a,b),distPointSegment(d,a,b));
    }
    return best;
}
function mercator(lon,lat,z) {
    const n=2**z, x=(lon+180)/360*n;
    const sin=Math.sin(clamp(lat,-85.05112878,85.05112878)*Math.PI/180);
    const y=(1-Math.asinh(Math.tan(Math.asin(sin)))/Math.PI)/2*n;
    return {x,y};
}
function unmercator(x,y,z) {
    const n=2**z;
    return {longitude:x/n*360-180,latitude:Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI};
}

// A route-local equirectangular plane (WGS84 mean-radius sphere) keeps metre distances,
// accounts for longitude scaling at mean latitude, and unwraps the antimeridian.
// Calibration itself is affine/local; corridor distortion is below ~0.4% within its 10° validity.
function buildGeometry(input) {
    const { route, corridorKm }=validateRequest(input), geo=unwrapLongitudes(route);
    const lat0=geo.reduce((s,p)=>s+p.latitude,0)/geo.length, lon0=geo.reduce((s,p)=>s+p.longitude,0)/geo.length;
    const cos=Math.cos(lat0*Math.PI/180);
    const pts=geo.map(p=>({x:R*(p.longitude-lon0)*Math.PI/180*cos,y:R*(p.latitude-lat0)*Math.PI/180}));
    const radius=corridorKm*1000, minX=Math.min(...pts.map(p=>p.x))-radius,maxX=Math.max(...pts.map(p=>p.x))+radius;
    const minY=Math.min(...pts.map(p=>p.y))-radius,maxY=Math.max(...pts.map(p=>p.y))+radius;
    const toGeo=(x,y)=>({latitude:lat0+y/R*180/Math.PI,longitude:lon0+x/(R*cos)*180/Math.PI});
    const segments=pts.length===1?[[pts[0],pts[0]]]:pts.slice(0,-1).map((p,i)=>[p,pts[i+1]]);
    const length=segments.reduce((sum,[a,b])=>sum+Math.hypot(b.x-a.x,b.y-a.y),0);
    const areaKm2=(length*2*radius+Math.PI*radius*radius)/1e6;
    return {pts,segments,radius,lat0,lon0,cos,minX,maxX,minY,maxY,toGeo,areaKm2,route:geo};
}
function tilePolygon(z,x,y,geo) {
    // Densify each WMTS edge to ≤2 km so its curved local-metric footprint is conservative.
    const steps=Math.max(4,Math.ceil(2*Math.PI*R/(2**z*2000)));
    const corners=[];
    for(const [a,b] of [[{x,y},{x:x+1,y}],[{x:x+1,y},{x:x+1,y:y+1}],[{x:x+1,y:y+1},{x,y:y+1}],[{x,y:y+1},{x,y}]]) {
        for(let i=0;i<steps;i++) {
            const p=unmercator(a.x+(b.x-a.x)*i/steps,a.y+(b.y-a.y)*i/steps,z);
            let lon=p.longitude;while(lon-geo.lon0>180)lon-=360;while(lon-geo.lon0< -180)lon+=360;
            corners.push({x:R*(lon-geo.lon0)*Math.PI/180*geo.cos,y:R*(p.latitude-geo.lat0)*Math.PI/180});
        }
    }
    return corners;
}
function tileIntersects(z,x,y,g,segments=g.segments) {
    const poly=tilePolygon(z,x,y,g), tolerance=1; // one metre avoids floating-point cracks on exact boundaries
    const px=poly.map(p=>p.x),py=poly.map(p=>p.y),box={minX:Math.min(...px),maxX:Math.max(...px),minY:Math.min(...py),maxY:Math.max(...py)};
    for(const [a,b] of segments) {
        if(Math.max(a.x,b.x)+g.radius<box.minX||Math.min(a.x,b.x)-g.radius>box.maxX||Math.max(a.y,b.y)+g.radius<box.minY||Math.min(a.y,b.y)-g.radius>box.maxY)continue;
        if(segmentPolygonDistance(a,b,poly)<=g.radius+tolerance)return true;
    }
    return false;
}
function enumerateTiles(input) {
    const g=buildGeometry(input), tiles=new Map();let candidateCount=0;
    for(const z of [...new Set(input.zooms)].sort((a,b)=>a-b)) {
        const n=2**z,candidates=new Map();
        for(const [a,b] of g.segments) {
            const minX=Math.min(a.x,b.x)-g.radius,maxX=Math.max(a.x,b.x)+g.radius,minY=Math.min(a.y,b.y)-g.radius,maxY=Math.max(a.y,b.y)+g.radius;
            const nw=g.toGeo(minX,maxY),se=g.toGeo(maxX,minY);
            if(Math.abs(nw.latitude-se.latitude)>20||Math.abs(nw.longitude-se.longitude)>20)throw Object.assign(new Error("Route trop étendue pour une sélection locale fiable."),{code:"ROUTE_TOO_WIDE"});
            const tl=mercator(nw.longitude,nw.latitude,z),br=mercator(se.longitude,se.latitude,z);
            const x0=Math.floor(Math.min(tl.x,br.x))-1,x1=Math.floor(Math.max(tl.x,br.x))+1;
            const y0=Math.max(0,Math.floor(Math.min(tl.y,br.y))-1),y1=Math.min(n-1,Math.floor(Math.max(tl.y,br.y))+1);
            if((x1-x0+1)*(y1-y0+1)>MAX_TILES)throw Object.assign(new Error(`Sélection trop importante (limite de ${MAX_TILES.toLocaleString("fr-FR")} tuiles). Réduisez la zone ou les niveaux de zoom.`),{code:"TOO_MANY_TILES"});
            for(let y=y0;y<=y1;y++)for(let rawX=x0;rawX<=x1;rawX++) {
                const x=((rawX%n)+n)%n,key=`${z}/${x}/${y}`;let candidate=candidates.get(key);if(!candidate){candidate={z,x,y,segments:[]};candidates.set(key,candidate);}candidate.segments.push([a,b]);
                if(candidates.size+candidateCount>MAX_TILES)throw Object.assign(new Error(`Sélection trop importante (limite de ${MAX_TILES.toLocaleString("fr-FR")} cellules candidates). Réduisez la zone ou les niveaux de zoom.`),{code:"TOO_MANY_TILES"});
            }
        }
        candidateCount+=candidates.size;
        for(const [key,candidate] of candidates)if(validateTile(z,candidate.x,candidate.y)&&tileIntersects(z,candidate.x,candidate.y,g,candidate.segments))tiles.set(key,{z,x:candidate.x,y:candidate.y});
    }
    return {tiles:[...tiles.values()],areaKm2:g.areaKm2,corridorKm:input.corridorKm,zooms:[...new Set(input.zooms)].sort((a,b)=>a-b)};
}
function createOfflinePreparation({ cache, concurrency=3 }={}) {
    if(!cache)throw new TypeError("cache required");
    let job=null;
    function publicState() {
        if(!job)return null;
        return {id:job.id,state:job.state,requiredTiles:job.tiles.length,cachedTiles:job.cachedTiles,downloadedTiles:job.downloadedTiles,
            failedTiles:job.failedTiles,remainingTiles:Math.max(0,job.tiles.length-job.cachedTiles-job.downloadedTiles),
            transferredBytes:job.transferredBytes,errors:[...job.errors].slice(-10),cacheLimit:job.cacheLimit,complete:job.state==="complete"&&job.failedTiles===0};
    }
    async function estimate(input) {
        const selected=enumerateTiles(input),scan=cache.inspectTiles(selected.tiles),usage=cache.usage();
        const avgByZoom=cache.averageTileBytesByZoom?.()||{};
        const perZoom={};for(const z of selected.zooms) {
            const missing=scan.missingByZoom[z]||0,avg=scan.averageCachedBytesByZoom[z]||avgByZoom[z]||23856;
            perZoom[z]=Math.round(missing*avg);
        }
        const transferBytes=Object.values(perZoom).reduce((a,b)=>a+b,0);
        return {corridorKm:selected.corridorKm,areaKm2:Math.round(selected.areaKm2),zooms:selected.zooms,totalTiles:selected.tiles.length,
            cachedTiles:scan.cachedTiles,missingTiles:scan.missingTiles,estimatedTransferBytes:transferBytes,estimatedAdditionalBytes:transferBytes,
            currentCacheBytes:usage.tileDataBytes,cacheFileBytes:usage.usedBytes,remainingCacheBytes:Math.max(0,usage.limitBytes-usage.tileDataBytes),limitBytes:usage.limitBytes,
            fitsCache:transferBytes<=Math.max(0,usage.limitBytes-usage.tileDataBytes),estimate:true};
    }
    function start(input) {
        if(job&&(["running","paused"].includes(job.state)||job.workers>0))throw Object.assign(new Error("Un téléchargement de couloir est déjà actif ou termine ses dernières requêtes."),{code:"JOB_ACTIVE"});
        const tiles=enumerateTiles(input).tiles;
        job={id:Date.now().toString(36),tiles,state:"running",cachedTiles:0,downloadedTiles:0,failedTiles:0,transferredBytes:0,errors:[],cacheLimit:false,
            queue:[...tiles],workers:0,settled:0,done:new Set(),failed:new Set()};
        runWorkers(job);return publicState();
    }
    function runWorkers(j) {
        while(j.state==="running"&&j.workers<concurrency&&j.queue.length) {
            const tile=j.queue.shift(),key=`${tile.z}/${tile.x}/${tile.y}`;j.workers++;
            cache.retrieve(tile,{retryFailed:true}).then(result=>{if(!j.done.has(key)){j.done.add(key);if(result.cached)j.cachedTiles++;else {j.downloadedTiles++;j.transferredBytes+=result.data.length;}}j.failed.delete(key);})
                .catch(error=>{if(!j.failed.has(key)){j.failed.add(key);j.failedTiles++;}if(error.code==="CACHE_LIMIT"){j.cacheLimit=true;j.state="paused";}j.errors.push({tile:key,message:error.message,code:error.code||"DOWNLOAD_FAILED"});})
                .finally(()=>{j.workers--;j.settled++;if(j.state==="running")runWorkers(j);if(j.workers===0&&!j.queue.length&&j.state==="running")j.state=j.failedTiles?"partial":"complete";});
        }
    }
    function pause(){if(job?.state==="running")job.state="paused";return publicState();}
    function resume(){if(!job||!["paused","partial"].includes(job.state))return publicState();job.state="running";const pending=new Map(job.queue.map(t=>[`${t.z}/${t.x}/${t.y}`,t]));for(const t of job.tiles)if(job.failed.has(`${t.z}/${t.x}/${t.y}`))pending.set(`${t.z}/${t.x}/${t.y}`,t);job.queue=[...pending.values()];job.failedTiles=0;job.failed.clear();job.errors=[];job.cacheLimit=false;runWorkers(job);return publicState();}
    function cancel(){if(job&&["running","paused"].includes(job.state)){job.state="cancelled";job.cursor=job.tiles.length;}return publicState();}
    return {estimate,start,pause,resume,cancel,status:publicState,coverage:async input=>{const e=await estimate(input);return {...e,status:e.missingTiles===0?"Disponible hors connexion":e.cachedTiles?"Partiellement disponible":"Pas téléchargé"};}};
}

module.exports={DEFAULT_WIDTH_KM,MAX_WIDTH_KM,MAX_TILES,validateRequest,buildGeometry,enumerateTiles,createOfflinePreparation};
