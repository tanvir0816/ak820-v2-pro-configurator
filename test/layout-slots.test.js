'use strict';
/* v2.1.0 hardware-verified slot map (2026-12-24 probe arrivals):
 * main area row*16+col, right side true slots, no physical Home key,
 * baked anchors for the AK820 profile, Del remappable, and design
 * painting landing on the same true slots. PgDn=108 is inferred. */
const test = require('node:test');
const assert = require('node:assert');
const L = require('../renderer/layout');
const D = require('../src/designs');
const P = require('../src/protocol.js');
const R = require('../src/registry.js');

const byId = (id) => L.KEYS.find((k) => k.id === id);
const byLabel = (label, row) =>
  L.KEYS.find((k) => k.label === label && (row === undefined || k.row === row));

test('v2.1 right column labels: Del/PgUp/PgDn/End/Right, no Home key', () => {
  assert.strictEqual(L.ROWS[0][13][0], 'Del');
  assert.strictEqual(L.ROWS[1][L.ROWS[1].length - 1][0], 'PgUp');
  assert.strictEqual(L.ROWS[2][L.ROWS[2].length - 1][0], 'PgDn');
  assert.strictEqual(L.ROWS[3][L.ROWS[3].length - 1][0], 'End');
  assert.strictEqual(L.ROWS[4][L.ROWS[4].length - 1][0], '↑');
  assert.strictEqual(L.ROWS[5][L.ROWS[5].length - 1][0], '→');
  assert.ok(!L.KEYS.some((k) => k.label === 'Home'), 'Home is Fn+Del, not a key');
  assert.strictEqual(L.KEYS.filter((k) => k.label === 'End').length, 1);
});

test('v2.1 true slots: verified right side, main area row*16+col', () => {
  const expected = {
    Esc: 0, Caps: 48, A: 49, Space: 83, Bksp: 92, Del: 106,
    PgUp: 105, PgDn: 108, End: 107, '\\': 60, Enter: 76,
    '↑': 90, '←': 88, '↓': 89, '→': 91,
  };
  for (const [label, slot] of Object.entries(expected))
    assert.strictEqual(L.slotFor(byLabel(label)), slot, label);
  assert.strictEqual(L.slotFor(byId('r4c11')), 75, 'Right Shift');
  assert.strictEqual(L.slotFor(byLabel('Q')), 33);
  assert.strictEqual(L.slotFor(byLabel('F12')), 12);
  assert.strictEqual(L.slotFor(byLabel('Fn')), 85);
  // No two physical keys share a slot; knob keeps its matrix slot.
  const slots = L.KEYS.map((k) => L.slotFor(k));
  assert.strictEqual(new Set(slots).size, slots.length);
  // The old wrong predictions are gone.
  assert.notStrictEqual(L.slotFor(byLabel('Bksp')), 29);
  assert.notStrictEqual(L.slotFor(byLabel('Enter')), 60);
});

test('v2.1 baked anchors + profile flag unlock AK820 only', () => {
  const baked = L.bakedAnchors();
  assert.ok(Object.keys(baked).length >= 4);
  assert.strictEqual(baked['Esc (r0c0)'], 0);
  assert.strictEqual(baked['Caps (r3c0)'], 48);
  assert.strictEqual(baked['A (r3c1)'], 49);
  assert.strictEqual(baked['Space (r5c3)'], 83);
  assert.strictEqual(baked['Enter (r3c12)'], 76);
  assert.strictEqual(baked['Bksp (r1c13)'], 92);
  assert.ok(!Object.values(baked).includes(108), 'inferred PgDn is not a verified anchor');
  // Every baked anchor agrees with slotFor for its key id.
  for (const [label, slot] of Object.entries(baked)) {
    const id = label.match(/\((r\d+c\d+)\)$/)[1];
    assert.strictEqual(L.slotFor(byId(id)), slot, label);
  }
  const profile = R.profileById('ak820-v2-pro');
  assert.strictEqual(profile.slotMapVerified, true);
  // Unknown devices match no profile, so no baked unlock for them.
  assert.strictEqual(R.matchDevice({ vendorId: 0x1234, productId: 0x5678 }).known, false);
});

test('v2.1 Del is remappable; protected slots unchanged', () => {
  const del = byLabel('Del');
  assert.strictEqual(del.protected, false);
  assert.ok(!P.PROTECTED_SLOTS.has(L.slotFor(del)));
  assert.deepStrictEqual([...P.PROTECTED_SLOTS].sort((a, b) => a - b),
    [13, 14, 15, 85, 126, 127]);
  const before = new Uint8Array(512);
  const after = Uint8Array.from(before);
  after.set([0x02, 0x00, 0x68, 0x00], L.slotFor(del) * 4); // Del -> F13
  assert.doesNotThrow(() => P.assertKeymapWriteSafe(before, after));
  const bad = Uint8Array.from(before);
  bad.set([0x02, 0x00, 0x68, 0x00], 85 * 4); // Fn slot stays protected
  assert.throws(() => P.assertKeymapWriteSafe(before, bad), /protected/);
  assert.strictEqual(byLabel('Fn').protected, true);
  assert.strictEqual(byLabel('Knob').protected, true);
});

test('v2.1 design painting uses true slots (flag lands on physical keys)', () => {
  const board = { width: L.boardWidth, height: L.boardHeight };
  const flag = D.buildPreset('bangladesh-flag', L.KEYS, board);
  // Same conversion the Design Studio apply path uses: key id -> slotFor.
  const colors = new Array(128).fill(null);
  for (const key of L.KEYS) if (flag[key.id]) colors[L.slotFor(key)] = flag[key.id];
  assert.deepStrictEqual(colors[0], [0x00, 0x6a, 0x4e], 'Esc slot green');
  assert.deepStrictEqual(colors[L.slotFor(byLabel('G'))], [0xf4, 0x2a, 0x41]);
  assert.ok(colors[92], 'Bksp painted at its true slot 92');
  assert.ok(colors[76], 'Enter painted at its true slot 76');
  assert.ok(colors[106], 'Del painted at its true slot 106');
  assert.strictEqual(colors[29], null, 'nothing painted on the old wrong Bksp slot');
  assert.strictEqual(colors[104], null, 'slot 104 (Home usage, no key) unpainted');
  // Spectrum/mirror path also goes through slotFor.
  const lit = D.spectrumColors(L.KEYS, (k) => L.slotFor(k),
    new Array(16).fill(1), L.boardWidth);
  assert.ok(lit[92] && lit[76] && lit[106]);
});

test('bottom row: right of Space is Ctrl (slot 84), not Alt', () => {
  const bottom = L.KEYS.filter((k) => k.row === 5);
  assert.deepStrictEqual(bottom.map((k) => k.label),
    ['Ctrl', 'Win', 'Alt', 'Space', 'Ctrl', 'Fn', '←', '↓', '→']);
  const rctrl = bottom[4];
  assert.strictEqual(rctrl.id, 'r5c4');
  assert.strictEqual(L.slotFor(rctrl), 84);
});
