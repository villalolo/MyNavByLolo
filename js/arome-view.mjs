import { PRESSURE_LEVELS, routeBounds, geographicToMap, utcLabel, formatDataAge, forecastTimeLabel, forecastGroupUTCLabel, defaultForecastGroup, reconcileForecastGroupSelection, nearestForecastHour, downloadProgressLabel, barbParts, windColor } from './arome.mjs';
import { createTileRenderer } from './pdf-tile-renderer.mjs';
import { pdfToGeographic } from './geography.mjs';
import { installAromeApiKeyControls } from './arome-api-key.mjs';

const NS = 'http://www.w3.org/2000/svg';
const svgNode = (name, attributes = {}) => {
    const node = document.createElementNS(NS, name);
    for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
    return node;
};
export function installAromeView({ getMapContext, getRoute, ready }) {
    const el = id => document.getElementById(id), viewport = el('aromeMapViewport'), map = el('aromeMap');
    const apiKeyControls = installAromeApiKeyControls();
    const overlay = el('aromeBarbs'), routeOverlay=el('aromeRoute'), status = el('aromeStatus');
    let active=false, context=null, zoom=1, data=null, catalog=null, routeKey='', generation=0, viewportRevision=0, timer=null, coverageTimer=null, ageTimer=null, pan=null;
    let catalogPromise=null, downloadOptions=null, downloadOptionsPromise=null, downloadSelectionEdited=false, downloadSelectionRunTime=null, downloadSelectionRevision=0, needsFit=true, renderGeneration=0;
    const levels=()=>catalog?.pressureLevels?.length?catalog.pressureLevels:PRESSURE_LEVELS;
    const pressure=()=>levels()[Number(el('aromePressure').value)];
    const hour=()=>catalog?.forecastHours[Number(el('aromeTime').value)];
    const tiles=createTileRenderer({budget:48*1024*1024,
        renderTile(spec) {
            const canvas=document.createElement('canvas');
            canvas.width=spec.renderWidth;canvas.height=spec.renderHeight;
            canvas.style.left=spec.renderLeft+'px';canvas.style.top=spec.renderTop+'px';
            const task=context.page.render({canvasContext:canvas.getContext('2d'),viewport:context.page.getViewport({scale:spec.zoom}),
                transform:[1,0,0,1,-spec.renderLeft,-spec.renderTop],operationsFilter:context.operationsFilter});
            return {resource:canvas,promise:task.promise,cancel:()=>task.cancel()};
        },
        show:canvas=>el('aromeTiles').append(canvas),hide:canvas=>canvas.remove(),
        onError:()=>{el('aromeMapStatus').textContent='Rendu du fond de carte indisponible.';}
    });
    function labels() {
        el('aromePressureLabel').textContent=`${pressure()} hPa — ~${Math.round(145366.45*(1-(pressure()/1013.25)**.190284)/100)*100} ft (ISA)`;
        el('aromeTimeLabel').textContent=catalog ? forecastTimeLabel(catalog.runTime,hour()):'—';
    }
    function updateDataAge() {
        el('aromeDataAge').textContent=`Âge des données : ${catalog?.runTime?formatDataAge(catalog.runTime):'—'}`;
    }
    function startAgeUpdates() {
        clearInterval(ageTimer);ageTimer=null;updateDataAge();
        if(active&&catalog?.runTime)ageTimer=setInterval(updateDataAge,60000);
    }
    function clearWind() {data=null;overlay.replaceChildren();el('aromeMapCaption').textContent='AROME';el('aromeInspection').textContent='Survolez ou sélectionnez une barbule pour lire le vent.';}
    function inspection(p) {
        return `Vent : ${String(Math.round(p.directionDeg)%360).padStart(3,'0')}° / ${Math.round(p.speedKt)} kt\nNiveau AROME : ${data.pressureHpa} hPa · Échéance : H+${data.forecastHour}\nValidité : ${utcLabel(data.validTime)}`;
    }
    function drawRoute() {
        routeOverlay.replaceChildren();
        if(!context||!active)return;
        const points=getRoute().filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
        if(!points.length)return;
        const size=context.page.getViewport({scale:zoom});
        routeOverlay.setAttribute('width',size.width);routeOverlay.setAttribute('height',size.height);
        if(points.length>1) {
            const d=points.map((p,i)=>`${i?'L':'M'}${p.x*zoom} ${p.y*zoom}`).join(' ');
            routeOverlay.append(svgNode('path',{d}));
            routeOverlay.append(svgNode('path',{d,class:'aromeRouteHighlight'}));
        }
        for(const p of points)routeOverlay.append(svgNode('circle',{cx:p.x*zoom,cy:p.y*zoom,r:5}));
    }
    function drawBarbs() {
        overlay.replaceChildren();
        if(!data || !context || !active)return;
        const occupied=new Map(), left=viewport.scrollLeft,top=viewport.scrollTop;
        for(const p of data.points) {
            const position=geographicToMap(context.transform,p.lat,p.lon);if(!position)continue;
            const x=position.x*zoom,y=position.y*zoom;
            if(x<left+22||y<top+30||x>left+viewport.clientWidth-22||y>top+viewport.clientHeight-30)continue;
            // One retained native point per 52 px cell, anchored to the chart, not the pan.
            const cellX=Math.floor(x/52),cellY=Math.floor(y/52),cell=`${cellX},${cellY}`;
            if(occupied.has(cell))continue;
            let crowded=false;
            for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++) {
                const neighbor=occupied.get(`${cellX+dx},${cellY+dy}`);
                if(neighbor&&Math.hypot(x-neighbor.x,y-neighbor.y)<48)crowded=true;
            }
            if(crowded)continue;
            occupied.set(cell,{x,y});
            const radians=p.directionDeg*Math.PI/180;
            const from=geographicToMap(context.transform,p.lat+.01*Math.cos(radians),p.lon+.01*Math.sin(radians)/Math.cos(p.lat*Math.PI/180));
            if(!from)continue;
            const angle=Math.atan2(from.x-position.x,-(from.y-position.y))*180/Math.PI;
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
            overlay.append(group);
        }
    }
    function render() {
        if(!active||!context)return;
        const size=context.page.getViewport({scale:zoom});
        map.style.width=size.width+'px';map.style.height=size.height+'px';
        overlay.setAttribute('width',size.width);overlay.setAttribute('height',size.height);
        tiles.update({documentId:'arome-clean-map',page:context.page.pageNumber,zoom,filterKey:'raster-only',width:size.width,height:size.height,
            left:viewport.scrollLeft,top:viewport.scrollTop,clientWidth:viewport.clientWidth,clientHeight:viewport.clientHeight});
        const version=++renderGeneration;viewport.setAttribute('aria-busy','true');
        tiles.waitForVisible().then(()=>{if(version===renderGeneration)viewport.setAttribute('aria-busy','false');});
        drawRoute();
        drawBarbs();
    }
    function center() {
        if(!context)return;
        try {
            const b=routeBounds(getRoute()),corners=[[b.south,b.west],[b.south,b.east],[b.north,b.west],[b.north,b.east]]
                .map(([lat,lon])=>geographicToMap(context.transform,lat,lon));
            if(corners.some(p=>!p))throw new Error('Calibration géographique indisponible pour cette route.');
            const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y),west=Math.min(...xs),east=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
            const size=context.page.getViewport({scale:1});
            el('aromeMapStatus').textContent=west<0||top<0||east>size.width||bottom>size.height?'La zone dépasse la carte locale. Le fond et le centrage sont limités à cette carte.':'';
            // Re-measure after layout: adding scrollbars can reduce the available viewport.
            for(let i=0;i<2;i++) {
                zoom=Math.max(.1,Math.min(5,viewport.clientWidth/(east-west),viewport.clientHeight/(bottom-top)));
                render();
            }
            viewport.scrollLeft=(west+east)*zoom/2-viewport.clientWidth/2;viewport.scrollTop=(top+bottom)*zoom/2-viewport.clientHeight/2;render();
            needsFit=false;scheduleCoverageCheck();
        }catch(error){el('aromeMapStatus').textContent=error.message;}
    }
    function changeZoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2) {
        const old=zoom, px=(viewport.scrollLeft+x)/old,py=(viewport.scrollTop+y)/old;
        zoom=Math.min(5,Math.max(.1,zoom*factor));viewportRevision++;render();viewport.scrollLeft=px*zoom-x;viewport.scrollTop=py*zoom-y;render();scheduleCoverageCheck();
    }
    function visibleCoverage() {
        if(!context)return null;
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
        return loaded&&loaded.west<=needed.west+epsilon&&loaded.east>=needed.east-epsilon&&
            loaded.south<=needed.south+epsilon&&loaded.north>=needed.north-epsilon;
    }
    function scheduleCoverageCheck() {
        clearTimeout(coverageTimer);
        if(!active||!data)return;
        coverageTimer=setTimeout(()=>{
            if(!active||!data)return;
            if(pan){scheduleCoverageCheck();return;}
            const coverage=visibleCoverage();
            if(coverage&&!containsBounds(data.bounds,coverage.bounds))load(false,coverage.route);
        },450);
    }
    async function api(url,options) {
        const response=await fetch(url,options),result=await response.json();
        if(!response.ok)throw new Error(result.error?.message||'Service AROME indisponible.');
        return result;
    }
    const refreshApiKeyStatus = () => apiKeyControls.refresh();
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
            el('aromeRun').textContent=`AROME — Run ${utcLabel(value.runTime)}${value.sourceLabel==='locale'?' · Source locale':''}`;labels();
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
            const size=groups.find(group=>group.name===name)?.bytes;
            if(Number.isSafeInteger(size)&&size>0)bytes+=size;
            else {bytes+=600_000_000;estimated=true;}
        }
        el('aromeSelectionSummary').textContent=`${selected.length} fichier${selected.length>1?'s':''} sélectionné${selected.length>1?'s':''} · transfert estimé ${estimated?'~':''}${Math.round(bytes/1_000_000)} MB`;
    }
    function setDownloadOptions(value,{interactedDuringFetch=false,preserveCurrent=false}={}) {
        const previousSelected=new Set(selectedDownloadGroups());
        const unavailableSelection=[...previousSelected].some(name=>!value.groups.some(group=>group.name===name));
        const newRun=downloadSelectionRunTime!==value.runTime;
        const selected=new Set(reconcileForecastGroupSelection({runTime:value.runTime,groups:value.groups,currentRunTime:downloadSelectionRunTime,
            selected:[...previousSelected],edited:preserveCurrent||interactedDuringFetch||!newRun,now:Date.now()}));
        if(newRun&&!interactedDuringFetch&&!preserveCurrent)downloadSelectionEdited=false;
        downloadOptions=value;downloadSelectionRunTime=value.runTime;
        el('aromeDownloadModel').textContent=`Modèle : ${utcLabel(value.runTime)}`;
        const list=el('aromePeriodList');list.replaceChildren();
        for(const group of value.groups) {
            const label=document.createElement('label');label.className='aromePeriodOption';
            const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=group.name;checkbox.checked=selected.has(group.name);
            checkbox.addEventListener('change',()=>{
                downloadSelectionRevision++;downloadSelectionEdited=true;updateDownloadSelectionSummary();
                if(selectedDownloadGroups().length)el('aromeDownloadOptionsStatus').textContent='';
                else if(defaultForecastGroup(value.runTime,value.groups,Date.now())===null)
                    el('aromeDownloadOptionsStatus').textContent='Toutes les périodes disponibles sont déjà passées (UTC). Vous pouvez choisir une période manuellement.';
            });
            const description=document.createElement('span');description.textContent=forecastGroupUTCLabel(value.runTime,group.name);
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
        for(const input of el('aromePeriodList').querySelectorAll('input[type="checkbox"]'))input.disabled=disabled;
        el('aromeRefresh').dataset.busy=disabled?'true':'false';updateDownloadSelectionSummary();
    }
    async function load(force=false,coverageRoute=null) {
        const version=++generation,requestViewportRevision=viewportRevision;clearWind();labels();
        try {
            const route=coverageRoute||getRoute();routeBounds(route);
            status.textContent=coverageRoute?'Extension des vents à la zone visible…':'Lecture du GRIB AROME…';
            await loadCatalog(force);if(version!==generation||!active)return;
            labels();
            const {jobId}=await api('/api/arome/wind',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({sourceId:catalog.sourceId,runTime:catalog.runTime,forecastHour:hour(),pressureHpa:pressure(),route})});
            while(version===generation&&active) {
                const job=await api('/api/arome/jobs/'+jobId);if(version!==generation||!active)return;
                if(job.state==='error')throw new Error(job.error.message);
                if(job.state==='ready') {
                    data=job.result;status.textContent=`${data.points.length} points natifs disponibles · éclaircissement visuel selon le zoom.`;
                    el('aromeMapCaption').textContent=`${data.pressureHpa} hPa · H+${data.forecastHour} · ${utcLabel(data.validTime)}`;drawBarbs();
                    if(viewportRevision!==requestViewportRevision)scheduleCoverageCheck();return;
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
                    await loadCatalog(true);status.textContent='GRIB mis à jour et validé. Chargement du vent…';await load();return;
                }
                status.textContent=({queued:'Mise à jour en attente…',discovering:'Recherche du dernier run AROME…',
                    downloading:downloadProgressLabel(job),
                    reusing:`Réutilisation du cache ${job.fileIndex||''}/${job.fileCount||''} (${job.fileName||'paquet'})…`,
                    validating:`Validation du paquet ${job.fileIndex||''}/${job.fileCount||''} avec wgrib2…`})[job.state]||'Mise à jour AROME…';
                await new Promise(resolve=>setTimeout(resolve,750));
            }
        }catch(error){if(version===generation)status.textContent=error.message;}
        finally{setDownloadSelectionDisabled(false);}
    }
    function schedule(routeChanged=false) {
        const coverage=!routeChanged&&data?visibleCoverage()?.route:null;
        ++generation;clearWind();labels();clearTimeout(timer);if(active)timer=setTimeout(()=>load(false,coverage),250);
    }
    function routeChanged() {
        const key=JSON.stringify(getRoute());if(key===routeKey)return;routeKey=key;needsFit=true;
        if(context)context=getMapContext();
        if(active){center();schedule(true);}else{++generation;clearWind();}
    }
    async function setActive(value) {
        active=value;if(!active){++generation;clearTimeout(timer);clearTimeout(coverageTimer);clearInterval(ageTimer);ageTimer=null;pan=null;return;}
        startAgeUpdates();
        refreshApiKeyStatus().catch(()=>{el('aromeApiKeyStatus').textContent='Clé API Météo-France : indisponible';el('aromeApiKeyExpiry').textContent='';});
        try {
            await ready();if(!active)return;context=getMapContext();
            if(!context.transform)throw new Error('Une calibration géographique est nécessaire pour la carte AROME.');
            const changed=routeKey!==JSON.stringify(getRoute());routeKey=JSON.stringify(getRoute());
            if(changed||needsFit||!map.style.width)center();else render();
            if(changed||!data)await load();
        }catch(error){status.textContent=error.message;}
    }
    for(const id of ['aromeTime','aromePressure'])el(id).addEventListener('input',schedule);
    el('aromeLoadPeriods').addEventListener('click',loadDownloadOptions);
    el('aromeRefresh').addEventListener('click',updateGrib);el('aromeCenter').addEventListener('click',center);
    el('aromeZoomIn').addEventListener('click',()=>changeZoom(1.25));el('aromeZoomOut').addEventListener('click',()=>changeZoom(.8));
    viewport.addEventListener('scroll',()=>{render();scheduleCoverageCheck();},{passive:true});
    viewport.addEventListener('wheel',event=>{event.preventDefault();event.stopPropagation();const rect=viewport.getBoundingClientRect();changeZoom(event.deltaY<0?1.25:.8,event.clientX-rect.left,event.clientY-rect.top);},{passive:false});
    viewport.addEventListener('pointerdown',event=>{if(event.button!==0)return;pan={id:event.pointerId,x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture(event.pointerId);});
    viewport.addEventListener('pointermove',event=>{if(!pan||pan.id!==event.pointerId)return;viewportRevision++;viewport.scrollLeft=pan.left-event.clientX+pan.x;viewport.scrollTop=pan.top-event.clientY+pan.y;});
    const finish=()=>{if(pan&&viewport.hasPointerCapture(pan.id))viewport.releasePointerCapture(pan.id);pan=null;};
    for(const type of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(type,finish);
    window.addEventListener('blur',finish);viewport.addEventListener('keydown',event=>{if(event.key==='Escape')finish();});
    new ResizeObserver(()=>{render();if(data){viewportRevision++;scheduleCoverageCheck();}}).observe(viewport);labels();
    return {setActive,routeChanged};
}
