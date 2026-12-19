'use strict';
/**
 * Protocol layer for Ajazz AK820-family keyboards.
 *
 * SAFETY: the author's AK820 V2 Pro (USB wired) enumerated 2026-12-19 as
 * VID 0C45 PID 80B1, product "AJAZZ KEYBOARD", with vendor collections
 * FF68:0061 (input+output, no feature) and FF67:0061 (input+output+feature).
 * That shape + PID match the Sonix "AA/55" family (OpenKey sonix-aa55
 * catalogs 0C45:80B1; Keymotion AA docs: FF68 = 64-byte commands,
 * FF67 = screen). Identity is verified; CONFIG WRITES are not, and stay
 * disabled. AA 10 device-info read is PROVEN on the author's unit (2026-12-19,
 * reply 55 10 echoing 45 0C B1 80). Documented read-only config blocks
 * (11/12/13/14/15/16/1C/33) are implemented behind confirmation. No firmware flashing,
 * factory reset, or bootloader commands exist in this codebase.
 */

const VERIFIED_WIRED = {
  vendorId: 0x0c45, productId: 0x80b1,
  label: 'AK820 V2 Pro wired (the author, enumerated 2026-12-19)',
  verifiedForV2Pro: true, // identity only; config writes still unverified
  protocolFamily: 'sonix-aa55 (AA/55)',
  commandUsagePage: 0xff68, commandUsage: 0x0061, // 64-byte output/input reports
  screenUsagePage: 0xff67, screenUsage: 0x0061,   // screen channel; untouched here
};

const KNOWN_CANDIDATES = [
  VERIFIED_WIRED,
  // Verified on AK820 Pro by community tools. NOT verified for AK820 V2 Pro.
  { vendorId: 0x0c45, productId: 0x8009, label: 'AK820 Pro (community-verified)', verifiedForV2Pro: false },
  { vendorId: 0x0c45, productId: 0x800a, label: 'AK820 family variant (community-listed)', verifiedForV2Pro: false },
  { vendorId: 0x0c45, productId: 0xfdfd, label: 'AK820 family 2.4GHz receiver (community-listed)', verifiedForV2Pro: false },
];

function parseHexId(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.trim().toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{1,4}$/.test(cleaned)) return null;
  return parseInt(cleaned, 16);
}

function formatHexId(value) {
  return value.toString(16).toUpperCase().padStart(4, '0');
}

function describeDevice(device) {
  return {
    productName: device.productName || '(unnamed HID device)',
    vendorId: device.vendorId,
    productId: device.productId,
    vendorHex: formatHexId(device.vendorId),
    productHex: formatHexId(device.productId),
    opened: Boolean(device.opened),
    collections: (device.collections || []).map((c) => ({
      usagePage: c.usagePage,
      usage: c.usage,
      usagePageHex: formatHexId(c.usagePage),
      usageHex: formatHexId(c.usage),
      inputReports: (c.inputReports || []).map((r) => r.reportId),
      outputReports: (c.outputReports || []).map((r) => r.reportId),
      featureReports: (c.featureReports || []).map((r) => r.reportId),
    })),
  };
}

class UnverifiedWriteError extends Error {
  constructor(action) {
    super(`UNVERIFIED for AK820 V2 Pro: "${action}" is disabled until the board's VID/PID and protocol are verified. Use the official web driver meanwhile.`);
    this.name = 'UnverifiedWriteError';
    this.code = 'UNVERIFIED_WRITE_DISABLED';
  }
}

/**
 * All writes go through here. `verified` must be flipped only after the
 * exact V2 Pro hardware IDs are confirmed AND a single harmless write
 * (e.g. clock sync) is tested with the official driver available for
 * recovery. The UI must also confirm with the user before any write.
 */
function assertWriteAllowed(action, { verified = false, userConfirmed = false } = {}) {
  if (!verified) throw new UnverifiedWriteError(action);
  if (!userConfirmed) throw new Error(`Write "${action}" requires explicit user confirmation.`);
}

const writes = {
  async remapKey() { assertWriteAllowed('remapKey'); },
  async setLighting() { throw new Error('setLighting must go through the gated cmd-0x23 path (fresh read + confirm + echo + read-back) in the renderer.'); },
  async setScreenClock() { assertWriteAllowed('setScreenClock'); },
  async uploadScreenGif() { assertWriteAllowed('uploadScreenGif'); },
};

/** AA/55 read-only device-info query (command 0x10, 48-byte block).
 * Framing per Keymotion AA protocol docs + HallJoy 80B1 tester log:
 * [AA, cmd, LEN, ADDR lo, ADDR hi, 0, LAST=1, 0, data...], 64 bytes total.
 * This is a READ: it asks the keyboard to describe itself. It writes
 * nothing to flash and changes no settings. */
function buildDeviceInfoRequest() {
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = 0x10; req[2] = 48; req[6] = 1;
  return req;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/** Parse a 55 10 reply. Field layout varies between AA-family firmwares
 * (Keymotion 769 vs HallJoy HE log), so report raw hex plus best-effort
 * fields and whether our VID/PID echo (45 0C B1 80) appears. */
function parseDeviceInfoReply(bytes) {
  const b = Array.from(bytes);
  const result = { ok: b[0] === 0x55 && b[1] === 0x10, rawHex: toHex(b), length: b.length };
  if (!result.ok) return result;
  result.len = b[2];
  const echo = [0x45, 0x0c, 0xb1, 0x80];
  result.vidPidEchoFound = b.some((_, i) => echo.every((v, j) => b[i + j] === v));
  // Keymotion AA device-info layout (data block starts at byte 8):
  // [2-3] macro memory bytes, [4-7] VID/PID LE, [8-9] firmware bcdDevice,
  // [14-15] model code, [16] link (0 cable, 2 receiver), [17] battery %,
  // [18] charge state 0-2 (meaning unknown), [22-23] max screen frames,
  // [28] screen orientation (255 = no screen). Proven on the author's unit
  // 2026-12-19: VID/PID echo matched; other fields are as-documented but
  // not independently confirmed on this firmware.
  const d = b.slice(8);
  if (d.length >= 29) {
    result.fields = {
      macroMemoryBytes: d[2] | (d[3] << 8),
      vid: d[4] | (d[5] << 8),
      pid: d[6] | (d[7] << 8),
      firmwareBcd: d[8] | (d[9] << 8),
      modelCode: d[14] | (d[15] << 8),
      link: d[16],
      batteryPercent: d[17],
      chargeState: d[18],
      maxScreenFrames: d[22] | (d[23] << 8),
      screenOrientation: d[28],
    };
    result.keymotionLayout = result.fields; // back-compat
  }
  return result;
}


/** Read-only AA/55 config blocks (Keymotion AA protocol reference,
 * "What Keymotion reads and writes"). ONLY these read commands may be
 * built; write counterparts (22/23/24/25/26/32/34/50...) are refused.
 * Framing: [AA, cmd, LEN, ADDR lo, ADDR hi, 0, LAST, 0], LEN<=56,
 * data area zero for reads. Reply: [55, cmd, LEN, ADDR lo/hi, 0, LAST, 0,
 * data...]. Blocks >56 bytes travel in sequential 56-byte chunks. */
const READ_BLOCKS = [
  { cmd: 0x10, name: 'device-info', size: 48 },
  { cmd: 0x11, name: 'system-options', size: 56 },
  { cmd: 0x13, name: 'lighting-effect', size: 16 },
  { cmd: 0x12, name: 'base-keymap', size: 512 },
  { cmd: 0x16, name: 'fn-keymap', size: 512 },
  { cmd: 0x1c, name: 'factory-fn-keymap', size: 512 },
  { cmd: 0x14, name: 'per-key-colors', size: 512 },
  { cmd: 0x33, name: 'live-colors', size: 512 },
  // Macros: 400-byte pointer table + blocks; full size = macroMemoryBytes
  // from device-info, read only when that value is sane (see renderer).
  { cmd: 0x15, name: 'macros', size: 400 },
];
const READ_CMD_ALLOWLIST = new Set(READ_BLOCKS.map((b) => b.cmd));

function buildReadRequest(cmd, addr, len, last) {
  if (!READ_CMD_ALLOWLIST.has(cmd)) {
    throw new Error(`Refused: AA command 0x${cmd.toString(16)} is not a documented read; writes stay disabled.`);
  }
  if (!Number.isInteger(len) || len < 1 || len > 56) throw new Error('LEN must be 1..56');
  if (!Number.isInteger(addr) || addr < 0 || addr > 0xffff) throw new Error('ADDR out of range');
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = cmd; req[2] = len;
  req[3] = addr & 0xff; req[4] = (addr >> 8) & 0xff;
  req[6] = last ? 1 : 0;
  return req;
}

/** Chunk plan for reading `size` bytes of a block: [{addr,len,last,request}] */
function planBlockRead(cmd, size) {
  const chunks = [];
  for (let addr = 0; addr < size; addr += 56) {
    const len = Math.min(56, size - addr);
    const last = addr + len >= size;
    chunks.push({ addr, len, last, request: buildReadRequest(cmd, addr, len, last) });
  }
  return chunks;
}

/** Validate a reply against its chunk; return data bytes or null. */
function parseReadReply(bytes, cmd, addr, len) {
  const b = Array.from(bytes);
  if (b.length < 8 + len) return null;
  if (b[0] !== 0x55 || b[1] !== cmd || b[2] !== len) return null;
  if ((b[3] | (b[4] << 8)) !== addr) return null;
  return Uint8Array.from(b.slice(8, 8 + len));
}

/** Lighting effect, 16 bytes. WRITE form (Keymotion AA + OpenKey sonix-aa55
 * encoders agree): MODE R G B FF R2 G2 B2 RAINBOW BRIGHT SPEED DIR TYPE 00 AA 55.
 * READ form on the author's unit 2026-12-19: 0B FF FF FF 00 00 00 00 01 06 03 00
 * 00 00 00 00 — byte4 and tail read back 00 (RAM copy is normalised; the FF
 * driverSetting byte and AA55 tail are write-side markers, not stored), and
 * brightness read 6, above Keymotion's 1-5 / OpenKey's 0-5 for other boards.
 * So this firmware's brightness scale reaches at least 6 (likely 0-6, seven
 * steps); speed/direction ranges remain documented-only. Modes 0-19 built-in,
 * 0x80/20/21 per-key (read back as 0 per Keymotion); custom color may read
 * back FFFFFF. */
function parseEffect(bytes) {
  const b = Array.from(bytes);
  if (b.length < 16) return { ok: false };
  return {
    ok: true, mode: b[0], color: b.slice(1, 4), rainbow: b[8],
    brightness: b[9], speed: b[10], direction: b[11],
    tailOk: b[14] === 0xaa && b[15] === 0x55, rawHex: toHex(b.slice(0, 16)),
  };
}

const KEYMAP_PAGES = { 0x00: 'factory/empty', 0x01: 'mouse', 0x02: 'key', 0x03: 'consumer', 0x05: 'vendor-page5', 0x06: 'macro', 0x07: 'combination', 0x0d: 'firmware-function' };
/** Keymap layer: 128 slots x 4 bytes PAGE P1 P2 P3. Slot->physical key
 * index map for V2 Pro is NOT yet verified; report slot numbers only. */
function parseKeymap(bytes) {
  const b = Array.from(bytes);
  const slots = [];
  for (let i = 0; i + 4 <= b.length && i < 512; i += 4) {
    const e = b.slice(i, i + 4);
    if (e.every((v) => v === 0)) continue;
    slots.push({ slot: i / 4, page: e[0], pageName: KEYMAP_PAGES[e[0]] || 'unknown', bytes: e, hex: toHex(e) });
  }
  return { totalSlots: Math.min(128, Math.floor(b.length / 4)), nonZeroSlots: slots.length, slots };
}

/** Per-key / live color table: 128 entries [tag,i.e. index, R, G, B];
 * firmware uses entry only when tag == its index (per-key table). */
function parseColorTable(bytes) {
  const b = Array.from(bytes);
  let validTags = 0, lit = 0;
  const entries = [];
  for (let i = 0; i + 4 <= b.length && i < 512; i += 4) {
    const idx = i / 4, e = b.slice(i, i + 4);
    if (e[0] === idx) validTags++;
    if (e[1] || e[2] || e[3]) { lit++; entries.push({ slot: idx, tag: e[0], rgb: e.slice(1) }); }
  }
  return { validTags, litEntries: lit, entries: entries.slice(0, 140),
    allZero: b.every((v) => v === 0), allFF: b.length > 0 && b.every((v) => v === 0xff) };
}

/** Macro pointer table: first 400 bytes = 100 LE u32 block addresses
 * (0 = empty). Blocks follow at those addresses in macro memory. */
function parseMacroTable(bytes) {
  const b = Array.from(bytes);
  const pointers = [];
  for (let i = 0; i < 100 && i * 4 + 4 <= b.length; i++) {
    const addr = (b[i * 4] | (b[i * 4 + 1] << 8) | (b[i * 4 + 2] << 16) | (b[i * 4 + 3] << 24)) >>> 0;
    if (addr !== 0) pointers.push({ slot: i, addr });
  }
  return { nonEmptySlots: pointers.length, pointers };
}


/** --- v0.4: the ONE enabled write: lighting effect (cmd 0x23) ---
 * Guard: buildEffectWrite refuses every other command; ranges are clamped
 * to what is documented or observed on the author's unit (brightness 0-6
 * observed, speed 0-5 documented, direction 0-3, mode 0-19 or 20/21/0x80).
 * Unknown/reserved bytes are preserved from the fresh read except byte4
 * (=0xFF) and tail (=AA 55), which both community encoders always write
 * and which read back as 00. */
const EFFECT_WRITE_CMD = 0x23;
const EFFECT_RANGES = { brightness: [0, 6], speed: [0, 5], direction: [0, 3] };

function buildEffectBytes(current, changes) {
  const b = Uint8Array.from(current.slice(0, 16));
  if (b.length < 16) throw new Error('current effect must be 16 bytes');
  const c = { ...parseEffect(b), ...changes };
  if (![0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,0x80].includes(c.mode))
    throw new Error('mode out of documented range');
  for (const k of ['brightness','speed','direction']) {
    const [lo, hi] = EFFECT_RANGES[k];
    if (!Number.isInteger(c[k]) || c[k] < lo || c[k] > hi) throw new Error(k + ' must be ' + lo + '..' + hi);
  }
  const color = c.color || [255,255,255];
  b[0] = c.mode; b[1] = color[0] & 0xff; b[2] = color[1] & 0xff; b[3] = color[2] & 0xff;
  b[4] = 0xff; // driverSetting, always FF in both encoders; reads back 00
  // bytes 5-7 secondary color, 12 effectModeType, 13 reserved: preserved
  b[8] = c.rainbow ? 1 : 0; b[9] = c.brightness; b[10] = c.speed; b[11] = c.direction;
  b[14] = 0xaa; b[15] = 0x55;
  return b;
}

function buildEffectWriteRequest(effectBytes, cmd = EFFECT_WRITE_CMD) {
  if (cmd !== EFFECT_WRITE_CMD)
    throw new Error('Refused: only lighting-effect write 0x23 is enabled; cmd 0x' + cmd.toString(16) + ' stays disabled.');
  if (!effectBytes || effectBytes.length !== 16) throw new Error('effect must be exactly 16 bytes');
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = EFFECT_WRITE_CMD; req[2] = 16; req[6] = 1;
  req.set(effectBytes, 8);
  return req;
}

/** Echo of a write must repeat header+data byte for byte (55 23 10 ...). */
function verifyEffectEcho(reply, effectBytes) {
  const b = Array.from(reply);
  if (b[0] !== 0x55 || b[1] !== EFFECT_WRITE_CMD || b[2] !== 16) return false;
  return effectBytes.every((v, i) => b[8 + i] === v);
}

/** Read-back comparison allowing documented quirks: modes 0/20/21/0x80 all
 * read as 0; custom color reads FFFFFF; byte4/tail read 00. Everything else
 * (rainbow/brightness/speed/direction, and mode when not in the quirk set)
 * must match exactly. Returns {ok, mismatches[]}. */
function compareEffectReadback(written, readBack) {
  const w = parseEffect(written), r = parseEffect(readBack);
  const mismatches = [];
  const quirkModes = [0, 20, 21, 0x80];
  const modeOk = quirkModes.includes(w.mode) ? r.mode === 0 : r.mode === w.mode;
  if (!modeOk) mismatches.push('mode written=' + w.mode + ' read=' + r.mode);
  for (const k of ['rainbow','brightness','speed','direction'])
    if (r[k] !== w[k]) mismatches.push(k + ' written=' + w[k] + ' read=' + r[k]);
  return { ok: mismatches.length === 0, mismatches };
}

function describeEffect(bytes) {
  const e = parseEffect(bytes);
  const hex = (v) => v.toString(16).toUpperCase().padStart(2, '0');
  return 'mode=' + e.mode + ' color=#' + e.color.map(hex).join('') +
    ' rainbow=' + (e.rainbow ? 'on' : 'off') + ' brightness=' + e.brightness +
    ' speed=' + e.speed + ' direction=' + e.direction;
}

module.exports = { KNOWN_CANDIDATES, VERIFIED_WIRED, parseHexId, formatHexId, describeDevice, assertWriteAllowed, UnverifiedWriteError, writes, buildDeviceInfoRequest, parseDeviceInfoReply, toHex, READ_BLOCKS, READ_CMD_ALLOWLIST, buildReadRequest, planBlockRead, parseReadReply, parseEffect, parseKeymap, parseColorTable, parseMacroTable, EFFECT_WRITE_CMD, EFFECT_RANGES, buildEffectBytes, buildEffectWriteRequest, verifyEffectEcho, compareEffectReadback, describeEffect };
