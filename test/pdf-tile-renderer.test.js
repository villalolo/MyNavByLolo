const { test, before } = require('node:test');
const assert = require('node:assert/strict');
let m;
before(async () => { m = await import('../js/pdf-tile-renderer.mjs'); });
const view = (extra = {}) => ({ documentId: 'chart', page: 3, zoom: 2, filterKey: 'all',
    width: 10000, height: 10000, left: 0, top: 0, clientWidth: 512, clientHeight: 512, ...extra });
function fixture(options = {}) {
    const rendered = [], resources = [], shown = new Set();
    const renderer = m.createTileRenderer({ ring: 0, ...options,
        show: (_, spec) => shown.add(spec.key), hide: (_, spec) => shown.delete(spec.key),
        renderTile(spec) {
            rendered.push(spec);
            const resource = { width: spec.renderWidth, height: spec.renderHeight, remove() {} };
            resources.push(resource);
            return { resource, promise: Promise.resolve() };
        } });
    return { renderer, rendered, resources, shown, async update(v) { renderer.update(v); await renderer.waitForIdle(); } };
}
test('visible grid and partial page edges are exact at all requested scales', () => {
    for (const zoom of [.5, 1, 2, 3, 5]) {
        const width = Math.floor(1234 * zoom), height = Math.floor(789 * zoom);
        const tiles = m.planTiles(view({ zoom, width, height, left: width - 100, top: height - 100 }), undefined, 512, 0);
        assert.ok(tiles.length);
        for (const t of tiles) {
            assert.equal(t.priority, 0);
            assert.ok(t.renderLeft >= 0 && t.renderTop >= 0);
            assert.ok(t.renderLeft + t.renderWidth <= width);
            assert.ok(t.renderTop + t.renderHeight <= height);
        }
    }
    assert.deepEqual(m.planTiles(view({ left: 512, clientWidth: 1536 }), undefined, 512, 0).map(t => t.x), [2, 1, 3]);
});
test('keys isolate exact zoom, document, page, filters and coordinates; filter ordering is stable', () => {
    const key = m.tileKey(view(), 0, 0);
    for (const change of [{ zoom: 2.00001 }, { filterKey: 'other' }, { page: 2 }, { documentId: 'new' }])
        assert.notEqual(m.tileKey(view(change), 0, 0), key);
    assert.notEqual(m.tileKey(view(), 1, 0), key);
    assert.equal(m.filterKey({ b: false, a: { d: true, c: false } }), m.filterKey({ a: { c: false, d: true }, b: false }));
});
test('ABC to BCD renders only D and reuses the original resources on return', async () => {
    const f = fixture();
    await f.update(view({ clientWidth: 1536 }));
    const original = [...f.resources];
    await f.update(view({ left: 512, clientWidth: 1536 }));
    assert.equal(f.rendered.length, 4);
    assert.equal(f.rendered[3].x, 3);
    await f.update(view({ clientWidth: 1536 }));
    assert.equal(f.rendered.length, 4);
    assert.ok(original.every(r => r.width > 0));
    assert.ok(f.renderer.diagnostics().hits >= 5);
});
test('visible jobs precede directional east/west/north/south and diagonal neighbors', () => {
    for (const direction of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }, { x: 1, y: 1 }]) {
        const plan = m.planTiles(view({ left: 1024, top: 1024 }), direction);
        assert.equal(plan[0].priority, 0);
        const priorities = plan.map(s => s.priority);
        assert.deepEqual(priorities, [...priorities].sort());
        const ahead = plan.filter(s => s.priority === 1);
        assert.ok(ahead.length);
        assert.ok(ahead.every(s => direction.x * (s.x - 2) > 0 || direction.y * (s.y - 2) > 0));
    }
});
test('actual scroll direction ignores jitter and resets on zoom', async () => {
    const f = fixture();
    await f.update(view({ left: 1024 }));
    await f.update(view({ left: 1030 }));
    assert.deepEqual(f.renderer.diagnostics().direction, { x: 1, y: 0 });
    await f.update(view({ left: 1029 }));
    assert.deepEqual(f.renderer.diagnostics().direction, { x: 1, y: 0 });
    await f.update(view({ left: 1000, top: 8 }));
    assert.deepEqual(f.renderer.diagnostics().direction, { x: -1, y: 1 });
    await f.update(view({ zoom: 3 }));
    assert.deepEqual(f.renderer.diagnostics().direction, { x: 0, y: 0 });
});
test('old zoom is evicted before current history, and byte budget releases resources', async () => {
    const f = fixture({ budget: 2 * 514 * 514 * 4 });
    await f.update(view({ zoom: 3 }));
    await f.update(view({ zoom: 2 }));
    await f.update(view({ zoom: 3 })); // make old-zoom entry most recently used
    await f.update(view({ zoom: 2, left: 512 }));
    const stats = f.renderer.diagnostics();
    assert.equal(stats.cacheCount, 2);
    assert.ok(stats.entries.every(e => e.zoom === 2));
    assert.equal(f.resources[0].width, 0);
    assert.ok(stats.cacheBytes <= stats.budget);
    assert.equal(stats.cacheBytes, stats.entries.reduce((sum, e) => sum + e.bytes, 0));
});
test('equivalent history uses LRU and visible tiles survive even above a tiny budget', async () => {
    const f = fixture({ budget: 2 * 514 * 514 * 4 });
    await f.update(view()); await f.update(view({ left: 512 })); await f.update(view());
    await f.update(view({ left: 1024 }));
    assert.equal(f.resources[1].width, 0);
    assert.ok(f.resources[0].width > 0);
    const tiny = fixture({ budget: 1 });
    await tiny.update(view({ clientWidth: 1536 }));
    assert.equal(tiny.renderer.diagnostics().cacheCount, 3);
    assert.ok(tiny.resources.every(r => r.width > 0));
});
test('zoom return reuses cache; filters mount only exact matching entries', async () => {
    const f = fixture();
    await f.update(view()); await f.update(view({ zoom: 3 })); await f.update(view());
    assert.equal(f.rendered.length, 2);
    await f.update(view({ filterKey: 'filtered' }));
    assert.equal(f.rendered.length, 3);
    assert.deepEqual([...f.shown], [m.tileKey(view({ filterKey: 'filtered' }), 0, 0)]);
    await f.update(view());
    assert.equal(f.rendered.length, 3);
});
test('clear releases every resource and zeroes all memory and queue accounting', async () => {
    const f = fixture(); await f.update(view({ clientWidth: 1536 }));
    await f.renderer.clearTileCache();
    const stats = f.renderer.diagnostics();
    assert.equal(stats.cacheCount, 0); assert.equal(stats.cacheBytes, 0);
    assert.equal(stats.activeBytes, 0); assert.equal(stats.queueLength, 0);
    assert.ok(f.resources.every(r => r.width === 0 && r.height === 0));
    assert.equal(f.shown.size, 0);
});
test('visible gaps preempt speculative work, obsolete queue drops, clear handles late completion', async () => {
    const tasks = [];
    const renderer = m.createTileRenderer({ renderTile(spec) {
        let resolve, reject;
        const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
        const resource = { width: spec.renderWidth, height: spec.renderHeight };
        const task = { spec, resource, resolve, cancelled: false };
        tasks.push(task);
        return { promise, resource, cancel() { task.cancelled = true; reject(new Error('cancelled')); } };
    } });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    renderer.update(view());
    assert.equal(tasks.length, 1); assert.equal(tasks[0].spec.priority, 0);
    tasks[0].resolve(); await flush();
    assert.ok(tasks[1].spec.priority > 0);
    renderer.update(view({ left: 4096 }));
    assert.equal(tasks[1].cancelled, true); await flush();
    assert.equal(tasks[2].spec.priority, 0); assert.equal(tasks[2].spec.x, 8);
    const clearing = renderer.clearTileCache(); await clearing;
    assert.equal(renderer.diagnostics().activeBytes, 0);
    assert.equal(renderer.diagnostics().cacheBytes, 0);
    assert.ok(tasks.every(t => t.resource.width === 0));
});
test('render failures report the active view layer to the shared renderer host', async () => {
    const errors=[],renderer=m.createTileRenderer({renderTile(){throw new Error('paint failed');},onError:(error,spec)=>errors.push([error.message,spec.layer])});
    renderer.update(view({layer:'arome'}));await renderer.waitForIdle();
    assert.ok(errors.length>0);assert.ok(errors.every(([message,layer])=>message==='paint failed'&&layer==='arome'));
});

test('same-profile cached tiles reparent across ROUTE and AROME without duplicate rendering', async () => {
    const routeHost={children:[]},aromeHost={children:[]},rendered=[];
    const hostFor=spec=>spec.layer==='arome'?aromeHost:routeHost;
    const renderer=m.createTileRenderer({ring:0,
        renderTile(spec){rendered.push(spec);return {resource:{width:spec.renderWidth,height:spec.renderHeight,parentNode:null},promise:Promise.resolve()};},
        show(resource,spec){
            const next=hostFor(spec);
            if(resource.parentNode===next)return;
            resource.parentNode?.children.splice(resource.parentNode.children.indexOf(resource),1);
            next.children.push(resource);resource.parentNode=next;
        },
        hide(resource){
            const parent=resource.parentNode;
            if(parent)parent.children.splice(parent.children.indexOf(resource),1);
            resource.parentNode=null;
        },
        isMounted:(resource,spec)=>resource.parentNode===hostFor(spec)
    });
    const sameTile={...view(),width:512,height:512,clientWidth:512,clientHeight:512,filterKey:'pdf-profile:carte-SIA'};
    const flush=async layer=>{renderer.update({...sameTile,layer});await renderer.waitForIdle();};
    await flush('route');
    const resource=routeHost.children[0];
    assert.ok(resource);assert.equal(aromeHost.children.length,0);
    await flush('arome');
    assert.equal(aromeHost.children[0],resource);assert.equal(routeHost.children.length,0);
    await flush('route');
    assert.equal(routeHost.children[0],resource);assert.equal(aromeHost.children.length,0);
    assert.equal(rendered.length,1,'identical PDF profile tiles should be reused, not redrawn');
    assert.equal(renderer.diagnostics().cacheBytes,resource.width*resource.height*4);
});

test('different PDF profile signatures render and retain distinct cached tiles', async () => {
    const f=fixture();
    await f.update(view({filterKey:'pdf-profile:carte-SIA'}));
    const sia=f.resources[0];
    await f.update(view({filterKey:'pdf-profile:carte-sans-aero'}));
    assert.equal(f.rendered.length,2);
    assert.notEqual(f.resources[1],sia);
    assert.equal(f.renderer.diagnostics().cacheCount,2);
    await f.update(view({filterKey:'pdf-profile:carte-SIA'}));
    assert.equal(f.rendered.length,2,'returning to a profile should reuse its own cached tile');
});
