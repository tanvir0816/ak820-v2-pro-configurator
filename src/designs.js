'use strict';
/**
 * Pure helpers for the Per-key Design Studio + light-bar calibration
 * (v1.3.0). No DOM, no HID, no writes: preset generation from layout
 * geometry, design (de)serialisation for localStorage, and byte diffs
 * for the read-only light-bar calibration captures. Unit-tested in
 * test/designs.test.js; loaded in the renderer as window.AK820Designs.
 */

function hexToRgb(text) {
  if (typeof text !== 'string') return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}
function rgbToHex(rgb) {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))
    .toString(16).padStart(2, '0')).join('');
}
function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}
function mixRgb(a, b, t) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}

// ---------- presets (computed from layout geometry) ----------
/** Each preset maps a key ({label,row,col,cx,cy}) + board size to an
 * [r,g,b]. Only kind==='key' entries are painted; the knob is skipped. */
const PRESETS = [
  {
    id: 'bangladesh-flag', name: 'Bangladesh flag',
    // Green field #006A4E, red disc #F42A41. Like the real flag the disc
    // centre sits left of centre (9/20 of the length) and its diameter is
    // 2/3 of the flag height; radius is derived from board height so the
    // disc stays circular on the wider keyboard instead of stretching.
    color(key, board) {
      const cx = board.width * 0.45, cy = board.height / 2, r = board.height / 3;
      const d = Math.hypot(key.cx - cx, key.cy - cy);
      return d <= r ? [0xf4, 0x2a, 0x41] : [0x00, 0x6a, 0x4e];
    },
  },
  {
    id: 'heart', name: 'Heart',
    color(key, board) {
      // Implicit heart curve (x^2+y^2-1)^3 - x^2*y^3 <= 0, y up.
      const x = ((key.cx / board.width) * 2 - 1) * 1.5;
      const y = (1 - (key.cy / board.height) * 2) * 1.1 + 0.2;
      const v = Math.pow(x * x + y * y - 1, 3) - x * x * y * y * y;
      return v <= 0 ? [0xff, 0x2e, 0x63] : [0x14, 0x16, 0x1f];
    },
  },
  {
    id: 'gradient', name: 'Gradient (left → right)',
    color(key, board) {
      const t = board.width > 1 ? key.cx / board.width : 0;
      const stops = [[0x00, 0xc8, 0xff], [0x7c, 0x4d, 0xff], [0xff, 0x2e, 0x9e]];
      return t < 0.5 ? mixRgb(stops[0], stops[1], t * 2)
        : mixRgb(stops[1], stops[2], (t - 0.5) * 2);
    },
  },
  {
    id: 'rainbow-rows', name: 'Rainbow rows',
    color(key, board) {
      return hslToRgb((key.row / Math.max(1, board.height)) * 300, 1, 0.55);
    },
  },
  {
    id: 'checkerboard', name: 'Checkerboard',
    color(key) {
      return (key.row + key.col) % 2 === 0 ? [0x00, 0xe6, 0xa0] : [0x14, 0x16, 0x1f];
    },
  },
  {
    // Official Fn+1/2/3 game-lighting sets (AK820 manual): FPS, LOL and
    // 37-key office. As Design Studio presets they can be painted,
    // tweaked and applied through the gated per-key path; whether the
    // firmware's own Fn+1/2/3 slots are the same table is unverified.
    id: 'game-fps', name: 'Game · FPS (official Fn+1 set)',
    color(key) {
      if (['W', 'A', 'S', 'D'].includes(key.label)) return [0xff, 0x6b, 0x35];
      if (['1', '2', '3', '4', '5', '6', '7', 'Esc'].includes(key.label)) return [0xff, 0xff, 0xff];
      return [0x0a, 0x0c, 0x12];
    },
  },
  {
    id: 'game-lol', name: 'Game · LOL (official Fn+2 set)',
    color(key) {
      if (['Q', 'W', 'E', 'R', 'D', 'F', 'B'].includes(key.label)) return [0x00, 0xc8, 0xff];
      if (['G', 'V', 'Ctrl', 'Alt', 'Tab', 'Space', '1', '2', '3', '4', '5', 'Esc'].includes(key.label))
        return [0xff, 0xff, 0xff];
      return [0x0a, 0x0c, 0x12];
    },
  },
  {
    id: 'game-office', name: 'Game · Office 37-key (official Fn+3 set)',
    color(key) {
      if (/^[A-Z]$/.test(key.label)) return [0xff, 0xff, 0xff];
      if (['[', ']', ';', "'", ',', '.', '/', 'Space', 'Enter', 'Bksp'].includes(key.label))
        return [0x00, 0xe6, 0xa0];
      return [0x0a, 0x0c, 0x12];
    },
  },
  {
    id: 'wasd-arrows', name: 'WASD + arrows',
    color(key) {
      if (['W', 'A', 'S', 'D'].includes(key.label)) return [0xff, 0x6b, 0x35];
      if (['↑', '←', '↓', '→'].includes(key.label)) return [0x00, 0xc8, 0xff];
      if (key.label === 'Esc') return [0xff, 0xbe, 0x3c];
      if (key.label === 'Space') return [0x7c, 0x4d, 0xff];
      return [0x1c, 0x20, 0x2e];
    },
  },
];
function presetById(id) { return PRESETS.find((p) => p.id === id) || null; }
/** Returns { keyId: [r,g,b] } for every paintable key. `board` is
 * { width, height } in key units (layout.js boardWidth/boardHeight);
 * when omitted it is derived from the keys themselves. */
function buildPreset(id, keys, board) {
  const preset = presetById(id);
  if (!preset) throw new Error('Unknown preset: ' + id);
  const b = board || {
    width: Math.max(...keys.map((k) => k.x + k.width)),
    height: Math.max(...keys.map((k) => k.row)) + 1,
  };
  const out = {};
  for (const key of keys) {
    if (key.kind !== 'key') continue;
    out[key.id] = preset.color(key, b);
  }
  return out;
}

// ---------- saved designs (localStorage shape) ----------
/** A saved design is keyed by layout key id (not slot), so it survives
 * slot-map verification changing which slot a key writes to. */
function serializeDesign(name, colorsByKeyId) {
  const colors = {};
  for (const [keyId, rgb] of Object.entries(colorsByKeyId || {})) {
    if (Array.isArray(rgb) && rgb.length === 3) colors[keyId] = rgbToHex(rgb);
  }
  return { app: 'ak820-design', designVersion: 1,
    name: String(name || 'Untitled design').trim() || 'Untitled design',
    createdAt: new Date().toISOString(), colors };
}
function parseDesign(obj) {
  if (!obj || obj.app !== 'ak820-design' || obj.designVersion !== 1 ||
      !obj.colors || typeof obj.colors !== 'object')
    throw new Error('Not an AK820 design (v1).');
  const colors = {};
  for (const [keyId, hex] of Object.entries(obj.colors)) {
    const rgb = hexToRgb(hex);
    if (rgb) colors[keyId] = rgb;
  }
  return { name: String(obj.name || 'Untitled design'),
    createdAt: obj.createdAt || null, colors };
}

// ---------- byte diffs (light-bar calibration) ----------
function diffBytes(before, after) {
  const a = Array.from(before || []), b = Array.from(after || []);
  const diffs = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) diffs.push({ offset: i, before: a[i] ?? null, after: b[i] ?? null });
  }
  return diffs;
}
/** before/after: { blockName: bytes }. Returns flat diffs with block set,
 * in the key order of `before` (then any after-only blocks). A block
 * missing on either side (read failed mid-capture) is skipped entirely —
 * diffing against nothing would report every byte as changed. */
function diffNamedBlocks(before, after) {
  const out = [];
  const names = [...Object.keys(before || {}),
    ...Object.keys(after || {}).filter((b) => !(b in (before || {})))];
  for (const block of names) {
    const b = (before || {})[block], a = (after || {})[block];
    if (b === null || b === undefined || a === null || a === undefined) continue;
    for (const d of diffBytes(b, a))
      out.push({ block, offset: d.offset, before: d.before, after: d.after });
  }
  return out;
}
/** Short stable fingerprint of a block (FNV-1a 32-bit, 8 hex chars).
 * Accepts bytes or a spaced hex string, so unchanged blocks can be
 * listed by name+length+hash in the copyable calibration text instead
 * of dumping kilobytes of identical hex. */
function blockHash(data) {
  let bytes;
  if (typeof data === 'string') {
    bytes = data.trim() ? data.trim().split(/\s+/).map((h) => parseInt(h, 16)) : [];
  } else bytes = Array.from(data || []);
  let h = 0x811c9dc5;
  for (const v of bytes) { h ^= v & 0xff; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).toUpperCase().padStart(8, '0');
}
function hexByteLength(hexText) {
  if (typeof hexText !== 'string' || !hexText.trim()) return 0;
  return hexText.trim().split(/\s+/).length;
}
const byteHex = (v) => v === null || v === undefined ? '--'
  : v.toString(16).toUpperCase().padStart(2, '0');
function formatDiffs(diffs) {
  if (!diffs.length) return 'no bytes changed';
  return diffs.map((d) => d.block + '[' + d.offset + '] ' +
    byteHex(d.before) + ' -> ' + byteHex(d.after) +
    ' (' + (d.before ?? '?') + ' -> ' + (d.after ?? '?') + ')').join('\n');
}
/** Plain-text calibration summary the user can paste back for analysis.
 * captures: [{ at, link, blockMeta: [{name, cmd, size}],
 * baseline: {block: hex|null}, after: {block: hex|null},
 * missing: {baseline: [name], after: [name]}, diffs: [...] }]
 * as persisted by the renderer. Round 2 captures every documented read
 * block (~3 KB/step), so only changed blocks are shown in detail;
 * unchanged blocks are one line each (name, length, hash) and missing
 * blocks are named. Small changed blocks (<=64B) keep full hex. */
function formatCalibration(captures) {
  const list = captures || [];
  const meta = (list.find((c) => Array.isArray(c.blockMeta) && c.blockMeta.length) || {}).blockMeta;
  const lines = ['AK820 light-bar calibration (read-only captures)',
    'Each step: baseline read -> Fn+Enter pressed once on the keyboard -> re-read.'];
  if (meta) lines.push('Blocks: ' + meta.map((b) =>
    b.name + ' = AA read 0x' + b.cmd.toString(16).toUpperCase().padStart(2, '0') +
    ' (' + b.size + 'B)').join(', ') + '.');
  else lines.push('Blocks: system-options = AA read 0x11 (56B), lighting-effect = AA read 0x13 (16B).');
  list.forEach((c, i) => {
    lines.push('', 'Step ' + (i + 1) + ' · ' + (c.at || '') + ' · link: ' + (c.link || '?'));
    lines.push('Changed: ' + formatDiffs(c.diffs || []).replace(/\n/g, '\n  '));
    const changed = new Set((c.diffs || []).map((d) => d.block));
    const names = meta ? meta.map((b) => b.name)
      : [...new Set([...Object.keys(c.baseline || {}), ...Object.keys(c.after || {})])];
    const unchanged = [];
    for (const block of names) {
      const before = (c.baseline || {})[block], after = (c.after || {})[block];
      if (before === null || before === undefined || after === null || after === undefined) {
        const side = (before === null || before === undefined) &&
          (after === null || after === undefined) ? 'baseline+after'
          : (before === null || before === undefined) ? 'baseline' : 'after';
        lines.push(block + ': MISSING (' + side + ' read failed — not diffed)');
      } else if (changed.has(block)) {
        const len = hexByteLength(after);
        if (len <= 64) {
          lines.push(block + ' before: ' + before);
          lines.push(block + ' after:  ' + after);
        } else {
          lines.push(block + ': changed (' + len + 'B, hash ' +
            blockHash(before) + ' -> ' + blockHash(after) + '; byte diffs above)');
        }
      } else {
        unchanged.push(block + ' (' + hexByteLength(after) + 'B, #' + blockHash(after) + ')');
      }
    }
    if (unchanged.length) lines.push('Unchanged: ' + unchanged.join(', '));
  });
  if (!list.length) lines.push('', '(no captures yet)');
  return lines.join('\n');
}

/** Analyse calibration captures: which byte(s) move on (nearly) every
 * Fn+Enter step? Returns { steps, candidates: [{block, offset, changes,
 * values: [v0, v1, ...]}], blocksExamined, missingBlocks, verdict } —
 * verdict is plain language for UI. Round 2 captures every documented
 * read block, so "nothing moved" now means the bar state is not exposed
 * via documented AA reads at all. */
function analyzeCalibration(captures) {
  const list = captures || [];
  const byByte = new Map();
  const examined = new Set();
  const missing = new Set();
  list.forEach((c) => {
    for (const b of Object.keys(c.baseline || {})) examined.add(b);
    for (const b of Object.keys(c.after || {})) examined.add(b);
    for (const side of ['baseline', 'after'])
      for (const b of ((c.missing || {})[side] || [])) missing.add(b);
    for (const d of c.diffs || []) {
      const key = d.block + '[' + d.offset + ']';
      if (!byByte.has(key)) byByte.set(key, { block: d.block, offset: d.offset, changes: 0, values: [d.before] });
      const e = byByte.get(key);
      e.changes++; e.values.push(d.after);
    }
  });
  const candidates = [...byByte.values()].sort((a, b) => b.changes - a.changes);
  const allBlocks = examined.size > 2;
  let verdict;
  if (!list.length) verdict = 'No captures yet. Start with Capture baseline.';
  else if (!candidates.length) verdict = 'No byte changed in ' +
    (allBlocks ? 'any documented read block (' + [...examined].join(', ') + ')'
      : 'system-options or lighting-effect') +
    ' across ' + list.length + ' step(s) — the light-bar state is not exposed ' +
    (allBlocks ? 'via documented AA reads. ' : 'in these two blocks. ') +
    'First confirm the bar visibly changed on every Fn+Enter press; if it did, ' +
    'Copy the result and send it to Thor — the next step is a passive ' +
    'input-report listen during Fn+Enter / capturing official-driver traffic.';
  else if (candidates.length > 8) {
    const perBlock = {};
    for (const c of candidates) perBlock[c.block] = (perBlock[c.block] || 0) + 1;
    verdict = candidates.length + ' different bytes moved (' +
      Object.entries(perBlock).map(([b, n]) => b + ': ' + n).join(', ') +
      ') — that is mostly noise (e.g. animated live-colors or battery in ' +
      'device-info), not a single mode byte. Copy the result and send it to Thor.';
  } else {
    const top = candidates[0];
    const seq = top.values.map((v) => (v === null || v === undefined ? '?' : v)).join(' → ');
    verdict = (top.changes === list.length && candidates.length === 1
      ? 'Found it: ' + top.block + ' byte ' + top.offset + ' changed on every step (' + seq + '). ' +
        'That is almost certainly the light-bar mode byte. Copy the result and send it to Thor to enable app control.'
      : 'Most likely candidate: ' + top.block + ' byte ' + top.offset + ' changed on ' +
        top.changes + '/' + list.length + ' step(s) (' + seq + ')' +
        (candidates.length > 1 ? '; ' + (candidates.length - 1) + ' other byte(s) also moved.' : '.') +
        ' A few more captures will pin it down — then Copy and send to Thor.');
  }
  if (list.length && missing.size)
    verdict += ' Note: ' + [...missing].join(', ') +
      ' failed to read on at least one step and was not diffed there.';
  return { steps: list.length, candidates, blocksExamined: [...examined],
    missingBlocks: [...missing], verdict };
}

/** Round-3 passive listen: does the firmware emit a vendor input report
 * when Fn+Enter cycles the bar? steps: [{ at, link, windowMs,
 * reports: [{ offsetMs, reportId, hex }] }]. Pure formatting/analysis. */
function analyzeListen(steps) {
  const list = steps || [];
  const distinct = new Map();
  let total = 0;
  list.forEach((s, i) => {
    for (const r of s.reports || []) {
      total++;
      const key = r.reportId + ':' + r.hex;
      if (!distinct.has(key)) distinct.set(key, { reportId: r.reportId, hex: r.hex, steps: [] });
      const e = distinct.get(key);
      if (!e.steps.includes(i + 1)) e.steps.push(i + 1);
    }
  });
  let verdict;
  if (!list.length) verdict = 'No listen captures yet.';
  else if (!total) verdict = 'No input reports arrived on the command device during ' +
    list.length + ' Fn+Enter press(es) — the firmware does not announce bar ' +
    'changes to the host. Combined with rounds 1–2 (no read block moves), the ' +
    'bar looks firmware-internal: Fn+Enter only, per current evidence.';
  else verdict = total + ' input report(s) captured across ' + list.length +
    ' step(s), ' + distinct.size + ' distinct. Copy the result and send it to ' +
    'Thor — a report that changes per step could carry the bar mode.';
  return { steps: list.length, totalReports: total,
    distinct: [...distinct.values()], verdict };
}
function formatListenCaptures(steps) {
  const list = steps || [];
  const lines = ['AK820 light-bar passive listen (read-only, round 3)',
    'Each step: listening window opened -> Fn+Enter pressed once -> ' +
    'every input report on the command device recorded. Nothing was sent.'];
  list.forEach((s, i) => {
    lines.push('', 'Step ' + (i + 1) + ' · ' + (s.at || '') + ' · link: ' +
      (s.link || '?') + ' · window ' + (s.windowMs || '?') + 'ms');
    const reports = s.reports || [];
    if (!reports.length) lines.push('Reports: none');
    for (const r of reports)
      lines.push('  +' + r.offsetMs + 'ms reportId=' + r.reportId + ' ' + r.hex);
  });
  if (!list.length) lines.push('', '(no captures yet)');
  lines.push('', 'Verdict: ' + analyzeListen(list).verdict);
  return lines.join('\n');
}

// NOTE: not named __exports — protocol.js already declares that in the
// shared browser global scope, and a duplicate const kills this whole
// script (preset dropdown stayed empty on the author's PC, 2026-12-23).
/** Musical-rhythm frame: levels[0..1] per column band -> {slot:[r,g,b]}
 * using key geometry (cx across board, row from bottom). Pure; the
 * renderer streams these via live-frame cmd 0x32 (RAM only). */
function spectrumColors(keys, slotFor, levels, boardWidth) {
  const out = {};
  const bands = Math.max(1, levels.length);
  for (const key of keys) {
    if (key.kind !== 'key') continue;
    const band = Math.min(bands - 1, Math.floor((key.cx / boardWidth) * bands));
    const level = Math.max(0, Math.min(1, levels[band] || 0));
    const heightFrac = 1 - key.row / 6; // row 5 (bottom) = 1/6, row 0 = 1
    const lit = level >= heightFrac - 1 / 6;
    out[slotFor(key)] = lit
      ? hslToRgb(210 - level * 210, 1, 0.35 + level * 0.25)
      : [0x08, 0x0a, 0x12];
  }
  return out;
}
const __designExports = { hexToRgb, rgbToHex, hslToRgb, mixRgb, PRESETS, presetById, spectrumColors,
  buildPreset, serializeDesign, parseDesign, diffBytes, diffNamedBlocks, blockHash,
  formatDiffs, formatCalibration, analyzeCalibration,
  analyzeListen, formatListenCaptures };
if (typeof module !== 'undefined' && module.exports) module.exports = __designExports;
if (typeof window !== 'undefined') window.AK820Designs = __designExports;
