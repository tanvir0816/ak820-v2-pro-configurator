'use strict';
/**
 * Pure helpers for the Per-key Design Studio (v1.3.0). No DOM, no HID,
 * no writes: preset generation from layout geometry and design
 * (de)serialisation for localStorage. Unit-tested in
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
      return v <= 0 ? [0xff, 0x2e, 0x63] : [0, 0, 0];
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
      return (key.row + key.col) % 2 === 0 ? [0x00, 0xe6, 0xa0] : [0, 0, 0];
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
      return [0, 0, 0];
    },
  },
  {
    id: 'game-lol', name: 'Game · LOL (official Fn+2 set)',
    color(key) {
      if (['Q', 'W', 'E', 'R', 'D', 'F', 'B'].includes(key.label)) return [0x00, 0xc8, 0xff];
      if (['G', 'V', 'Ctrl', 'Alt', 'Tab', 'Space', '1', '2', '3', '4', '5', 'Esc'].includes(key.label))
        return [0xff, 0xff, 0xff];
      return [0, 0, 0];
    },
  },
  {
    id: 'game-office', name: 'Game · Office 37-key (official Fn+3 set)',
    color(key) {
      if (/^[A-Z]$/.test(key.label)) return [0xff, 0xff, 0xff];
      if (['[', ']', ';', "'", ',', '.', '/', 'Space', 'Enter', 'Bksp'].includes(key.label))
        return [0x00, 0xe6, 0xa0];
      return [0, 0, 0];
    },
  },
  {
    id: 'wasd-arrows', name: 'WASD + arrows',
    color(key) {
      if (['W', 'A', 'S', 'D'].includes(key.label)) return [0xff, 0x6b, 0x35];
      if (['↑', '←', '↓', '→'].includes(key.label)) return [0x00, 0xc8, 0xff];
      if (key.label === 'Esc') return [0xff, 0xbe, 0x3c];
      if (key.label === 'Space') return [0x7c, 0x4d, 0xff];
      return [0, 0, 0];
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

// ---------- byte diffs ----------
function diffBytes(before, after) {
  const a = Array.from(before || []), b = Array.from(after || []);
  const diffs = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) diffs.push({ offset: i, before: a[i] ?? null, after: b[i] ?? null });
  }
  return diffs;
}
// NOTE: not named __exports — protocol.js already declares that in the
// shared browser global scope, and a duplicate const kills this whole
// script (preset dropdown stayed empty on the the test PC, 2026-12-23).
/** Musical-rhythm frame: levels[0..1] per column band -> {slot:[r,g,b]}
 * using key geometry (cx across board, row from bottom). Pure; the
 * renderer streams these via live-frame cmd 0x32 (RAM only). */
function spectrumColors(keys, slotFor, levels, boardWidth) {
  const out = {};
  const silent = Math.max(0, ...levels.map(clamp01)) <= musicSilenceThreshold(5);
  const bands = Math.max(1, levels.length);
  for (const key of keys) {
    if (key.kind !== 'key') continue;
    const band = Math.min(bands - 1, Math.floor((key.cx / boardWidth) * bands));
    const level = Math.max(0, Math.min(1, levels[band] || 0));
    const heightFrac = 1 - key.row / 6; // row 5 (bottom) = 1/6, row 0 = 1
    const lit = level >= heightFrac - 1 / 6;
    out[slotFor(key)] = silent ? [0, 0, 0] : lit
      ? hslToRgb(210 - level * 210, 1, 0.35 + level * 0.25)
      : [0x08, 0x0a, 0x12];
  }
  return out;
}
const MUSIC_EFFECTS = [
  { id: 'dance-to-the-beat', name: 'Dance to the Beat' },
  { id: 'dual-heart-dance', name: 'Dual Heart Dance' },
  { id: 'dust-glow-spiral', name: 'Dust Glow Spiral' },
  { id: 'dormant-volcano', name: 'Dormant Volcano' },
  { id: 'light-arrow-piercing', name: 'Light Arrow Piercing' },
  { id: 'light-cocoon-resonance', name: 'Light Cocoon Resonance' },
  { id: 'tuning-fork-vibration', name: 'Tuning Fork Vibration' },
  { id: 'firefly-trail', name: 'Firefly Trail' },
  { id: 'curvature-legacy-track', name: 'Curvature Legacy Track' },
  { id: 'row-wave-rhythm', name: 'Row Wave Rhythm' },
  { id: 'curvature-frequency-steps', name: 'Curvature Frequency Steps' },
  { id: 'screen-light-linkage', name: 'Screen light linkage' },
];
// Pre-2.8.0 effect ids map onto the closest new pattern so a saved
// choice keeps working.
const MUSIC_EFFECT_ALIASES = { spectrum: 'dance-to-the-beat', wave: 'row-wave-rhythm',
  pulse: 'tuning-fork-vibration', ripple: 'light-cocoon-resonance',
  columns: 'curvature-frequency-steps' };
function clamp01(v) { return Math.max(0, Math.min(1, v || 0)); }
function heartField(x, y) {
  // Implicit heart curve, y up; <=0 inside.
  return Math.pow(x * x + y * y - 1, 3) - x * x * y * y * y;
}
function hash01(n) { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); }

/** Silence gate for Musical Rhythm. Sensitivity 1..10 (slider):
 * higher sensitivity = lower threshold, so quieter audio still
 * lights the keys; lower sensitivity ignores more background noise.
 * Levels are the renderer's gain-scaled 0..1 band levels. */
function musicSilenceThreshold(sensitivity) {
  const s = Math.max(1, Math.min(10, Number(sensitivity) || 5));
  return 0.12 * Math.pow(0.85, s - 1); // s=1: .120, s=5: .062, s=10: .028
}
/** 0 when silent (all keys off), rising smoothly to 1 as audio gets
 * clearly above the noise floor — so frames fade to black instead
 * of holding an idle animation. opts.demo bypasses (simulated). */
function musicGateFactor(levels, sensitivity, opts) {
  if (opts && (opts.demo || opts.simulated)) return 1;
  const lv = (levels || []).map(clamp01);
  if (!lv.length) return 0;
  const peak = Math.max(...lv);
  const energy = lv.reduce((a, v) => a + v, 0) / lv.length;
  const metric = Math.max(peak, energy * 1.5);
  const thr = musicSilenceThreshold(sensitivity);
  const x = clamp01((metric - thr) / 0.18);
  return x * x * (3 - 2 * x); // smoothstep fade
}
/** Attack instantly, release by decaying toward the new target, so
 * beat/level smoothing falls to zero in silence instead of holding.
 * Snaps tiny values to exactly 0. */
function decayMusicLevels(prev, target, decay) {
  const d = decay == null ? 0.7 : Math.max(0, Math.min(0.95, decay));
  return (target || []).map((v, i) => {
    const t = clamp01(v);
    const held = clamp01(prev && prev[i]) * d;
    const out = Math.max(t, held);
    return out < 0.002 ? 0 : out;
  });
}
/** Musical-rhythm frame for a selectable effect. levels = 0..1 per
 * frequency band (left=bass), t = animation clock, opts.screenColor
 * = optional [r,g,b] average screen colour (Screen light linkage).
 * Original patterns inspired by the official effect names. Pure;
 * renderer streams via live-frame cmd 0x32. Unknown -> Dance. */
function musicColors(keys, slotFor, levels, board, effect, t, opts) {
  const b = board || { width: 15, height: 6 };
  const bands = Math.max(1, levels.length);
  const lv = levels.map(clamp01);
  const energy = lv.reduce((a, v) => a + v, 0) / bands;
  const bass = lv[0] || 0;
  const treble = lv[bands - 1] || 0;
  const time = t || 0;
  // No audio -> no light: silent/low-noise frames are all black for
  // every effect (system audio + microphone); demo bypasses via opts.
  const gate = musicGateFactor(lv, opts && opts.sensitivity, opts);
  const id = MUSIC_EFFECT_ALIASES[effect] || effect;
  const out = {};
  for (const key of keys) {
    if (key.kind !== 'key') continue;
    const band = Math.min(bands - 1, Math.floor((key.cx / b.width) * bands));
    const level = lv[band] || 0;
    const x = key.cx / b.width;               // 0..1 left->right
    const y = key.row / Math.max(1, b.height - 1); // 0 top .. 1 bottom
    let rgb;
    if (id === 'dual-heart-dance') {
      const pulse = 0.82 + bass * 0.45 + 0.06 * Math.sin(time * 4);
      const hy = (1 - y * 2) * 1.05 + 0.18;
      const left = heartField(((x - 0.27) / 0.24) / pulse, hy / pulse);
      const right = heartField(((x - 0.73) / 0.24) / pulse, hy / pulse);
      const inside = Math.min(left, right) <= 0;
      rgb = inside
        ? hslToRgb(335 + bass * 25, 1, 0.22 + bass * 0.38 + energy * 0.12)
        : hslToRgb(225, 0.85, 0.03 + energy * 0.07);
    } else if (id === 'dust-glow-spiral') {
      const dx = (x - 0.5) * 2.2, dy = (y - 0.5) * 1.4;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const arm = 0.5 + 0.5 * Math.sin(ang * 3 - r * 7 + time * (1.5 + energy * 3));
      const dust = Math.pow(arm, 6) * (0.25 + level) * Math.max(0, 1 - r * 0.55);
      rgb = hslToRgb(42 - dust * 18, 1, 0.03 + clamp01(dust) * 0.55);
    } else if (id === 'dormant-volcano') {
      const erupt = bass * 0.95 + energy * 0.25;
      const cone = Math.abs(x - 0.5) * 1.5; // mountain silhouette
      const lavaLine = 1 - cone - erupt * (1 - Math.abs(x - 0.5) * 2) * 0.75;
      if (y >= lavaLine) rgb = hslToRgb(12 + level * 32, 1, 0.16 + level * 0.42);
      else if (y > 0.82) rgb = hslToRgb(20, 0.9, 0.05 + bass * 0.12); // dormant base glow
      else rgb = hslToRgb(260, 0.5, 0.02 + treble * 0.03);            // dark smoke
    } else if (id === 'light-arrow-piercing') {
      const phase = ((x * 1.6 - time * (0.55 + energy * 0.9)) % 1 + 1) % 1;
      const chevron = Math.abs(phase - Math.abs(y - 0.5) * 0.55);
      const v = Math.pow(Math.max(0, 1 - chevron * 4.5), 2) * (0.3 + level * 0.9);
      rgb = hslToRgb(190 - v * 40, 1, 0.03 + clamp01(v) * 0.55);
    } else if (id === 'light-cocoon-resonance') {
      const d = Math.hypot((x - 0.5) * 1.7, (y - 0.5) * 1.15);
      const ring = 0.5 + 0.5 * Math.sin(d * 16 - time * (2.5 + bass * 5));
      const core = Math.max(0, 1 - d * 2.4);
      const v = clamp01(Math.pow(ring, 3) * (0.2 + energy) * Math.max(0, 1 - d) + core * bass * 0.8);
      rgb = hslToRgb(272 - v * 60, 1, 0.03 + v * 0.52);
    } else if (id === 'tuning-fork-vibration') {
      const vib = Math.sin(time * 22) * 0.012 * (0.3 + bass);
      const prong = Math.min(Math.abs(x - (0.42 + vib)), Math.abs(x - (0.58 - vib)));
      const stem = Math.abs(x - 0.5) + Math.max(0, 0.55 - y);
      const d = y < 0.62 ? prong : Math.min(prong + (y - 0.62), stem * 0.7);
      const v = Math.pow(Math.max(0, 1 - d * 16), 2) * (0.35 + bass * 0.85);
      rgb = hslToRgb(168, 1, 0.03 + clamp01(v) * 0.52 + energy * 0.04);
    } else if (id === 'firefly-trail') {
      const h1 = hash01(key.row * 31 + key.col * 7 + 1);
      const h2 = hash01(key.row * 17 + key.col * 13 + 5);
      const twinkle = Math.pow(0.5 + 0.5 * Math.sin(time * (1.5 + h1 * 3) + h2 * 40), 8);
      const drift = 0.5 + 0.5 * Math.sin(time * 0.7 + h1 * 20 + x * 4);
      const v = twinkle * drift * (0.25 + level * 1.1);
      rgb = hslToRgb(72 + h2 * 36, 1, 0.02 + clamp01(v) * 0.55);
    } else if (id === 'curvature-legacy-track') {
      const trackY = 0.5 + 0.34 * Math.sin(x * Math.PI * 2.2 + 0.6);
      const head = ((time * (0.14 + energy * 0.22)) % 1.3) - 0.15;
      const behind = head - x;
      const trail = behind >= 0 && behind < 0.45 ? Math.pow(1 - behind / 0.45, 2) : 0;
      const onTrack = Math.max(0, 1 - Math.abs(y - trackY) * 5);
      const v = clamp01(onTrack * (0.12 + trail * (0.5 + bass)) + onTrack * level * 0.25);
      rgb = hslToRgb(308 - v * 70, 1, 0.03 + v * 0.52);
    } else if (id === 'row-wave-rhythm') {
      const rowBand = lv[Math.min(bands - 1, Math.floor(y * bands))] || 0;
      const wave = 0.5 + 0.5 * Math.sin(x * 9 - time * 3.2 + key.row * 1.1);
      const v = clamp01(0.08 + wave * (0.2 + rowBand * 0.85));
      rgb = hslToRgb((y * 300 + time * 14) % 360, 1, 0.04 + v * 0.48);
    } else if (id === 'curvature-frequency-steps') {
      const step = Math.min(7, Math.floor(x * 8));
      const stepLevel = lv[Math.min(bands - 1, Math.floor(step / 8 * bands))] || 0;
      const curve = Math.sin(step / 7 * Math.PI) * 0.18;
      const top = 1 - clamp01(stepLevel + curve * stepLevel);
      rgb = y >= top
        ? hslToRgb(step * 42, 1, 0.18 + stepLevel * 0.36)
        : [0x08, 0x0a, 0x12];
    } else if (id === 'screen-light-linkage') {
      const sc = opts && Array.isArray(opts.screenColor) ? opts.screenColor : null;
      const base = sc || hslToRgb((210 - energy * 180 + time * 8) % 360, 0.9, 0.32);
      const v = 0.35 + bass * 0.65 + level * 0.25;
      const grad = 0.8 + 0.35 * (1 - Math.abs(x - 0.5) * 2);
      rgb = base.map((c) => Math.max(0, Math.min(255, Math.round(c * v * grad))));
    } else { // dance-to-the-beat (default): bouncing spectrum bars
      const heightFrac = 1 - key.row / 6;
      const lit = level >= heightFrac - 1 / 6;
      rgb = lit
        ? hslToRgb((210 - level * 210 + time * 12) % 360, 1, 0.32 + level * 0.28)
        : hslToRgb(235, 0.8, 0.03 + bass * 0.05);
    }
    out[slotFor(key)] = gate <= 0 ? [0, 0, 0]
      : gate >= 1 ? rgb
      : rgb.map((c) => Math.round(c * gate));
  }
  return out;
}
const __designExports = { hexToRgb, rgbToHex, hslToRgb, mixRgb, PRESETS, presetById, spectrumColors,
  MUSIC_EFFECTS, musicColors, musicSilenceThreshold, musicGateFactor, decayMusicLevels,
  buildPreset, serializeDesign, parseDesign, diffBytes };
if (typeof module !== 'undefined' && module.exports) module.exports = __designExports;
if (typeof window !== 'undefined') window.AK820Designs = __designExports;
