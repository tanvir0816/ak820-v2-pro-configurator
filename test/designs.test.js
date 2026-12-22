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
  assert.deepStrictEqual(flag[keyByLabel('Home').id], green);
  assert.deepStrictEqual(flag[keyByLabel('G').id], red);
  assert.deepStrictEqual(flag[keyByLabel('H').id], red);
  // No red in the top (F-key) or bottom rows.
  assert.ok(redKeys.every((k) => k.row >= 1 && k.row <= 4));
});

test('v1.3 presets: heart/gradient/checkerboard/wasd/rainbow shapes', () => {
  const heart = D.buildPreset('heart', L.KEYS, board);
  const lit = Object.values(heart).filter((v) => v[0] === 0xff).length;
  assert.ok(lit >= 25 && lit <= 55, 'heart lit ' + lit);
  assert.deepStrictEqual(heart[keyByLabel('Esc').id], [0x14, 0x16, 0x1f]);

  const grad = D.buildPreset('gradient', L.KEYS, board);
  assert.notDeepStrictEqual(grad[keyByLabel('Esc').id], grad[keyByLabel('Home').id]);

  const checker = D.buildPreset('checkerboard', L.KEYS, board);
  assert.notDeepStrictEqual(checker[keyByLabel('Q').id], checker[keyByLabel('W').id]);
  assert.deepStrictEqual(checker[keyByLabel('Q').id], checker[keyByLabel('E').id]);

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

test('v1.3 byte diff: offsets, blocks, formatting, calibration text', () => {
  assert.deepStrictEqual(D.diffBytes([1, 2, 3], [1, 9, 3]),
    [{ offset: 1, before: 2, after: 9 }]);
  assert.deepStrictEqual(D.diffBytes([1, 2], [1, 2]), []);
  assert.deepStrictEqual(D.diffBytes(new Uint8Array([0]), new Uint8Array([0, 5])),
    [{ offset: 1, before: null, after: 5 }]);

  const before = { 'system-options': new Uint8Array([0, 0, 0, 5, 2, 6]),
    'lighting-effect': new Uint8Array([11, 255, 255, 255]) };
  const after = { 'system-options': new Uint8Array([0, 0, 0, 5, 3, 6]),
    'lighting-effect': new Uint8Array([11, 255, 255, 255]) };
  const diffs = D.diffNamedBlocks(before, after);
  assert.deepStrictEqual(diffs,
    [{ block: 'system-options', offset: 4, before: 2, after: 3 }]);
  assert.strictEqual(D.formatDiffs(diffs), 'system-options[4] 02 -> 03 (2 -> 3)');
  assert.strictEqual(D.formatDiffs([]), 'no bytes changed');

  const text = D.formatCalibration([{
    at: '2026-12-23T00:00:00.000Z', link: 'USB-C wired',
    baseline: { 'system-options': '00 00', 'lighting-effect': '0B FF' },
    after: { 'system-options': '00 01', 'lighting-effect': '0B FF' },
    diffs,
  }]);
  assert.match(text, /Step 1/);
  assert.match(text, /system-options\[4\] 02 -> 03/);
  assert.match(text, /Fn\+Enter/);
  assert.match(D.formatCalibration([]), /no captures yet/);
});

test('v1.4 light-bar calibration analysis finds the mode byte', () => {
  const cap = (before, after) => ({ diffs: D.diffNamedBlocks(
    { 'system-options': before, 'lighting-effect': [11, 0] },
    { 'system-options': after, 'lighting-effect': [11, 0] }) });
  const seq = [cap([0, 0, 3], [0, 0, 4]), cap([0, 0, 4], [0, 0, 5]), cap([0, 0, 5], [0, 0, 0])];
  const a = D.analyzeCalibration(seq);
  assert.strictEqual(a.candidates.length, 1);
  assert.strictEqual(a.candidates[0].block, 'system-options');
  assert.strictEqual(a.candidates[0].offset, 2);
  assert.deepStrictEqual(a.candidates[0].values, [3, 4, 5, 0]);
  assert.match(a.verdict, /Found it/);
  const none = D.analyzeCalibration([cap([1, 2], [1, 2])]);
  assert.strictEqual(none.candidates.length, 0);
  assert.match(none.verdict, /not exposed/);
  assert.match(D.analyzeCalibration([]).verdict, /No captures/);
});

test('v1.4.1 light-bar round 2: all-blocks diff, missing blocks, compact copy', () => {
  const meta = [
    { name: 'device-info', cmd: 0x10, size: 48 },
    { name: 'system-options', cmd: 0x11, size: 56 },
    { name: 'lighting-effect', cmd: 0x13, size: 16 },
    { name: 'base-keymap', cmd: 0x12, size: 512 },
    { name: 'fn-keymap', cmd: 0x16, size: 512 },
    { name: 'factory-fn-keymap', cmd: 0x1c, size: 512 },
    { name: 'per-key-colors', cmd: 0x14, size: 512 },
    { name: 'live-colors', cmd: 0x33, size: 512 },
    { name: 'macros', cmd: 0x15, size: 400 },
  ];
  const hexOf = (bytes) => Array.from(bytes)
    .map((v) => v.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  const snap = (overrides = {}) => {
    const blocks = {};
    for (const b of meta) blocks[b.name] = new Uint8Array(b.size);
    Object.assign(blocks, overrides);
    return blocks;
  };
  // A byte in a previously-uncaptured block moves every step; one block
  // is missing on the after side and must not diff as "all changed".
  const steps = [];
  let prev = snap();
  for (const v of [1, 2, 3]) {
    const next = snap();
    next['live-colors'][7] = v;
    const afterBlocks = { ...next }; delete afterBlocks.macros;
    steps.push({
      at: '2026-12-23T00:00:00.000Z', link: 'USB-C wired', blockMeta: meta,
      baseline: Object.fromEntries(meta.map((b) => [b.name, hexOf(prev[b.name])])),
      after: Object.fromEntries(meta.map((b) =>
        [b.name, afterBlocks[b.name] ? hexOf(afterBlocks[b.name]) : null])),
      missing: { baseline: [], after: ['macros'] },
      diffs: D.diffNamedBlocks(prev, afterBlocks),
    });
    prev = next;
  }
  assert.deepStrictEqual(steps[0].diffs,
    [{ block: 'live-colors', offset: 7, before: 0, after: 1 }]);
  const a = D.analyzeCalibration(steps);
  assert.strictEqual(a.candidates.length, 1);
  assert.strictEqual(a.candidates[0].block, 'live-colors');
  assert.deepStrictEqual(a.candidates[0].values, [0, 1, 2, 3]);
  assert.match(a.verdict, /Found it: live-colors byte 7/);
  assert.match(a.verdict, /macros failed to read/);
  assert.strictEqual(a.blocksExamined.length, 9);

  const text = D.formatCalibration(steps);
  assert.match(text, /device-info = AA read 0x10 \(48B\)/);
  assert.match(text, /macros = AA read 0x15 \(400B\)/);
  assert.match(text, /live-colors\[7\] 00 -> 01/);
  assert.match(text, /live-colors: changed \(512B, hash [0-9A-F]{8} -> [0-9A-F]{8}/);
  assert.match(text, /macros: MISSING \(after read failed/);
  assert.match(text, /Unchanged: device-info \(48B, #[0-9A-F]{8}\)/);
  // Compact: unchanged 512B blocks are hash lines, not hex dumps.
  assert.ok(!text.includes('base-keymap before:'), 'no unchanged hex dump');
  assert.ok(text.length < 4000, 'copy text stays readable: ' + text.length);

  // Nothing moves anywhere: verdict now covers all documented reads.
  const still = snap();
  const none = D.analyzeCalibration([{
    blockMeta: meta,
    baseline: Object.fromEntries(meta.map((b) => [b.name, hexOf(still[b.name])])),
    after: Object.fromEntries(meta.map((b) => [b.name, hexOf(still[b.name])])),
    missing: { baseline: [], after: [] },
    diffs: D.diffNamedBlocks(still, snap()),
  }]);
  assert.strictEqual(none.candidates.length, 0);
  assert.match(none.verdict, /any documented read block/);
  assert.match(none.verdict, /passive input-report listen/);
  assert.match(none.verdict, /visibly changed/);

  // Hash is stable across bytes vs hex-string input.
  assert.strictEqual(D.blockHash(new Uint8Array([0, 1, 255])), D.blockHash('00 01 FF'));
  assert.notStrictEqual(D.blockHash([0, 1]), D.blockHash([0, 2]));
});

test('v1.4.2 light-bar round 3: passive listen format + verdicts', () => {
  const quiet = [
    { at: '2026-12-23T00:00:00Z', link: 'USB-C wired', windowMs: 6000, reports: [] },
    { at: '2026-12-23T00:01:00Z', link: 'USB-C wired', windowMs: 6000, reports: [] },
  ];
  const a = D.analyzeListen(quiet);
  assert.strictEqual(a.totalReports, 0);
  assert.match(a.verdict, /firmware-internal/);
  const text = D.formatListenCaptures(quiet);
  assert.match(text, /passive listen \(read-only, round 3\)/);
  assert.match(text, /Step 2/);
  assert.match(text, /Reports: none/);

  const noisy = [{
    at: '2026-12-23T00:02:00Z', link: 'USB-C wired', windowMs: 6000,
    reports: [
      { offsetMs: 120, reportId: 0, hex: '55 20 01' },
      { offsetMs: 340, reportId: 0, hex: '55 20 02' },
    ],
  }];
  const b = D.analyzeListen(noisy);
  assert.strictEqual(b.totalReports, 2);
  assert.strictEqual(b.distinct.length, 2);
  assert.match(D.formatListenCaptures(noisy), /\+120ms reportId=0 55 20 01/);
  assert.strictEqual(D.analyzeListen([]).steps, 0);
});
