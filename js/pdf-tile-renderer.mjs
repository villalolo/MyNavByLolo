// All geometry is in rendered map pixels; application coordinates remain scale 1.
export const TILE_SIZE = 512;
export const TILE_CACHE_BYTES = 150 * 1024 * 1024;
export const TILE_CONCURRENCY = 1;
export const TILE_PREFETCH_DISTANCE = 1;
export const TILE_BLEED = 1;
export const DIRECTION_THRESHOLD = 4;

export function filterKey(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${filterKey(value[key])}`).join(',')}}`;
}
export function tileKey(view, x, y, size = TILE_SIZE) {
    return JSON.stringify([view.documentId, view.page, view.zoom, x, y, view.filterKey, size]);
}
function contextKey(view) {
    return JSON.stringify([view.documentId, view.page, view.zoom, view.filterKey]);
}
export function planTiles(view, direction = { x: 0, y: 0 }, size = TILE_SIZE, ring = TILE_PREFETCH_DISTANCE) {
    const { width, height } = view;
    const left = Math.max(0, Math.min(width, view.left));
    const top = Math.max(0, Math.min(height, view.top));
    const right = Math.min(width, left + view.clientWidth);
    const bottom = Math.min(height, top + view.clientHeight);
    if (right <= left || bottom <= top) return [];
    const x0 = Math.floor(left / size), x1 = Math.ceil(right / size) - 1;
    const y0 = Math.floor(top / size), y1 = Math.ceil(bottom / size) - 1;
    const tiles = [];
    for (let y = Math.max(0, y0 - ring); y <= Math.min(Math.ceil(height / size) - 1, y1 + ring); y++) {
        for (let x = Math.max(0, x0 - ring); x <= Math.min(Math.ceil(width / size) - 1, x1 + ring); x++) {
            const visible = x >= x0 && x <= x1 && y >= y0 && y <= y1;
            const ahead = (direction.x > 0 && x > x1) || (direction.x < 0 && x < x0) ||
                (direction.y > 0 && y > y1) || (direction.y < 0 && y < y0);
            const renderLeft = Math.max(0, x * size - TILE_BLEED);
            const renderTop = Math.max(0, y * size - TILE_BLEED);
            const renderWidth = Math.min(width, (x + 1) * size + TILE_BLEED) - renderLeft;
            const renderHeight = Math.min(height, (y + 1) * size + TILE_BLEED) - renderTop;
            tiles.push({ ...view, key: tileKey(view, x, y, size), context: contextKey(view), x, y,
                renderLeft, renderTop, renderWidth, renderHeight, bytes: renderWidth * renderHeight * 4,
                priority: visible ? 0 : ahead ? 1 : 2,
                distance: Math.abs(x - (x0 + x1) / 2) + Math.abs(y - (y0 + y1) / 2) });
        }
    }
    return tiles.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
}

export function releaseTile(resource) {
    resource.remove?.();
    if (resource.close) resource.close();
    else { resource.width = 0; resource.height = 0; }
}

export function createTileRenderer({ renderTile, show = () => {}, hide = () => {}, isMounted = null, onError = () => {},
    size = TILE_SIZE, budget = TILE_CACHE_BYTES, ring = TILE_PREFETCH_DISTANCE }) {
    const cache = new Map(), jobs = new Map(), mounted = new Set(), failed = new Set();
    let desired = new Map(), queue = [], current = '', view = null, position = null;
    let direction = { x: 0, y: 0 }, tick = 0, generation = 0, cacheBytes = 0;
    let hits = 0, misses = 0, evictions = 0, cancellations = 0;
    const waiters = [], history = [];
    const activeBytes = () => [...jobs.values()].reduce((sum, job) => sum + job.spec.bytes, 0);
    const missingVisible = () => [...desired.values()].filter(s => s.priority === 0 && !cache.has(s.key) && !failed.has(s.key));
    function settle() {
        for (let i = waiters.length - 1; i >= 0; i--) {
            if (waiters[i].all ? !jobs.size && !queue.length : !missingVisible().length) waiters.splice(i, 1)[0].resolve();
        }
    }
    function mount(entry, spec = entry.spec) {
        if (!mounted.has(spec.key) || (isMounted && !isMounted(entry.resource, spec))) {
            show(entry.resource, spec);
        }
        entry.spec = spec;
        mounted.add(spec.key);
    }
    function evict(key) {
        const entry = cache.get(key);
        hide(entry.resource, entry.spec); mounted.delete(key);
        releaseTile(entry.resource); cache.delete(key); cacheBytes -= entry.spec.bytes; evictions++;
    }
    function reserve(spec) {
        const candidates = [...cache.values()].filter(e => desired.get(e.spec.key)?.priority !== 0 &&
            (spec.priority === 0 || !desired.has(e.spec.key)));
        const rank = e => e.spec.context !== current ? 0 : desired.has(e.spec.key) ? 2 : 1;
        candidates.sort((a, b) => rank(a) - rank(b) || a.used - b.used);
        while (cacheBytes + activeBytes() + spec.bytes > budget && candidates.length) evict(candidates.shift().spec.key);
        return spec.priority === 0 || cacheBytes + activeBytes() + spec.bytes <= budget;
    }
    function rebuild() {
        queue = [...desired.values()].filter(s => !cache.has(s.key) && !jobs.has(s.key) && !failed.has(s.key));
    }
    function cancel(job) {
        if (!job.cancelled) { job.cancelled = true; cancellations++; job.task.cancel?.(); }
    }
    function pump() {
        while (jobs.size < TILE_CONCURRENCY && queue.length) {
            const spec = queue.shift();
            if (!reserve(spec)) continue;
            const job = { spec, generation, cancelled: false, task: null };
            try { job.task = renderTile(spec); }
            catch (error) { failed.add(spec.key); onError(error, spec); continue; }
            jobs.set(spec.key, job); misses++;
            history.push({ key: spec.key, priority: spec.priority });
            if (history.length > 256) history.shift();
            Promise.resolve(job.task.promise).then(() => {
                if (job.cancelled || job.generation !== generation) { releaseTile(job.task.resource); return; }
                const entry = { spec, resource: job.task.resource, used: ++tick };
                cache.set(spec.key, entry); cacheBytes += spec.bytes;
                const currentSpec = desired.get(spec.key);
                if (currentSpec) mount(entry, currentSpec);
            }, error => {
                releaseTile(job.task.resource);
                if (!job.cancelled) { failed.add(spec.key); onError(error, spec); }
            }).finally(() => {
                jobs.delete(spec.key);
                // A cancelled tile can have become visible again while cancellation settled.
                rebuild(); pump(); settle();
            });
        }
        settle();
    }
    function update(next) {
        const nextContext = contextKey(next);
        if (current !== nextContext) { position = null; direction = { x: 0, y: 0 }; }
        if (position) {
            const dx = next.left - position.left, dy = next.top - position.top;
            if (Math.max(Math.abs(dx), Math.abs(dy)) >= DIRECTION_THRESHOLD) {
                direction = { x: Math.abs(dx) >= DIRECTION_THRESHOLD ? Math.sign(dx) : 0,
                    y: Math.abs(dy) >= DIRECTION_THRESHOLD ? Math.sign(dy) : 0 };
                position = { left: next.left, top: next.top };
            }
        } else position = { left: next.left, top: next.top };
        current = nextContext; view = next;
        desired = new Map(planTiles(next, direction, size, ring).map(s => [s.key, s]));
        failed.clear();
        for (const key of mounted) if (!desired.has(key)) {
            const entry = cache.get(key); hide(entry.resource, entry.spec); mounted.delete(key);
        }
        for (const spec of desired.values()) {
            const entry = cache.get(spec.key);
            if (entry) { hits++; entry.used = ++tick; mount(entry, spec); }
        }
        rebuild();
        for (const job of jobs.values()) {
            const needed = desired.get(job.spec.key);
            if (!needed || (needed.priority > 0 && missingVisible().length)) cancel(job);
        }
        pump();
    }
    async function clearTileCache() {
        generation++; desired.clear(); queue = []; failed.clear();
        for (const job of jobs.values()) cancel(job);
        for (const key of [...cache.keys()]) evict(key);
        position = null; direction = { x: 0, y: 0 };
        await waitForIdle();
    }
    function waitForIdle(all = true) {
        return new Promise(resolve => { waiters.push({ resolve, all }); settle(); });
    }
    return { update, clearTileCache, waitForIdle, waitForVisible: () => waitForIdle(false),
        diagnostics: () => ({ tileSize: size, budget, cacheCount: cache.size, cacheBytes,
            cacheMB: cacheBytes / 1024 / 1024, activeBytes: activeBytes(), hits, misses, evictions, cancellations,
            rendering: jobs.size, queueLength: queue.length, visibleMissing: missingVisible().length,
            currentZoom: view?.zoom, currentZoomCount: [...cache.values()].filter(e => e.spec.context === current).length,
            direction: { ...direction }, mountedKeys: [...mounted], entries: [...cache.values()].map(e =>
                ({ key: e.spec.key, zoom: e.spec.zoom, bytes: e.spec.bytes, used: e.used })),
            queue: queue.map(s => ({ key: s.key, priority: s.priority })), history: [...history] }) };
}
