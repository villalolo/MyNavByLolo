const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PrintCompositionState, orderedPrintDocuments, DEFAULT_PRINT_SELECTION,
    composePrintDocument, buildAircraftPrintSummary, sharedDocumentStyles } = require('../js/print-composer.mjs');
const profiles = [{ filename:'a.json', name:'A' }, { filename:'b.json', name:'B' }];
const keys = result => result.documents.map(d => d.key);
const builders = Object.fromEntries(['navlog','weather','aircraft','map','profile','calculations'].map(key => [key, item => ({ key:item.key })]));
test('defaults select NavLog and current map only', () => assert.deepEqual(DEFAULT_PRINT_SELECTION, ['navlog','map']));
test('all documents follow the requested order including individual profiles', () => {
    assert.deepEqual(orderedPrintDocuments(new Set(['calculations','profile:b.json','map','aircraft','weather','navlog','profile:a.json']),profiles).map(d=>d.key),
        ['navlog','weather','aircraft','map','profile:a.json','profile:b.json','calculations']);
});
for (const key of ['navlog','weather','aircraft','map','profile:a.json','profile:b.json','calculations']) {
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
for (const key of ['navlog','weather','aircraft','map','calculations']) {
    test(`${key} failure preserves all other available documents`, async () => {
        const state=new PrintCompositionState(); state.selection=new Set(['navlog','weather','aircraft','map','calculations']);
        const result=await state.generate({...builders,[key]:()=>{throw new Error('Unavailable')}},()=> 'same');
        assert.equal(result.errors[0].key,key); assert.equal(result.documents.length,4); assert.equal(state.selection.has(key),true);
    });
}
test('a profile deleted after listing is automatically deselected', async () => {
    const state=new PrintCompositionState(); state.reconcileProfiles(profiles); state.select('profile:a.json',true);
    const result=await state.generate({...builders,profile:()=>{throw Object.assign(new Error('Deleted'),{missingProfile:true})}},()=> 'same');
    assert.equal(result.errors.length,0); assert.equal(result.removed.length,1); assert.equal(state.selection.has('profile:a.json'),false);
    assert.deepEqual(keys(result),['navlog','map']);
});
function fakeDocument() {
    const element=tag=>({tag,children:[],dataset:{},appendChild(child){this.children.push(child);return child},append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children}});
    return {documentElement:{},head:element('head'),body:element('body'),createElement:element,importNode:(node,deep)=>({source:node,deep})};
}
test('preview contains selected cloned source DOMs only', () => {
    const doc=fakeDocument(),node={text:'Same rendered source'}; composePrintDocument(doc,[{key:'navlog',title:'NavLog',page:'navlog',node}],'shared CSS');
    const article=doc.body.children[0].children[0].children[0]; assert.equal(article.dataset.printDocument,'navlog');
    assert.deepEqual(article.children[1],{source:node,deep:true}); assert.equal(doc.head.children[0].textContent,'shared CSS');
});
test('aircraft output uses current supplied values safely', () => {
    const summary=buildAircraftPrintSummary(fakeDocument(),{'Nom':'<aircraft>','TAS':'90 kt','Poids':''});
    const values=summary.children[1].children.filter((_,i)=>i%2).map(n=>n.textContent); assert.deepEqual(values,['<aircraft>','90 kt','—']);
});
test('missing aircraft requires a profile or deselection', () => assert.throws(()=>buildAircraftPrintSummary(fakeDocument(),null),/Aucun profil avion/));
test('print CSS reuses NavLog rules and calculation styles', () => {
    const styles=sharedDocumentStyles({styleSheets:[{href:'http://localhost/css/style.css',cssRules:[{conditionText:'print',cssRules:[{cssText:'.original{color:black}'}]}]}]});
    assert.ok(styles.includes('.original{color:black}')); assert.match(styles,/@page navlog.*A4 landscape/); assert.match(styles,/@page portrait.*A4 portrait/);
    assert.match(styles,/break-before:page/); assert.match(styles,/printDocumentLabel.*display:none/s);
});
test('map variants use private filter state and shared visible-map geometry', () => {
    const app=fs.readFileSync('js/app.js','utf8'); const block=app.slice(app.indexOf('async function buildComposedMap'),app.indexOf('printComposer = installPrintComposer'));
    assert.match(block,/createDetailedPdfFilterState/); assert.match(block,/renderVisibleMap/); assert.match(block,/printOverlayCopy\(overlay, plan\)/);
    assert.doesNotMatch(block,/applyPdfFilterState|\.scrollLeft\s*=|\.scrollTop\s*=|zoom\s*=/);
});
