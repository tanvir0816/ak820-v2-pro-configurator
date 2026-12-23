'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/protocol.js');

test('macro recording: code map + combo encoding + delays + held release', () => {
  assert.strictEqual(p.keyCodeToHidUsage('KeyC'), 0x06);
  assert.strictEqual(p.keyCodeToHidUsage('ControlLeft'), 0xe0);
  assert.strictEqual(p.keyCodeToHidUsage('ControlRight'), 0xe4);
  assert.strictEqual(p.keyCodeToHidUsage('F5'), 0x3e);
  assert.strictEqual(p.keyCodeToHidUsage('ArrowLeft'), 0x50);
  assert.strictEqual(p.keyCodeToHidUsage('NumpadEnter'), 0x58);
  assert.strictEqual(p.keyCodeToHidUsage('Bogus'), null);
  const raw = [
    { code: 'ControlLeft', press: true, t: 0 },
    { code: 'KeyC', press: true, t: 100 },
    { code: 'KeyC', press: true, t: 150 }, // auto-repeat dropped
    { code: 'KeyC', press: false, t: 200 },
    { code: 'ControlLeft', press: false, t: 300 },
    { code: 'F5', press: true, t: 1000 }, // still held at stop
  ];
  const ev = p.recordedToMacroEvents(raw);
  assert.deepStrictEqual(ev.map((e) => [e.code, e.flag, e.delay]), [
    [0xe0, 0xb0, 100], [0x06, 0xb0, 100], [0x06, 0x30, 100],
    [0xe0, 0x30, 700], [0x3e, 0xb0, 5], [0x3e, 0x30, 0],
  ]);
  const fixed = p.recordedToMacroEvents(raw, { recordDelays: false, fixedDelayMs: 30 });
  assert.ok(fixed.slice(0, -1).every((e) => e.delay === 30));
  // Round-trips through the verified macro image codec.
  const img = p.buildMacroImage([{ slot: 1, events: ev }]);
  assert.deepStrictEqual(p.parseMacroImage(img).macros[0].events, ev);
});
