'use strict';
/** 75% layout + predicted slot map (16-wide matrix hypothesis).
 * slot = row*16 + col. Wizard-verified anchors override predictions and
 * persist in localStorage (ak820.slotOverrides). Knob/screen are not keys.
 * Each key also carries geometry in key units (x/y = top-left, cx/cy =
 * centre, boardWidth/boardHeight on the export) so per-key design presets
 * can be computed from real positions instead of hard-coded slots.
 * Loadable in Node for unit tests (no window/localStorage there). */
(function () {
  // [label, widthUnits, kind] kind: key | knob | blank
  const ROWS = [
    [['Esc',1],['F1',1],['F2',1],['F3',1],['F4',1],['F5',1],['F6',1],['F7',1],['F8',1],['F9',1],['F10',1],['F11',1],['F12',1],['Del',1],['Knob',1,'knob']],
    [['`',1],['1',1],['2',1],['3',1],['4',1],['5',1],['6',1],['7',1],['8',1],['9',1],['0',1],['-',1],['=',1],['Bksp',1.6],['Home',1]],
    [['Tab',1.4],['Q',1],['W',1],['E',1],['R',1],['T',1],['Y',1],['U',1],['I',1],['O',1],['P',1],['[',1],[']',1],['\\',1.2],['PgUp',1]],
    [['Caps',1.7],['A',1],['S',1],['D',1],['F',1],['G',1],['H',1],['J',1],['K',1],['L',1],[';',1],["'",1],['Enter',2],['PgDn',1]],
    [['Shift',2],['Z',1],['X',1],['C',1],['V',1],['B',1],['N',1],['M',1],[',',1],['.',1],['/',1],['Shift',1.4],['↑',1],['End',1]],
    [['Ctrl',1.3],['Win',1.2],['Alt',1.2],['Space',6],['Alt',1.2],['Fn',1.2],['←',1],['↓',1],['→',1]],
  ];
  const KEYS = [];
  let boardWidth = 0;
  ROWS.forEach((row, r) => {
    let col = 0;
    let x = 0;
    row.forEach(([label, w, kind]) => {
      KEYS.push({ id: 'r' + r + 'c' + col, label, row: r, col, width: w, kind: kind || 'key',
        x, y: r, cx: x + w / 2, cy: r + 0.5,
        predictedSlot: r * 16 + col, protected: kind === 'knob' || label === 'Fn' });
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
    return Object.prototype.hasOwnProperty.call(o, key.id) ? o[key.id] : key.predictedSlot;
  }
  function verifiedAnchors() {
    if (!anchorsCache) anchorsCache = stored('ak820.verifiedAnchors');
    return anchorsCache;
  }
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
  const api = { ROWS, KEYS, slotFor, overrides, verifiedAnchors,
    saveOverride, clearVerification, boardWidth, boardHeight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AK820Layout = api;
})();
