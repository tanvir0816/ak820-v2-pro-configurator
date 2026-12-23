'use strict';
/* v2.8.1: Musical Rhythm silence — no audio means lights off. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const D = require('../src/designs');
const L = require('../renderer/layout');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const board = { width: L.boardWidth, height: L.boardHeight };
const frame = (levels, id, opts) =>
  D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, id, 2.5, opts);
const allBlack = (f) => Object.values(f).every((rgb) => rgb.every((v) => v === 0));
const anyLit = (f) => Object.values(f).some((rgb) => rgb.some((v) => v > 0));

test('v2.8.1 silent bands -> all-black frame for every effect', () => {
  for (const e of D.MUSIC_EFFECTS) {
    assert.ok(allBlack(frame(Array(16).fill(0), e.id, { screenColor: [255, 0, 0] })),
      e.id + ' off in silence');
    assert.ok(allBlack(frame(Array(16).fill(0), e.id, {})), e.id + ' off, no opts');
  }
  // spectrum helper too
  const dark = D.spectrumColors(L.KEYS, (k) => L.slotFor(k), Array(16).fill(0), L.boardWidth);
  assert.ok(allBlack(dark), 'spectrum off in silence');
});

test('v2.8.1 low noise below threshold off; sensitivity moves threshold', () => {
  assert.ok(D.musicSilenceThreshold(1) > D.musicSilenceThreshold(5));
  assert.ok(D.musicSilenceThreshold(5) > D.musicSilenceThreshold(10));
  for (const e of D.MUSIC_EFFECTS)
    assert.ok(allBlack(frame(Array(16).fill(0.02), e.id, { sensitivity: 5 })),
      e.id + ' ignores low noise at sensitivity 5');
  // Same quiet level: ignored at low sensitivity, faintly lit at high.
  const quiet = Array(16).fill(0.07);
  assert.ok(allBlack(frame(quiet, 'dance-to-the-beat', { sensitivity: 1 })));
  assert.ok(anyLit(frame(quiet, 'dance-to-the-beat', { sensitivity: 10 })));
  assert.strictEqual(D.musicGateFactor(Array(16).fill(0), 10), 0);
  assert.strictEqual(D.musicGateFactor(Array(16).fill(0.8), 5), 1);
});

test('v2.8.1 audio present lights every effect; demo bypasses gate', () => {
  const levels = Array.from({ length: 16 }, (_, i) => 0.35 + (i % 5) * 0.12);
  for (const e of D.MUSIC_EFFECTS)
    assert.ok(anyLit(frame(levels, e.id, { sensitivity: 5, screenColor: [200, 80, 40] })),
      e.id + ' lit with audio');
  // Demo is simulated, so even a (hypothetical) silent frame animates.
  assert.ok(anyLit(frame(Array(16).fill(0), 'dance-to-the-beat', { demo: true })));
  assert.strictEqual(D.musicGateFactor(Array(16).fill(0), 5, { demo: true }), 1);
});

test('v2.8.1 levels decay to zero in silence, attack instantly on resume', () => {
  let levels = Array(16).fill(0.9);
  const silence = Array(16).fill(0);
  let prev = 0.9;
  for (let i = 0; i < 30; i++) {
    levels = D.decayMusicLevels(levels, silence);
    assert.ok(levels[0] < prev || levels[0] === 0, 'monotonic decay');
    prev = levels[0];
  }
  assert.deepStrictEqual(levels, silence, 'decays to exactly zero, no hold');
  // Fade: mid-decay frame dimmer than full, then black once gated.
  const mid = D.decayMusicLevels(Array(16).fill(0.9), silence);
  const bright = frame(Array(16).fill(0.9), 'row-wave-rhythm', { sensitivity: 5 });
  const faded = frame(mid, 'row-wave-rhythm', { sensitivity: 5 });
  const sum = (f) => Object.values(f).flat().reduce((a, v) => a + v, 0);
  assert.ok(sum(faded) < sum(bright), 'fades as audio stops');
  assert.ok(allBlack(frame(levels, 'row-wave-rhythm', { sensitivity: 5 })));
  // Resume: instant attack, no slow ramp-up.
  assert.deepStrictEqual(D.decayMusicLevels(silence, Array(16).fill(0.7)),
    Array(16).fill(0.7));
});

test('v2.8.1 renderer wires sensitivity, demo flag and decay', () => {
  const app = read('renderer/app.js');
  assert.match(app, /decayMusicLevels\(musicState\.levels, raw\)/);
  assert.match(app, /sensitivity: Number\(\$\('musicGain'\)\.value\)/);
  assert.match(app, /demo: musicState\.source === 'demo'/);
  assert.match(read('renderer/index.html'), /no audio, lights off/i);
});
