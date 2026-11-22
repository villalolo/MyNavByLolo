const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PrintCompositionState, orderedPrintDocuments, DEFAULT_PRINT_SELECTION,
    composePrintDocument, printComposedFrame, buildAircraftPrintSummary, buildNotamPrintDocument,
    sharedDocumentStyles, selectCalculationPrintSections, resolvePrintMapConfiguration,
    renderPrintMapSection, printAnnotationKey, migrateLegacyPoiPrintSelection } = require('../js/print-composer.mjs');
const profiles = [{ filename:'a.json', name:'A' }, { filename:'b.json', name:'B' }];
const keys = result => result.documents.map(d => d.key);
const builders = Object.fromEntries(['navlog','weather','notam','aircraft','map','satelliteMap','profile','calculations'].map(key => [key, item => ({ key:item.key })]));
test('defaults select NavLog and current map only', () => assert.deepEqual(DEFAULT_PRINT_SELECTION, ['navlog','map']));
test('each map defaults timing marks on and POIs and Cm off; profile maps get the same defaults', () => {
    const state = new PrintCompositionState();
    for (const owner of ['map','satelliteMap']) {
        assert.equal(state.selection.has(printAnnotationKey(owner,'timing')), true);
        assert.equal(state.selection.has(printAnnotationKey(owner,'pois')), false);
        assert.equal(state.selection.has(printAnnotationKey(owner,'cm')), false);
    }
    state.reconcileProfiles(profiles);
    for (const profile of profiles) {
        const owner = `profile:${profile.filename}`;
        assert.equal(state.selection.has(printAnnotationKey(owner,'timing')), true);
        assert.equal(state.selection.has(printAnnotationKey(owner,'pois')), false);
        assert.equal(state.selection.has(printAnnotationKey(owner,'cm')), false);
    }
});
test('legacy global POI selection migrates to every map-specific POI key', () => {
    const selection = new Set(['map','pois']);
    assert.equal(migrateLegacyPoiPrintSelection(selection, ['map','satelliteMap','profile:sia.json']), true);
    assert.equal(selection.has('pois'), false);
    for (const owner of ['map','satelliteMap','profile:sia.json'])
        assert.equal(selection.has(printAnnotationKey(owner,'pois')), true);
    assert.equal(migrateLegacyPoiPrintSelection(selection), false);
});
test('annotations remain independent and invalidate only their map cache', () => {
    const state = new PrintCompositionState();
    for (const owner of ['map','satelliteMap','profile:sia.json']) state.cache.set(owner, { owner });
    state.select(printAnnotationKey('satelliteMap','cm'), true);
    assert.equal(state.selection.has(printAnnotationKey('map','cm')), false);
    assert.equal(state.selection.has(printAnnotationKey('profile:sia.json','cm')), false);
    assert.deepEqual([...state.cache.keys()], ['map','profile:sia.json']);
});
test('NOTAM is off by default and omitted from the initial print composition', async () => {
    const state = new PrintCompositionState();
    assert.equal(state.selection.has('notam'), false);
    assert.equal(keys(await state.generate(builders,()=> 'same')).includes('notam'), false);
});
test('all documents follow the requested order including individual profiles', () => {
    assert.deepEqual(orderedPrintDocuments(new Set(['navigationCalculations','fuelEstimate','profile:b.json','satelliteMap','map','aircraft','notam','weather','navlog','profile:a.json']),profiles).map(d=>d.key),
        ['navlog','weather','notam','aircraft','map','satelliteMap','profile:a.json','profile:b.json','calculations']);
});
test('satellite print is independently selectable without the main map and produces its own document', async () => {
    const state = new PrintCompositionState();
    state.select('map', false); state.select('satelliteMap', true);
    const result = await state.generate(builders, () => 'same');
    assert.deepEqual(keys(result), ['navlog', 'satelliteMap']);
    assert.equal(result.documents.find(item => item.key === 'satelliteMap').node.key, 'satelliteMap');
});
test('every selected map section dispatches to its explicit background in any combination and active mode', async () => {
    const siaProfile = { ...JSON.parse(fs.readFileSync('nav/pdf-filter-profiles/carte-SIA.json','utf8')),
        filename:'carte-SIA.json' };
    const sansProfile = { ...JSON.parse(fs.readFileSync('nav/pdf-filter-profiles/carte-sans-aero.json','utf8')),
        filename:'carte-sans-aero.json' };
    const sat = { key:'satelliteMap', background:'ign-satellite' };
    const main = { key:'map', background:'aviation-pdf' };
    const sia = { key:'profile:carte-SIA.json', background:'aviation-pdf', profile:siaProfile };
    const sans = { key:'profile:carte-sans-aero.json', background:'aviation-pdf', profile:sansProfile };
    const selected = [main, sat, sia, sans];
    for (const active of ['pdf', 'satellite']) for (let mask = 1; mask < 16; mask++) {
        const outputs = [];
        const included = selected.filter((_, index) => mask & (1 << index));
        for (const item of included) {
            const config = resolvePrintMapConfiguration(item, active);
            const output = await renderPrintMapSection(config, {
                'ign-satellite': () => ({ source:'ign-mbtiles', key:item.key }),
                'aviation-pdf': value => ({ source:'pdf-page', profile:value.profile?.filename ?? null,
                    otherVisible:value.profile?.filterState.masters.other ?? null })
            });
            outputs.push(output);
        }
        assert.deepEqual(outputs.map(output => output.source), selected.filter((_, index) => mask & (1 << index))
            .map(item => item.key === 'satelliteMap' ? 'ign-mbtiles' : 'pdf-page'));
        assert.deepEqual(outputs.filter(output => output.profile).map(output => output.profile),
            included.filter(item => item.profile).map(item => item.profile.filename));
        assert.deepEqual(outputs.filter(output => output.profile).map(output => output.otherVisible),
            included.filter(item => item.profile).map(item => item.profile.filterState.masters.other));
        if (mask === 15) {
            assert.deepEqual(outputs.map(output => output.source), ['pdf-page','ign-mbtiles','pdf-page','pdf-page']);
            assert.deepEqual(outputs.slice(2).map(output => output.profile), ['carte-SIA.json', 'carte-sans-aero.json']);
            assert.deepEqual(outputs.slice(2).map(output => output.otherVisible), [true, false]);
        }
    }
});
test('the SIA map and saved filter cards always use PDF regardless of the interactive background', () => {
    const siaMap = { key:'map', background:'aviation-pdf' };
    assert.equal(resolvePrintMapConfiguration(siaMap, 'pdf').background, 'aviation-pdf');
    assert.equal(resolvePrintMapConfiguration(siaMap, 'satellite').background, 'aviation-pdf');
    for (const filename of ['carte-SIA.json', 'carte-sans-aero.json'])
        assert.equal(resolvePrintMapConfiguration({ key:`profile:${filename}`, background:'aviation-pdf',
            profile:{ filename } }, 'satellite').background, 'aviation-pdf');
});
test('navigation and fuel calculation selections independently share one calculation document', () => {
    for (const [navigation, fuel, included] of [
        [false, false, false], [true, false, true], [false, true, true], [true, true, true]
    ]) {
        const selection = new Set();
        if (navigation) selection.add('navigationCalculations');
        if (fuel) selection.add('fuelEstimate');
        assert.equal(orderedPrintDocuments(selection).some(item => item.key === 'calculations'), included);
    }
});
test('each calculation selection keeps only its section and removes excluded flow without gaps', () => {
    const makeWorksheet = () => {
        const make = section => ({ dataset:{ calculationPrintSection:section }, removed:false,
            remove() { this.removed=true; } });
        return { children:[make('navigation'),make('fuel') ] };
    };
    for (const [navigation, fuel] of [[false,false],[true,false],[false,true],[true,true]]) {
        const selection = new Set();
        if (navigation) selection.add('navigationCalculations');
        if (fuel) selection.add('fuelEstimate');
        const worksheet = makeWorksheet();
        selectCalculationPrintSections(worksheet, selection);
        assert.equal(worksheet.children[0].removed, !navigation);
        assert.equal(worksheet.children[1].removed, !fuel);
        assert.equal(worksheet.children.filter(child => !child.removed).length, Number(navigation) + Number(fuel));
    }
});
test('the shared calculation builder receives both current independent selections', async () => {
    const state = new PrintCompositionState();
    state.select('navigationCalculations', true); state.select('fuelEstimate', true);
    let received;
    const result = await state.generate({ ...builders, calculations: (_item, selection) => {
        received = new Set(selection); return { navigation:selection.has('navigationCalculations'), fuel:selection.has('fuelEstimate') };
    } }, () => 'same');
    assert.deepEqual([...received], ['navlog','map','annotation:map:timing','annotation:satelliteMap:timing',
        'navigationCalculations','fuelEstimate']);
    assert.deepEqual(result.documents.find(item => item.key === 'calculations').node, { navigation:true, fuel:true });
});
for (const key of ['navlog','weather','notam','aircraft','map','profile:a.json','profile:b.json','calculations']) {
    test(`${key} is independently selectable and removable`, async () => {
        const state = new PrintCompositionState(); state.reconcileProfiles(profiles); state.selection.clear(); state.select(key,true);
        assert.deepEqual(keys(await state.generate(builders,()=> 'same')), [key]);
        state.select(key,false); assert.deepEqual(keys(await state.generate(builders,()=> 'same')), []);
    });
}
test('deleted profiles are removed without clearing other selections', () => {
    const state = new PrintCompositionState(); state.reconcileProfiles(profiles); state.select('profile:a.json',true); state.select('profile:b.json',true);
    assert.deepEqual(state.reconcileProfiles(profiles.slice(0,1)), ['profile:b.json']); assert.equal(state.selection.has('map'),true);
});
test('an empty profile list retains default documents', async () => {
    const state=new PrintCompositionState(); state.reconcileProfiles([]); assert.deepEqual(keys(await state.generate(builders,()=> 'same')),['navlog','map']);
});
test('selection changes reuse already rendered maps', async () => {
    const state=new PrintCompositionState(); let count=0; const b={...builders,map:()=>({count:++count})};
    await state.generate(b,()=> 'same'); state.select('weather',true); await state.generate(b,()=> 'same'); assert.equal(count,1);
});
test('forced refresh rerenders cached documents', async () => {
    const state=new PrintCompositionState(); let count=0; const b={...builders,map:()=>({count:++count})};
    await state.generate(b,()=> 'same'); await state.generate(b,()=> 'same',{force:true}); assert.equal(count,2);
});
test('route context invalidation discards cached output', async () => {
    const state=new PrintCompositionState(); let key='one'; await state.generate(builders,()=>key); key='two';
    assert.equal(state.invalidate(key),true); assert.equal(state.result,null); assert.equal(state.cache.size,0); assert.equal(state.invalidate(key),false);
});
test('NOTAM filter invalidation drops only its cached print block and rejects pending output', async () => {
    const state=new PrintCompositionState(); state.selection=new Set(['notam','map']);
    const b={...builders,notam:()=>({old:true}),map:()=>({map:true})};
    await state.generate(b,()=> 'same');
    assert.equal(state.invalidateDocument('notam'),true);
    assert.equal(state.cache.has('map'),true); assert.equal(state.cache.has('notam'),false);
    const result=await state.generate({...b,notam:()=>({fresh:true})},()=> 'same');
    assert.equal(result.documents.find(d=>d.key==='notam').node.fresh,true);
    state.select('notam',false); assert.equal(state.invalidateDocument('notam'),true);
    state.select('notam',true);
    const reselected=await state.generate({...b,notam:()=>({newBriefing:true})},()=> 'same');
    assert.equal(reselected.documents.find(d=>d.key==='notam').node.newBriefing,true);
    const pendingState=new PrintCompositionState(); pendingState.selection=new Set(['notam']);
    let finish; const pending=pendingState.generate({...builders,notam:()=>new Promise(resolve=>finish=resolve)},()=> 'same');
    while(!finish) await Promise.resolve(); pendingState.invalidateDocument('notam'); finish({stale:true});
    assert.equal(await pending,null); assert.equal(pendingState.cache.has('notam'),false);
});
test('a pending deselected map cannot publish stale preview', async () => {
    const state=new PrintCompositionState(); let finish; const b={...builders,map:()=>new Promise(resolve=>finish=resolve)};
    const pending=state.generate(b,()=> 'same'); while(!finish) await Promise.resolve(); state.select('map',false); finish({});
    assert.equal(await pending,null); assert.deepEqual(keys(await state.generate(b,()=> 'same')),['navlog']);
});
test('concurrent generations share selected map work', async () => {
    const state=new PrintCompositionState(); let finish,count=0; const b={...builders,map:()=>{count++;return new Promise(resolve=>finish=resolve)}};
    const first=state.generate(b,()=> 'same'); while(!finish) await Promise.resolve(); state.select('weather',true);
    const second=state.generate(b,()=> 'same'); await Promise.resolve(); finish({}); assert.equal(await first,null);
    assert.deepEqual(keys(await second),['navlog','weather','map']); assert.equal(count,1);
});
test('context changes during generation reject old output', async () => {
    const state=new PrintCompositionState(); let key='one',finish; const b={...builders,navlog:()=>new Promise(resolve=>finish=resolve)};
    const pending=state.generate(b,()=>key); await Promise.resolve(); key='two'; finish({}); assert.equal(await pending,null);
});
test('forced refresh replaces in-flight work from an earlier refresh', async () => {
    const state=new PrintCompositionState(); let firstFinish,count=0;
    const b={...builders,map:()=>++count===1?new Promise(resolve=>firstFinish=resolve):({fresh:true})};
    const first=state.generate(b,()=> 'same'); while(!firstFinish) await Promise.resolve();
    const second=await state.generate(b,()=> 'same',{force:true}); firstFinish({fresh:false});
    assert.equal(await first,null); assert.equal(second.documents.find(d=>d.key==='map').node.fresh,true);
    assert.equal(state.cache.get('map').fresh,true);
});
for (const key of ['navlog','weather','notam','aircraft','map','calculations']) {
    test(`${key} failure preserves all other available documents`, async () => {
        const state=new PrintCompositionState(); state.selection=new Set(['navlog','weather','notam','aircraft','map','calculations']);
        const result=await state.generate({...builders,[key]:()=>{throw new Error('Unavailable')}},()=> 'same');
        assert.equal(result.errors[0].key,key); assert.equal(result.documents.length,5); assert.equal(state.selection.has(key),true);
    });
}
test('a profile deleted after listing is automatically deselected', async () => {
    const state=new PrintCompositionState(); state.reconcileProfiles(profiles); state.select('profile:a.json',true);
    const result=await state.generate({...builders,profile:()=>{throw Object.assign(new Error('Deleted'),{missingProfile:true})}},()=> 'same');
    assert.equal(result.errors.length,0); assert.equal(result.removed.length,1); assert.equal(state.selection.has('profile:a.json'),false);
    assert.deepEqual(keys(result),['navlog','map']);
});
function fakeDocument() {
    const element=tag=>({tag,children:[],dataset:{},classList:{add(){}},appendChild(child){this.children.push(child);return child},append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children}});
    const doc={documentElement:{},head:element('head'),body:element('body'),createElement:element,importNode:(node,deep)=>({source:node,deep})};
    Object.defineProperty(doc,'title',{get(){return doc.head.children.find(node=>node.tag==='title')?.textContent||'';},set(value){
        let title=doc.head.children.find(node=>node.tag==='title'); if(!title){title=element('title');doc.head.appendChild(title);} title.textContent=value;
    }});
    return doc;
}
const allText = node => `${node.textContent || ''}${(node.children || []).map(allText).join('')}`;
function notamEvaluation(officialId, rawText, publicationReferences = []) {
    return { status:'visible', item:{ officialId, rawText, e:'MODIFIE FREQ — truncated parsed projection' }, publicationReferences };
}
test('preview contains selected cloned source DOMs only', () => {
    const doc=fakeDocument(),node={text:'Same rendered source'}; composePrintDocument(doc,[{key:'navlog',title:'NavLog',page:'navlog',node}],'shared CSS');
    const article=doc.body.children[0].children[0].children[0]; assert.equal(article.dataset.printDocument,'navlog');
    assert.deepEqual(article.children[1],{source:node,deep:true}); assert.equal(doc.head.children.find(child=>child.tag==='style').textContent,'shared CSS');
});
test('composed iframe retains its document title after clearing the old head', () => {
    const doc=fakeDocument(); doc.title='Old title';
    composePrintDocument(doc,[], 'styles','Current flight title');
    assert.equal(doc.title,'Current flight title');
});
function printFrameFixture(print = () => {}) {
    const doc = { title: 'LoloNavLog' }, contentDocument = { title: 'Old preview title' };
    const events = new EventTarget(), calls = [];
    const contentWindow = {
        addEventListener: (...args) => events.addEventListener(...args),
        removeEventListener: (...args) => events.removeEventListener(...args),
        focus() { calls.push('focus'); },
        print() { calls.push({ main: doc.title, iframe: contentDocument.title }); print(); },
        afterprint() { events.dispatchEvent(new Event('afterprint')); }
    };
    return { doc, frame: { contentDocument, contentWindow }, calls };
}
test('composer print synchronizes main and iframe titles until iframe afterprint', () => {
    const { doc, frame, calls } = printFrameFixture();
    const title = 'BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007';
    const session = printComposedFrame(doc, frame, title);
    assert.deepEqual(calls, ['focus', { main: title, iframe: title }]);
    assert.equal(doc.title, title);
    assert.equal(frame.contentDocument.title, title);
    assert.equal(session.active, true);
    frame.contentWindow.afterprint();
    assert.equal(doc.title, 'LoloNavLog');
    assert.equal(session.active, false);
    session.cleanup(); frame.contentWindow.afterprint();
    assert.equal(doc.title, 'LoloNavLog');
});
test('composer restores the main title when iframe print throws', () => {
    const { doc, frame, calls } = printFrameFixture(() => { throw new Error('Print failed'); });
    assert.throws(() => printComposedFrame(doc, frame, 'Current flight title'), /Print failed/);
    assert.deepEqual(calls, ['focus', { main: 'Current flight title', iframe: 'Current flight title' }]);
    assert.equal(doc.title, 'LoloNavLog');
    frame.contentWindow.afterprint();
    assert.equal(doc.title, 'LoloNavLog');
});
test('composer cleanup restores the main title if its preview is cleared', () => {
    const { doc, frame } = printFrameFixture();
    const session = printComposedFrame(doc, frame, 'Current flight title');
    session.cleanup(); session.cleanup();
    assert.equal(doc.title, 'LoloNavLog');
    assert.equal(session.active, false);
});
test('aircraft output uses current supplied values safely', () => {
    const summary=buildAircraftPrintSummary(fakeDocument(),{'Nom':'<aircraft>','TAS':'90 kt','Poids':''});
    const values=summary.children[1].children.filter((_,i)=>i%2).map(n=>n.textContent); assert.deepEqual(values,['<aircraft>','90 kt','—']);
});
test('missing aircraft requires a profile or deselection', () => assert.throws(()=>buildAircraftPrintSummary(fakeDocument(),null),/Aucun profil avion/));
test('the Imprimer menu exposes separate calculation and fuel checkboxes in the existing fieldset', () => {
    const html=fs.readFileSync('index.html','utf8');
    assert.match(html,/<input[^>]*type="checkbox"[^>]*data-print-item="notam"[^>]*>\s*NOTAM/);
    assert.doesNotMatch(html,/<input[^>]*data-print-item="notam"[^>]*checked/);
    assert.match(html,/<input[^>]*data-print-item="navigationCalculations"[^>]*>\s*Calculs de navigation/);
    assert.match(html,/<input[^>]*data-print-item="fuelEstimate"[^>]*>\s*Devis carburant/);
    assert.doesNotMatch(html,/data-print-item="calculations"/);
});
test('the satellite checkbox is unchecked and precedes its independent POI annotation option', () => {
    const html=fs.readFileSync('index.html','utf8');
    const main=html.indexOf('data-print-item="map"'), satellite=html.indexOf('data-print-item="satelliteMap"'),
        pois=html.indexOf('data-print-item="annotation:satelliteMap:pois"');
    assert.ok(main >= 0 && main < satellite && satellite < pois);
    const checkbox=html.slice(html.lastIndexOf('<input',satellite),html.indexOf('>',satellite));
    assert.match(checkbox,/type="checkbox"/); assert.doesNotMatch(checkbox,/\bchecked\b/);
    assert.match(html.slice(satellite,pois),/Carte satellite IGN/);
});
test('static map parents each own three independently keyed child controls', () => {
    const html=fs.readFileSync('index.html','utf8');
    for (const owner of ['map','satelliteMap']) {
        const parent=html.indexOf(`data-print-item="${owner}"`);
        const group=html.indexOf(`data-print-annotations-for="${owner}"`);
        assert.ok(parent>=0 && group>parent);
        const section=html.slice(group,html.indexOf('</fieldset>',group));
        for (const option of ['timing','pois','cm']) assert.match(section,new RegExp(`data-print-item="annotation:${owner}:${option}"`));
        assert.equal((section.match(/type="checkbox"/g)||[]).length,3);
    }
    assert.doesNotMatch(html,/data-print-item="pois"/);
});
test('saved PDF profiles receive their own annotation group and disabled parent-child behavior', () => {
    const source=fs.readFileSync('js/print-composer.mjs','utf8');
    assert.match(source,/const owner = `profile:\$\{profile\.filename\}`/);
    assert.match(source,/annotations\.dataset\.printAnnotationsFor = owner/);
    assert.match(source,/\[\["timing", "Marques de temps"\], \["pois", "POI"\], \["cm",/);
    assert.match(source,/printAnnotationKey\(owner, key\)/);
    assert.match(source,/group\.disabled = !parent\?\.checked/);
    assert.match(source,/syncAnnotationAvailability\(\);\s*if \(input\.dataset\.printItem/);
    const html=fs.readFileSync('index.html','utf8');
    assert.match(html,/data-print-item="map" checked/);
    assert.match(html,/data-print-item="satelliteMap"> Carte satellite IGN/);
    assert.match(html,/data-print-annotations-for="satelliteMap" disabled/);
});
test('the printable SIA and IGN maps keep explicit backgrounds when the screen background changes', () => {
    const html=fs.readFileSync('index.html','utf8');
    const source=fs.readFileSync('js/print-composer.mjs','utf8');
    assert.match(html,/data-print-item="map" checked> Carte SIA<\/label>/);
    assert.match(source,/key: "map", title: "Carte SIA", page: "map", background: "aviation-pdf"/);
    assert.match(source,/item\?\.key === "map"[\s\S]*?return \{ background: "aviation-pdf", profile: null, filterFilename: SIA_PRINT_FILTER_FILENAME \}/);
    assert.match(source,/item\?\.background === "ign-satellite" \|\| item\?\.key === "satelliteMap"[\s\S]*?background: "ign-satellite"/);
});
test('selected NOTAM adds a NOTAM document to the existing composer', async () => {
    const state=new PrintCompositionState(); state.select('notam',true);
    const result=await state.generate({...builders,notam:()=>buildNotamPrintDocument(fakeDocument(),{evaluations:[]})},()=> 'same');
    assert.ok(keys(result).includes('notam'));
    assert.equal(result.documents.find(item=>item.key==='notam').node.className,'printNotam');
});
test('checked NOTAM with no visible entries prints a compact filtered-empty message', () => {
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:[]});
    assert.ok(allText(section).includes('Aucun NOTAM correspondant aux filtres actifs.'));
});
test('stale NOTAM briefing is marked without refreshing or replacing the source result', () => {
    const evaluation=notamEvaluation('A1234/26','A1234/26\nE) SOURCE BODY');
    const original=evaluation.item.rawText;
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:[evaluation],stale:true});
    assert.ok(allText(section).includes('Trajet modifié — briefing NOTAM conservé sans actualisation.'));
    assert.equal(evaluation.item.rawText,original);
});
test('print blocks contain the NOTAM ID and complete official DU/AU, A)/Q)/D)/E)/F)/G) text', () => {
    const raw=`DU: 01/07/2026 00:00 AU: PERM\nA) LFML\nQ) LFMM / QCACF / IV / BO / AE / 000/115 / 4354N00513E005\nD) SR-SS\nE) MODIFICATION FREQ MARSEILLE PROVENCE:\nSECOND COMPLETE OFFICIAL LINE.\nF) SFC\nG) FL115`;
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:[notamEvaluation('LFFA-A4367/26',raw)]});
    const text=allText(section);
    for(const value of ['NOTAM','LFFA-A4367/26','DU: 01/07/2026 00:00','AU: PERM','A) LFML','Q) LFMM / QCACF / IV / BO / AE / 000/115 / 4354N00513E005','D) SR-SS','E) MODIFICATION FREQ MARSEILLE PROVENCE:\nSECOND COMPLETE OFFICIAL LINE.','F) SFC','G) FL115']) assert.ok(text.includes(value),value);
});
test('only currently visible filtered NOTAM are passed into printable blocks', async () => {
    const {applyNotamFilters,createDefaultNotamFilters}=await import('../js/notam-filter.mjs');
    const visible=notamEvaluation('V1234/26','V1234/26\nA) LFML\nQ) LFMM / QWULW / V / W / 000/035 / 4354N00513E005\nE) VISIBLE BODY');
    const hidden=notamEvaluation('P5678/26','P5678/26\nDU: 01/07/2026 00:00 AU: PERM\nA) LFML\nQ) LFMM / QWULW / V / W / 000/035 / 4354N00513E005\nE) HIDDEN BODY');
    const result={reportedCount:2,sections:[{heading:'En-route',airport:'LFML',categories:[{heading:'Avertissements',notams:[visible.item,hidden.item]}]}]};
    const filters=createDefaultNotamFilters(); filters.allAltitudes=true; filters.allDistances=true;
    for(const key of Object.keys(filters.categories)) filters.categories[key]=true;
    const filtered=applyNotamFilters(result,filters,{});
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:filtered.visible}); const text=allText(section);
    assert.equal(filtered.hidden[0].item.officialId,'P5678/26');
    assert.ok(text.includes('V1234/26')); assert.ok(text.includes('VISIBLE BODY'));
    assert.ok(!text.includes('P5678/26')); assert.ok(!text.includes('HIDDEN BODY'));
});
test('PERM off excludes permanent NOTAM from print and remove-all filters allow it', async () => {
    const {applyNotamFilters,createDefaultNotamFilters,createPermissiveNotamFilters}=await import('../js/notam-filter.mjs');
    const permanent={officialId:'LFFA-P1234/26',rawText:'LFFA-P1234/26\nDU: 01/07/2026 00:00 AU: PERM\nA) LFML\nQ) LFMM / QWULW / V / W / 000/035 / 4354N00513E005\nE) PERMANENT NOTICE'};
    const result={sections:[{heading:'En-route',airport:'LFML',categories:[{heading:'Avertissements',notams:[permanent]}]}]};
    const restricted=createDefaultNotamFilters(); restricted.allAltitudes=true; restricted.allDistances=true;
    for(const key of Object.keys(restricted.categories)) restricted.categories[key]=true;
    let filtered=applyNotamFilters(result,restricted,{});
    let section=buildNotamPrintDocument(fakeDocument(),{evaluations:filtered.visible});
    assert.ok(!allText(section).includes('LFFA-P1234/26'));
    filtered=applyNotamFilters(result,createPermissiveNotamFilters(),{});
    section=buildNotamPrintDocument(fakeDocument(),{evaluations:filtered.visible});
    assert.ok(allText(section).includes('LFFA-P1234/26'));
});
test('SUP AIP reference stays understandable as text without a link', () => {
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:[notamEvaluation('A1234/26','A1234/26\nE) SUP AIP 208/26',[
        {displayReference:'SUP AIP 208/26',url:'https://www.google.fr/search?q=SUP'}
    ])]});
    assert.ok(allText(section).includes('SUP AIP 208/26'));
    assert.equal(JSON.stringify(section).includes('https://'),false);
});
test('building a print block does not mutate raw official NOTAM data', () => {
    const item=Object.freeze({officialId:'A1234/26',rawText:'A1234/26\nA) LFML\nE) UNCHANGED'});
    const evaluation=Object.freeze({status:'visible',item,publicationReferences:Object.freeze([])});
    buildNotamPrintDocument(fakeDocument(),{evaluations:[evaluation]});
    assert.equal(item.rawText,'A1234/26\nA) LFML\nE) UNCHANGED');
    assert.deepEqual(Object.keys(item),['officialId','rawText']);
});
test('collapsed or expanded screen accordion state cannot change expanded print output', () => {
    const evaluation=notamEvaluation('LFFA-A4367/26','LFFA-A4367/26\nA) LFML\nE) FULL BODY EVEN WHEN SCREEN IS COLLAPSED');
    const collapsed=buildNotamPrintDocument(fakeDocument(),{evaluations:[evaluation]});
    const expanded=buildNotamPrintDocument(fakeDocument(),{evaluations:[evaluation]});
    assert.equal(allText(collapsed),allText(expanded));
    assert.ok(allText(collapsed).includes('FULL BODY EVEN WHEN SCREEN IS COLLAPSED'));
    const app=fs.readFileSync('js/app.js','utf8');
    const start=app.indexOf('        notam() {',app.indexOf('printComposer = installPrintComposer'));
    const end=app.indexOf('        aircraft() {',start); const builder=app.slice(start,end);
    assert.match(builder,/applyLocalNotamFilters\(notamResult, readNotamFilterControls\(\), notamFilterContext\(\)\)/);
    assert.doesNotMatch(builder,/notamContent|cloneNode|\.open|\.innerHTML/);
});
test('NOTAM printing reads existing application state and never starts a SOFIA request', () => {
    const app=fs.readFileSync('js/app.js','utf8');
    const start=app.indexOf('        notam() {',app.indexOf('printComposer = installPrintComposer'));
    const end=app.indexOf('        aircraft() {',start); const builder=app.slice(start,end);
    assert.ok(start>=0 && end>start);
    assert.match(builder,/notamResult/); assert.match(builder,/readNotamFilterControls/);
    assert.doesNotMatch(builder,/fetch\(|loadNotam\(|\/api\/notam\/sofia/);
    assert.match(app,/printComposer\.invalidateDocument\("notam"\)/);
});
test('long official NOTAM text is retained without clipping rules and can continue across pages', () => {
    const body='LONG E) OFFICIAL TEXT. '.repeat(1500);
    const raw=`LFFA-LONG/26\nA) LFML\nQ) LFMM / QWULW / V / W / 000/035 / 4354N00513E005\nE) ${body}`;
    const section=buildNotamPrintDocument(fakeDocument(),{evaluations:[notamEvaluation('LFFA-LONG/26',raw)]});
    assert.ok(allText(section).includes(body));
    const styles=sharedDocumentStyles({styleSheets:[]});
    assert.match(styles,/\.printNotamRaw[^}]*white-space:pre-wrap/);
    assert.match(styles,/\.printNotamRaw[^}]*overflow-wrap:anywhere/);
    assert.match(styles,/\.printNotamShort\s*\{\s*break-inside:avoid/);
    assert.doesNotMatch(styles,/\.printNotamBlock\s*\{[^}]*overflow:\s*hidden/);
});
test('print CSS reuses NavLog rules and calculation styles', () => {
    const styles=sharedDocumentStyles({styleSheets:[{href:'http://localhost/css/style.css',cssRules:[{conditionText:'print',cssRules:[{cssText:'.original{color:black}'}]}]}]});
    assert.ok(styles.includes('.original{color:black}')); assert.match(styles,/@page navlog.*A4 landscape/); assert.match(styles,/@page portrait.*A4 portrait/);
    assert.match(styles,/break-before:page/); assert.match(styles,/printDocumentLabel.*display:none/s); assert.match(styles,/\.printNotam/);
});
test('map variants use explicit source dispatch, private PDF filter state and source-specific geometry', () => {
    const app=fs.readFileSync('js/app.js','utf8'); const block=app.slice(app.indexOf('async function buildComposedMap'),app.indexOf('printComposer = installPrintComposer'));
    assert.match(block,/resolvePrintMapConfiguration\(item, printMapContext\?\.kind\)/);
    assert.match(block,/"ign-satellite": \(\) => buildComposedSatelliteMap/);
    assert.match(block,/"aviation-pdf": \(\) => buildComposedPdfMap/);
    assert.match(block,/createDetailedPdfFilterState/); assert.match(block,/createDetailedPdfOperationsFilter/);
    assert.match(block,/renderVisibleMap/); assert.match(block,/printOverlayCopy\(overlaySource, plan\)/);
    assert.match(block,/background: "aviation-pdf"/); assert.match(block,/pdfFilterProfile = configuration\.profile\.filename/);
    assert.match(block,/fitPdfRoutePrintPlan/); assert.match(block,/appendPdfNavigationGeometry/);
    assert.match(block,/selection\.has\(printAnnotationKey\(annotationOwner, "pois"\)\)/);
    assert.doesNotMatch(block,/applyPdfFilterState|\.scrollLeft\s*=|\.scrollTop\s*=|zoom\s*=|satelliteBackground\s*=|mapBackgroundSelect\.value\s*=/);
});
