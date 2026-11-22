const test = require('node:test');
const assert = require('node:assert/strict');
const { formatGpsCoordinates, copyGpsCoordinates } = require('../js/map-interaction.mjs');

test('GPS formatting is latitude first, decimal degrees, six-place precision, and preserves negative values', () => {
    assert.equal(formatGpsCoordinates({ latitude: 43.61077, longitude: 3.87672 }), '43.610770, 3.876720');
    assert.equal(formatGpsCoordinates({ latitude: -43.6107719, longitude: -3.8767299 }), '-43.610772, -3.876730');
});

test('GPS formatter rejects invalid and nonfinite coordinates', () => {
    for (const point of [null, { latitude: NaN, longitude: 0 }, { latitude: 0, longitude: Infinity },
        { latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }])
        assert.throws(() => formatGpsCoordinates(point), /GPS invalides/);
});

test('clipboard API receives only the formatted coordinate string', async () => {
    const writes = [];
    const result = await copyGpsCoordinates({ latitude: 43.61077, longitude: 3.87672 }, {
        navigatorObject: { clipboard: { writeText: async value => writes.push(value) } },
        documentObject: {}
    });
    assert.equal(result, '43.610770, 3.876720');
    assert.deepEqual(writes, ['43.610770, 3.876720']);
});

test('rejected clipboard API falls back to a selected temporary field', async () => {
    let copied = null, removed = false;
    const field = { style: {}, setAttribute() {}, focus() {}, select() {}, remove() { removed = true; } };
    const documentObject = { body: { appendChild(value) { assert.equal(value, field); } },
        createElement: tag => { assert.equal(tag, 'textarea'); return field; },
        execCommand: command => { assert.equal(command, 'copy'); copied = field.value; return true; } };
    await copyGpsCoordinates({ latitude: -1.25, longitude: 2.5 }, {
        navigatorObject: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, documentObject
    });
    assert.equal(copied, '-1.250000, 2.500000'); assert.equal(removed, true);
});

test('clipboard failure is reported when secure API and fallback both fail', async () => {
    await assert.rejects(copyGpsCoordinates({ latitude: 1, longitude: 2 }, {
        navigatorObject: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
        documentObject: { body: { appendChild() {} }, createElement: () => ({ style: {}, setAttribute() {},
            focus() {}, select() {}, remove() {} }), execCommand: () => false }
    }), /Copie refus/);
});
