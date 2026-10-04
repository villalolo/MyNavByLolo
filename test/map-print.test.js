const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { visibleMapPrintPlan, printOverlayCopy, renderVisibleMap, MAP_PRINT_DPI } = require('../js/map-print.mjs');

function planAt(zoom, left, top, width = 1000, height = 650) {
    return visibleMapPrintPlan({ clientWidth: width, clientHeight: height, clientLeft: 1, clientTop: 0,
        getBoundingClientRect: () => ({ left: 410, top: 48 }) }, {
        getBoundingClientRect: () => ({ left: 411 - left, top: 48 - top }) }, zoom);
}

test('map print crop excludes viewer borders and scrollbars at arbitrary zoom/pan, independent of overscan', () => {
    for (const zoom of [0.5, 1, 2, 5]) for (const [left, top] of [[0, 0], [1023.5, 2387.25], [400, 800]]) {
        const p = planAt(zoom, left, top);
        assert.equal(p.left, left);
        assert.equal(p.top, top);
        assert.equal(p.width, 1000);
        assert.equal(p.height, 650);
        assert.equal(p.zoom, zoom);
        const x = (left + 300) / zoom, y = (top + 200) / zoom;
        // Canonical PDF point and screen SVG point land on the same output pixel.
        assert.ok(Math.abs(x * zoom * p.scale + p.transform[4] - 300 * p.scale) < 1e-8);
        assert.ok(Math.abs(y * zoom * p.scale + p.transform[5] - 200 * p.scale) < 1e-8);
    }
});

test('A4 landscape print maximizes available size at 300 dpi without changing viewport aspect ratio', () => {
    assert.equal(MAP_PRINT_DPI, 300);
    for (const [width, height] of [[1000, 650], [500, 1000], [2000, 400]]) {
        const p = planAt(1, 0, 0, width, height);
        assert.ok(p.widthMm <= 273 && p.heightMm <= 170);
        assert.ok(Math.abs(p.widthMm / p.heightMm - width / height) < 1e-10);
        assert.ok(Math.abs(p.pixelWidth - p.widthMm * 300 / 25.4) <= 1);
        assert.ok(Math.abs(p.pixelHeight - p.heightMm * 300 / 25.4) <= 1);
    }
    assert.throws(() => planAt(0, 0, 0));
    assert.throws(() => planAt(1, 0, 0, 0, 650));
});

test('print overlay clone uses black ink and white halos without modifying screen graphics', t => {
    const previous = global.getComputedStyle;
    t.after(() => { global.getComputedStyle = previous; });
    const styles = [
        ['polyline', 'none', 'rgb(208, 0, 0)'], ['circle', 'red', 'white'],
        ['line', 'none', 'rgb(17, 17, 22)'], ['text', 'rgb(17, 17, 22)', 'rgb(243, 243, 245)']
    ];
    const originals = styles.map(([localName, fill, stroke]) => ({ localName, fill, stroke }));
    const nodes = styles.map(() => ({ style: { setProperty(key, value) { this[key] = value; } }, removeAttribute() {} }));
    const clone = { attributes: {}, querySelectorAll: () => nodes, removeAttribute() {},
        setAttribute(key, value) { this.attributes[key] = value; } };
    const source = { querySelectorAll: () => originals, cloneNode: () => clone };
    global.getComputedStyle = node => ({ ...node, getPropertyValue: key => key === 'font-size' ? '12px' : '2' });
    const before = structuredClone(originals);
    const p = planAt(2, 700, 400);
    assert.equal(printOverlayCopy(source, p), clone);
    assert.deepEqual(originals, before);
    assert.equal(nodes[0].style.stroke, 'black');
    assert.equal(nodes[0].style.fill, 'none');
    assert.equal(nodes[1].style.fill, 'black');
    assert.equal(nodes[2].style.stroke, 'black');
    assert.equal(nodes[3].style.fill, 'black');
    assert.equal(nodes[3].style.stroke, 'white');
    assert.equal(nodes[3].style['font-size'], '12px');
    assert.equal(clone.attributes.viewBox, `${p.left} ${p.top} ${p.pixelWidth / p.scale} ${p.pixelHeight / p.scale}`);
});

test('fresh PDF rendering retains exact filter callback and composites SVG at the same origin', async t => {
    const previous = { document: global.document, Image: global.Image, XMLSerializer: global.XMLSerializer };
    t.after(() => Object.assign(global, previous));
    const calls = [];
    const context = { fillRect() {}, save() {}, beginPath() {}, rect() {}, clip() {}, restore() {},
        drawImage(image, x, y) { calls.push(['svg', x, y]); } };
    const canvas = { getContext: () => context };
    global.document = { createElement: () => canvas };
    global.Image = class { async decode() {} };
    global.XMLSerializer = class { serializeToString() { return '<svg xmlns="http://www.w3.org/2000/svg"/>'; } };
    const p = planAt(5, 3300, 2600);
    const filter = index => index !== 4;
    const page = { getViewport: ({ scale }) => ({ scale }), render(options) {
        calls.push(['pdf', options]); return { promise: Promise.resolve() };
    } };
    assert.equal(await renderVisibleMap({ page, plan: p, operationsFilter: filter,
        overlayCopy: {}, mapWidth: 14315, mapHeight: 9355 }), canvas);
    assert.equal(calls[0][1].operationsFilter, filter);
    assert.equal(calls[0][1].viewport.scale, 5 * p.scale);
    assert.deepEqual(calls[0][1].transform, p.transform);
    assert.deepEqual(calls[1], ['svg', 0, 0]);
    assert.equal(canvas.width, p.pixelWidth);
});

test('composed map printing reuses the map document and retired Route actions are absent', () => {
    const app = fs.readFileSync('js/app.js', 'utf8');
    const source = fs.readFileSync('js/map-print.mjs', 'utf8');
    const html = fs.readFileSync('index.html', 'utf8');
    assert.doesNotMatch(html, /id="printMap"|id="printNavigation"/);
    assert.match(app, /window.addEventListener\("beforeprint", \(\) => \{\s*prepareNavigationSheet\(\)/);
    assert.match(app, /buildMapPrintDocument\(canvas, plan, title\)/);
    assert.match(source, /createElement\("iframe"\)/);
    assert.match(source, /routeName.value.trim\(\)/);
    assert.match(source, /reverseRoute.checked.*" — ROUTE RETOUR"/);
    assert.doesNotMatch(source, /centerRouteViewport|scrollTo|changeZoom|\.reverse\(/);
    assert.match(source, /@page \{ size: A4 landscape/);
    assert.doesNotMatch(source, /cloneNode\(.*viewer|pdfCanvas/);
});
