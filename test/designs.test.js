'use strict';
const test = require('node:test');
const assert = require('node:assert');
const D = require('../src/designs');
const L = require('../renderer/layout');

const board = { width: L.boardWidth, height: L.boardHeight };
const keyByLabel = (label, row) =>
  L.KEYS.find((k) => k.label === label && (row === undefined || k.row === row));

test('v1.3 layout geometry: centres inside board, knob not paintable', () => {
  assert.strictEqual(L.boardHeight, 6);
  assert.ok(L.boardWidth > 15 && L.boardWidth < 16);
  for (const k of L.KEYS) {
    assert.ok(k.cx > 0 && k.cx <= L.boardWidth, k.id);
    assert.ok(k.cy > 0 && k.cy <= L.boardHeight, k.id);
  }
  const design = D.buildPreset('checkerboard', L.KEYS, board);
  assert.strictEqual(Object.keys(design).length, L.KEYS.filter((k) => k.kind === 'key').length);
  assert.ok(!design[keyByLabel('Knob').id]);
});

test('v1.3 Bangladesh flag: green field, red disc left of centre', () => {
  const flag = D.buildPreset('bangladesh-flag', L.KEYS, board);
  const green = [0x00, 0x6a, 0x4e], red = [0xf4, 0x2a, 0x41];
  for (const rgb of Object.values(flag))
    assert.ok(JSON.stringify(rgb) === JSON.stringify(green) ||
      JSON.stringify(rgb) === JSON.stringify(red));
  const redKeys = L.KEYS.filter((k) => flag[k.id] && flag[k.id][0] === 0xf4);
  assert.ok(redKeys.length >= 8 && redKeys.length <= 20, 'disc size ' + redKeys.length);
  // Disc centre is left of board centre, like the real flag.
  const meanCx = redKeys.reduce((a, k) => a + k.cx, 0) / redKeys.length;
  assert.ok(meanCx < L.boardWidth / 2, 'disc mean cx ' + meanCx);
  // Corners/edges stay green; middle rows near centre are red.
  assert.deepStrictEqual(flag[keyByLabel('Esc').id], green);
  assert.deepStrictEqual(flag[keyByLabel('PgUp').id], green);
  assert.deepStrictEqual(flag[keyByLabel('G').id], red);
  assert.deepStrictEqual(flag[keyByLabel('H').id], red);
  // No red in the top (F-key) or bottom rows.
  assert.ok(redKeys.every((k) => k.row >= 1 && k.row <= 4));
});

test('v1.3 presets: heart/gradient/checkerboard/wasd/rainbow shapes', () => {
  const heart = D.buildPreset('heart', L.KEYS, board);
  const lit = Object.values(heart).filter((v) => v[0] === 0xff).length;
  assert.ok(lit >= 25 && lit <= 55, 'heart lit ' + lit);
  assert.deepStrictEqual(heart[keyByLabel('Esc').id], [0, 0, 0], 'heart background fully off');
  // Every non-heart key is pure black (off), never dimly lit.
  for (const rgb of Object.values(heart))
    assert.ok(rgb[0] === 0xff || (rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0));

  const grad = D.buildPreset('gradient', L.KEYS, board);
  assert.notDeepStrictEqual(grad[keyByLabel('Esc').id], grad[keyByLabel('PgUp').id]);

  const checker = D.buildPreset('checkerboard', L.KEYS, board);
  assert.notDeepStrictEqual(checker[keyByLabel('Q').id], checker[keyByLabel('W').id]);
  assert.deepStrictEqual(checker[keyByLabel('Q').id], checker[keyByLabel('E').id]);
  assert.ok(Object.values(checker).some((v) => v[0] === 0 && v[1] === 0 && v[2] === 0),
    'checkerboard off squares are pure black');

  const wasd = D.buildPreset('wasd-arrows', L.KEYS, board);
  for (const label of ['W', 'A', 'S', 'D'])
    assert.deepStrictEqual(wasd[keyByLabel(label).id], [0xff, 0x6b, 0x35]);
  assert.deepStrictEqual(wasd[keyByLabel('↑').id], [0x00, 0xc8, 0xff]);
  assert.notDeepStrictEqual(wasd[keyByLabel('W').id], wasd[keyByLabel('Q').id]);

  const rows = D.buildPreset('rainbow-rows', L.KEYS, board);
  assert.deepStrictEqual(rows[keyByLabel('Q').id], rows[keyByLabel('P').id]); // same row
  assert.notDeepStrictEqual(rows[keyByLabel('Q').id], rows[keyByLabel('A').id]);

  assert.throws(() => D.buildPreset('nope', L.KEYS, board), /Unknown preset/);
});

test('v1.3 design save/load serialisation round-trip + validation', () => {
  const flag = D.buildPreset('bangladesh-flag', L.KEYS, board);
  const saved = D.serializeDesign('  My flag  ', flag);
  assert.strictEqual(saved.name, 'My flag');
  assert.strictEqual(saved.app, 'ak820-design');
  // Stored as hex strings, keyed by layout key id.
  assert.strictEqual(saved.colors[keyByLabel('G').id], '#f42a41');
  const loaded = D.parseDesign(JSON.parse(JSON.stringify(saved)));
  assert.strictEqual(loaded.name, 'My flag');
  assert.deepStrictEqual(loaded.colors, flag);
  // Junk colours are dropped, junk objects refused.
  const messy = D.parseDesign({ app: 'ak820-design', designVersion: 1, name: 'x',
    colors: { r0c0: '#00ff00', r0c1: 'not-a-colour', r0c2: 42 } });
  assert.deepStrictEqual(messy.colors, { r0c0: [0, 255, 0] });
  assert.throws(() => D.parseDesign({ app: 'other' }), /Not an AK820 design/);
  assert.strictEqual(D.serializeDesign('', {}).name, 'Untitled design');
});

test('v1.3 colour helpers', () => {
  assert.deepStrictEqual(D.hexToRgb('#006A4E'), [0, 0x6a, 0x4e]);
  assert.deepStrictEqual(D.hexToRgb('f42a41'), [0xf4, 0x2a, 0x41]);
  assert.strictEqual(D.hexToRgb('#fff'), null);
  assert.strictEqual(D.rgbToHex([0, 106, 78]), '#006a4e');
  assert.deepStrictEqual(D.hslToRgb(0, 1, 0.5), [255, 0, 0]);
});

test('v1.3 byte diff: offsets only', () => {
  assert.deepStrictEqual(D.diffBytes([1, 2, 3], [1, 9, 3]),
    [{ offset: 1, before: 2, after: 9 }]);
  assert.deepStrictEqual(D.diffBytes([1, 2], [1, 2]), []);
  assert.deepStrictEqual(D.diffBytes(new Uint8Array([0]), new Uint8Array([0, 5])),
    [{ offset: 1, before: null, after: 5 }]);
});

test('v2.4 preset off-backgrounds are pure black, coloured backgrounds stay', () => {
  for (const id of ['heart', 'checkerboard', 'wasd-arrows', 'game-fps', 'game-lol', 'game-office']) {
    const d = D.buildPreset(id, L.KEYS, board);
    assert.ok(Object.values(d).some((v) => v[0] === 0 && v[1] === 0 && v[2] === 0), id + ' has off keys');
    for (const rgb of Object.values(d))
      assert.ok(!(rgb[0] > 0 && rgb[0] < 0x20 && rgb[1] < 0x20 && rgb[2] < 0x30 && rgb.some((v) => v > 0)),
        id + ' has no dim background colour ' + rgb);
  }
  // Intentional coloured backgrounds are untouched.
  const flag = D.buildPreset('bangladesh-flag', L.KEYS, board);
  assert.ok(!Object.values(flag).some((v) => v[0] === 0 && v[1] === 0 && v[2] === 0));
});
