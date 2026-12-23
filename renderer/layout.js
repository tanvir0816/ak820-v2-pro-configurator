'use strict';
/** AK820 V2 Pro 75% layout + hardware-verified slot map (v2.1.0).
 *
 * Main-area keys follow slot = row*16 + col. The right side does NOT:
 * a batch F-key probe on the test unit (2026-12-24) proved the true
 * slots below (TRUE_SLOTS), e.g. Enter = 76 (not 60; slot 60 is the
 * physical \ key) and Bksp = 92 (not 29; slot 29 stores Num Lock).
 * PgDn = 108 is inferred: slot 108 stores the PgDn usage and was the
 * one candidate skipped by the probe cap while physical PgDn arrived
 * unchanged. There is no physical Home key (Home = Fn+Del; slot 104
 * stores the Home usage). Physical right column, top to bottom:
 * Del, PgUp, PgDn, End, Right arrow (the Shift row ends at Up).
 * Bottom row right of Space is Right Ctrl by default on the test unit
 * (hardware-observed 2026-12-24), not Right Alt; slot stays 84
 * (row*16+col). Right Alt remains an assignable usage.
 *
 * Wizard-verified anchors still override slots and persist in
 * localStorage (ak820.slotOverrides) for other units/profiles; the
 * AK820 profile ships with BAKED_ANCHORS so a fresh install has remap
 * unlocked once that profile is recognised (see renderer/app.js).
 * Knob/Fn are protected. Del (slot 106) is a normal remappable key:
 * protected keymap slots stay 13-15, 85, 126, 127 (src/protocol.js).
 * Each key also carries geometry in key units (x/y = top-left, cx/cy =
 * centre, boardWidth/boardHeight on the export) so per-key design
 * presets can be computed from real positions. Design painting uses
 * slotFor(), so colours land on the same true slots as remapping.
 * Loadable in Node for unit tests (no window/localStorage there). */
(function () {
  // [label, widthUnits, kind] kind: key | knob | blank
  const ROWS = [
    [['Esc',1],['F1',1],['F2',1],['F3',1],['F4',1],['F5',1],['F6',1],['F7',1],['F8',1],['F9',1],['F10',1],['F11',1],['F12',1],['Del',1],['Knob',1,'knob']],
    [['`',1],['1',1],['2',1],['3',1],['4',1],['5',1],['6',1],['7',1],['8',1],['9',1],['0',1],['-',1],['=',1],['Bksp',1.6],['PgUp',1]],
    [['Tab',1.4],['Q',1],['W',1],['E',1],['R',1],['T',1],['Y',1],['U',1],['I',1],['O',1],['P',1],['[',1],[']',1],['\\',1.2],['PgDn',1]],
    [['Caps',1.7],['A',1],['S',1],['D',1],['F',1],['G',1],['H',1],['J',1],['K',1],['L',1],[';',1],["'",1],['Enter',2],['End',1]],
    [['Shift',2],['Z',1],['X',1],['C',1],['V',1],['B',1],['N',1],['M',1],[',',1],['.',1],['/',1],['Shift',1.4],['↑',1]],
    [['Ctrl',1.3],['Win',1.2],['Alt',1.2],['Space',6],['Ctrl',1.2],['Fn',1.2],['←',1],['↓',1],['→',1]],
  ];
  // Hardware-verified true slots that differ from row*16+col, by key id.
  const TRUE_SLOTS = {
    r0c13: 106, // Del
    r1c13: 92,  // Bksp
    r1c14: 105, // PgUp
    r2c13: 60,  // backslash
    r2c14: 108, // PgDn (inferred, see header)
    r3c12: 76,  // Enter
    r3c13: 107, // End
    r4c11: 75,  // Right Shift
    r4c12: 90,  // Up
    r5c6: 88,   // Left
    r5c7: 89,   // Down
    r5c8: 91,   // Right
  };
  // Anchors verified on hardware (2026-12-24), baked into the AK820
  // profile defaults: label (key id) -> slot. PgDn is inferred, so it
  // is deliberately not listed as a verified anchor.
  const BAKED_ANCHORS = {
    'Esc (r0c0)': 0, 'Caps (r3c0)': 48, 'A (r3c1)': 49, 'Space (r5c3)': 83,
    'Del (r0c13)': 106, 'Bksp (r1c13)': 92, 'PgUp (r1c14)': 105,
    '\\ (r2c13)': 60, 'Enter (r3c12)': 76, 'End (r3c13)': 107,
    'Shift (r4c11)': 75, '↑ (r4c12)': 90,
    '← (r5c6)': 88, '↓ (r5c7)': 89, '→ (r5c8)': 91,
  };
  const KEYS = [];
  let boardWidth = 0;
  ROWS.forEach((row, r) => {
    let col = 0;
    let x = 0;
    row.forEach(([label, w, kind]) => {
      const id = 'r' + r + 'c' + col;
      const slot = Object.prototype.hasOwnProperty.call(TRUE_SLOTS, id)
        ? TRUE_SLOTS[id] : r * 16 + col;
      KEYS.push({ id, label, row: r, col, width: w, kind: kind || 'key',
        x, y: r, cx: x + w / 2, cy: r + 0.5,
        slot, predictedSlot: slot,
        verifiedSlot: Object.prototype.hasOwnProperty.call(TRUE_SLOTS, id),
        protected: kind === 'knob' || label === 'Fn' });
      col += 1;
      x += w;
    });
    if (x > boardWidth) boardWidth = x;
  });
  const boardHeight = ROWS.length;
  function stored(key) {
    if (typeof localStorage === 'undefined') return {};
    try { const v = JSON.parse(localStorage.getItem(key) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  }
  // Cached: slotFor() runs per key per render/paint, and re-parsing
  // localStorage JSON 82x per frame was a real drag-paint cost (v1.3.3).
  // Writes go through saveOverride/clearVerification so cache stays true.
  let overridesCache = null, anchorsCache = null;
  function overrides() {
    if (!overridesCache) overridesCache = stored('ak820.slotOverrides');
    return overridesCache;
  }
  function slotFor(key) {
    const o = overrides();
    return Object.prototype.hasOwnProperty.call(o, key.id) ? o[key.id] : key.slot;
  }
  // User-verified anchors only (wizard/probe on this install). Baked
  // profile anchors are separate: bakedAnchors().
  function verifiedAnchors() {
    if (!anchorsCache) anchorsCache = stored('ak820.verifiedAnchors');
    return anchorsCache;
  }
  function bakedAnchors() { return { ...BAKED_ANCHORS }; }
  function persist(key, value) {
    if (typeof localStorage === 'undefined') return;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota: cache still applies this session */ }
  }
  function saveOverride(keyId, slot, anchorLabel) {
    overrides()[keyId] = slot;
    if (anchorLabel) verifiedAnchors()[anchorLabel] = slot;
    persist('ak820.slotOverrides', overrides());
    persist('ak820.verifiedAnchors', verifiedAnchors());
  }
  function clearVerification() {
    overridesCache = {}; anchorsCache = {};
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('ak820.slotOverrides');
      localStorage.removeItem('ak820.verifiedAnchors');
    }
  }
  const api = { ROWS, KEYS, TRUE_SLOTS, BAKED_ANCHORS, bakedAnchors,
    slotFor, overrides, verifiedAnchors,
    saveOverride, clearVerification, boardWidth, boardHeight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AK820Layout = api;
})();
