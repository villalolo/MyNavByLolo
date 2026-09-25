const test = require('node:test');
const assert = require('node:assert/strict');
const { routeTimeMarkers, timerConfiguration, timerTickGeometry } = require('../js/route-time-markers.mjs');
const { applyWindNavigation } = require('../js/wind-navigation.mjs');
const { validateRoute } = require('../server.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
const route = () => [
    { id: 'a', name: 'Same', x: 0, y: 0, groundSpeedKt: 60, trueTrack: 90 },
    { id: 'b', name: 'Same', x: 100, y: 0, legDistance: 5, groundSpeedKt: 60, trueTrack: 0 },
    { id: 'c', name: 'C', x: 100, y: 100, legDistance: 5 }
];
const config = (id = 'a', interval = 2) => ({ timerIntervalMinutes: interval, timerStartWaypointId: id });

for (const interval of [1, 2, 5]) {
  for (const reverse of [false, true]) {
    test(`SVG interval ${interval}: every tick, only fifth major t= labels across waypoints`, () => {
        const points = route();
        points[1].legDistance = 7 * interval;
        points[2].legDistance = 8 * interval;
        if (reverse) {
            // Same durations, geometry traversed from arrival back to departure.
            points.forEach(p => { p.x = 100 - p.x; p.y = 100 - p.y; });
        }
        const markers = routeTimeMarkers(points, config('a', interval));
        assert.deepEqual(markers.map(m => m.elapsedMinutes),
            Array.from({ length: 15 }, (_, index) => (index + 1) * interval));
        assert.equal(markers[6].legIndex, 0);
        assert.equal(markers[6].fractionAlongLeg, 1);
        assert.equal(markers[7].legIndex, 1);
        near(markers[7].fractionAlongLeg, 1 / 8);
        const source = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
        for (const zoom of [0.5, 1, 5]) {
            const children = [];
            const context = vm.createContext({
                timerMarkers: markers, waypoints: points, getEffectiveWaypoints: () => points, zoom, timerTickGeometry,
                overlay: { appendChild(child) { children.push(child); } },
                document: { createElementNS(namespace, tag) {
                    return { tag, attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
                } }
            });
            vm.runInContext(source.slice(source.indexOf('function drawTimerMarkers()'),
                source.indexOf('const LEGACY_ROUTE_STORAGE_KEY')) + '\ndrawTimerMarkers();', context);
            const ticks = children.filter(child => child.tag === 'line');
            const labels = children.filter(child => child.tag === 'text');
            assert.equal(ticks.length, 15);
            assert.deepEqual(labels.map(label => label.textContent),
                [5, 10, 15].map(sequence => `t=${sequence * interval}`));
            ticks.forEach((tick, index) => {
                const a = tick.attributes;
                near(Math.hypot(a.x2 - a.x1, a.y2 - a.y1), (index + 1) % 5 === 0 ? 20 : 10);
                assert.equal(a.class.includes('routeTimerMajorTick'), (index + 1) % 5 === 0);
                const next = children[children.indexOf(tick) + 1];
                assert.equal(next?.tag === 'text', (index + 1) % 5 === 0);
                if (next?.tag === 'text') {
                    const label = next.attributes;
                    near(Math.hypot(label.x - (a.x1 + a.x2) / 2,
                        label.y - (a.y1 + a.y2) / 2), 18);
                    assert.equal(label['text-anchor'], markers[index].legIndex === 0 ? 'middle' : 'end');
                }
            });
        }
    });
}
}

test('cumulative events cross a five-minute leg without restarting', () => {
    const points = route(), before = structuredClone(points);
    const marks = routeTimeMarkers(points, config());
    assert.deepEqual(marks.map(m => m.elapsedMinutes), [2, 4, 6, 8, 10]);
    assert.equal(marks[2].legIndex, 1);
    near(marks[2].fractionAlongLeg, 0.2);
    near(marks[2].y, 20);
    assert.deepEqual(points, before);
});
test('delayed start uses ID despite duplicate names; arrival, empty, single and Off have no marks', () => {
    const marks = routeTimeMarkers(route(), config('b'));
    assert.deepEqual(marks.map(m => m.elapsedMinutes), [2, 4]);
    assert.ok(marks.every(m => m.legIndex === 1));
    for (const [points, settings] of [[route(), config('c')], [route(), config('a', 0)],
        [[], config()], [route().slice(0, 1), config()]]) assert.deepEqual(routeTimeMarkers(points, settings), []);
});
test('exact and tolerance-boundary events occur once at waypoint', () => {
    for (const duration of [4, 4 - 1e-10, 4 + 1e-10]) {
        const points = route(); points[1].legDistance = duration;
        const marks = routeTimeMarkers(points, config());
        const boundary = marks.filter(m => m.elapsedMinutes === 4);
        assert.equal(boundary.length, 1);
        assert.equal(boundary[0].x, 100);
        assert.equal(boundary[0].y, 0);
        assert.equal(boundary[0].fractionAlongLeg, 1);
    }
});
test('different outbound VS changes spacing; wind recalculation moves markers', () => {
    const points = route(); points[1].groundSpeedKt = 120;
    const marks = routeTimeMarkers(points, config('b', 1));
    near(marks[1].y - marks[0].y, 40);
    near(routeTimeMarkers(points, config('a', 1))[1].x - routeTimeMarkers(points, config('a', 1))[0].x, 20);
    applyWindNavigation(points, { tasKt: 60, windDirectionTrueDeg: 90, windSpeedKt: 0, magneticDeclinationDeg: 0 });
    const calm = routeTimeMarkers(points, config())[0].x;
    applyWindNavigation(points, { tasKt: 60, windDirectionTrueDeg: 90, windSpeedKt: 20, magneticDeclinationDeg: 0 });
    assert.ok(routeTimeMarkers(points, config())[0].x < calm);
});
test('unachievable timed leg stops generation; impossible earlier leg does not poison delayed start', () => {
    const points = route(); points[1].groundSpeedKt = null;
    assert.deepEqual(routeTimeMarkers(points, config()).map(m => m.elapsedMinutes), [2, 4]);
    points[0].groundSpeedKt = null; points[1].groundSpeedKt = 60;
    points[2].legTimeHours = null;
    assert.equal(routeTimeMarkers(points, config('b')).length, 2);
});
test('deleted start falls back to first remaining waypoint and follows authoritative reorder', () => {
    const points = route().filter(wp => wp.id !== 'b');
    assert.equal(timerConfiguration(points, config('b')).timerStartWaypointId, 'a');
    points.reverse();
    assert.equal(timerConfiguration(points, config('b')).timerStartWaypointId, 'c');
    assert.equal(timerConfiguration([], config()).timerStartWaypointId, null);
});
test('canonical positions scale with overlay zoom, ticks remain perpendicular and screen-sized', () => {
    const points = route(); const marker = routeTimeMarkers(points, config())[0];
    for (const zoom of [0.5, 1, 2, 5]) {
        const tick = timerTickGeometry(marker, points, zoom);
        near((tick.x1 + tick.x2) / 2, marker.x * zoom);
        near((tick.y1 + tick.y2) / 2, marker.y * zoom);
        near(Math.hypot(tick.x2 - tick.x1, tick.y2 - tick.y1), 10);
        near(tick.x2 - tick.x1, 0);
    }
    points[1].x = 0;
    assert.equal(timerTickGeometry(marker, points, 1), null);
});
test('timer and persistent IDs round-trip; legacy stays Off; invalid fields rejected', () => {
    const document = { format: 'mynavai-route', version: 1, name: 'Timer', map: 'marseille-2026.pdf',
        page: 3, speedKt: 60, ...config('b'), waypoints: route() };
    const loaded = validateRoute(JSON.parse(JSON.stringify(validateRoute(document))));
    assert.deepEqual(timerConfiguration(loaded.waypoints, loaded), config('b'));
    assert.equal(loaded.waypoints[0].groundSpeedKt, undefined);
    delete document.timerIntervalMinutes; delete document.timerStartWaypointId;
    document.waypoints.forEach(wp => delete wp.id);
    assert.equal(timerConfiguration(validateRoute(document).waypoints, document).timerIntervalMinutes, 0);
    assert.throws(() => validateRoute({ ...document, timerIntervalMinutes: 3 }));
    assert.throws(() => validateRoute({ ...document, timerStartWaypointId: 'missing' }));
});
