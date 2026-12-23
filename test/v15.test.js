'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/protocol.js');
const D = require('../src/designs.js');
const L = require('../renderer/layout.js');

test('v2.0 light-bar writes removed: 0x2B/0x2D not allowlisted, blocks not read', () => {
  // Hardware-verified 2026-12-24: firmware rejects host light-bar control.
  assert.strictEqual(p.READ_BLOCKS.length, 10);
  for (const cmd of [0x1b, 0x1d])
    assert.throws(() => p.buildReadRequest(cmd, 0, 24, true), /not a documented read/);
  assert.doesNotThrow(() => p.buildReadRequest(0x1f, 0, 24, true));
  for (const cmd of [0x2b, 0x2d]) {
    assert.throws(() => p.planTransportBlockWrite(cmd, new Uint8Array(24), 'wired'));
    assert.throws(() => p.buildWriteRequest(cmd, 0, new Uint8Array(24), true), /allowlist/);
  }
  assert.strictEqual(p.buildLightBoxBytes, undefined);
  assert.strictEqual(p.LIGHT_BOX_BLOCKS, undefined);
});

test('v1.5 macro codec round-trip, caps, text mapping', () => {
  const events = p.textToMacroEvents('Hi!', 30);
  const img = p.buildMacroImage([{ slot: 3, events }]);
  assert.strictEqual(img.length, 400 + 4 + events.length * 4);
  const parsed = p.parseMacroImage(img);
  assert.strictEqual(parsed.macros.length, 1);
  assert.strictEqual(parsed.macros[0].slot, 3);
  assert.deepStrictEqual(parsed.macros[0].events, events);
  assert.match(p.describeMacroEvents(events), /H/);
  assert.throws(() => p.textToMacroEvents('é'), /not mappable/);
  assert.throws(() => p.buildMacroImage([{ slot: 0, events: p.textToMacroEvents('x'.repeat(200)) }]), /exceeds cap/);
  assert.throws(() => p.buildMacroImage([{ slot: 0, events }, { slot: 0, events }]), /duplicate/);
  // macro binding assignment exists, page 6
  const bind = p.ASSIGNMENTS.find((a) => a.name === 'Macro 3 (play once)');
  assert.deepStrictEqual(bind.entry, [0x06, 3, 0, 0]);
});

test('v1.5 macro write plan is page-aligned past 1KB', () => {
  const addrs = p.planChunkAddrs(4608, 56).map((c) => c.addr);
  for (const page of [1024, 2048, 3072, 4096]) assert.ok(addrs.includes(page), 'chunk at ' + page);
  const dongle = p.planChunkAddrs(1200, 24).map((c) => c.addr);
  assert.ok(dongle.includes(1024));
  assert.throws(() => p.planBlockWrite(0x25, new Uint8Array(300)), /400\.\.4608/);
  assert.doesNotThrow(() => p.planBlockWrite(0x25, new Uint8Array(912)));
});

test('v1.5 system options decode, whitelist, sleep/HE preserved', () => {
  const cur = new Uint8Array(56);
  cur.set([0, 0, 0, 5, 2, 6, 0, 1, 11, 22], 0); cur[14] = 33;
  const o = p.parseSystemOptions(cur);
  assert.strictEqual(o.reportRateHz, 8000);
  assert.strictEqual(o.sleepTimeRaw, 5);
  const next = p.buildSystemOptionsBytes(cur, { reportRate: 3, gameModeLocks: 5, keyDelay: 4 });
  assert.strictEqual(next[5], 3); assert.strictEqual(next[1], 5); assert.strictEqual(next[4], 4);
  assert.strictEqual(next[3], 5, 'sleep untouched');
  assert.strictEqual(next[7], 1, 'clock-format byte preserved (firmware ignores it, verified 2026-12-24)');
  assert.strictEqual(o.clockFmtRaw, 1);
  assert.strictEqual(o.tftDisplayTime, undefined, 'no editable clock-format field');
  assert.throws(() => p.buildSystemOptionsBytes(cur, { tftDisplayTime: 0 }), /not editable/);
  assert.deepStrictEqual([next[8], next[9], next[14]], [11, 22, 33], 'HE bytes preserved');
  assert.throws(() => p.buildSystemOptionsBytes(cur, { sleepTime: 10 }), /not editable/);
  assert.throws(() => p.buildSystemOptionsBytes(cur, { reportRate: 2 }), /range/);
  assert.match(p.describeSystemOptions(cur), /8000Hz/);
  assert.match(p.describeSystemOptions(cur), /clockFmtRaw=1/);
  assert.doesNotMatch(p.describeSystemOptions(cur), /clock=(12h|24h)/);
});

test('v1.5 second colour, direction labels, profile switch guard', () => {
  const cur = Uint8Array.from([11, 255, 255, 255, 0, 1, 2, 3, 1, 6, 3, 0, 0, 0, 0, 0]);
  const next = p.buildEffectBytes(cur, { color2: [9, 8, 7] });
  assert.deepStrictEqual(Array.from(next.slice(5, 8)), [9, 8, 7]);
  assert.deepStrictEqual(p.parseEffect(next).color2, [9, 8, 7]);
  assert.strictEqual(p.directionLabels(11)[0], 'Right');
  assert.throws(() => p.buildProfileSwitchRequest(1, 1), /not reported/);
  const req = p.buildProfileSwitchRequest(2, 3);
  assert.deepStrictEqual(Array.from(req.slice(0, 3)), [0xaa, 0x90, 2]);
  assert.strictEqual(p.verifyProfileSwitchReply(Uint8Array.from([0x55, 0x90, 2]), 2), true);
  assert.strictEqual(p.verifyProfileSwitchReply(Uint8Array.from([0x55, 0x90, 1]), 2), false);
});

test('v1.5 game presets + spectrum frame', () => {
  const board = { width: L.boardWidth, height: L.boardHeight };
  for (const id of ['game-fps', 'game-lol', 'game-office']) {
    const preset = D.buildPreset(id, L.KEYS, board);
    assert.ok(Object.keys(preset).length >= 80, id);
  }
  const fps = D.buildPreset('game-fps', L.KEYS, board);
  const w = L.KEYS.find((k) => k.label === 'W');
  assert.deepStrictEqual(fps[w.id], [0xff, 0x6b, 0x35]);
  const colors = D.spectrumColors(L.KEYS, (k) => L.slotFor(k),
    Array(16).fill(1), L.boardWidth);
  assert.ok(Object.keys(colors).length >= 80);
  const dark = D.spectrumColors(L.KEYS, (k) => L.slotFor(k),
    Array(16).fill(0), L.boardWidth);
  assert.ok(Object.values(dark).every((c) => c[0] <= 0x08));
});
