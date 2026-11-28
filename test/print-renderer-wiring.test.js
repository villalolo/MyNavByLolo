const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const composer = require('../js/print-composer.mjs');
const mapPrint = require('../js/map-print.mjs');

const appSource = fs.readFileSync('js/app.js', 'utf8');
const functionSource = `${appSource.slice(appSource.indexOf('async function ensurePrintMapReady'),
    appSource.indexOf('async function buildComposedSatelliteMap'))}\n${appSource.slice(
    appSource.indexOf('async function buildComposedMap'), appSource.indexOf('printComposer = installPrintComposer'))}`;

function buildAppMapBuilder(overrides = {}) {
    const state = { calls:0, mode:'pdf', failNextRender:false, ...overrides };
    const context = {
        mapLoadPromise: Promise.resolve(),
        pdfPage: { getViewport:({scale}) => ({width:1000*scale,height:800*scale}),
            render:() => ({promise:Promise.resolve()}) },
        pdfOperatorAnalysis: {},
        initializePdfRendering: async () => { state.initialized=(state.initialized||0)+1; },
        waitForRenderIdle: async () => { state.waitedForIdle=(state.waitedForIdle||0)+1; },
        printMapContext: { kind:'pdf', plan:{left:0,top:0,width:300,height:200,zoom:1,scale:1,
            pixelWidth:300,pixelHeight:200,widthMm:250,heightMm:160,transform:[1,0,0,1,0,0]} },
        viewer:{clientWidth:900,clientHeight:600},
        fitPdfRoutePrintPlan: mapPrint.fitPdfRoutePrintPlan,
        appendPdfNavigationGeometry: (...args) => mapPrint.appendPdfNavigationGeometry(...args, context.document),
        resolvePrintMapConfiguration: composer.resolvePrintMapConfiguration,
        renderPrintMapSection: composer.renderPrintMapSection,
        buildComposedSatelliteMap: async () => ({ dataset:{mapBackground:'ign-satellite'}, source:'ign' }),
        getPdfOperatorAnalysis: () => ({}),
        getCurrentPdfOperationsFilter: () => { throw new Error('print maps must not read the live screen filter'); },
        fetch: async url => { (state.fetched ||= []).push(url); return { status: 404, ok: false, json: async () => ({}) }; },
        createDetailedPdfFilterState: () => ({ masters: {}, subgroups: {}, fills: {}, strokes: {}, text: {} }),
        createDetailedPdfOperationsFilter: (_analysis, filterState) => ({ filterState }),
        SIA_PRINT_FILTER_FILENAME: composer.SIA_PRINT_FILTER_FILENAME,
        overlay: { querySelectorAll:() => [] },
        printOverlayCopy: () => ({ querySelectorAll:() => [] }),
        printAnnotationKey: composer.printAnnotationKey,
        timerMarkers:[], getEffectiveWaypoints:() => [],
        appendPrintTimingMarks:() => {}, appendPoiPrintMarkers:() => {}, appendMagneticCourseAnnotations:() => {},
        poiMarkersForPrint:() => [],
        renderVisibleMap: async args => {
            state.calls++;
            state.lastRenderArgs=args;
            if (state.failNextRender) { state.failNextRender=false; throw new Error('synthetic PDF render error'); }
            return {width:300,height:200,toDataURL:()=>'data:image/png;base64,pdf'};
        },
        buildMapPrintDocument:(_canvas,_plan,_title,_doc,{background}) => ({
            dataset:{mapBackground:background}, source:background
        }),
        document:{ createElementNS:(_namespace,name) => ({ name, setAttribute(){}, appendChild(){}, append(){} }) },
        routeName:{value:'Test route'}, reverseRoute:{checked:false},
        withPrintDirection:(_reverse, build) => build(),
        ...overrides.context
    };
    const functions = vm.runInNewContext(`${functionSource}\n({ensurePrintMapReady,buildComposedMap,buildComposedPdfMap})`, context,
        { filename:'js/app.js#print-wiring' });
    return { state, context, functions };
}

function onlyMainMapSelection() {
    const state = new composer.PrintCompositionState();
    state.selection.clear();
    state.selection.add('map');
    return state;
}

test('the default HTML and application module wire SIA PDF through the real composer map builder', async () => {
    const html = fs.readFileSync('index.html','utf8');
    assert.match(html, /<option value="\/maps\/marseille-2026\.pdf" selected>Carte aviation PDF<\/option>/);
    // CODEX-101: every startup begins on the PDF background; no stored background is restored.
    assert.match(appSource, /^let satelliteBackground = false;$/m);
    assert.match(appSource, /appendPoiPrintMarkers, appendPrintTimingMarks, appendMagneticCourseAnnotations,[\s\S]*?renderVisibleMap/,
        'renderVisibleMap must be a named binding in the application module');
    assert.match(functionSource, /async function ensurePrintMapReady\(\)[\s\S]*?await mapLoadPromise[\s\S]*?await initializePdfRendering\(\)[\s\S]*?await waitForRenderIdle\(\)/);
    assert.equal(typeof mapPrint.renderVisibleMap, 'function', 'map-print must export the callback imported by app.js');

    const { state, context, functions } = buildAppMapBuilder();
    const selection = onlyMainMapSelection();
    const result = await selection.generate({ map:functions.buildComposedMap }, ()=>'fresh-default-pdf');
    assert.deepEqual(result.errors, []);
    assert.equal(result.documents[0].node.source, 'aviation-pdf');
    assert.equal(context.pdfOperatorAnalysis && context.initializePdfRendering ? 1 : 0, 1);
    assert.equal(state.calls, 1, 'main-map preview invokes the application renderVisibleMap binding without satellite startup');
    assert.equal(state.initialized, 1);
});

test('an immediate print request waits for the SIA map load and PDF renderer initialization', async () => {
    let finishLoad;
    const load = new Promise(resolve => { finishLoad=resolve; });
    const { state, context, functions } = buildAppMapBuilder({ context:{ mapLoadPromise:load } });
    const selection = onlyMainMapSelection();
    const pending = selection.generate({ map:functions.buildComposedMap }, ()=>'startup-pending');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.calls, 0, 'PDF rendering waits while the application map load is pending');
    finishLoad();
    const result = await pending;
    assert.deepEqual(result.errors, []);
    assert.equal(state.calls, 1);
    assert.equal(state.initialized, 1);
    assert.ok(context.pdfOperatorAnalysis);
});

test('the SIA print stays PDF across interactive background changes and IGN remains independent', async () => {
    const { state, context, functions } = buildAppMapBuilder();
    const selection = onlyMainMapSelection();
    const build = () => selection.generate({ map:functions.buildComposedMap }, ()=>state.mode, {force:true});

    let result = await build();
    assert.equal(result.documents[0].node.source, 'aviation-pdf');
    assert.equal(state.calls, 1);

    state.mode='satellite';
    context.printMapContext.kind='satellite';
    result = await build();
    assert.deepEqual(result.errors, []);
    assert.equal(result.documents[0].node.source, 'aviation-pdf');
    assert.equal(state.calls, 2, 'the explicitly selected SIA item still uses the PDF render callback');

    state.mode='pdf';
    context.printMapContext.kind='pdf';
    result = await build();
    assert.equal(result.documents[0].node.source, 'aviation-pdf');
    assert.equal(state.calls, 3, 'returning to the SIA preview rerenders its PDF background');
    const independent = new composer.PrintCompositionState();
    independent.selection.clear(); independent.select('satelliteMap',true);
    result = await independent.generate({ map:functions.buildComposedMap,
        satelliteMap:context.buildComposedSatelliteMap }, ()=>'separate-ign');
    assert.equal(result.documents[0].node.source, 'ign');
    assert.equal(state.calls, 3, 'the independent IGN item does not call the PDF renderer');
});

test('a PDF render failure is reported and a later preview retry succeeds', async () => {
    const { state, functions } = buildAppMapBuilder({ failNextRender:true });
    const selection = onlyMainMapSelection();
    const first = await selection.generate({ map:functions.buildComposedMap }, ()=>'retry-pdf');
    assert.equal(first.errors[0].message, 'synthetic PDF render error');
    assert.equal(first.documents.length, 0);
    const retry = await selection.generate({ map:functions.buildComposedMap }, ()=>'retry-pdf', {force:true});
    assert.deepEqual(retry.errors, []);
    assert.equal(retry.documents[0].node.source, 'aviation-pdf');
    assert.equal(state.calls, 2);
});

test('CODEX-088 annotation options remain available and scoped to their selected map', () => {
    const state = new composer.PrintCompositionState();
    for (const owner of ['map','satelliteMap']) {
        assert.equal(state.selection.has(composer.printAnnotationKey(owner,'timing')), true);
        state.select(composer.printAnnotationKey(owner,'pois'), true);
        state.select(composer.printAnnotationKey(owner,'cm'), true);
    }
    assert.equal(state.selection.has(composer.printAnnotationKey('map','pois')), true);
    assert.equal(state.selection.has(composer.printAnnotationKey('satelliteMap','pois')), true);
    assert.match(appSource, /selection\.has\(printAnnotationKey\(annotationOwner, "timing"\)\)/);
    assert.match(appSource, /selection\.has\(printAnnotationKey\(annotationOwner, "pois"\)\)/);
    assert.match(appSource, /selection\.has\(printAnnotationKey\(annotationOwner, "cm"\)\)/);
});

test('Carte SIA prints with the saved carte-SIA profile, never the live screen filter or Fond', async () => {
    const { state, context, functions } = buildAppMapBuilder();
    const selection = onlyMainMapSelection();
    for (const kind of ['pdf', 'satellite']) {
        context.printMapContext.kind = kind;
        const result = await selection.generate({ map: functions.buildComposedMap }, () => kind, { force: true });
        assert.deepEqual(result.errors, []);
        assert.equal(result.documents[0].node.source, 'aviation-pdf');
    }
    assert.ok(state.fetched.every(url => url === '/api/pdf-filter-profiles/carte-SIA.json'), state.fetched.join());
    assert.equal(state.lastRenderArgs.operationsFilter.filterState.masters && 'ok', 'ok');
});

test('the carte-SIA profile is not offered as a second Imprimer map', () => {
    const source = fs.readFileSync(path.join(__dirname, '../js/print-composer.mjs'), 'utf8');
    assert.match(source, /result\.profiles\.filter\(profile => profile\.filename !== SIA_PRINT_FILTER_FILENAME\)/);
    assert.equal(composer.SIA_PRINT_FILTER_FILENAME, 'carte-SIA.json');
    assert.equal(composer.resolvePrintMapConfiguration({ key: 'map' }, 'satellite').filterFilename, 'carte-SIA.json');
});

test('Carte SIA prints even when no map context was captured on entering Imprimer', async () => {
    const { state, context, functions } = buildAppMapBuilder();
    context.printMapContext = null;
    const selection = onlyMainMapSelection();
    const result = await selection.generate({ map: functions.buildComposedMap }, () => 'no-context', { force: true });
    assert.deepEqual(result.errors, []);
    assert.equal(result.documents[0].node.source, 'aviation-pdf');
    assert.equal(state.calls, 1);
});

test('CODEX-106 a return map draws the reversed route, its timing marks and Cm, then renders after the live direction is back', async () => {
    const normal = [{ id:'a', name:'A', x:10, y:10 }, { id:'b', name:'B', x:60, y:40 }];
    const markers = { false:[{ x:20, y:16, elapsedMinutes:1 }], true:[{ x:50, y:34, elapsedMinutes:1 }] };
    const seen = { timing:[], cm:[], titles:[], renderedReverse:[] };
    const { context, functions } = buildAppMapBuilder({ context:{
        getEffectiveWaypoints:() => context.reverseRoute.checked ? [...normal].reverse() : normal,
        timerMarkers: markers.false,
        withPrintDirection(reverse, build) {
            const live = context.reverseRoute.checked;
            if (reverse === live) return build();
            context.reverseRoute.checked = reverse; context.timerMarkers = markers[reverse];
            try { return build(); } finally { context.reverseRoute.checked = live; context.timerMarkers = markers[live]; }
        },
        appendPrintTimingMarks:(_overlay, { markers:printed, waypoints }) => seen.timing.push({ printed, names:waypoints.map(w => w.name) }),
        appendMagneticCourseAnnotations:(_overlay, { waypoints }) => seen.cm.push(waypoints.map(w => w.name)),
        renderVisibleMap: async () => { seen.renderedReverse.push(context.reverseRoute.checked);
            return { width:300, height:200, toDataURL:() => 'data:image/png;base64,pdf' }; },
        buildMapPrintDocument:(_canvas, _plan, title, _doc, { background }) => { seen.titles.push(title);
            return { dataset:{ mapBackground:background }, source:background }; }
    } });
    const selection = new composer.PrintCompositionState();
    selection.selection.clear();
    for (const key of ['map', 'returnTrip', composer.printAnnotationKey('map', 'timing'), composer.printAnnotationKey('map', 'cm')])
        selection.select(key, true);
    const result = await selection.generate({ map:functions.buildComposedMap }, () => 'return-trip');
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.documents.map(document => document.key), ['map', 'map:return']);
    assert.deepEqual(JSON.parse(JSON.stringify(seen.timing)), [{ printed:markers.false, names:['A','B'] },
        { printed:markers.true, names:['B','A'] }], 'each copy uses the timing marks of its own direction');
    assert.deepEqual(JSON.parse(JSON.stringify(seen.cm)), [['A','B'], ['B','A']], 'Cm of the return legs');
    assert.deepEqual(seen.titles, ['NAVIGATION — Test route', 'NAVIGATION — Test route — ROUTE RETOUR']);
    assert.deepEqual(seen.renderedReverse, [false, false], 'the asynchronous render runs in the live direction');
    assert.equal(context.reverseRoute.checked, false);
});

test('CODEX-106 Route inverse on and box off: one return map, titled ROUTE RETOUR, with the live return marks and Cm', async () => {
    const normal = [{ id:'a', name:'A', x:10, y:10 }, { id:'b', name:'B', x:60, y:40 }];
    const returnMarkers = [{ x:50, y:34, elapsedMinutes:1 }];
    const seen = { timing:[], cm:[], titles:[] };
    const { context, functions } = buildAppMapBuilder({ context:{
        reverseRoute:{ checked:true },
        getEffectiveWaypoints:() => context.reverseRoute.checked ? [...normal].reverse() : normal,
        timerMarkers: returnMarkers,
        withPrintDirection(reverse, build) {
            assert.equal(reverse, true, 'no direction on the item: the live (return) direction is used');
            return build();
        },
        appendPrintTimingMarks:(_overlay, { markers, waypoints }) => seen.timing.push({ markers, names:waypoints.map(w => w.name) }),
        appendMagneticCourseAnnotations:(_overlay, { waypoints }) => seen.cm.push(waypoints.map(w => w.name)),
        buildMapPrintDocument:(_canvas, _plan, title, _doc, { background }) => { seen.titles.push(title);
            return { dataset:{ mapBackground:background }, source:background }; }
    } });
    const selection = new composer.PrintCompositionState();
    selection.selection.clear();
    for (const key of ['map', composer.printAnnotationKey('map', 'timing'), composer.printAnnotationKey('map', 'cm')])
        selection.select(key, true);
    const result = await selection.generate({ map:functions.buildComposedMap }, () => 'live-return',
        { getReturnTrip:() => ({ available:true, liveReverse:true }) });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.documents.map(document => document.key), ['map']);
    assert.deepEqual(seen.titles, ['NAVIGATION — Test route — ROUTE RETOUR']);
    assert.deepEqual(JSON.parse(JSON.stringify(seen.timing)), [{ markers:returnMarkers, names:['B','A'] }]);
    assert.deepEqual(JSON.parse(JSON.stringify(seen.cm)), [['B','A']]);
});
