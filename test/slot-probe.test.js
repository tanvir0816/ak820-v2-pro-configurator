'use strict';
/* Right-side slot probe (v2.0.2): candidate selection + result formatting.
 * Hardware context: anchors Caps=48, Esc=0, Space=83, A=49 verified, but
 * Enter's predicted slot 60 failed (slot 60 stores \|); right-side
 * predicted slots store numpad/nav usages. */
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/protocol.js');

function keymap(entries) {
  const b = new Uint8Array(512);
  for (const [slot, usage] of entries) b.set([0x02, 0x00, usage, 0x00], slot * 4);
  return b;
}
// The observed right-side predicted slots on the test unit.
const OBSERVED = [[13, 0x4c], [29, 0x53], [30, 0x54], [45, 0x5f], [46, 0x60],
  [60, 0x31], [61, 0x5c], [76, 0x28], [77, 0x59], [88, 0x50]];

test('probe: observed right-side slots selected, Del slot 13 excluded as protected', () => {
  const sel = P.selectProbeCandidates(keymap(OBSERVED),
    { verifiedSlots: [0, 48, 49, 83] });
  assert.deepStrictEqual(sel.candidates.map((c) => c.slot),
    [60, 76, 88, 29, 30, 45, 46, 61, 77], 'non-numpad first, then numpad, slot order within group');
  assert.deepStrictEqual(sel.candidates.map((c) => c.probeKey),
    ['F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F20', 'F21']);
  assert.strictEqual(sel.candidates[0].name, '\\ |');
  assert.strictEqual(sel.candidates[1].name, 'Enter');
  assert.deepStrictEqual(sel.skipped, []);
  assert.strictEqual(sel.excluded.length, 1);
  assert.strictEqual(sel.excluded[0].slot, 13);
  assert.match(sel.excluded[0].reason, /protected/);
});

test('probe: verified anchors and protected slots excluded, non-page-02 ignored', () => {
  const b = keymap([[48, 0x28], [85, 0x4a], [126, 0x2a], [127, 0x53], [90, 0xe5], [91, 0x04]]);
  b.set([0x0d, 0x00, 0x28, 0x00], 92 * 4); // firmware-function page: never a candidate
  b.set([0x03, 0x28, 0x00, 0x00], 93 * 4); // consumer page: usage byte is not P2 keyboard usage
  const sel = P.selectProbeCandidates(b, { verifiedSlots: [48] });
  assert.deepStrictEqual(sel.candidates.map((c) => c.slot), [90]);
  assert.deepStrictEqual(sel.excluded.map((c) => c.slot), [48, 85, 126, 127]);
  assert.match(sel.excluded[0].reason, /verified anchor/);
});

test('probe: cap 12, non-numpad priority, skipped reported never dropped', () => {
  const entries = [];
  for (let i = 0; i < 17; i++) entries.push([20 + i, 0x53 + (i % 17)]); // numpad slots 20..36
  entries.push([100, 0x28], [101, 0x2a]); // late non-numpad must jump the queue
  const sel = P.selectProbeCandidates(keymap(entries), {});
  assert.strictEqual(sel.candidates.length, 12);
  assert.deepStrictEqual(sel.candidates.slice(0, 2).map((c) => c.slot), [100, 101]);
  assert.strictEqual(sel.candidates[11].probeKey, 'F24');
  assert.deepStrictEqual(sel.skipped.map((c) => c.slot), [30, 31, 32, 33, 34, 35, 36],
    'every over-cap candidate is listed as skipped');
  assert.throws(() => P.selectProbeCandidates(keymap([]), { cap: 13 }), /cap/);
});

test('probe: buildProbeKeymap writes F-keys, refuses changed/protected slots', () => {
  const before = keymap(OBSERVED);
  const sel = P.selectProbeCandidates(before, { verifiedSlots: [0, 48, 49, 83] });
  const after = P.buildProbeKeymap(before, sel.candidates);
  assert.deepStrictEqual(Array.from(after.slice(60 * 4, 60 * 4 + 4)), [0x02, 0, 0x68, 0], 'slot 60 -> F13');
  assert.deepStrictEqual(Array.from(after.slice(13 * 4, 13 * 4 + 4)), [0x02, 0, 0x4c, 0], 'protected slot 13 untouched');
  const changed = Uint8Array.from(before);
  changed.set([0x02, 0, 0x04, 0], 60 * 4);
  assert.throws(() => P.buildProbeKeymap(changed, sel.candidates), /changed since the probe scan/);
  assert.throws(() => P.buildProbeKeymap(before,
    [{ slot: 13, entry: [0x02, 0, 0x4c, 0], probeUsage: 0x68, name: 'Delete' }]), /protected slot 13/);
});

test('probe: result formatting lists assignments, skipped, excluded, arrivals, restore state', () => {
  const sel = P.selectProbeCandidates(keymap([...OBSERVED,
    [20, 0x54], [21, 0x55], [22, 0x56], [23, 0x57]]), { verifiedSlots: [0, 48, 49, 83] });
  const text = P.formatProbeResult({
    startedAt: '2026-12-24T00:00:00.000Z', ...sel, restored: false,
    arrivals: [
      { at: '2026-12-24T00:01:00.000Z', key: 'F14', code: 'F14', slot: 76 },
      { at: '2026-12-24T00:01:05.000Z', key: 'Enter', code: 'Enter', slot: null },
    ],
  });
  assert.match(text, /slot 60: \\ \| \(0x31\) -> F13/);
  assert.match(text, /Skipped candidates/);
  assert.match(text, /slot 13: Delete \(0x4C\) — protected/);
  assert.match(text, /F14 \(F14\) = slot 76/);
  assert.match(text, /Enter \(Enter\) — not a probe F-key/);
  assert.match(text, /Restored: NO/);
  assert.match(P.formatProbeResult({ candidates: [], arrivals: [], restored: true }),
    /Restored: yes/);
});
