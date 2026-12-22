'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/protocol.js');
const D = require('../src/designs.js');
const L = require('../renderer/layout.js');

test('v1.5 light-box/side-light reads allowlisted, writes experimental wired-only', () => {
  for (const cmd of [0x1b, 0x1d, 0x1f])
    assert.doesNotThrow(() => p.buildReadRequest(cmd, 0, 24, true));
  assert.strictEqual(p.READ_BLOCKS.length, 12);
  const cur = new Uint8Array(24); cur.set([2, 10, 20, 30, 99, 98, 97, 96, 1, 4, 3], 0); cur[23] = 77;
  const next = p.buildLightBoxBytes(cur, { mode: 5, brightness: 6 });
  assert.strictEqual(next[0], 5); assert.strictEqual(next[9], 6);
  assert.deepStrictEqual(Array.from(next.slice(4, 8)), [99, 98, 97, 96], 'unknown bytes preserved');
  assert.strictEqual(next[23], 77);
  assert.throws(() => p.buildLightBoxBytes(cur, { mode: 16 }), /mode/);
  assert.throws(() => p.buildLightBoxBytes(new Uint8Array(3), {}), /24 bytes/);
  const plan = p.planTransportBlockWrite(0x2b, next, 'wired');
  assert.strictEqual(plan.length, 1);
  assert.deepStrictEqual(Array.from(plan[0].request.slice(0, 8)), [0xaa, 0x2b, 24, 0, 0, 0, 1, 0]);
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
  cur.set([0, 0, 0, 5, 2, 6, 0, 0, 11, 22], 0); cur[14] = 33;
  const o = p.parseSystemOptions(cur);
  assert.strictEqual(o.reportRateHz, 8000);
  assert.strictEqual(o.sleepTimeRaw, 5);
  const next = p.buildSystemOptionsBytes(cur, { reportRate: 3, gameModeLocks: 5, keyDelay: 4 });
  assert.strictEqual(next[5], 3); assert.strictEqual(next[1], 5); assert.strictEqual(next[4], 4);
  assert.strictEqual(next[3], 5, 'sleep untouched');
  assert.deepStrictEqual([next[8], next[9], next[14]], [11, 22, 33], 'HE bytes preserved');
  assert.throws(() => p.buildSystemOptionsBytes(cur, { sleepTime: 10 }), /not editable/);
  assert.throws(() => p.buildSystemOptionsBytes(cur, { reportRate: 2 }), /range/);
  assert.match(p.describeSystemOptions(cur), /8000Hz/);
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
