import { PRESSURE_LEVELS, WIND_BARB_SPACING_PX, samplingRequestIsCurrent, createWindGrid, sampleWindGrid, screenSamplingGrid, mergeWindCoverage, routeBounds, geographicToMap, utcLabel, formatDataAge, forecastTimeLabel, forecastGroupUTCLabel, defaultForecastGroup, reconcileForecastGroupSelection, nearestForecastHour, downloadProgressLabel, barbParts, windColor } from './arome.mjs';
import { pdfToGeographic } from './geography.mjs';
import { createGeographicMap } from './geographic-map.mjs';
import { createPoiOverlay } from './poi-overlay.mjs';
import { corridorRoute, selectCorridorPois, DEFAULT_POI_CORRIDOR_KM } from './poi-corridor.mjs';
import { resolvePdfMapContext, resolveSatelliteMapContext } from './map-context-geo.mjs';

const NS = 'http://www.w3.org/2000/svg';
const svgNode = (name, attributes = {}) => {
    const node = document.createElementNS(NS, name);
    for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
    return node;
};
export function installAromeView({ getMapContext, getRoute, ready, renderBaseMap, waitForBaseMap,
    getPOIs = () => [], getPoiDisplayFilters = () => ({ globallyVisible: true, categoryVisibility: {} }),
    getPoiCorridorFilter = () => ({ enabled: false, corridorKm: DEFAULT_POI_CORRIDOR_KM }), onPOISelect = () => {},
    movePOI = async () => { throw new Error('Gestionnaire POI indisponible.'); }, onPoiMoveError = () => {},
    getBackgroundValue = null }) {
    const el = id => document.getElementById(id), viewport = el('aromeMapViewport'), map = el('aromeMap');
    const overlay = el('aromeBarbs'), routeOverlay=el('aromeRoute'), status = el('aromeStatus');
    const poiOverlayRoot=el('aromePoiOverlay'), poiOverlay=poiOverlayRoot?createPoiOverlay({element:poiOverlayRoot,onSelect:onPOISelect,
        movePOI, onMoveError:onPoiMoveError, toGeographic:point=>{
            if(satelliteMode&&satelliteMap)return satelliteMap.screenToGeo(point.x,point.y);
            if(!context?.transform||!Number.isFinite(zoom)||zoom<=0)return null;
            const coordinates=pdfToGeographic(context.transform,point.x/zoom,point.y/zoom);
            return coordinates||null;
        }}):{update(){}};
    let selectedPoiId=null;
    function refreshPoiOverlay() {
        const filters=getPoiDisplayFilters()||{}, corridor=getPoiCorridorFilter()||{};
        let pois=getPOIs()||[];
        if(corridor.enabled) {
            // CODEX-095: same eligibility as ROUTE; extrapolated route points give approximate distances.
            const route=corridorRoute(getRoute().map(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)
                ?{latitude:p.lat,longitude:p.lon,extrapolated:p.extrapolated===true}:null));
            pois=selectCorridorPois(pois,{enabled:true,corridorKm:corridor.corridorKm},route).pois;
        }
        const project=satelliteMode&&satelliteMap
            ? (lat,lon)=>satelliteMap?.geoToScreen(lat,lon)??null
            : context?.transform ? (lat,lon)=>{const p=geographicToMap(context.transform,lat,lon);if(!p)return null;const round=pdfToGeographic(context.transform,p.x,p.y);return round&&Math.abs(round.latitude-lat)<.01&&Math.abs(round.longitude-lon)<.01?{x:p.x*zoom,y:p.y*zoom}:null;} : null;
        poiOverlay.update({pois,project,width:satelliteMode?viewport.clientWidth:context?.page.getViewport({scale:zoom}).width||0,
            height:satelliteMode?viewport.clientHeight:context?.page.getViewport({scale:zoom}).height||0,
            visible:filters.globallyVisible!==false,categoryVisibility:filters.categoryVisibility||{},selectedId:selectedPoiId});
    }
    const mapSelect=el('aromeMapSelect');
    const profileSelect=el('aromeProfileSelect'),profileStatus=el('aromeProfileStatus');
    let active=false, context=null, zoom=1, data=null, catalog=null, routeKey='', generation=0, viewportRevision=0, timer=null, coverageTimer=null, ageTimer=null, forecastTimer=null, pan=null;
    let satelliteMode=false, satelliteMap=null, satelliteSharedView=null, satelliteViewChangeGuard=false, pendingSatelliteMode=false;
    let observedScrollLeft=viewport.scrollLeft,observedScrollTop=viewport.scrollTop;
    let renderedScrollLeft=null,renderedScrollTop=null;
    let catalogPromise=null, downloadOptions=null, downloadOptionsPromise=null, downloadSelectionEdited=false, downloadSelectionRunTime=null, downloadSelectionRevision=0, needsFit=true, renderGeneration=0;
    const profileStorageKey='lolonavlog.arome.pdf-filter-profile.v1';
    let profileCatalog=[],profileFilterState=null,activeProfileFilename='',profileRevision=0;
    const levels=()=>catalog?.pressureLevels?.length?catalog.pressureLevels:PRESSURE_LEVELS;
    const pressure=()=>levels()[Number(el('aromePressure').value)];
    const hour=()=>catalog?.forecastHours[Number(el('aromeTime').value)];
    function recordScrollChange() {
        if(viewport.scrollLeft===observedScrollLeft&&viewport.scrollTop===observedScrollTop)return;
        observedScrollLeft=viewport.scrollLeft;observedScrollTop=viewport.scrollTop;viewportRevision++;
    }
    let mapCatalog=[];
    let paintFrame=0;
    function labels() {
        el('aromePressureLabel').textContent=`${pressure()} hPa — ~${Math.round(145366.45*(1-(pressure()/1013.25)**.190284)/100)*100} ft (ISA)`;
        el('aromeTimeLabel').textContent=catalog?.forecastHours?.length ? forecastTimeLabel(catalog.runTime,hour()):'—';
    }
    function updateDataAge() {
        el('aromeDataAge').textContent=`Âge des données : ${catalog?.runTime?formatDataAge(catalog.runTime):'—'}`;
    }
    function startAgeUpdates() {
        clearInterval(ageTimer);ageTimer=null;updateDataAge();
        if(active&&catalog?.runTime)ageTimer=setInterval(updateDataAge,60000);
    }
    function scheduleForecastExpiry() {
        clearTimeout(forecastTimer);forecastTimer=null;
        if(!active||!catalog)return;
        forecastTimer=setTimeout(()=>{
            forecastTimer=null;
            if(!active||!catalog)return;
            const previous=hour(),currentHour=Math.floor(Date.now()/3600000)*3600000;
            const available=catalog.forecastHours.filter(value=>Date.parse(catalog.runTime)+value*3600000>=currentHour);
            catalog={...catalog,forecastHours:available};
            el('aromeTime').max=Math.max(0,available.length-1);el('aromeTime').disabled=available.length<2;
            if(!available.length) {
                el('aromeTime').value=0;clearWind();status.textContent='Aucune échéance UTC actuelle ou future dans le GRIB local.';
            } else {
                const next=nearestForecastHour(available,previous);el('aromeTime').value=Math.max(0,available.indexOf(next));
                if(next!==previous)schedule();
            }
            labels();scheduleForecastExpiry();
        },3600000-(Date.now()%3600000)+10);
    }
    function clearWind() {data=null;overlay.replaceChildren();el('aromeMapCaption').textContent='AROME';el('aromeInspection').textContent='Survolez ou sélectionnez une barbule pour lire le vent.';}
    function inspection(p) {
        return `Vent : ${String(Math.round(p.directionDeg)%360).padStart(3,'0')}° / ${Math.round(p.speedKt)} kt\nNiveau AROME : ${data.pressureHpa} hPa · Échéance : H+${data.forecastHour}\nValidité : ${utcLabel(data.validTime)}`;
    }
    function drawRoute() {
        routeOverlay.replaceChildren();
        if(!context||!active){refreshPoiOverlay();return;}
        if(satelliteMode&&satelliteMap) {
            const segments=[];let current=[];
            for(const point of getRoute()) {
                const projected=Number.isFinite(point.lat)&&Number.isFinite(point.lon)
                    ? satelliteMap.geoToScreen(point.lat,point.lon):null;
                if(projected)current.push(projected);else if(current.length){segments.push(current);current=[];}
            }
            if(current.length)segments.push(current);
            routeOverlay.setAttribute('width',viewport.clientWidth);routeOverlay.setAttribute('height',viewport.clientHeight);
            routeOverlay.setAttribute('viewBox',`0 0 ${viewport.clientWidth} ${viewport.clientHeight}`);
            for(const points of segments) {
              if(points.length>1) {
                const d=points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join(' ');
                routeOverlay.append(svgNode('path',{d}));routeOverlay.append(svgNode('path',{d,class:'aromeRouteHighlight'}));
              }
              for(const p of points)routeOverlay.append(svgNode('circle',{cx:p.x,cy:p.y,r:5}));
            }
            refreshPoiOverlay();return;
        }
        const points=getRoute().map(point=>Number.isFinite(point.lat)&&Number.isFinite(point.lon)
            ? geographicToMap(context.transform,point.lat,point.lon) : null).filter(point=>point&&Number.isFinite(point.x)&&Number.isFinite(point.y));
        if(!points.length)return;
        const size=context.page.getViewport({scale:zoom});
        routeOverlay.setAttribute('width',size.width);routeOverlay.setAttribute('height',size.height);
        if(points.length>1) {
            const d=points.map((p,i)=>`${i?'L':'M'}${p.x*zoom} ${p.y*zoom}`).join(' ');
            routeOverlay.append(svgNode('path',{d}));
            routeOverlay.append(svgNode('path',{d,class:'aromeRouteHighlight'}));
        }
        for(const p of points)routeOverlay.append(svgNode('circle',{cx:p.x*zoom,cy:p.y*zoom,r:5}));
        refreshPoiOverlay();
    }
    function drawBarbs() {
        overlay.replaceChildren();
        if(!data || !context || !active)return 0;
        data.windGrid ||= createWindGrid(data.points);
        const page=context.page.getViewport({scale:1}), samples=screenSamplingGrid({scrollLeft:satelliteMode?0:viewport.scrollLeft,scrollTop:satelliteMode?0:viewport.scrollTop,
            clientWidth:viewport.clientWidth,clientHeight:viewport.clientHeight,mapWidth:page.width*zoom,mapHeight:page.height*zoom,
            zoom:satelliteMode?1:zoom,spacing:WIND_BARB_SPACING_PX});
        let rendered=0;
        for(const sample of samples) {
            const geo=satelliteMode?satelliteMap?.screenToGeo(sample.screenX,sample.screenY):pdfToGeographic(context.transform,sample.mapX,sample.mapY);if(!geo)continue;
            const p=sampleWindGrid(data.windGrid,geo.latitude,geo.longitude);if(!p)continue;
            const x=satelliteMode?sample.screenX:sample.mapX*zoom,y=satelliteMode?sample.screenY:sample.mapY*zoom;
            const radians=p.directionDeg*Math.PI/180;
            const from=satelliteMode?satelliteMap?.geoToScreen(p.lat+.01*Math.cos(radians),p.lon+.01*Math.sin(radians)/Math.cos(p.lat*Math.PI/180)):
                geographicToMap(context.transform,p.lat+.01*Math.cos(radians),p.lon+.01*Math.sin(radians)/Math.cos(p.lat*Math.PI/180));
            if(satelliteMode&&from){from.x-=x;from.y-=y;}
            if(!from)continue;
            const angle=Math.atan2(satelliteMode?from.x:from.x-x,-(satelliteMode?from.y:from.y-y))*180/Math.PI;
            const color=windColor(p.speedKt), parts=barbParts(p.speedKt);
            const group=svgNode('g',{transform:`translate(${x} ${y})`,tabindex:'0',role:'img','aria-label':inspection(p)});
            const title=svgNode('title');title.textContent=inspection(p);group.append(title);
            group.append(svgNode('circle',{r:19,fill:'transparent',stroke:'none'}));
            const ink=svgNode('g',{transform:`rotate(${angle})`,stroke:color,'stroke-width':1.8,'stroke-linecap':'round',fill:'none'});
            if(!parts.pennants&&!parts.full&&!parts.half)ink.append(svgNode('circle',{r:4}));
            else {
                const length=Math.max(28,parts.pennants*10+parts.full*5+parts.half*5+5);
                const shaft=svgNode('path',{d:`M0 0V-${length}`,stroke:'white','stroke-width':4});ink.append(shaft);
                ink.append(svgNode('path',{d:`M0 0V-${length}`}));let y=-length;
                for(let i=0;i<parts.pennants;i++){ink.append(svgNode('path',{d:`M0 ${y}L12 ${y+5}L0 ${y+9}Z`,fill:color}));y+=10;}
                for(let i=0;i<parts.full;i++){ink.append(svgNode('path',{d:`M0 ${y}L11 ${y-5}`}));y+=5;}
                if(parts.half){if(!parts.full&&!parts.pennants)y+=5;ink.append(svgNode('path',{d:`M0 ${y}L6 ${y-3}`}));}
            }
            group.append(ink);
            const inspect=()=>{el('aromeInspection').textContent=inspection(p);};
            group.addEventListener('pointerenter',inspect);group.addEventListener('focus',inspect);group.addEventListener('click',inspect);
            overlay.append(group);rendered++;
        }
        return rendered;
    }
    function sizeMap() {
        const size=context.page.getViewport({scale:zoom});
        map.style.width=size.width+'px';map.style.height=size.height+'px';
        overlay.setAttribute('width',size.width);overlay.setAttribute('height',size.height);
    }
    function renderBaseMapTiles() {
        if(!active||!context)return;
        if(satelliteMode) { satelliteMap?.update(); drawRoute(); drawBarbs(); return; }
        sizeMap();
        const size=context.page.getViewport({scale:zoom});
        renderBaseMap({documentId:context.documentId,page:context.page.pageNumber,pdfPage:context.page,zoom,
            operationsFilter:context.operationsFilter,layer:'arome',filterKey:context.filterKey,width:size.width,height:size.height,
            left:viewport.scrollLeft,top:viewport.scrollTop,clientWidth:viewport.clientWidth,clientHeight:viewport.clientHeight});
        const version=++renderGeneration;viewport.setAttribute('aria-busy','true');
        waitForBaseMap().then(()=>{if(version===renderGeneration)viewport.setAttribute('aria-busy','false');});
    }
    function render() {
        if(!active||!context)return;
        if(satelliteMode) { satelliteMap?.update(); drawRoute(); drawBarbs(); renderedScrollLeft=viewport.scrollLeft;renderedScrollTop=viewport.scrollTop;return; }
        renderBaseMapTiles();
        drawRoute();
        drawBarbs();
        renderedScrollLeft=viewport.scrollLeft;renderedScrollTop=viewport.scrollTop;
    }
    function metersPerPdfUnit(latitude) {
        const t=context?.transform;if(!t)return null;
        const cos=Math.cos(latitude*Math.PI/180),dLatX=t.north[0]/t.scale,dLatY=t.north[1]/t.scale;
        const dLonX=t.east[0]/(t.scale*t.cosLatitude),dLonY=t.east[1]/(t.scale*t.cosLatitude);
        return (Math.hypot(dLatX,cos*dLonX)+Math.hypot(dLatY,cos*dLonY))*111195/2;
    }
    function currentPdfGeographicView() {
        if(!context?.transform)return null;
        const point=pdfToGeographic(context.transform,(viewport.scrollLeft+viewport.clientWidth/2)/zoom,(viewport.scrollTop+viewport.clientHeight/2)/zoom);
        if(!point)return null;
        const meters=metersPerPdfUnit(point.latitude),cos=Math.cos(point.latitude*Math.PI/180);
        const geoZoom=meters>0?Math.log2(156543.03392*cos*zoom/meters):13;
        return {center:{latitude:point.latitude,longitude:point.longitude},zoom:Math.max(6,Math.min(19,geoZoom))};
    }
    function setSatelliteMode(value, sharedView=null) {
        if(sharedView)satelliteSharedView=sharedView;
        const enabled=Boolean(value);
        if(enabled&&!context?.transform) {
            el('aromeMapStatus').textContent='Calibration géographique indispensable pour le fond IGN.';
            return false;
        }
        if(enabled===satelliteMode) { if(enabled&&sharedView)satelliteMap?.setView(sharedView.center,sharedView.zoom);render();return true; }
        const previousView=enabled?(sharedView||currentPdfGeographicView()):satelliteMap?.getView();
        satelliteMode=enabled;
        const satelliteHost=el('aromeSatelliteMap'),surface=el('aromeSatelliteSurface'),overlayHost=el('aromeSatelliteOverlays');
        if(enabled) {
            const route=getRoute().filter(point=>Number.isFinite(point.lat)&&Number.isFinite(point.lon));
            const center=previousView?.center||(route.length?{latitude:route.reduce((s,p)=>s+p.lat,0)/route.length,longitude:route.reduce((s,p)=>s+p.lon,0)/route.length}:{latitude:context.transform.lat0,longitude:context.transform.lon0});
            satelliteViewChangeGuard=true;
            satelliteMap=createGeographicMap({element:surface,center,zoom:previousView?.zoom||13,
                onStatus:message=>{el('aromeMapStatus').textContent=message;},onViewChange:()=>{if(active&&satelliteMode)requestAnimationFrame(()=>{if(active&&satelliteMode){drawRoute();drawBarbs();if(!satelliteViewChangeGuard)scheduleCoverageCheck();}});}});
            requestAnimationFrame(()=>{satelliteViewChangeGuard=false;});
            overlayHost.append(routeOverlay,poiOverlayRoot,overlay);map.hidden=true;satelliteHost.hidden=false;mapSelect.value='ign-satellite';
        } else {
            map.append(routeOverlay,poiOverlayRoot,overlay);map.hidden=false;satelliteHost.hidden=true;
            if(context?.mapId)mapSelect.value=context.mapId;
            if(previousView?.center) {
                const point=geographicToMap(context.transform,previousView.center.latitude,previousView.center.longitude),meters=metersPerPdfUnit(previousView.center.latitude),cos=Math.cos(previousView.center.latitude*Math.PI/180);
                const checked=point&&pdfToGeographic(context.transform,point.x,point.y);
                if(point&&checked&&meters>0) {
                    zoom=Math.max(.1,Math.min(5,meters*2**previousView.zoom/(156543.03392*cos)));
                    sizeMap();viewport.scrollLeft=point.x*zoom-viewport.clientWidth/2;viewport.scrollTop=point.y*zoom-viewport.clientHeight/2;recordScrollChange();
                }
            }
            satelliteMap?.destroy();satelliteMap=null;
        }
        render();
        return true;
    }
    function scheduleRender() {
        if(paintFrame)return;
        const request=globalThis.requestAnimationFrame||((callback)=>setTimeout(callback,0));
        paintFrame=request(()=>{paintFrame=0;render();});
    }
    async function loadMapCatalog() {
        const result=await api('/api/maps');mapCatalog=result.maps||[];
        const requestedSatellite=mapSelect.value==='ign-satellite'||pendingSatelliteMode;
        // Options owned by ROUTE/CARTE (filtered PDF backgrounds) survive the AROME catalogue refresh.
        const globalBackgrounds=[...(mapSelect.children||[])].filter(option=>option.dataset?.globalBackground!==undefined);
        mapSelect.replaceChildren();
        for(const item of mapCatalog) {
            const option=document.createElement('option');option.value=item.id;
            option.textContent=`${item.name} · page ${item.page}${item.calibrated?'':' · calibration requise'}`;
            mapSelect.append(option);
        }
        mapSelect.append(...globalBackgrounds);
        const satellite=document.createElement('option');satellite.value='ign-satellite';satellite.textContent='Satellite — IGN';mapSelect.append(satellite);
        if(requestedSatellite||pendingSatelliteMode)mapSelect.value='ign-satellite';
        else if(context?.mapId&&mapCatalog.some(item=>item.id===context.mapId))mapSelect.value=context.mapId;
        else if(mapCatalog.length)mapSelect.value=mapCatalog[0].id;
        // CODEX-101: the value comes from the app's current background, never from browser storage.
        const appValue=getBackgroundValue?.();
        if(appValue&&[...(mapSelect.children||[])].some(option=>option.value===appValue))mapSelect.value=appValue;
        // Satellite remains a valid background even when no PDF map is
        // available in the ROUTE catalogue. Keep the shared selector usable.
        mapSelect.disabled=false;
    }
    function readStoredProfile() {
        try{return globalThis.localStorage?.getItem(profileStorageKey)||'';}catch{return '';}
    }
    function storeProfile(filename) {
        try {
            if(filename)globalThis.localStorage?.setItem(profileStorageKey,filename);
            else globalThis.localStorage?.removeItem(profileStorageKey);
        } catch { /* The current tab can still use the selected in-memory profile. */ }
    }
    function setProfileStatus(message,error=false) {
        profileStatus.textContent=message;
        profileStatus.dataset.kind=error?'error':'';
    }
    async function selectProfile(filename,{persist=true,renderActive=true}={}) {
        const revision=++profileRevision,hadContext=Boolean(context),mapId=mapCatalog.some(item=>item.id===mapSelect.value)?mapSelect.value:context?.mapId;
        try {
            let nextState=null,name='Carte complète (par défaut)';
            if(filename) {
                const profile=await api(`/api/pdf-filter-profiles/${encodeURIComponent(filename)}`);
                // The endpoint returns only server-validated profile documents.
                if(profile.format!=='mynavai-pdf-filter-profile'||profile.version!==1||
                    typeof profile.name!=='string'||!profile.filterState||typeof profile.filterState!=='object')
                    throw new Error('Le profil de carte reçu est invalide.');
                nextState=profile.filterState;name=profile.name;
            }
            if(revision!==profileRevision)return false;
            const nextContext=getMapContext(mapId,nextState);
            profileFilterState=nextState?structuredClone(nextState):null;
            activeProfileFilename=filename||'';context=nextContext;
            profileSelect.value=activeProfileFilename;
            if(persist)storeProfile(activeProfileFilename);
            setProfileStatus(`Profil appliqué : ${name}.`);
            if(renderActive&&active&&hadContext)renderBaseMapTiles();
            return true;
        } catch(error) {
            if(revision===profileRevision) {
                profileSelect.value=activeProfileFilename;
                setProfileStatus(`Profil de carte non chargé : ${error.message}`,true);
            }
            return false;
        }
    }
    async function loadPdfFilterProfiles() {
        const stored=readStoredProfile();
        let result;
        try {result=await api('/api/pdf-filter-profiles');}
        catch(error) {
            setProfileStatus(`Profils de carte indisponibles : ${error.message}`,true);
            if(!context){profileFilterState=null;activeProfileFilename='';profileSelect.value='';profileSelect.disabled=true;}
            return false;
        }
        profileCatalog=Array.isArray(result.profiles)?result.profiles.filter(item=>
            item&&typeof item.filename==='string'&&typeof item.name==='string'):[];
        profileSelect.replaceChildren();
        const fallback=document.createElement('option');fallback.value='';fallback.textContent='Carte complète (par défaut)';profileSelect.append(fallback);
        for(const item of profileCatalog) {
            const option=document.createElement('option');option.value=item.filename;option.textContent=item.name;profileSelect.append(option);
        }
        profileSelect.disabled=profileCatalog.length===0;
        const requested=stored||activeProfileFilename;
        const found=profileCatalog.find(item=>item.filename===requested);
        const preferred=found||profileCatalog.find(item=>item.name==='carte SIA');
        const removed=requested&&!found?`Le profil mémorisé « ${requested} » n'est plus disponible. `:'';
        if(preferred) {
            profileSelect.value=preferred.filename;
            const applied=await selectProfile(preferred.filename,{persist:true,renderActive:false});
            if(!applied&&!context)await selectProfile('',{persist:true,renderActive:false});
            if(removed&&applied)setProfileStatus(`${removed}Profil de secours appliqué : ${preferred.name}.`);
        } else {
            profileSelect.value='';
            await selectProfile('',{persist:true,renderActive:false});
            setProfileStatus(removed?`${removed}Carte complète utilisée.`:
                (profileCatalog.length?'Carte complète utilisée.':'Aucun profil enregistré : carte complète utilisée.'));
        }
        if(result.warnings?.length)setProfileStatus(`${profileStatus.textContent} ${result.warnings.join(' ')}`);
        return true;
    }
    async function selectMap() {
        // This selector is shared with ROUTE/CARTE. An inactive AROME view must
        // never rewrite the global selection when another domain changes it.
        if(!active)return;
        if(mapSelect.value==='ign-satellite') {
            pendingSatelliteMode=true;
            if(!context) return;
            if(!setSatelliteMode(true)) {
                if(context?.mapId)mapSelect.value=context.mapId;
                return;
            }
            pendingSatelliteMode=false;
            return;
        }
        pendingSatelliteMode=false;
        if(satelliteMode)setSatelliteMode(false);
        const selected=mapCatalog.find(item=>item.id===mapSelect.value);
        if(!selected||selected.id===context?.mapId)return;
        const prior=context,priorCenter=prior?.transform?pdfToGeographic(prior.transform,
            (viewport.scrollLeft+viewport.clientWidth/2)/zoom,(viewport.scrollTop+viewport.clientHeight/2)/zoom):null;
        try {
            const next=await getMapContext(selected.id,profileFilterState);if(!active)return;
            context=next;
            if(!context.transform) {
                clearWind();render();el('aromeMapStatus').textContent='Cette carte peut être affichée, mais le vent et la route nécessitent une calibration géographique.';
                return;
            }
            if(priorCenter) {
                const centerPoint=geographicToMap(context.transform,priorCenter.latitude,priorCenter.longitude);
                if(centerPoint) {
                    sizeMap();viewport.scrollLeft=centerPoint.x*zoom-viewport.clientWidth/2;
                    viewport.scrollTop=centerPoint.y*zoom-viewport.clientHeight/2;recordScrollChange();
                }
            }
            render();scheduleCoverageCheck();
        } catch(error) {mapSelect.value=prior?.mapId||'';el('aromeMapStatus').textContent=error.message;}
    }
    function center() {
        if(!context)return;
        if(satelliteMode&&satelliteMap) {
            const route=getRoute().filter(point=>Number.isFinite(point.lat)&&Number.isFinite(point.lon));
            if(!route.length){el('aromeMapStatus').textContent='Aucune position calibrée à centrer.';return;}
            satelliteMap.setView({latitude:route.reduce((s,p)=>s+p.lat,0)/route.length,longitude:route.reduce((s,p)=>s+p.lon,0)/route.length},satelliteMap.getView().zoom);
            return;
        }
        try {
            const b=routeBounds(getRoute()),corners=[[b.south,b.west],[b.south,b.east],[b.north,b.west],[b.north,b.east]]
                .map(([lat,lon])=>geographicToMap(context.transform,lat,lon));
            if(corners.some(p=>!p))throw new Error('Calibration géographique indisponible pour cette route.');
            const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y),west=Math.min(...xs),east=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
            const page=context.page.getViewport({scale:1});
            el('aromeMapStatus').textContent=west<0||top<0||east>page.width||bottom>page.height?'La zone dépasse la carte locale. Le fond et le centrage sont limités à cette carte.':'';
            // Size and re-measure first; only the final fitted view needs PDF tiles.
            for(let i=0;i<2;i++) {
                zoom=Math.max(.1,Math.min(5,viewport.clientWidth/(east-west),viewport.clientHeight/(bottom-top)));
                sizeMap();
            }
            viewport.scrollLeft=(west+east)*zoom/2-viewport.clientWidth/2;viewport.scrollTop=(top+bottom)*zoom/2-viewport.clientHeight/2;
            recordScrollChange();viewportRevision++;render();
            needsFit=false;scheduleCoverageCheck();
        }catch(error){el('aromeMapStatus').textContent=error.message;}
    }
    function changeZoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2) {
        if(satelliteMode&&satelliteMap){satelliteMap.zoomBy(Math.log2(factor));return;}
        const old=zoom, px=(viewport.scrollLeft+x)/old,py=(viewport.scrollTop+y)/old;
        zoom=Math.min(5,Math.max(.1,zoom*factor));viewportRevision++;sizeMap();
        viewport.scrollLeft=px*zoom-x;viewport.scrollTop=py*zoom-y;
        recordScrollChange();render();scheduleCoverageCheck();
    }
    function visibleCoverage() {
        if(!context)return null;
        if(satelliteMode&&satelliteMap) {
            const points=[[0,0],[viewport.clientWidth,0],[0,viewport.clientHeight],[viewport.clientWidth,viewport.clientHeight]]
                .map(([x,y])=>satelliteMap.screenToGeo(x,y)).map(point=>({lat:point.latitude,lon:point.longitude}));
            try {return {route:points,bounds:routeBounds(points)};} catch {return null;}
        }
        const page=context.page.getViewport({scale:1});
        const left=Math.max(0,viewport.scrollLeft/zoom),top=Math.max(0,viewport.scrollTop/zoom);
        const right=Math.min(page.width,(viewport.scrollLeft+viewport.clientWidth)/zoom);
        const bottom=Math.min(page.height,(viewport.scrollTop+viewport.clientHeight)/zoom);
        if(right<=left||bottom<=top)return null;
        const route=[[left,top],[right,top],[left,bottom],[right,bottom]].map(([x,y])=>{
            const geo=pdfToGeographic(context.transform,x,y);
            return geo?{lat:geo.latitude,lon:geo.longitude}:null;
        });
        if(route.some(p=>!p))return null;
        try{return {route,bounds:routeBounds(route)};}catch{return null;}
    }
    function containsBounds(loaded,needed) {
        const epsilon=1e-5;
        const regions=Array.isArray(loaded?.coverageBounds)?loaded.coverageBounds:[loaded];
        return regions.some(region=>region&&region.west<=needed.west+epsilon&&region.east>=needed.east-epsilon&&
            region.south<=needed.south+epsilon&&region.north>=needed.north-epsilon);
    }
    function scheduleCoverageCheck() {
        clearTimeout(coverageTimer);
        if(!active||!data)return;
        coverageTimer=setTimeout(()=>{
            if(!active||!data)return;
            if(pan){scheduleCoverageCheck();return;}
            const coverage=visibleCoverage();
            if(coverage&&!containsBounds(data,coverage.bounds))load(false,coverage.route);
        },450);
    }
    async function api(url,options) {
        const response=await fetch(url,options),result=await response.json();
        if(!response.ok)throw new Error(result.error?.message||'Service AROME indisponible.');
        return result;
    }
    async function loadCatalog(force=false) {
        if(catalog&&!force)return;
        if(!catalogPromise)catalogPromise=api('/api/arome/catalog'+(force?'?refresh=1':'')).then(value=>{
            const previousHour=catalog?hour():null,previousPressure=catalog?pressure():null;
            catalog=value;startAgeUpdates();
            const preferredHour=Number.isInteger(previousHour)?nearestForecastHour(value.forecastHours,previousHour):
                value.forecastHours.includes(3)?3:value.forecastHours[0];
            const preferredPressure=value.pressureLevels.includes(previousPressure)?previousPressure:
                value.pressureLevels.includes(850)?850:value.pressureLevels[0];
            el('aromeTime').max=value.forecastHours.length-1;el('aromeTime').value=Math.max(0,value.forecastHours.indexOf(preferredHour));el('aromeTime').disabled=value.forecastHours.length<2;
            el('aromePressure').max=value.pressureLevels.length-1;el('aromePressure').value=Math.max(0,value.pressureLevels.indexOf(preferredPressure));el('aromePressure').disabled=value.pressureLevels.length<2;
            el('aromeRun').textContent=`AROME — Run ${utcLabel(value.runTime)}${value.sourceLabel==='locale'?' · Source locale':''}`;labels();scheduleForecastExpiry();
        }).catch(error=>{
            catalog=null;clearTimeout(forecastTimer);forecastTimer=null;el('aromeTime').max=0;el('aromeTime').value=0;el('aromeTime').disabled=true;
            el('aromePressure').max=0;el('aromePressure').value=0;el('aromePressure').disabled=true;
            el('aromeRun').textContent='AROME — Run —';updateDataAge();labels();throw error;
        }).finally(()=>{catalogPromise=null;});
        await catalogPromise;
    }
    function selectedDownloadGroups() {
        return [...el('aromePeriodList').querySelectorAll('input[type="checkbox"]')].filter(input=>input.checked).map(input=>input.value);
    }
    function updateDownloadSelectionSummary() {
        const selected=selectedDownloadGroups(),groups=downloadOptions?.groups||[];
        el('aromeRefresh').disabled=selected.length===0||el('aromeRefresh').dataset.busy==='true';
        if(!downloadOptions) {el('aromeSelectionSummary').textContent='Chargez les périodes disponibles pour préparer le téléchargement.';return;}
        if(!selected.length) {el('aromeSelectionSummary').textContent='Aucune période sélectionnée.';return;}
        let bytes=0,estimated=false;
        for(const name of selected) {
            const selectedGroup=groups.find(group=>group.name===name);
            if(selectedGroup?.status==='downloaded')continue;
            const size=selectedGroup?.bytes;
            if(Number.isSafeInteger(size)&&size>0)bytes+=size;
            else {bytes+=600_000_000;estimated=true;}
        }
        const pending=selected.filter(name=>groups.find(group=>group.name===name)?.status!=='downloaded').length;
        el('aromeSelectionSummary').textContent=pending===0?`${selected.length} fichier${selected.length>1?'s':''} déjà présent${selected.length>1?'s':''} · transfert estimé 0 MB`:
            `${selected.length} fichier${selected.length>1?'s':''} sélectionné${selected.length>1?'s':''} · ${pending} à télécharger · transfert estimé ${estimated?'~':''}${Math.round(bytes/1_000_000)} MB`;
    }
    function setDownloadOptions(value,{interactedDuringFetch=false,preserveCurrent=false}={}) {
        const previousSelected=new Set(selectedDownloadGroups());
        const unavailableSelection=[...previousSelected].some(name=>!value.groups.some(group=>group.name===name));
        const newRun=downloadSelectionRunTime!==value.runTime;
        const selected=new Set(reconcileForecastGroupSelection({runTime:value.runTime,groups:value.groups,currentRunTime:downloadSelectionRunTime,
            selected:[...previousSelected],edited:preserveCurrent||interactedDuringFetch||!newRun,now:Date.now()}));
        for(const group of value.groups)if(group.status==='expired')selected.delete(group.name);
        if(newRun&&!interactedDuringFetch&&!preserveCurrent)downloadSelectionEdited=false;
        downloadOptions=value;downloadSelectionRunTime=value.runTime;
        el('aromeDownloadModel').textContent=`Modèle : ${utcLabel(value.runTime)}`;
        const list=el('aromePeriodList');list.replaceChildren();
        for(const group of value.groups) {
            const label=document.createElement('label');label.className='aromePeriodOption';
            const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=group.name;checkbox.checked=selected.has(group.name);
            checkbox.disabled=group.status==='expired';
            checkbox.addEventListener('change',()=>{
                downloadSelectionRevision++;downloadSelectionEdited=true;updateDownloadSelectionSummary();
                if(selectedDownloadGroups().length)el('aromeDownloadOptionsStatus').textContent='';
                else if(defaultForecastGroup(value.runTime,value.groups,Date.now())===null)
                    el('aromeDownloadOptionsStatus').textContent='Toutes les périodes disponibles sont déjà passées (UTC). Vous pouvez choisir une période manuellement.';
            });
            const description=document.createElement('span');
            const state=({downloaded:'Déjà téléchargé','not-downloaded':'À télécharger',expired:'Expiré',invalid:'Fichier local invalide — retéléchargement requis'})[group.status]||'À télécharger';
            description.textContent=`${forecastGroupUTCLabel(value.runTime,group.name)} · ${state}`;
            label.append(checkbox,description);list.append(label);
        }
        el('aromeDownloadOptions').hidden=false;
        el('aromeDownloadOptionsStatus').dataset.kind='';
        el('aromeDownloadOptionsStatus').textContent=unavailableSelection?'Certaines périodes sélectionnées ne sont plus disponibles dans ce run.':
            selected.size===0?'Toutes les périodes disponibles sont déjà passées (UTC). Vous pouvez choisir une période manuellement.':'';
        updateDownloadSelectionSummary();
    }
    async function loadDownloadOptions() {
        if(downloadOptionsPromise)return downloadOptionsPromise;
        const button=el('aromeLoadPeriods');button.disabled=true;
        const revisionAtStart=downloadSelectionRevision;
        el('aromeDownloadOptions').hidden=false;
        el('aromeDownloadOptionsStatus').dataset.kind='';el('aromeDownloadOptionsStatus').textContent='Lecture du catalogue public Météo-France…';
        downloadOptionsPromise=api('/api/arome/download-options?refresh=1').then(value=>
            setDownloadOptions(value,{interactedDuringFetch:downloadSelectionRevision!==revisionAtStart})).catch(error=>{
            el('aromeDownloadOptionsStatus').dataset.kind='error';el('aromeDownloadOptionsStatus').textContent=`Catalogue indisponible : ${error.message}`;
            if(!downloadOptions)el('aromePeriodList').replaceChildren();
        }).finally(()=>{downloadOptionsPromise=null;button.disabled=false;});
        await downloadOptionsPromise;
    }
    function setDownloadSelectionDisabled(disabled) {
        el('aromeLoadPeriods').disabled=disabled;
        for(const input of el('aromePeriodList').querySelectorAll('input[type="checkbox"]'))input.disabled=disabled||downloadOptions?.groups.find(group=>group.name===input.value)?.status==='expired';
        el('aromeRefresh').dataset.busy=disabled?'true':'false';updateDownloadSelectionSummary();
    }
    async function load(force=false,coverageRoute=null,requestViewportRevision=viewportRevision) {
        const version=++generation,extending=Boolean(coverageRoute&&data);if(!coverageRoute)clearWind();labels();
        const requestRevision={selectionRevision:version,viewportRevision:requestViewportRevision};
        try {
            const route=coverageRoute||getRoute();routeBounds(route);
            status.textContent=extending?'Extension des vents à la zone visible…':'Lecture du GRIB AROME…';
            await loadCatalog(force);if(version!==generation||!active)return;
            labels();
            const {jobId}=await api('/api/arome/wind',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({sourceId:catalog.sourceId,runTime:catalog.runTime,forecastHour:hour(),pressureHpa:pressure(),route})});
            while(version===generation&&active) {
                const job=await api('/api/arome/jobs/'+jobId);if(version!==generation||!active)return;
                if(job.state==='error')throw new Error(job.error.message);
                if(job.state==='ready') {
                    if(!samplingRequestIsCurrent(requestRevision,{selectionRevision:generation,viewportRevision})) {
                        setTimeout(()=>{
                            if(version!==generation||!active)return;
                            const coverage=visibleCoverage();
                            if(coverage&&(!data||!containsBounds(data,coverage.bounds)))load(false,coverage.route);
                        },0);
                        return;
                    }
                    const result={...job.result,sourceId:catalog.sourceId};
                    data=mergeWindCoverage(data,result);data.windGrid=createWindGrid(data.points);
                    el('aromeMapCaption').textContent=`${data.pressureHpa} hPa · H+${data.forecastHour} · ${utcLabel(data.validTime)}`;
                    const visibleBarbs=drawBarbs();status.textContent=`${data.points.length} points natifs disponibles · ${visibleBarbs} barbules à ${WIND_BARB_SPACING_PX} px.`;
                    scheduleCoverageCheck();return;
                }
                status.textContent=({queued:'En attente du traitement AROME…',discovering:'Recherche du dernier run AROME…',
                    downloading:downloadProgressLabel(job),
                    validating:'Vérification du paquet AROME…',processing:'Traitement du vent…'})[job.state]||'Chargement AROME…';
                await new Promise(resolve=>setTimeout(resolve,750));
            }
        }catch(error){if(version===generation)status.textContent=error.message;}
    }
    async function updateGrib() {
        const version=++generation,button=el('aromeRefresh');button.disabled=true;status.textContent='Recherche du dernier run AROME…';
        const selected=selectedDownloadGroups();
        if(!downloadOptions||!selected.length) {status.textContent='Chargez le catalogue et sélectionnez au moins une période AROME.';button.disabled=selected.length===0;return;}
        setDownloadSelectionDisabled(true);
        try {
            const {jobId}=await api('/api/arome/update',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({runTime:downloadOptions.runTime,groups:selected})});
            while(version===generation&&active) {
                const job=await api('/api/arome/jobs/'+jobId);if(version!==generation||!active)return;
                if(job.state==='error')throw new Error(job.error.message);
                if(job.state==='ready') {
                    if(job.result?.availableGroups)setDownloadOptions({runTime:job.result.runTime,groups:job.result.availableGroups},{preserveCurrent:true});
                    await loadCatalog(true);status.textContent='GRIB mis à jour et validé. Chargement du vent…';await load(false,visibleCoverage()?.route||null);return;
                }
                status.textContent=({queued:'Mise à jour en attente…',discovering:'Recherche du dernier run AROME…',
                    downloading:downloadProgressLabel(job),
                    reusing:`Réutilisation du paquet local ${job.fileName||''}…`,
                    validating:`Validation du paquet ${job.fileIndex||''}/${job.fileCount||''} avec wgrib2…`})[job.state]||'Mise à jour AROME…';
                await new Promise(resolve=>setTimeout(resolve,750));
            }
        }catch(error){if(version===generation)status.textContent=error.message;}
        finally{setDownloadSelectionDisabled(false);}
    }
    function schedule() {
        const coverage=visibleCoverage()?.route||null,revision=viewportRevision;
        ++generation;clearWind();labels();clearTimeout(timer);if(active)timer=setTimeout(()=>load(false,coverage,revision),250);
    }
    function routeChanged() {
        const key=JSON.stringify(getRoute());if(key===routeKey)return;routeKey=key;needsFit=true;
        if(context)context=getMapContext(context.mapId,profileFilterState);
        if(active){center();schedule();}else{++generation;clearWind();}
    }
    async function setActive(value) {
        const nextActive=Boolean(value);
        if(active===nextActive)return;
        active=nextActive;if(!active){++generation;++profileRevision;clearTimeout(timer);clearTimeout(coverageTimer);clearInterval(ageTimer);clearTimeout(forecastTimer);if(paintFrame){globalThis.cancelAnimationFrame?.(paintFrame);paintFrame=0;}ageTimer=null;forecastTimer=null;pan=null;return;}
        startAgeUpdates();
        if(context&&catalog&&data&&routeKey===JSON.stringify(getRoute())) {
            scheduleForecastExpiry();
            return;
        }
        try {
            await ready();if(!active)return;await loadMapCatalog();if(!active)return;await loadPdfFilterProfiles();if(!active)return;
            const pdfMapId=mapCatalog.some(item=>item.id===mapSelect.value)?mapSelect.value:(context?.mapId||mapCatalog[0]?.id);
            context=await getMapContext(pdfMapId,profileFilterState);if(!active)return;
            if(!context.transform){render();el('aromeMapStatus').textContent='Cette carte peut être affichée, mais le vent et la route nécessitent une calibration géographique.';return;}
            if((mapSelect.value==='ign-satellite'||pendingSatelliteMode)&&setSatelliteMode(true,satelliteSharedView))pendingSatelliteMode=false;
            clearWind();
            const changed=routeKey!==JSON.stringify(getRoute());routeKey=JSON.stringify(getRoute());
            if(changed||needsFit||!map.style.width)center();else render();
            await api('/api/arome/cleanup',{method:'POST'}).catch(error=>{status.textContent=`Nettoyage local AROME indisponible : ${error.message}`;});if(!active)return;
            await loadCatalog(true);if(!active)return;
            await load(false,visibleCoverage()?.route||null);
        }catch(error){status.textContent=error.message;}
    }
    for(const id of ['aromeTime','aromePressure'])el(id).addEventListener('input',schedule);
    el('aromeLoadPeriods').addEventListener('click',loadDownloadOptions);
    el('aromeRefresh').addEventListener('click',updateGrib);el('aromeCenter').addEventListener('click',center);
    el('aromeZoomIn').addEventListener('click',()=>changeZoom(1.25));el('aromeZoomOut').addEventListener('click',()=>changeZoom(.8));
    viewport.addEventListener('scroll',()=>{recordScrollChange();
        if(viewport.scrollLeft!==renderedScrollLeft||viewport.scrollTop!==renderedScrollTop)scheduleRender();
        scheduleCoverageCheck();},{passive:true});
    viewport.addEventListener('wheel',event=>{event.preventDefault();event.stopPropagation();const rect=viewport.getBoundingClientRect();changeZoom(event.deltaY<0?1.25:.8,event.clientX-rect.left,event.clientY-rect.top);},{passive:false});
    viewport.addEventListener('pointerdown',event=>{if(event.button!==0)return;pan={id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture(event.pointerId);});
    viewport.addEventListener('pointermove',event=>{if(!pan||pan.id!==event.pointerId)return;viewport.scrollLeft=pan.left-event.clientX+pan.x;viewport.scrollTop=pan.top-event.clientY+pan.y;recordScrollChange();});
    const finish=()=>{if(pan&&viewport.hasPointerCapture(pan.id))viewport.releasePointerCapture(pan.id);pan=null;};
    for(const type of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(type,finish);
    window.addEventListener('blur',finish);viewport.addEventListener('keydown',event=>{if(event.key==='Escape')finish();});
    mapSelect.addEventListener('change',selectMap);
    profileSelect.addEventListener('change',()=>{selectProfile(profileSelect.value).catch(()=>{});});
    new ResizeObserver(()=>{viewportRevision++;render();if(data)scheduleCoverageCheck();}).observe(viewport);labels();
    function centerOnGeographic(latitude,longitude) {
        if(satelliteMode&&satelliteMap){satelliteMap.setView({latitude,longitude},satelliteMap.getView().zoom);return true;}
        if(!context?.transform)return false;
        const point=geographicToMap(context.transform,latitude,longitude),back=point&&pdfToGeographic(context.transform,point.x,point.y);
        if(!point||!back||Math.abs(back.latitude-latitude)>.01||Math.abs(back.longitude-longitude)>.01)return false;
        viewport.scrollLeft=Math.max(0,point.x*zoom-viewport.clientWidth/2);viewport.scrollTop=Math.max(0,point.y*zoom-viewport.clientHeight/2);
        recordScrollChange();refreshPoiOverlay();return true;
    }
    function contextPosition(event) {
        if(!active)return {point:null,geographic:null,reason:'La carte AROME n\'est pas active.'};
        if(satelliteMode&&satelliteMap) return resolveSatelliteMapContext(event,{rect:el('aromeSatelliteMap').getBoundingClientRect(),
            screenToGeo:(x,y)=>satelliteMap.screenToGeo(x,y),transform:context?.transform,geographicToMap,pageSize:context?.page?.getViewport({scale:1})||null});
        if(!context?.transform)return {point:null,geographic:null,reason:'Position indisponible : calibration géographique absente.'};
        return resolvePdfMapContext(event,{rect:map.getBoundingClientRect(),zoom,transform:context.transform});
    }
    return {setActive,routeChanged,setSatelliteMode,getContextPosition:contextPosition,get satelliteMap(){return satelliteMap;},refreshSatellite:()=>satelliteMap?.reloadVisible(),
        setPOIs:()=>refreshPoiOverlay(),setPoiDisplayFilters:()=>refreshPoiOverlay(),setPoiCorridorFilter:()=>refreshPoiOverlay(),
        setSelectedPOI:id=>{selectedPoiId=id;refreshPoiOverlay();},centerOnGeographic,refreshPoiOverlay};
}
