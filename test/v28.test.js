'use strict';
/* v2.8.0: Musical Rhythm like the official driver — automatic system
 * audio (loopback, no microphone) + the 12 named effects. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const D = require('../src/designs');
const L = require('../renderer/layout');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const NAMES = ['Dance to the Beat', 'Dual Heart Dance', 'Dust Glow Spiral',
  'Dormant Volcano', 'Light Arrow Piercing', 'Light Cocoon Resonance',
  'Tuning Fork Vibration', 'Firefly Trail', 'Curvature Legacy Track',
  'Row Wave Rhythm', 'Curvature Frequency Steps', 'Screen light linkage'];

test('v2.8 twelve named effects in picker, frames distinct and in range', () => {
  assert.deepStrictEqual(D.MUSIC_EFFECTS.map((e) => e.name), NAMES);
  const html = read('renderer/index.html');
  for (const e of D.MUSIC_EFFECTS) {
    assert.ok(html.includes('value="' + e.id + '">' + e.name), e.name + ' in picker');
  }
  const levels = Array.from({ length: 16 }, (_, i) => ((i * 7) % 11) / 10);
  const board = { width: L.boardWidth, height: L.boardHeight };
  const sigs = new Set();
  for (const e of D.MUSIC_EFFECTS) {
    const frame = D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, e.id, 1.3,
      { screenColor: [200, 80, 40] });
    assert.ok(Object.keys(frame).length > 60, e.id + ' paints the board');
    for (const rgb of Object.values(frame))
      assert.ok(rgb.every((v) => v >= 0 && v <= 255), e.id + ' rgb in range');
    sigs.add(JSON.stringify(Object.entries(frame).sort()));
  }
  assert.strictEqual(sigs.size, 12, 'every effect frame differs');
  // Old saved ids still resolve via aliases; unknown -> Dance.
  const sig = (id) => JSON.stringify(Object.entries(
    D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, id, 0)).sort());
  assert.strictEqual(sig('spectrum'), sig('dance-to-the-beat'));
  assert.strictEqual(sig('nope'), sig('dance-to-the-beat'));
});

test('v2.8 screen linkage uses sampled screen colour, falls back without it', () => {
  const levels = Array(16).fill(0.8);
  const board = { width: L.boardWidth, height: L.boardHeight };
  const warm = D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board,
    'screen-light-linkage', 0, { screenColor: [255, 0, 0] });
  const vals = Object.values(warm);
  assert.ok(vals.every(([r, g, b]) => g === 0 && b === 0 && r > 0),
    'pure red screen -> red keys');
  const fallback = D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board,
    'screen-light-linkage', 0, {});
  assert.ok(Object.values(fallback).some((rgb) => rgb.some((v) => v > 0)),
    'audio-colour fallback still lights keys');
});

test('v2.8 system audio is default source, loopback wiring, plain fallback', () => {
  const html = read('renderer/index.html');
  assert.match(html, /<option value="system" selected>System audio \(automatic\)<\/option>/,
    'system audio default');
  assert.match(html, /<option value="mic">Microphone<\/option>/, 'mic kept as alternative');
  assert.match(html, /<option value="demo">Demo pattern/, 'demo kept');
  assert.match(html, /System audio is automatic/, 'hint says automatic, no mic needed');
  const app = read('renderer/app.js');
  assert.match(app, /getDisplayMedia\(\s*\{ video: true, audio: true \}\)/,
    'renderer requests display media with audio');
  assert.match(app, /loadJSON\('ak820\.musicSource', 'system'\)/, 'default source system');
  assert.match(app, /System audio unavailable:[\s\S]{0,120}try Microphone or Demo/,
    'plain fallback status, no silent mic switch');
  assert.ok(!/system[\s\S]{0,200}getUserMedia/.test(app.split('musicStart')[1].split('musicStop')[0]
    .replace(/source === 'mic'[\s\S]*?getUserMedia/, '')),
    'system path never falls back to microphone silently');
  assert.match(app, /screenColor/, 'screen colour sampling wired');
  const wire = read('src/session-wire.js');
  assert.match(wire, /setDisplayMediaRequestHandler/);
  assert.match(wire, /audio: 'loopback'/, 'loopback audio in main process');
  const main = read('src/main.js');
  assert.match(main, /desktopCapturer\.getSources\(\{ types: \['screen'\] \}\)/);
  assert.match(main, /backgroundThrottling: false/, 'tray keep-playing preserved');
  assert.match(app, /sendLiveColors\(D\.musicColors\(/, 'streams via cmd 0x32 path');
});
