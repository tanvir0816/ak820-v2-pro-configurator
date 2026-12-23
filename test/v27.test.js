'use strict';
/* v2.7.0 batch: remap banner hidden in normal mode, Musical Rhythm
 * effects + tray policy, Screen cancel-selection, font + watermark. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const D = require('../src/designs');
const L = require('../renderer/layout');
const { shouldHideOnClose, trayMenuItems } = require('../src/tray-policy');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('v2.7 remap-ready line gone in normal mode, kept in dev mode', () => {
  const app = read('renderer/app.js');
  assert.ok(!app.includes('Remap ready for this keyboard'), 'normal-mode banner removed');
  assert.match(app, /slotGateOpen\(\)\s*\n\s*\? ''/, 'open gate renders empty in normal mode');
  assert.match(app, /classList\.toggle\('hidden', !slotGateText\)/);
  assert.match(app, /Slot map hardware-verified/, 'dev mode keeps detailed status');
  assert.match(app, /locked for this keyboard/, 'locked explanation remains');
});

test('v2.7 musical effects selectable and frames differ per effect', () => {
  assert.strictEqual(D.MUSIC_EFFECTS.length, 12, 'twelve official-style effects (v2.8)');
  const html = read('renderer/index.html');
  for (const e of D.MUSIC_EFFECTS)
    assert.ok(html.includes('value="' + e.id + '"'), e.id + ' in effect picker');
  assert.match(html, /id="musicTray" checked/, 'tray toggle default on');
  const levels = Array.from({ length: 16 }, (_, i) => (i % 5) / 4);
  const board = { width: L.boardWidth, height: L.boardHeight };
  const frames = {};
  for (const e of D.MUSIC_EFFECTS) {
    frames[e.id] = D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, e.id, 1.3);
    assert.ok(Object.keys(frames[e.id]).length > 60, e.id + ' paints the board');
    for (const rgb of Object.values(frames[e.id]))
      assert.ok(rgb.every((v) => v >= 0 && v <= 255), e.id + ' rgb in range');
  }
  const sig = (f) => JSON.stringify(Object.entries(f).sort());
  const sigs = new Set(Object.values(frames).map(sig));
  assert.strictEqual(sigs.size, 12, 'every effect produces a different frame');
  // Animation clock moves wave/ripple; unknown effect falls back.
  assert.notStrictEqual(
    sig(D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, 'light-cocoon-resonance', 0)),
    sig(D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, 'light-cocoon-resonance', 2)));
  assert.strictEqual(
    sig(D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, 'nope', 0)),
    sig(D.musicColors(L.KEYS, (k) => L.slotFor(k), levels, board, 'dance-to-the-beat', 0)),
    'unknown effect falls back to Dance to the Beat');
  const app = read('renderer/app.js');
  assert.match(app, /D\.musicColors\(/, 'renderer streams chosen effect');
  assert.match(app, /ak820\.musicEffect/, 'effect choice persisted');
});

test('v2.7 tray: close hides only while music plays and toggle on', () => {
  assert.strictEqual(shouldHideOnClose({ musicActive: true, keepInTray: true }), true);
  assert.strictEqual(shouldHideOnClose({ musicActive: true }), true, 'default on');
  assert.strictEqual(shouldHideOnClose({ musicActive: true, keepInTray: false }), false);
  assert.strictEqual(shouldHideOnClose({ musicActive: false, keepInTray: true }), false);
  assert.strictEqual(shouldHideOnClose({ musicActive: true, keepInTray: true, quitting: true }), false);
  const menu = trayMenuItems({ musicActive: true });
  assert.ok(menu.some((i) => i.action === 'open'));
  assert.ok(menu.some((i) => i.action === 'quit'));
  const main = read('src/main.js');
  assert.match(main, /new Tray\(/);
  assert.match(main, /backgroundThrottling: false/, 'hidden window keeps streaming');
  assert.match(main, /shouldHideOnClose/);
  assert.match(read('src/preload.js'), /setBackgroundState/);
  assert.match(read('renderer/index.html'), /Quit from the tray to stop/,
    'honest limit documented in UI');
});

test('v2.7 screen cancel selection clears decoded file and preview', () => {
  const html = read('renderer/index.html');
  assert.match(html, /id="clearScreenFile" disabled>Cancel selection</);
  const app = read('renderer/app.js');
  assert.match(app, /function clearScreenSelection\(\)/);
  assert.match(app, /screenDecoded = null;/);
  assert.match(app, /\$\('screenFile'\)\.value = '';/);
  assert.match(app, /No file chosen yet\./);
  assert.match(app, /\$\('clearScreenFile'\)\.addEventListener\('click', clearScreenSelection\)/);
  assert.match(app, /\$\('clearScreenFile'\)\.disabled = !screenDecoded;/);
  assert.match(app, /uploadScreen'\)\.disabled = .*screenDecoded/, 'upload needs a selection');
});

test('v2.7 font stack and keyboard watermark, both themes', () => {
  const css = read('renderer/style.css');
  assert.match(css, /font-family:Inter,"Segoe UI Variable Text"/);
  assert.match(css, /letter-spacing:-.018em/, 'heading tracking');
  assert.ok(!/fonts\.googleapis|@import url\(http/.test(css), 'no web-font download (offline)');
  assert.match(css, /body::before\{[^}]*keyboard-watermark\.svg/);
  assert.match(css, /body::before\{[^}]*opacity:\.055/);
  assert.match(css, /body\.light-theme::before\{opacity:\.05\}/);
  assert.match(css, /pointer-events:none/);
  const svg = read('renderer/keyboard-watermark.svg');
  assert.match(svg, /<svg/);
  assert.ok((svg.match(/<rect/g) || []).length > 60, 'keyboard outline with many keys');
  assert.ok(svg.length < 20000, 'watermark asset stays small');
});
