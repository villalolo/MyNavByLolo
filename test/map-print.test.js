const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { visibleMapPrintPlan, fitPdfRoutePrintPlan, appendPdfNavigationGeometry,
    buildMapPrintDocument, printOverlayCopy, renderVisibleMap, MAP_PRINT_DPI,
    appendPrintTimingMarks, appendMagneticCourseAnnotations } = require('../js/map-print.mjs');
const { timerTickGeometry } = require('../js/route-time-markers.mjs');

function fakeSvgDocument() {
    const create = name => ({ name, attrs:{}, children:[], textContent:'',
        setAttribute(key,value) { this.attrs[key]=String(value); },
        appendChild(child) { this.children.push(child); } });
    return { createElementNS: (_namespace,name) => create(name), create };
}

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

test('PDF print plan fits route geometry to its own page when the interactive background is satellite', () => {
    const width = 900, height = 600;
    const points = [{ x: 100, y: 200 }, { x: 900, y: 600 }, { x: 1500, y: 800 }];
    const plan = fitPdfRoutePrintPlan(points, 2000, 1200, width, height);
    assert.ok(plan.zoom > 0 && plan.zoom <= 5);
    for (const point of points) {
        const x = point.x * plan.zoom - plan.left;
        const y = point.y * plan.zoom - plan.top;
        assert.ok(x >= 47 && x <= width - 47);
        assert.ok(y >= 47 && y <= height - 47);
    }
});

test('PDF navigation legs stay unfilled and overlay points use the fitted PDF zoom', () => {
    const makeElement = name => ({ name, attrs:{}, children:[], textContent:'',
        setAttribute(key,value) { this.attrs[key]=String(value); }, append(child) { this.children.push(child); } });
    const doc = { createElementNS: (_namespace,name) => makeElement(name) };
    const svg = makeElement('svg');
    appendPdfNavigationGeometry(svg, [{ id:'a', x:10, y:20, name:'A' }, { id:'b', x:30, y:50, name:'B' }], 2, doc);
    const [route, markerA, labelA, markerB] = svg.children;
    assert.equal(route.name, 'polyline');
    assert.equal(route.attrs.fill, 'none');
    assert.equal(route.attrs.points, '20,40 60,100');
    assert.equal(markerA.attrs.cx, '20'); assert.equal(markerA.attrs.cy, '40');
    assert.equal(labelA.attrs['data-waypoint-id'], 'a');
    assert.equal(markerB.attrs.cx, '60'); assert.equal(markerB.attrs.cy, '100');
});

test('print timing marks reuse calculated timer coordinates and existing PDF tick geometry', () => {
    const doc=fakeSvgDocument(), svg=doc.create('svg');
    const waypoints=[{id:'a',x:0,y:0},{id:'b',x:100,y:0}];
    const marker={legIndex:0,elapsedMinutes:10,fractionAlongLeg:.5,x:50,y:0};
    appendPrintTimingMarks(svg,{markers:[marker],waypoints,
        project:wp=>({x:wp.x*2,y:wp.y*2}),projectMarker:m=>({x:m.x*2,y:m.y*2}),
        pdfZoom:2,doc});
    assert.equal(svg.children.length,1);
    assert.equal(svg.children[0].attrs['data-print-timing-marker'],'10');
    const expected=timerTickGeometry(marker,waypoints,2,false);
    assert.equal(svg.children[0].children[0].attrs.x1,String(expected.x1));
    assert.equal(svg.children[0].children[1].attrs.x2,String(expected.x2));
});

test('print timing marks omit invalid markers and preserve geographic projection for IGN', () => {
    const doc=fakeSvgDocument(), svg=doc.create('svg');
    const waypoints=[{x:0,y:0},{x:10,y:0}];
    const projected=[];
    appendPrintTimingMarks(svg,{markers:[{legIndex:0,elapsedMinutes:5,x:5,y:0},
        {legIndex:2,elapsedMinutes:10,x:8,y:0}],waypoints,
        project:wp=>({x:wp.x,y:wp.y}),projectMarker:marker=>{
            projected.push(marker); return {x:marker.x+100,y:marker.y+200};
        },doc});
    assert.equal(svg.children.length,1);
    assert.deepEqual(projected,[{legIndex:0,elapsedMinutes:5,x:5,y:0}]);
    assert.equal(svg.children[0].children[0].attrs.x1,'105');
});

test('magnetic course annotations show the value only, omit invalid legs, and keep physical text size across scales', () => {
    const doc=fakeSvgDocument(), svg=fakeSvgDocument().create('svg');
    const waypoints=[{x:0,y:0,magneticHeading:245},{x:100,y:0,magneticHeading:NaN},
        {x:200,y:0,magneticHeading:360},{x:300,y:0,magneticHeading:99.4},{x:400,y:0,magneticHeading:5},{x:400,y:0}];
    for (const scale of [1,2,4]) {
        const target=doc.create('svg');
        appendMagneticCourseAnnotations(target,{waypoints,project:wp=>({x:wp.x*scale,y:wp.y*scale}),scale,doc});
        // CODEX-099: value only, no « Cm », no leading zero; the zero-length last leg gets no label.
        assert.deepEqual(target.children.map(node=>node.textContent),['245°','99°']);
        assert.equal(target.children[0].attrs['data-print-cm-leg'],'0');
        assert.equal(target.children[1].attrs['data-print-cm-leg'],'3');
        // CODEX-096: 3× the previous 8 pt font and 8 px halo, still print-scale compensated.
        assert.ok(Math.abs(Number(target.children[0].attrs['font-size'])*scale-3*8*300/72)<1e-8);
        assert.ok(Math.abs(Number(target.children[0].attrs['stroke-width'])*scale-3*8)<1e-8);
        // CODEX-099: centred on the leg midpoint.
        assert.equal(Number(target.children[0].attrs.x),50*scale);
        assert.equal(Number(target.children[0].attrs.y),0);
        assert.equal(target.children[0].attrs['text-anchor'],'middle');
        assert.equal(target.children[0].attrs['dominant-baseline'],'middle');
    }
    assert.equal(svg.children.length,0);
});

test('CODEX-099: Cm label is centred on the projected leg midpoint on PDF and IGN projections', () => {
    const { CM_LABEL_SCALE, CM_LABEL_BASE, formatPrintedMagneticCourse } = require('../js/map-print.mjs');
    assert.equal(CM_LABEL_SCALE, 3);
    assert.deepEqual({ ...CM_LABEL_BASE }, { fontSizePrintPx: 8*300/72, haloPrintPx: 8 });
    assert.equal(formatPrintedMagneticCourse(99), '99°');
    assert.equal(formatPrintedMagneticCourse(245.2), '245°');
    assert.equal(formatPrintedMagneticCourse(359.6), '0°');
    const waypoints=[{x:120,y:340,magneticHeading:99},{x:860,y:95,magneticHeading:245},{x:400,y:700}];
    const projections = {
        // PDF print: full-map coordinates, PDF × zoom.
        pdf: wp=>({x:wp.x*1.7,y:wp.y*1.7}),
        // IGN print: the satellite renderer's own screen frame (non-uniform, offset).
        ign: wp=>({x:30+wp.x*0.62,y:-15+wp.y*0.81}),
    };
    for (const [kind, project] of Object.entries(projections)) {
        const doc=fakeSvgDocument(), target=doc.create('svg'), scale=2.5;
        appendMagneticCourseAnnotations(target,{waypoints,project,scale,doc});
        assert.deepEqual(target.children.map(node=>node.textContent),['99°','245°'], kind);
        target.children.forEach((node, index) => {
            const a=project(waypoints[index]), b=project(waypoints[index+1]);
            assert.ok(Math.abs(Number(node.attrs.x)-(a.x+b.x)/2)<1e-9, `${kind} x midpoint`);
            assert.ok(Math.abs(Number(node.attrs.y)-(a.y+b.y)/2)<1e-9, `${kind} y midpoint`);
            assert.ok(Math.abs(Number(node.attrs['font-size'])-3*(8*300/72)/scale)<1e-9);
            assert.ok(Math.abs(Number(node.attrs['stroke-width'])-3*8/scale)<1e-9);
            assert.equal(node.attrs.stroke,'#fff');
        });
    }
});

test('generated print document records its actual renderer background', () => {
    const create = tagName => ({ tagName, dataset:{}, style:{}, children:[], append(...items) { this.children.push(...items); },
        appendChild(item) { this.children.push(item); } });
    const doc = { createElement:create };
    const canvas = { toDataURL:()=>'data:image/png;base64,source' };
    const sat = buildMapPrintDocument(canvas, { widthMm:100, heightMm:60 }, 'IGN', doc,
        { background:'ign-satellite' });
    const pdf = buildMapPrintDocument(canvas, { widthMm:100, heightMm:60 }, 'PDF', doc,
        { background:'aviation-pdf' });
    assert.equal(sat.dataset.mapBackground, 'ign-satellite');
    assert.equal(pdf.dataset.mapBackground, 'aviation-pdf');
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
    assert.match(app, /buildMapPrintDocument\(canvas, plan, title, document, \{ background:/);
    assert.match(source, /createElement\("iframe"\)/);
    assert.match(source, /main\.dataset\.mapBackground = background/);
    assert.doesNotMatch(source, /centerRouteViewport|scrollTo|changeZoom|\.reverse\(/);
    assert.match(source, /@page \{ size: A4 landscape/);
    assert.doesNotMatch(source, /cloneNode\(.*viewer|pdfCanvas/);
});
