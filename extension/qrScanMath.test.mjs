import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    isSelection,
    linkTarget,
    MAX_CAPTURE_PIXELS,
    MAX_RESULTS,
    MIN_SELECTION,
    previewText,
    scanSummary,
    selectionRect,
    shadeRects,
    textureArea,
} from './qrScanMath.js';

const screen = { width: 1920, height: 1080 };

test('a drag in any direction gives the same rectangle', () => {
    const forward = selectionRect({ x: 100.4, y: 200.6 }, { x: 300.2, y: 400.1 }, screen);
    const backward = selectionRect({ x: 300.2, y: 400.1 }, { x: 100.4, y: 200.6 }, screen);
    assert.deepEqual(forward, { x: 100, y: 200, width: 201, height: 201 });
    assert.deepEqual(backward, forward);
});

test('a drag past the screen edge stops at the edge', () => {
    assert.deepEqual(selectionRect({ x: -50, y: -10 }, { x: 5000, y: 4000 }, screen), {
        x: 0,
        y: 0,
        ...screen,
    });
});

test('a click or a sliver is not a selection', () => {
    assert.equal(isSelection(selectionRect({ x: 10, y: 10 }, { x: 10, y: 10 }, screen)), false);
    assert.equal(isSelection({ x: 0, y: 0, width: MIN_SELECTION - 1, height: 400 }), false);
    assert.equal(isSelection({ x: 0, y: 0, width: MIN_SELECTION, height: MIN_SELECTION }), true);
    assert.equal(isSelection(null), false);
});

test('the shade covers everything but the selection', () => {
    assert.deepEqual(shadeRects(null, screen), [{ x: 0, y: 0, ...screen }]);
    const rect = { x: 100, y: 50, width: 200, height: 100 };
    const shades = shadeRects(rect, screen);
    const shaded = shades.reduce((sum, shade) => sum + shade.width * shade.height, 0);
    assert.equal(shaded + rect.width * rect.height, screen.width * screen.height);
    assert.ok(shades.every(shade => shade.width >= 0 && shade.height >= 0));
});

test('only web links can be opened', () => {
    assert.equal(linkTarget(' https://example.com/pay?id=1 '), 'https://example.com/pay?id=1');
    assert.equal(linkTarget('http://192.168.1.4:8080'), 'http://192.168.1.4:8080');
    assert.equal(linkTarget('WIFI:T:WPA;S:Home;P:secret;;'), null);
    assert.equal(linkTarget('javascript:alert(1)'), null);
    assert.equal(linkTarget('file:///etc/passwd'), null);
    assert.equal(linkTarget('https://example.com with words'), null);
    assert.equal(linkTarget('https://user@evil.example'), null);
    assert.equal(linkTarget(undefined), null);
});

test('the summary keeps the first few codes and says how many there were', () => {
    assert.deepEqual(scanSummary([]).codes, []);
    assert.match(scanSummary(null).status, /No QR code/);
    assert.equal(scanSummary(['one']).status, 'Scanned 1 QR code.');
    const many = scanSummary(['a', 'b', 'c', 'd', 'e']);
    assert.equal(many.codes.length, MAX_RESULTS);
    assert.equal(many.status, `Scanned 5 QR codes, showing the first ${MAX_RESULTS}.`);
});

test('previews flatten whitespace and stay short', () => {
    assert.equal(previewText('a\n\n b'), 'a b');
    assert.equal(previewText(''), '(empty)');
    const long = previewText('x'.repeat(500), 20);
    assert.equal(long.length, 20);
    assert.ok(long.endsWith('…'));
});

test('the texture area follows the display scale and stays inside the capture', () => {
    const rect = { x: 10.5, y: 20, width: 100, height: 50 };
    assert.deepEqual(textureArea(rect, 2, { width: 3840, height: 2160 }), { x: 21, y: 40, width: 200, height: 100 });
    assert.deepEqual(textureArea(rect, 1.25, { width: 2400, height: 1350 }), { x: 13, y: 25, width: 126, height: 63 });
    assert.deepEqual(textureArea({ x: 1900, y: 1000, width: 100, height: 100 }, 1, screen), {
        x: 1900,
        y: 1000,
        width: 20,
        height: 80,
    });
    assert.deepEqual(textureArea(rect, Number.NaN, screen), { x: 10, y: 20, width: 101, height: 50 });
});

test('a whole 4K screen fits the capture limit', () => {
    assert.ok(3840 * 2160 <= MAX_CAPTURE_PIXELS);
});
