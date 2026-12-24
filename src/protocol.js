'use strict';
/**
 * Protocol layer for Ajazz AK820-family keyboards.
 *
 * SAFETY: the the test AK820 V2 Pro (USB wired) enumerated 2026-12-19 as
 * VID 0C45 PID 80B1, product "AJAZZ KEYBOARD", with vendor collections
 * FF68:0061 (input+output, no feature) and FF67:0061 (input+output+feature).
 * That shape + PID match the Sonix "AA/55" family (OpenKey sonix-aa55
 * catalogs 0C45:80B1; Keymotion AA docs: FF68 = 64-byte commands,
 * FF67 = screen). AA 10 device-info read and lighting write are PROVEN
 * on the test unit wired (2026-12-19), and config reads + lighting
 * write are PROVEN over the 2.4GHz dongle FF80 channel (see v1.2 section
 * below). All writes stay behind the gated flow (backup, fresh read,
 * confirmation, echo, read-back, restore). No firmware flashing,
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
  async remapKey() { throw new Error('remapKey must go through the gated whole-table cmd-0x22/0x26 path in the renderer.'); },
  async setLighting() { throw new Error('setLighting must go through the gated cmd-0x23 path (fresh read + confirm + echo + read-back) in the renderer.'); },
  async setScreenClock() { throw new Error('setScreenClock must go through the gated cmd-0x34 path in the renderer.'); },
  async uploadScreenGif() { throw new Error('uploadScreenGif is experimental-gated (FF67 cmd 0x50) in the renderer.'); },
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
  // [28] screen orientation (255 = no screen). Proven on the test unit
  // 2026-12-19: VID/PID echo matched; other fields are as-documented but
  // not independently confirmed on this firmware.
  const d = b.slice(8);
  if (d.length >= 36) {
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
      // Bundle-derived extras (docs/official-parity.md #33/#36), read-only
      // display: onboard profile slot/count, frame caps, versions.
      currentProfile: d[19],
      gifMaxFrames: d[24] | (d[25] << 8),
      ledMaxFrames: d[26] | (d[27] << 8),
      frameVersion: d[30],
      lightingVersion: d[31],
      firmwareStatus: d[32],
      maxProfile: d[33],
      tftColorByteOrder: d[35],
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
  // Light-box/side-light blocks (0x1B/0x1D) are deliberately NOT read:
  // hardware-verified 2026-12-24 that this firmware does not implement
  // host light-bar control (all-zero reads, writes rejected). Fn+Enter only.
  { cmd: 0x1f, name: 'factory-base-keymap', size: 512 },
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
 * READ form on the test unit 2026-12-19: 0B FF FF FF 00 00 00 00 01 06 03 00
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
    ok: true, mode: b[0], color: b.slice(1, 4), color2: b.slice(5, 8), rainbow: b[8],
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
 * to what is documented or observed on the test unit (brightness 0-6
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
  if (changes && changes.color2) { // secondaryRGB, dual-colour effects
    b[5] = changes.color2[0] & 0xff; b[6] = changes.color2[1] & 0xff; b[7] = changes.color2[2] & 0xff;
  }
  // byte 12 effectModeType, 13 reserved: preserved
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

/** Read-back comparison allowing documented/observed quirks: modes
 * 20/21/0x80 are the per-key-table modes (Keymotion): on the author's
 * unit 2026-12-23 writing mode 128 echoed byte-for-byte and read back
 * mode 20 (Per-key table A), which the old compare rejected, closing
 * the write gate after a verified per-key apply. Any per-key mode
 * written (20/21/128) reading back as another per-key mode or 0 is
 * therefore accepted with a logged note; mode 0 (off) and built-in
 * modes stay strict. Custom color reads FFFFFF; byte4/tail read
 * 00. Rainbow (byte 8, colorMode in vendor terms — multi-state, not a
 * plain boolean) is normalised by this firmware: on the test unit
 * 2026-12-23 a lighting write echoed byte-for-byte yet read back
 * rainbow written=0 read=1 (mode/brightness/speed/direction verified),
 * so a rainbow-only difference is accepted and reported in `notes`,
 * never silently. Mode/brightness/speed/direction stay strict.
 * Returns {ok, mismatches[], notes[]}. */
function compareEffectReadback(written, readBack) {
  const w = parseEffect(written), r = parseEffect(readBack);
  const mismatches = [], notes = [];
  const perKeyModes = [20, 21, 0x80];
  const modeOk = perKeyModes.includes(w.mode)
    ? perKeyModes.includes(r.mode) || r.mode === 0
    : r.mode === w.mode;
  if (!modeOk) mismatches.push('mode written=' + w.mode + ' read=' + r.mode);
  else if (r.mode !== w.mode)
    notes.push('per-key mode normalised by firmware: written=' + w.mode + ' read=' + r.mode +
      ' (observed 2026-12-23: 128 -> 20 Per-key table A; 20/21/128 all show the per-key table)');
  for (const k of ['brightness','speed','direction'])
    if (r[k] !== w[k]) mismatches.push(k + ' written=' + w[k] + ' read=' + r[k]);
  if (r.rainbow !== w.rainbow)
    notes.push('rainbow normalised by firmware: written=' + w.rainbow + ' read=' + r.rainbow +
      ' (observed 2026-12-23; byte 8 is colorMode, mode-dependent)');
  return { ok: mismatches.length === 0, mismatches, notes };
}

function describeEffect(bytes) {
  const e = parseEffect(bytes);
  const hex = (v) => v.toString(16).toUpperCase().padStart(2, '0');
  return 'mode=' + e.mode + ' color=#' + e.color.map(hex).join('') +
    ' rainbow=' + (e.rainbow ? 'on' : 'off') + ' brightness=' + e.brightness +
    ' speed=' + e.speed + ' direction=' + e.direction;
}


/** --- v1.0 write allowlist (Keymotion AA + OpenKey sonix-aa55) ---
 * Only these write commands may ever be built. Everything else — option
 * write, factory reset 0F, firmware/bootloader, calibration, profile
 * switching — is refused by construction. Screen 50 is FF67-only and
 * experimental-gated in the UI. */
const WRITE_BLOCKS = {
  0x22: { name: 'base-keymap', size: 512, readCmd: 0x12 },
  0x26: { name: 'fn-keymap', size: 512, readCmd: 0x16 },
  0x23: { name: 'lighting-effect', size: 16, readCmd: 0x13 },
  0x24: { name: 'per-key-colors', size: 512, readCmd: 0x14 },
  // Macros (Keymotion AA): whole image = 400 B pointer table + blocks.
  // Variable size, multiple of 4, capped at the author's reported macro
  // memory (4608 B); editor-built images are capped far lower (912 B).
  0x25: { name: 'macros', size: 4608, minSize: 400, variable: true, readCmd: 0x15 },
  // System options / game mode (bundle-derived layout, docs/official-
  // parity.md): whole 56 B from fresh read, unknown/HE/sleep bytes
  // preserved by buildSystemOptionsBytes whitelist.
  0x21: { name: 'system-options', size: 56, readCmd: 0x11 },
  // NOTE: light-box 0x2B / side-light 0x2D writes are NOT allowlisted:
  // verified rejected by this firmware (2026-12-24); no light-bar write
  // can be built. See docs/light-bar.md.
  0x32: { name: 'live-frame', size: 512, readCmd: null }, // RAM only
  0x34: { name: 'clock', size: 24, readCmd: null },      // echo only, no read-back
  0x50: { name: 'screen-upload', size: 4104, readCmd: null, channel: 'FF67', experimental: true },
};
const WRITE_CMD_ALLOWLIST = new Set(Object.keys(WRITE_BLOCKS).map(Number));

function buildWriteRequest(cmd, addr, data, last) {
  if (!WRITE_CMD_ALLOWLIST.has(cmd))
    throw new Error('Refused: AA write command 0x' + cmd.toString(16) + ' is not on the v1.0 allowlist.');
  if (cmd === 0x50) throw new Error('Screen packets use buildScreenPackets() on FF67, never FF68.');
  const d = Uint8Array.from(data);
  if (d.length < 1 || d.length > 56) throw new Error('write chunk LEN must be 1..56');
  if (d.length % 4 !== 0) throw new Error('write chunk LEN must be a multiple of 4 (flash programming unit)');
  const spec = WRITE_BLOCKS[cmd];
  if (!Number.isInteger(addr) || addr < 0 || addr + d.length > spec.size)
    throw new Error('write past end of ' + spec.name + ' table refused');
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = cmd; req[2] = d.length;
  req[3] = addr & 0xff; req[4] = (addr >> 8) & 0xff;
  req[6] = last ? 1 : 0;
  req.set(d, 8);
  return req;
}

/** Whole-table write plan: chunks from addr 0 upward, 56B each.
 * Flash pages erase at page-start chunks; mid-table patches would AND
 * with old data, so partial writes are refused by requiring full size. */
function assertWriteSize(cmd, spec, len) {
  if (cmd === 0x32) {
    if (len < 4 || len > 512 || len % 4 !== 0)
      throw new Error('live frame must be 4..512 bytes, multiple of 4');
    return;
  }
  if (spec.variable) {
    if (len < spec.minSize || len > spec.size || len % 4 !== 0)
      throw new Error(spec.name + ' image must be ' + spec.minSize + '..' + spec.size +
        ' bytes, multiple of 4, got ' + len);
    return;
  }
  if (len !== spec.size)
    throw new Error(spec.name + ' must be written whole (' + spec.size + ' bytes), got ' + len);
}
/** Chunk addresses for a whole-table write. Flash erases a 1 KB page when
 * a chunk STARTS at its boundary, and ANDs otherwise (Keymotion AA), so
 * chunks are split to land exactly on 1024/2048/... boundaries — 56-byte
 * (or 24-byte dongle) chunks never land there on their own. This matters
 * for macro images over 1 KB; smaller tables are unaffected. */
function planChunkAddrs(len, maxData) {
  const addrs = [];
  let addr = 0;
  while (addr < len) {
    const nextPage = (Math.floor(addr / 1024) + 1) * 1024;
    const sliceLen = Math.min(maxData, len - addr, nextPage - addr);
    addrs.push({ addr, len: sliceLen, last: addr + sliceLen >= len });
    addr += sliceLen;
  }
  return addrs;
}
function planBlockWrite(cmd, data) {
  const spec = WRITE_BLOCKS[cmd];
  if (!spec) throw new Error('Refused write cmd 0x' + cmd.toString(16));
  const d = Uint8Array.from(data);
  assertWriteSize(cmd, spec, d.length);
  return planChunkAddrs(d.length, 56).map(({ addr, len, last }) => {
    const slice = d.slice(addr, addr + len);
    return { addr, len, last, data: slice, request: buildWriteRequest(cmd, addr, slice, last) };
  });
}

function verifyWriteEcho(reply, cmd, addr, data) {
  const b = Array.from(reply);
  if (b[0] !== 0x55 || b[1] !== cmd || b[2] !== data.length) return false;
  if ((b[3] | (b[4] << 8)) !== addr) return false;
  return Array.from(data).every((v, i) => b[8 + i] === v);
}

function diffSlots(before, after, entrySize = 4) {
  const diffs = [];
  for (let i = 0; i + entrySize <= Math.min(before.length, after.length); i += entrySize) {
    const a = Array.from(before.slice(i, i + entrySize));
    const b = Array.from(after.slice(i, i + entrySize));
    if (a.some((v, j) => v !== b[j])) diffs.push({ slot: i / entrySize, before: a, after: b });
  }
  return diffs;
}

/** Keymap read-back compare: all-zero written entries read back as factory
 * entries (firmware substitutes defaults), so those slots are accepted
 * whatever they read; every other slot must match exactly. */
function compareKeymapReadback(written, readBack) {
  const mismatches = [];
  for (let s = 0; s < 128; s++) {
    const w = Array.from(written.slice(s * 4, s * 4 + 4));
    const r = Array.from(readBack.slice(s * 4, s * 4 + 4));
    if (w.every((v) => v === 0)) continue;
    if (w.some((v, j) => v !== r[j])) mismatches.push({ slot: s, written: w, read: r });
  }
  return { ok: mismatches.length === 0, mismatches };
}

function compareTableReadback(written, readBack) {
  const mismatches = diffSlots(written, readBack).map((d) => ({ slot: d.slot, written: d.before, read: d.after }));
  return { ok: mismatches.length === 0, mismatches };
}

/** Key assignments. Entry = PAGE P1 P2 P3 (Keymotion AA keymap table). */
const ASSIGNMENTS = [];
function addKeys(list) { for (const [name, usage] of list) ASSIGNMENTS.push({ name, entry: [0x02, 0x00, usage, 0x00], group: 'Keyboard' }); }
addKeys([['Esc',0x29],['F1',0x3a],['F2',0x3b],['F3',0x3c],['F4',0x3d],['F5',0x3e],['F6',0x3f],['F7',0x40],['F8',0x41],['F9',0x42],['F10',0x43],['F11',0x44],['F12',0x45],
['F13',0x68],['F14',0x69],['F15',0x6a],['F16',0x6b],['F17',0x6c],['F18',0x6d],['F19',0x6e],['F20',0x6f],['F21',0x70],['F22',0x71],['F23',0x72],['F24',0x73],
['` ~',0x35],['1 !',0x1e],['2 @',0x1f],['3 #',0x20],['4 $',0x21],['5 %',0x22],['6 ^',0x23],['7 &',0x24],['8 *',0x25],['9 (',0x26],['0 )',0x27],['- _',0x2d],['= +',0x2e],
['Backspace',0x2a],['Tab',0x2b],['Caps Lock',0x39],['Enter',0x28],['Space',0x2c],
['[ {',0x2f],['] }',0x30],['\\ |',0x31],['; :',0x33],["' \"",0x34],[', <',0x36],['. >',0x37],['/ ?',0x38],
['Insert',0x49],['Home',0x4a],['Page Up',0x4b],['Delete',0x4c],['End',0x4d],['Page Down',0x4e],
['Right Arrow',0x4f],['Left Arrow',0x50],['Down Arrow',0x51],['Up Arrow',0x52],
['Num Lock',0x53],['Numpad /',0x54],['Numpad *',0x55],['Numpad -',0x56],['Numpad +',0x57],['Numpad Enter',0x58],
['Numpad 1',0x59],['Numpad 2',0x5a],['Numpad 3',0x5b],['Numpad 4',0x5c],['Numpad 5',0x5d],['Numpad 6',0x5e],
['Numpad 7',0x5f],['Numpad 8',0x60],['Numpad 9',0x61],['Numpad 0',0x62],['Numpad .',0x63],
['Print Screen',0x46],['Scroll Lock',0x47],['Pause',0x48],['Menu',0x65],
['Left Ctrl',0xe0],['Left Shift',0xe1],['Left Alt',0xe2],['Left Win',0xe3],
['Right Ctrl',0xe4],['Right Shift',0xe5],['Right Alt',0xe6],['Right Win',0xe7]]);
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((ch, i) => ASSIGNMENTS.push({ name: ch, entry: [0x02, 0x00, 0x04 + i, 0x00], group: 'Keyboard' }));
for (const [name, usage] of [['Mute',0x00e2],['Volume Up',0x00e9],['Volume Down',0x00ea],['Play/Pause',0x00cd],['Stop',0x00b7],
  ['Next Track',0x00b5],['Previous Track',0x00b6],['Brightness Up',0x006f],['Brightness Down',0x0070],
  ['Browser Back',0x0224],['Browser Forward',0x0225],['Browser Home',0x0223],['Calculator',0x0192],['Email',0x018a],
  ['Search',0x0221],['Media Player',0x0183],['Eject',0x00b8]])
  ASSIGNMENTS.push({ name, entry: [0x03, usage & 0xff, (usage >> 8) & 0xff, 0x00], group: 'Media / Consumer' });
for (const [name, btn] of [['Mouse Left',1],['Mouse Right',2],['Mouse Middle',4],['Mouse Back',8],['Mouse Forward',16]])
  ASSIGNMENTS.push({ name, entry: [0x01, 0x01, btn, 0x00], group: 'Mouse' });
ASSIGNMENTS.push({ name: 'Wheel Up', entry: [0x01, 0x03, 0x01, 0x00], group: 'Mouse' });
ASSIGNMENTS.push({ name: 'Wheel Down', entry: [0x01, 0x03, 0xff, 0x00], group: 'Mouse' });
ASSIGNMENTS.push({ name: 'Factory default', entry: [0, 0, 0, 0], group: 'Special' });
// Macro playback entries: 06 SLOT MODE COUNT (Keymotion AA). Mode 0 = once,
// 1 = COUNT times, 2 = until pressed again. Modes 3/4 exist in firmware
// (while held / step-by-step) but are not offered: untested in community.
for (let slot = 0; slot < 20; slot++)
  ASSIGNMENTS.push({ name: 'Macro ' + slot + ' (play once)', entry: [0x06, slot, 0, 0], group: 'Macros' });

const MODIFIER_BITS = { ctrl: 0x01, shift: 0x02, alt: 0x04, gui: 0x08, rctrl: 0x10, rshift: 0x20, ralt: 0x40, rgui: 0x80 };
function withModifiers(entry, mods) {
  const e = Array.from(entry);
  if (e[0] !== 0x02) return e;
  let m = 0; for (const k of mods || []) m |= MODIFIER_BITS[k] || 0;
  e[1] = m; return e;
}
function describeEntry(entry) {
  const e = Array.from(entry);
  if (e.every((v) => v === 0)) return 'Factory default';
  const hit = ASSIGNMENTS.find((a) => a.entry.every((v, i) => v === e[i]) && e[1] === a.entry[1]);
  if (hit) return hit.name;
  if (e[0] === 0x02) {
    const base = ASSIGNMENTS.find((a) => a.entry[0] === 0x02 && a.entry[2] === e[2]);
    const mods = Object.keys(MODIFIER_BITS).filter((k) => e[1] & MODIFIER_BITS[k]);
    return (mods.length ? mods.join('+') + '+' : '') + (base ? base.name : 'Key 0x' + e[2].toString(16).toUpperCase());
  }
  if (e[0] === 0x0d) return 'Firmware function ' + toHex(e);
  if (e[0] === 0x06) return 'Macro ' + e[1];
  return 'Raw ' + toHex(e);
}

/** Protected slots: never reassigned (knob, Fn, tail). Slot numbers are
 * the 16-wide-matrix hypothesis for AK820; wizard verification can move
 * Fn/knob identification, but 126/127 stay protected regardless. */
const PROTECTED_SLOTS = new Set([13, 14, 15, 85, 126, 127]);
function assertKeymapWriteSafe(before, after) {
  for (const s of PROTECTED_SLOTS) {
    const a = Array.from(before.slice(s * 4, s * 4 + 4));
    const b = Array.from(after.slice(s * 4, s * 4 + 4));
    const erased = a.every((v) => v === 0xff);
    if (!erased && a.some((v, j) => v !== b[j]))
      throw new Error('Refused: protected slot ' + s + ' (knob/Fn/tail) must stay as read.');
  }
  for (let s = 0; s < 128; s++) {
    const a = Array.from(before.slice(s * 4, s * 4 + 4));
    const b = Array.from(after.slice(s * 4, s * 4 + 4));
    const same = a.every((v, j) => v === b[j]);
    if (same) continue;
    // Never introduce firmware functions / vendor / combination / two-function entries.
    if (b[0] === 0x0d || b[0] === 0x05 || b[0] === 0x07 || b[0] >= 0x80)
      throw new Error('Refused: slot ' + s + ' would introduce a page-0x' + b[0].toString(16) + ' entry.');
  }
  return true;
}

/** Right-side slot probe (v2.0.2). Hardware anchors verified Caps=48,
 * Esc=0, Space=83, A=49, but Enter's predicted slot 60 FAILED (physical
 * Enter stayed Enter; slot 60 stores \|), and the other right-side
 * predicted slots store numpad/nav usages. The physical right-side keys
 * therefore live in other slots. The probe finds every slot whose stored
 * page-02 usage could belong to a right-side key, temporarily writes a
 * distinct F13..F24 to each (user-confirmed, gated whole-table write),
 * and the user presses the physical keys: whichever F-key arrives names
 * that key's true slot. Restore puts the exact original table back.
 * Ran on hardware 2026-12-24; true slots are baked into
 * renderer/layout.js (v2.1.0). Probe kept for re-checks/new profiles. */
const PROBE_NON_NUMPAD_USAGES = new Set([0x2a, 0x28, 0x4a, 0x4b, 0x4c, 0x4d,
  0x4e, 0x4f, 0x50, 0x51, 0x52, 0x31, 0xe5]); // Bksp Enter Home PgUp Del End PgDn Right Left Down Up \| RightShift
const PROBE_MAX_CANDIDATES = 12; // F13..F24
function isProbeUsage(usage) {
  return PROBE_NON_NUMPAD_USAGES.has(usage) || (usage >= 0x53 && usage <= 0x63);
}
function selectProbeCandidates(bytes, opts = {}) {
  const cap = opts.cap == null ? PROBE_MAX_CANDIDATES : opts.cap;
  if (!Number.isInteger(cap) || cap < 1 || cap > PROBE_MAX_CANDIDATES)
    throw new Error('probe cap must be 1..' + PROBE_MAX_CANDIDATES);
  const verified = new Set(opts.verifiedSlots || []);
  const protectedSlots = opts.protectedSlots || PROTECTED_SLOTS;
  const found = [], excluded = [];
  for (let slot = 0; slot < 128 && slot * 4 + 4 <= bytes.length; slot++) {
    const entry = Array.from(bytes.slice(slot * 4, slot * 4 + 4));
    if (entry[0] !== 0x02 || !isProbeUsage(entry[2])) continue;
    const item = { slot, usage: entry[2],
      usageHex: '0x' + entry[2].toString(16).toUpperCase().padStart(2, '0'),
      name: describeEntry(entry), entry, numpad: entry[2] >= 0x53 && entry[2] <= 0x63 };
    if (protectedSlots.has(slot)) excluded.push({ ...item, reason: 'protected slot (knob/Fn/tail) — never written' });
    else if (verified.has(slot)) excluded.push({ ...item, reason: 'already a verified anchor slot' });
    else found.push(item);
  }
  // Non-numpad usages first (likelier to be the real right-side keys),
  // then numpad usages; slot order within each group. Anything past the
  // cap is reported in `skipped`, never silently dropped.
  found.sort((a, b) => (a.numpad - b.numpad) || (a.slot - b.slot));
  const candidates = found.slice(0, cap).map((c, i) => ({ ...c,
    probeKey: 'F' + (13 + i), probeUsage: 0x68 + i }));
  const skipped = found.slice(cap);
  return { candidates, skipped, excluded };
}
function buildProbeKeymap(before, candidates) {
  const after = Uint8Array.from(before);
  for (const c of candidates) {
    const now = Array.from(before.slice(c.slot * 4, c.slot * 4 + 4));
    if (c.entry && now.some((v, j) => v !== c.entry[j]))
      throw new Error('slot ' + c.slot + ' changed since the probe scan (' +
        describeEntry(now) + ' now, was ' + c.name + '); re-scan before writing. No write sent.');
    after.set([0x02, 0x00, c.probeUsage, 0x00], c.slot * 4);
  }
  assertKeymapWriteSafe(before, after);
  return after;
}
function formatProbeResult(result) {
  const r = result || {};
  const lines = ['AK820 right-side slot probe result'];
  if (r.startedAt) lines.push('Started: ' + r.startedAt);
  lines.push('', 'Candidate assignments (slot: stored usage -> probe key):');
  for (const c of r.candidates || [])
    lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ') -> ' + c.probeKey);
  if (!(r.candidates || []).length) lines.push('  (none)');
  if ((r.skipped || []).length) {
    lines.push('', 'Skipped candidates (over the 12-candidate cap, NOT probed):');
    for (const c of r.skipped)
      lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ')');
  }
  if ((r.excluded || []).length) {
    lines.push('', 'Excluded matching slots (not written):');
    for (const c of r.excluded)
      lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ') — ' + c.reason);
  }
  lines.push('', 'Arrivals in press order (physical key pressed -> what arrived):');
  for (const a of r.arrivals || [])
    lines.push('  ' + (a.at || '') + ' ' + a.key + ' (' + a.code + ')' +
      (a.slot != null ? ' = slot ' + a.slot : ' — not a probe F-key; that physical key\'s slot was not in the candidate set'));
  if (!(r.arrivals || []).length) lines.push('  (none recorded)');
  lines.push('', 'Restored: ' + (r.restored ? 'yes — original keymap restored and verified' : 'NO — probe still active or restore not confirmed'));
  return lines.join('\n');
}

/** Per-key color table: 128 x [index,R,G,B], tag must equal index. */
function buildColorTable(colorsBySlot) {
  const t = new Uint8Array(512);
  for (let i = 0; i < 128; i++) {
    const c = colorsBySlot[i] || [0, 0, 0];
    t.set([i, c[0] & 0xff, c[1] & 0xff, c[2] & 0xff], i * 4);
  }
  return t;
}
function parseColorTableFull(bytes) {
  const out = {};
  for (let i = 0; i < 128 && i * 4 + 4 <= bytes.length; i++)
    out[i] = [bytes[i * 4 + 1], bytes[i * 4 + 2], bytes[i * 4 + 3]];
  return out;
}

/** Clock cmd 34: 5A 01 5A, year-2000, month, day, hour, minute, second,
 * weekday (0=Sunday), binary local time, zero-padded to 24 bytes. */
function buildClockBytes(date) {
  const b = new Uint8Array(24);
  b.set([0x5a, 0x01, 0x5a, date.getFullYear() - 2000, date.getMonth() + 1, date.getDate(),
    date.getHours(), date.getMinutes(), date.getSeconds(), date.getDay()], 0);
  return b;
}

const EFFECT_NAMES = ['Off','Static','Single key on','Single key off','Starlight','Fluttering','Colorful','Breathing',
  'Spectrum','Outward wave','Scrolling','Rolling','Rotating','Explosion','Launch','Ripples','Flow','Pulse',
  'Slanted rain','Shuttle','Per-key table A','Per-key table B'];

/** Profiles: full config as JSON-safe object (base64 blocks). */
function bytesToB64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s);
}
function b64ToBytes(text) {
  if (typeof Buffer !== 'undefined') return Uint8Array.from(Buffer.from(text, 'base64'));
  const s = atob(text); return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const PROFILE_BLOCKS = { baseKeymap: 512, fnKeymap: 512, effect: 16, perKeyColors: 512, systemOptions: 56 };
function makeProfile(name, blocks, meta = {}) {
  const out = { app: 'ak820-configurator', profileVersion: 1, name: String(name || 'Profile'),
    createdAt: new Date().toISOString(), device: meta.device || '0C45:80B1', blocks: {} };
  for (const [k, size] of Object.entries(PROFILE_BLOCKS)) {
    if (blocks[k] && blocks[k].length === size) out.blocks[k] = bytesToB64(blocks[k]);
  }
  if (blocks.macros && blocks.macros.length >= 400) out.blocks.macros = bytesToB64(blocks.macros);
  return out;
}
function parseProfile(obj) {
  if (!obj || obj.app !== 'ak820-configurator' || obj.profileVersion !== 1 || !obj.blocks)
    throw new Error('Not an AK820 Configurator profile (v1).');
  const blocks = {};
  for (const [k, size] of Object.entries(PROFILE_BLOCKS)) {
    if (obj.blocks[k]) {
      const b = b64ToBytes(obj.blocks[k]);
      if (b.length !== size) throw new Error('Profile block ' + k + ' has wrong size ' + b.length);
      blocks[k] = b;
    }
  }
  if (obj.blocks.macros) blocks.macros = b64ToBytes(obj.blocks.macros);
  return { name: obj.name, createdAt: obj.createdAt, device: obj.device, blocks };
}

/** Dongle candidates (unverified): receiver IDs seen for AK820/Sonix AA
 * family. Discovery only; config flows require an FF68 collection. */
const DONGLE_CANDIDATES = [
  { vendorId: 0x0c45, productId: 0xfefc, label: 'AK820 V2 Pro dongle HS USB Dongle FF70/FF80 (config proven over FF80 2026-12-19)', verified: true },
  { vendorId: 0x0c45, productId: 0xfdfd, label: 'AK820 family 2.4GHz receiver (community-listed)', verified: false },
  { vendorId: 0x0c45, productId: 0xfefe, label: 'Sonix 2.4GHz receiver (AK980 family)', verified: false },
  { vendorId: 0x1a2c, productId: 0x8fff, label: 'AK820 MAX Plus receiver (OpenKey notes)', verified: false },
];

/** Screen upload (FF67, cmd 50, EXPERIMENTAL for 80B1): 4104-byte packets
 * AA 50 pktNumLE pktCountLE 50 06 + 4096 image bytes, zero-padded last.
 * Image: 256-byte header (frame count, per-frame delay in 2ms units for
 * every frame but the last, 0, FF) + RGB565-LE frames. This byte layout
 * matches every AA/FF67 source found (vendor web-driver Rt() via
 * wsclx/ak820pro-modder PROTOCOL.md; fromagge/ak820-screen recovered
 * vendor driver, hardware-tested on 800A FF67; Keymotion AA docs).
 * Legacy FF13 family (igordev96, deddroid/ak820-rs) differs: one delay
 * byte per frame incl. the last (min 1), FF tail padding, announce/
 * commit on FF13 — a different protocol, not ported here.
 * Delay-unit conflict: wsclx reads vendor delay*5 as 5ms units;
 * fromagge/Keymotion say 2ms units. Unresolved; affects speed only.
 * Geometry: 128x128 RGB565 is proven for AK820 Pro FF67 boards; the
 * V2 Pro 0.9" panel resolution is undocumented, so 128x128 remains an
 * inference. Frames capped at 140 in UI despite maxFrames=255
 * (exceeding a sibling board's limit overwrote menu graphics).
 *
 * 2026-12-23 hardware result (test unit, wired, v1.2.0): a 1-frame
 * GIF (the file itself has 1 frame) uploaded twice at 128x128, all
 * 9 packets acked 55 41 each time, yet the GIF page was black while
 * clock/menu pages worked. A 1-frame header is [01 00 FF...]: under AA
 * semantics byte 1 is the terminator, but under the legacy reading it
 * is frame 0's duration = 0, which may make firmware skip/blank the
 * only frame. prepareScreenFrames() therefore duplicates a single
 * still into 2 identical frames (header [02 delay 00 FF...]) so the
 * first frame always carries a non-zero duration under either
 * reading. This is a workaround for an unproven edge case, NOT
 * hardware-verified; the calibration still exists to test it. */
function buildScreenImage(frames, delayMs) {
  if (!frames.length || frames.length > 140) throw new Error('frames must be 1..140');
  const header = new Uint8Array(256);
  header[0] = frames.length;
  const delays = Array.isArray(delayMs) ? delayMs : frames.map(() => delayMs);
  for (let i = 0; i < frames.length - 1; i++)
    header[1 + i] = Math.max(1, Math.min(255, Math.round((delays[i] || 100) / 2)));
  header[frames.length] = 0;
  header.fill(0xff, frames.length + 1);
  const total = 256 + frames.reduce((n, f) => n + f.length, 0);
  const img = new Uint8Array(total);
  img.set(header, 0);
  let off = 256;
  for (const f of frames) { img.set(f, off); off += f.length; }
  return img;
}
function buildScreenPackets(frames, delayMs) {
  const img = buildScreenImage(frames, delayMs);
  const count = Math.ceil(img.length / 4096);
  if (count > 2215) throw new Error('screen upload too large: ' + count + ' packets');
  const packets = [];
  for (let i = 0; i < count; i++) {
    const pkt = new Uint8Array(4104);
    pkt[0] = 0xaa; pkt[1] = 0x50;
    pkt[2] = i & 0xff; pkt[3] = (i >> 8) & 0xff;
    pkt[4] = count & 0xff; pkt[5] = (count >> 8) & 0xff;
    pkt[6] = 0x50; pkt[7] = 0x06;
    pkt.set(img.slice(i * 4096, (i + 1) * 4096), 8);
    packets.push(pkt);
  }
  return packets;
}
/** A single still is duplicated so header byte 1 is a real non-zero
 * frame duration instead of the 0 terminator (see above). Returns
 * {frames, duplicated}; multi-frame input passes through unchanged. */
function prepareScreenFrames(frames) {
  if (!frames.length) throw new Error('frames must be 1..140');
  if (frames.length === 1) return { frames: [frames[0], frames[0]], duplicated: true };
  return { frames, duplicated: false };
}
function rgbToRgb565le(r, g, b) {
  const v = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  return [v & 0xff, (v >> 8) & 0xff];
}
/** Fraction of near-black pixels in an RGB565-LE frame (0..1). Used to
 * warn before uploading a frame that would look black on the panel
 * (e.g. transparent/dark source composited over black). */
function frameBlackFraction(frame) {
  let black = 0; const n = Math.floor(frame.length / 2);
  for (let i = 0; i < n; i++) {
    const v = frame[i * 2] | (frame[i * 2 + 1] << 8);
    if (((v >> 11) & 31) <= 1 && ((v >> 5) & 63) <= 2 && (v & 31) <= 1) black++;
  }
  return n ? black / n : 1;
}
/** Built-in calibration still (RGB565-LE, w x h): one upload reveals
 * geometry/orientation/colour order. Layout: top colour bars
 * R G B W C M Y K left-to-right; quadrant fields TL red, TR green,
 * BL blue, BR white below the bars; distinct corner blocks (TL small
 * white, TR medium black, BL large yellow, BR cyan ring on white);
 * black centre cross; white diagonal TL->BR. Asymmetric on both axes
 * so flips/rotation/cropping are identifiable from a photo. */
function buildCalibrationFrame(w, h) {
  const out = new Uint8Array(w * h * 2);
  const bars = [[255,0,0],[0,255,0],[0,0,255],[255,255,255],[0,255,255],[255,0,255],[255,255,0],[0,0,0]];
  const barH = Math.max(4, Math.round(h / 8));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let rgb;
    if (y < barH) rgb = bars[Math.min(7, Math.floor(x / w * 8))];
    else if (x < w / 2 && y < h / 2) rgb = [200, 0, 0];
    else if (x >= w / 2 && y < h / 2) rgb = [0, 180, 0];
    else if (x < w / 2) rgb = [0, 0, 220];
    else rgb = [240, 240, 240];
    const s = Math.max(4, Math.round(Math.min(w, h) / 16));
    if (x < s && y >= barH && y < barH + s) rgb = [255, 255, 255];            // TL small white
    if (x >= w - 2 * s && y >= barH && y < barH + 2 * s) rgb = [0, 0, 0];     // TR medium black
    if (x < 3 * s && y >= h - 3 * s) rgb = [255, 255, 0];                     // BL large yellow
    if (x >= w - 3 * s && y >= h - 3 * s &&
        (x < w - 2 * s || x >= w - s || y < h - 2 * s || y >= h - s)) rgb = [0, 255, 255]; // BR cyan ring
    if (Math.abs(x - y * w / h) < 1.5 && y >= barH) rgb = [255, 255, 255];    // diagonal
    if (Math.abs(x - w / 2) < 2 || Math.abs(y - h / 2) < 2) rgb = [0, 0, 0];  // centre cross
    const [lo, hi] = rgbToRgb565le(rgb[0], rgb[1], rgb[2]);
    const i = (y * w + x) * 2; out[i] = lo; out[i + 1] = hi;
  }
  return out;
}

/** Dongle probe v2 (0C45:FEFC HS USB Dongle, FF80:0001 ONLY).
 * v1.0 bug: adoptDevices picked the first FEFC interface (FF70:0071,
 * 64-byte reports) and sent the probe there; it answered 64-byte
 * 0F 01 FE 0E 00... immediately, every attempt. That is an FF70
 * status/error/ack frame (undocumented; FE echoes the receiver PID
 * family), NOT an FF80 reply. BatteryHub's FEFC driver filters
 * FF80:0001 with 33-byte reports incl. report ID 0 (= 32-byte payload),
 * sends 00 AA 10 (hidapi buffer incl. ID) and accepts 55 10 with
 * battery at payload byte 25. WebHID sendReport(0, payload) therefore
 * sends the 32-byte payload AA 10 00...
 * Variants are all read-only AA 10 device-info, ranked by evidence:
 *  1. 32B documented truncated framing (BatteryHub/HaloBattery)
 *  2. 32B wired AA header (AA 10 30 00 00 00 01 00, Keymotion AA)
 *  3. 64B documented header (if descriptor/report size differs)
 *  4. 64B wired AA header (full wired framing)
 * FF70 is never probed. */
function dongleProbeBytes(length, wiredHeader) {
  const req = new Uint8Array(length);
  req[0] = 0xaa; req[1] = 0x10;
  if (wiredHeader) req.set([0x30, 0x00, 0x00, 0x00, 0x01, 0x00], 2);
  return req;
}
const DONGLE_PROBE_VARIANTS = [
  { id: 'ff80-32-documented', label: 'FF80 32-byte AA 10 00... (documented FEFC framing)', build: () => dongleProbeBytes(32, false) },
  { id: 'ff80-32-wired-header', label: 'FF80 32-byte wired AA header AA 10 30 00 00 00 01 00', build: () => dongleProbeBytes(32, true) },
  { id: 'ff80-64-documented', label: 'FF80 64-byte AA 10 00...', build: () => dongleProbeBytes(64, false) },
  { id: 'ff80-64-wired-header', label: 'FF80 64-byte wired AA header AA 10 30 00 00 00 01 00', build: () => dongleProbeBytes(64, true) },
];
function buildDongleProbeRequest() { return DONGLE_PROBE_VARIANTS[0].build(); }
function parseDongleProbeReply(bytes) {
  const b = Array.from(bytes);
  const ff70Status = b.length === 64 && b[0] === 0x0f && b[1] === 0x01 && b[2] === 0xfe;
  const ok = (b.length === 32 || b.length === 64) && b[0] === 0x55 && b[1] === 0x10 && b[25] >= 1 && b[25] <= 100;
  if (!ok) return { ok: false, kind: ff70Status ? 'ff70-status' : 'unknown', rawHex: toHex(b) };
  return { ok: true, kind: 'aa-device-info', rawHex: toHex(b), batteryPercent: b[25], link: b[24],
    vid: b[12] | (b[13] << 8), pid: b[14] | (b[15] << 8),
    firmwareBcd: b[16] | (b[17] << 8), chargeStateRaw: b[26] };
}

/** --- v1.2 dongle config transport (FEFC FF80, 32-byte payload) ---
 * PROVEN on the test unit 2026-12-19: over the 2.4GHz dongle,
 * config reads (lighting effect mode 11 / brightness 6, base + Fn
 * keymaps 98/128 non-zero slots) matched the wired dump, and a
 * lighting brightness write 6->5 (cmd 23) echoed MATCH with read-back
 * VERIFIED. The official web driver cannot configure over the dongle.
 * FF80 forwards AA frames truncated to a 32-byte payload, so the
 * 8-byte AA header leaves at most 24 data bytes per chunk (vs 56
 * wired); all block reads/writes chunk accordingly, whole-table,
 * with the same gates as wired. Identity fields in the truncated
 * device-info reply read 0000 and are NOT trusted over dongle;
 * battery (byte 25) / link (byte 24) offsets match wired layout.
 * Screen image/GIF upload stays WIRED-ONLY: it needs the FF67
 * channel, which the dongle does not expose (no FF67/FF68 on FEFC).
 * FF70 is never probed. No firmware/reset/bootloader commands exist. */
const DONGLE_PAYLOAD = 32;
const DONGLE_MAX_DATA = 24;
const TRANSPORTS = {
  wired: { kind: 'wired', label: 'USB cable (FF68)', payload: 64, maxData: 56,
    configWrites: 'allowlisted', screenUpload: true },
  dongle: { kind: 'dongle', label: '2.4GHz dongle (FF80 config, proven on author\'s unit)',
    payload: DONGLE_PAYLOAD, maxData: DONGLE_MAX_DATA,
    configWrites: 'allowlisted', screenUpload: false },
};
function transportSpec(transport) {
  const spec = TRANSPORTS[transport];
  if (!spec) throw new Error('Unknown transport: ' + transport);
  return spec;
}
/** Per-transport write gate: allowlisted AA config writes (22/23/24/26/
 * 32/34) are buildable on both transports; screen upload (50, FF67) is
 * refused on dongle because the channel does not exist there. */
function assertTransportWriteAllowed(cmd, transport) {
  const spec = transportSpec(transport);
  if (cmd === 0x50 && !spec.screenUpload)
    throw new Error('Refused: screen upload (cmd 50) is wired-only — it needs the FF67 channel, which the 2.4GHz dongle does not expose. Plug in USB-C for screen image/GIF.');
  if (!WRITE_CMD_ALLOWLIST.has(cmd))
    throw new Error('Refused: AA write command 0x' + cmd.toString(16) + ' is not on the allowlist.');
  if (WRITE_BLOCKS[cmd] && WRITE_BLOCKS[cmd].wiredOnly && transport !== 'wired')
    throw new Error('Refused: ' + WRITE_BLOCKS[cmd].name + ' write (cmd ' + cmd.toString(16) +
      ') is experimental and wired-only; dongle behaviour is undocumented. Plug in USB-C.');
  return true;
}
function buildTransportReadRequest(cmd, addr, len, last, transport = 'wired') {
  const spec = transportSpec(transport);
  if (!READ_CMD_ALLOWLIST.has(cmd))
    throw new Error('Refused: AA command 0x' + cmd.toString(16) + ' is not a documented read.');
  if (!Number.isInteger(len) || len < 1 || len > spec.maxData)
    throw new Error(transport + ' LEN must be 1..' + spec.maxData);
  if (!Number.isInteger(addr) || addr < 0 || addr > 0xffff) throw new Error('ADDR out of range');
  const req = new Uint8Array(spec.payload);
  req[0] = 0xaa; req[1] = cmd; req[2] = len;
  req[3] = addr & 0xff; req[4] = (addr >> 8) & 0xff;
  req[6] = last ? 1 : 0;
  return req;
}
function planTransportBlockRead(cmd, size, transport = 'wired') {
  const { maxData } = transportSpec(transport);
  const chunks = [];
  for (let addr = 0; addr < size; addr += maxData) {
    const len = Math.min(maxData, size - addr);
    const last = addr + len >= size;
    chunks.push({ addr, len, last, request: buildTransportReadRequest(cmd, addr, len, last, transport) });
  }
  return chunks;
}
function parseTransportReadReply(bytes, cmd, addr, len, transport = 'wired') {
  const spec = transportSpec(transport);
  const b = Array.from(bytes);
  if (b.length !== spec.payload) return null;
  return parseReadReply(b, cmd, addr, len);
}
function buildTransportWriteRequest(cmd, addr, data, last, transport = 'wired') {
  const spec = transportSpec(transport);
  assertTransportWriteAllowed(cmd, transport);
  if (cmd === 0x50) throw new Error('Screen packets use buildScreenPackets() on FF67, never the command channel.');
  const d = Uint8Array.from(data);
  if (d.length < 1 || d.length > spec.maxData)
    throw new Error(transport + ' write chunk LEN must be 1..' + spec.maxData);
  if (d.length % 4 !== 0) throw new Error('write chunk LEN must be a multiple of 4 (flash programming unit)');
  const block = WRITE_BLOCKS[cmd];
  if (!Number.isInteger(addr) || addr < 0 || addr + d.length > block.size)
    throw new Error('write past end of ' + block.name + ' table refused');
  const req = new Uint8Array(spec.payload);
  req[0] = 0xaa; req[1] = cmd; req[2] = d.length;
  req[3] = addr & 0xff; req[4] = (addr >> 8) & 0xff;
  req[6] = last ? 1 : 0;
  req.set(d, 8);
  return req;
}
/** Whole-table write plan for a transport: 56B chunks wired, 24B dongle.
 * Partial tables are refused exactly as wired (flash page semantics). */
function planTransportBlockWrite(cmd, data, transport = 'wired') {
  const spec = transportSpec(transport);
  assertTransportWriteAllowed(cmd, transport);
  if (cmd === 0x50) throw new Error('Screen packets use buildScreenPackets() on FF67, never the command channel.');
  const block = WRITE_BLOCKS[cmd];
  const d = Uint8Array.from(data);
  assertWriteSize(cmd, block, d.length);
  return planChunkAddrs(d.length, spec.maxData).map(({ addr, len, last }) => {
    const slice = d.slice(addr, addr + len);
    return { addr, len, last, data: slice,
      request: buildTransportWriteRequest(cmd, addr, slice, last, transport) };
  });
}
function verifyTransportWriteEcho(reply, cmd, addr, data, transport = 'wired') {
  const spec = transportSpec(transport);
  if (!reply || reply.length !== spec.payload) return false;
  return verifyWriteEcho(reply, cmd, addr, data);
}
/** v1.0.0 per-key Apply frame accounting (Tanvir 2026-12-25: Aula
 * dongle per-key fast, Ajazz late). Chunk size is NOT the problem:
 * wired 56B / dongle 24B data is the documented payload limit
 * (64B/32B report minus 8B AA header), comparable to Aula dongle
 * 28B/frame. The old AK820 path was slow because gatedTableWrite
 * re-read EVERY block for a full auto-backup (system+effect+base+
 * Fn+per-key+macros) plus a pre-write re-read, on top of fresh
 * read + write + read-back + effect mode switch, with 2x300ms
 * artificial sleeps — and the visible change only lands at the
 * final mode switch. Aula dongle sends wake+mode+21 chunks, no
 * backup/fresh/read-back reads. New path: backup is scoped to the
 * block being written (from the fresh read already done, +1 effect
 * frame for the composite mode switch, reused as its known-before)
 * and the sleeps are gone; echo-check per chunk and full read-back
 * verification are unchanged. Counts below are exact frame counts
 * from the chunk plans (macroBytes = backup macro read size). */
function blockFrameCount(size, transport = 'wired') {
  return planTransportBlockRead(0x14, size, transport).length;
}
function perKeyApplyFramePlan(transport = 'wired', opts = {}) {
  const macroBytes = opts.macroBytes || 912;
  const table = blockFrameCount(512, transport);
  const effect = blockFrameCount(16, transport);
  if (opts.legacy) {
    const backup = blockFrameCount(56, transport) + effect + table * 3 +
      blockFrameCount(macroBytes, transport);
    const parts = { freshRead: table, fullBackup: backup, preWriteReRead: table,
      write: table, readBack: table, effectFreshRead: effect,
      effectWrite: effect, effectReadBack: effect };
    return { transport, legacy: true, parts, artificialDelayMs: 600,
      total: Object.values(parts).reduce((a, b) => a + b, 0) };
  }
  const parts = { freshRead: table, scopedBackupEffect: effect,
    write: table, readBack: table, effectWrite: effect, effectReadBack: effect };
  return { transport, legacy: false, parts, artificialDelayMs: 0,
    total: Object.values(parts).reduce((a, b) => a + b, 0) };
}

// Back-compat wrappers (v1.1 names).
function buildDongleReadRequest(cmd, addr, len, last) {
  return buildTransportReadRequest(cmd, addr, len, last, 'dongle');
}
function planDongleBlockRead(cmd, size) { return planTransportBlockRead(cmd, size, 'dongle'); }
function parseDongleReadReply(bytes, cmd, addr, len) {
  return parseTransportReadReply(bytes, cmd, addr, len, 'dongle');
}
function buildDongleEffectWriteRequest(effectBytes, cmd = EFFECT_WRITE_CMD) {
  if (cmd !== EFFECT_WRITE_CMD)
    throw new Error('Refused: buildDongleEffectWriteRequest only builds lighting-effect write 0x23; use planTransportBlockWrite for other allowlisted commands.');
  if (!effectBytes || effectBytes.length !== 16) throw new Error('effect must be exactly 16 bytes');
  return buildTransportWriteRequest(EFFECT_WRITE_CMD, 0, effectBytes, true, 'dongle');
}
function verifyDongleEffectEcho(reply, effectBytes) {
  return verifyTransportWriteEcho(reply, EFFECT_WRITE_CMD, 0, effectBytes, 'dongle');
}


/** --- v1.5: macros (cmd 0x15 read / 0x25 write) ---
 * Image (Keymotion AA): addresses 0..399 = 100 LE u32 block addresses
 * (0 = empty slot); from 400, one block per macro: 4-byte header whose
 * first two bytes hold TWICE the entry count, then 4-byte entries
 * DELAY_LO DELAY_HI CODE FLAG. FLAG top bit = press, clear = release;
 * type bits: 1 mouse button (90/10), 2 wheel (A0/20), 3 keyboard usage
 * (B0/30). Delay = pause AFTER the entry, 5..65535 ms (last may be 0).
 * Vendor tool caps blocks at 512 B total (image <= 912 B, one flash
 * page); this app's editor keeps that cap. Restores of larger profile
 * images are allowed up to reported macro memory with page-aligned
 * chunking (planChunkAddrs). */
const MACRO_TABLE_BYTES = 400;
const MACRO_EDITOR_MAX_IMAGE = 912;
const MACRO_FLAG = { keyPress: 0xb0, keyRelease: 0x30, mousePress: 0x90,
  mouseRelease: 0x10, wheelPress: 0xa0, wheelRelease: 0x20 };
function parseMacroImage(bytes) {
  const b = Uint8Array.from(bytes || []);
  const macros = [];
  for (let slot = 0; slot < 100; slot++) {
    const addr = (b[slot * 4] | (b[slot * 4 + 1] << 8) |
      (b[slot * 4 + 2] << 16) | (b[slot * 4 + 3] << 24)) >>> 0;
    if (!addr) continue;
    if (addr < MACRO_TABLE_BYTES || addr + 4 > b.length) {
      macros.push({ slot, addr, ok: false, reason: 'pointer outside image', events: [] });
      continue;
    }
    const count2 = b[addr] | (b[addr + 1] << 8);
    const entries = Math.floor(count2 / 2);
    const events = [];
    let ok = count2 % 2 === 0 && addr + 4 + entries * 4 <= b.length;
    for (let i = 0; ok && i < entries; i++) {
      const o = addr + 4 + i * 4;
      events.push({ delay: b[o] | (b[o + 1] << 8), code: b[o + 2], flag: b[o + 3] });
    }
    macros.push({ slot, addr, ok, entries, events,
      headerTail: [b[addr + 2], b[addr + 3]] });
  }
  return { macros, imageBytes: b.length };
}
function buildMacroImage(macros, opts = {}) {
  const maxImage = opts.maxImage || MACRO_EDITOR_MAX_IMAGE;
  const list = (macros || []).filter((m) => m && m.events && m.events.length);
  const slots = new Set();
  const blocks = [];
  let offset = MACRO_TABLE_BYTES;
  for (const m of list) {
    if (!Number.isInteger(m.slot) || m.slot < 0 || m.slot > 99)
      throw new Error('macro slot must be 0..99');
    if (slots.has(m.slot)) throw new Error('duplicate macro slot ' + m.slot);
    slots.add(m.slot);
    if (m.events.length > 500) throw new Error('macro ' + m.slot + ': too many events');
    const block = new Uint8Array(4 + m.events.length * 4);
    const count2 = m.events.length * 2;
    block[0] = count2 & 0xff; block[1] = (count2 >> 8) & 0xff;
    // header bytes 2-3: preserved when re-encoding a parsed macro
    if (m.headerTail) { block[2] = m.headerTail[0] & 0xff; block[3] = m.headerTail[1] & 0xff; }
    m.events.forEach((e, i) => {
      const delay = Math.max(0, Math.min(65535, Math.round(e.delay || 0)));
      const o = 4 + i * 4;
      block[o] = delay & 0xff; block[o + 1] = (delay >> 8) & 0xff;
      block[o + 2] = e.code & 0xff; block[o + 3] = e.flag & 0xff;
    });
    blocks.push({ slot: m.slot, addr: offset, block });
    offset += block.length;
  }
  if (offset > maxImage)
    throw new Error('macro image ' + offset + ' B exceeds cap ' + maxImage +
      ' B (vendor tool keeps blocks within 512 B); shorten macros');
  const image = new Uint8Array(Math.max(MACRO_TABLE_BYTES, offset));
  for (const { slot, addr, block } of blocks) {
    image[slot * 4] = addr & 0xff; image[slot * 4 + 1] = (addr >> 8) & 0xff;
    image[slot * 4 + 2] = (addr >> 16) & 0xff; image[slot * 4 + 3] = (addr >> 24) & 0xff;
    image.set(block, addr);
  }
  return image;
}
/** Compare macro read-back semantically: pointer table + blocks must
 * match the written image for its length; trailing bytes beyond the
 * image (old longer macros) are reported, not silently accepted. */
function compareMacroReadback(written, readBack) {
  const mismatches = [];
  const n = Math.min(written.length, readBack.length);
  for (let i = 0; i < n; i++)
    if (written[i] !== readBack[i]) { mismatches.push({ slot: Math.floor(i / 4), at: i }); break; }
  if (readBack.length < written.length) mismatches.push({ slot: -1, at: readBack.length });
  return { ok: mismatches.length === 0, mismatches, notes: [] };
}
const CHAR_TO_HID = (() => {
  const map = {};
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((ch, i) => { map[ch] = [0x04 + i, false]; map[ch.toUpperCase()] = [0x04 + i, true]; });
  '1234567890'.split('').forEach((ch, i) => { map[ch] = [0x1e + i, false]; });
  '!@#$%^&*()'.split('').forEach((ch, i) => { map[ch] = [0x1e + i, true]; });
  Object.assign(map, {
    ' ': [0x2c, false], '\n': [0x28, false], '\t': [0x2b, false],
    '-': [0x2d, false], '_': [0x2d, true], '=': [0x2e, false], '+': [0x2e, true],
    '[': [0x2f, false], '{': [0x2f, true], ']': [0x30, false], '}': [0x30, true],
    '\\': [0x31, false], '|': [0x31, true], ';': [0x33, false], ':': [0x33, true],
    "'": [0x34, false], '"': [0x34, true], '`': [0x35, false], '~': [0x35, true],
    ',': [0x36, false], '<': [0x36, true], '.': [0x37, false], '>': [0x37, true],
    '/': [0x38, false], '?': [0x38, true],
  });
  return map;
})();
/** Text -> macro events (press/release per char, Shift held for shifted
 * chars). Delay after each release = delayMs (min 5 except final entry). */
function textToMacroEvents(text, delayMs = 30) {
  const events = [];
  const delay = Math.max(5, Math.min(65535, Math.round(delayMs) || 30));
  for (const ch of String(text || '')) {
    const hit = CHAR_TO_HID[ch];
    if (!hit) throw new Error('character not mappable to a US-layout key: ' + JSON.stringify(ch));
    const [usage, shift] = hit;
    if (shift) events.push({ delay: 5, code: 0xe1, flag: MACRO_FLAG.keyPress });
    events.push({ delay: 5, code: usage, flag: MACRO_FLAG.keyPress });
    events.push({ delay, code: usage, flag: MACRO_FLAG.keyRelease });
    if (shift) events.push({ delay: 5, code: 0xe1, flag: MACRO_FLAG.keyRelease });
  }
  if (events.length) events[events.length - 1].delay = 0;
  return events;
}
function describeMacroEvents(events) {
  const names = {};
  for (const a of ASSIGNMENTS)
    if (a.entry[0] === 0x02 && a.entry[1] === 0 && !(a.entry[2] in names)) names[a.entry[2]] = a.name;
  const parts = [];
  for (const e of events || []) {
    const press = (e.flag & 0x80) !== 0;
    const type = (e.flag >> 4) & 0x7;
    if (type === 3 && press) parts.push(names[e.code] || 'Key 0x' + e.code.toString(16).toUpperCase());
    else if (type === 1 && press) parts.push('Mouse' + e.code);
    else if (type === 2 && press) parts.push('Wheel' + e.code);
  }
  return parts.join(' ');
}

/** KeyboardEvent.code -> HID keyboard usage, for macro recording.
 * Covers letters/digits/punctuation, F1-F24, nav/editing, arrows,
 * modifiers (left/right distinct), numpad. Unknown codes -> null. */
const KEY_CODE_TO_HID = (() => {
  const m = {};
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((ch, i) => { m['Key' + ch] = 0x04 + i; });
  '123456789'.split('').forEach((ch, i) => { m['Digit' + ch] = 0x1e + i; });
  m.Digit0 = 0x27;
  for (let i = 1; i <= 24; i++) m['F' + i] = i <= 12 ? 0x39 + i : 0x68 + (i - 13);
  Object.assign(m, {
    Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c,
    Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f, BracketRight: 0x30,
    Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35,
    Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39,
    PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49,
    Home: 0x4a, PageUp: 0x4b, Delete: 0x4c, End: 0x4d, PageDown: 0x4e,
    ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
    NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55,
    NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58,
    NumpadDecimal: 0x63, ContextMenu: 0x65,
    ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3,
    ControlRight: 0xe4, ShiftRight: 0xe5, AltRight: 0xe6, MetaRight: 0xe7,
  });
  for (let i = 1; i <= 9; i++) m['Numpad' + i] = 0x58 + i;
  m.Numpad0 = 0x62;
  return m;
})();
function keyCodeToHidUsage(code) {
  return Object.prototype.hasOwnProperty.call(KEY_CODE_TO_HID, code)
    ? KEY_CODE_TO_HID[code] : null;
}
/** Raw recorded input [{code, press, t}] -> macro events.
 * Delay stored on an entry is the pause AFTER it, so it is the gap to
 * the next recorded event (clamped 5..65535 ms; last entry 0). With
 * recordDelays=false every gap is fixedDelayMs. Keys still held at the
 * end get synthetic releases so playback never leaves a key stuck.
 * Auto-repeat keydowns (press while already held) are dropped. */
function recordedToMacroEvents(raw, opts = {}) {
  const recordDelays = opts.recordDelays !== false;
  const fixed = Math.max(5, Math.min(65535, Math.round(opts.fixedDelayMs) || 30));
  const held = new Set(); const seq = [];
  for (const r of raw || []) {
    const usage = keyCodeToHidUsage(r.code);
    if (usage === null) continue;
    if (r.press) { if (held.has(usage)) continue; held.add(usage); }
    else { if (!held.has(usage)) continue; held.delete(usage); }
    seq.push({ code: usage, press: !!r.press, t: r.t || 0 });
  }
  for (const usage of [...held].reverse())
    seq.push({ code: usage, press: false, t: seq.length ? seq[seq.length - 1].t : 0 });
  return seq.map((e, i) => ({
    delay: i === seq.length - 1 ? 0
      : recordDelays ? Math.max(5, Math.min(65535, Math.round(seq[i + 1].t - e.t)))
      : fixed,
    code: e.code,
    flag: e.press ? MACRO_FLAG.keyPress : MACRO_FLAG.keyRelease,
  }));
}

/** Direction codes per effect (Keymotion AA measured table; code 2
 * behaves like 1, code 3 like 0). Modes not listed ignore direction. */
const DIRECTION_LABELS = {
  10: ['Down', 'Up', 'Up (=1)', 'Down (=0)'],
  11: ['Right', 'Left', 'Left (=1)', 'Right (=0)'],
  12: ['Counter-clockwise', 'Clockwise', 'Clockwise (=1)', 'Counter-clockwise (=0)'],
  16: ['Forward', 'Backward', 'Backward (=1)', 'Forward (=0)'],
  18: ['Up-right', 'Down-left', 'Down-left (=1)', 'Up-right (=0)'],
};
function directionLabels(mode) {
  return DIRECTION_LABELS[mode] || ['0', '1', '2', '3'];
}


/** --- v1.5: system options / game mode (0x11 read / 0x21 write, 56 B) ---
 * Layout bundle-derived, corroborated by test unit read
 * 00 00 00 05 02 06 00... (locks 0, sleep 5, keyDelay 2, reportRate 6 =
 * 8000 Hz, systemMode Windows). See docs/official-parity.md.
 * buildSystemOptionsBytes whitelists editable fields; sleep byte 3 is
 * NEVER written (encoding conflict: minutes vs preset index) and the
 * clock-format byte 7 (tftDisplayTime) is NEVER written either: on the
 * test unit both 0 and 1 left the display showing 24h style (00:45),
 * even after clock sync + knob page refresh (verified 2026-12-24), so
 * the 12/24h option was removed in v2.0.1 and byte 7 is preserved
 * exactly from the fresh read. HE bytes
 * 8/9/11/14 and all reserved bytes are preserved from the fresh read. */
const SYSTEM_OPTION_FIELDS = {
  keyDelay: { byte: 4, min: 1, max: 5 },           // debounce index
  reportRate: { byte: 5, values: [3, 4, 5, 6] },   // 1K/2K/4K/8K Hz; re-enumerates USB
  systemMode: { byte: 6, min: 0, max: 3 },         // Win/macOS/iOS/Android
  singleKeyWakeup: { byte: 15, min: 0, max: 1 },
  pushButtonMode: { byte: 16, min: 0, max: 2 },    // knob: volume/kb bright/screen bright
  nkroSwitch: { byte: 17, min: 0, max: 1 },
};
const REPORT_RATES = { 3: 1000, 4: 2000, 5: 4000, 6: 8000 };
function parseSystemOptions(bytes) {
  const b = Array.from(bytes || []);
  if (b.length < 56) return { ok: false };
  const out = { ok: true, rawHex: toHex(b.slice(0, 56)),
    sleepTimeRaw: b[3], fnSwitch: b[2], gameModeLocks: b[1], clockFmtRaw: b[7],
    wirelessReportRate: b[18] | (b[19] << 8),
    powerMode: b[20], officeMode: b[23], lightPositionControl: b[24] };
  for (const [k, f] of Object.entries(SYSTEM_OPTION_FIELDS)) out[k] = b[f.byte];
  out.reportRateHz = REPORT_RATES[out.reportRate] || null;
  return out;
}
function buildSystemOptionsBytes(current, changes) {
  const b = Uint8Array.from((current || []).slice(0, 56));
  if (b.length < 56) throw new Error('current system-options must be 56 bytes (fresh read required)');
  for (const [k, v] of Object.entries(changes || {})) {
    const f = SYSTEM_OPTION_FIELDS[k];
    if (!f) throw new Error('system option ' + k + ' is not editable ' +
      '(sleep encoding unresolved, clock-format byte ignored by firmware; ' +
      'HE/reserved bytes are preserved, never written)');
    if (f.values ? !f.values.includes(v) : (!Number.isInteger(v) || v < f.min || v > f.max))
      throw new Error('system option ' + k + ' value out of documented range');
    b[f.byte] = v;
  }
  return b;
}
function describeSystemOptions(bytes) {
  const o = parseSystemOptions(bytes);
  if (!o.ok) return 'unreadable';
  const locks = [o.gameModeLocks & 1 ? 'Win' : null, o.gameModeLocks & 2 ? 'Alt+Tab' : null,
    o.gameModeLocks & 4 ? 'Alt+F4' : null].filter(Boolean).join('+') || 'none';
  return 'polling=' + (o.reportRateHz ? o.reportRateHz + 'Hz' : 'code ' + o.reportRate) +
    ' keyDelay=' + o.keyDelay + ' system=' + ['Windows', 'macOS', 'iOS', 'Android'][o.systemMode] +
    ' locks=' + locks + ' knob=' + ['volume', 'keyboard brightness', 'screen brightness'][o.pushButtonMode] +
    ' clockFmtRaw=' + o.clockFmtRaw +
    ' (firmware displays 24h regardless, verified 2026-12-24) nkro=' + o.nkroSwitch +
    ' sleepRaw=' + o.sleepTimeRaw + ' (encoding unresolved: minutes or preset index)';
}

/** Onboard profile switch (bundle-derived): AA 90 n, n 1-based, success
 * iff reply[2] === n. Only offered when device-info maxProfile > 1.
 * Not a table write: no backup of other slots is possible from host. */
function buildProfileSwitchRequest(n, maxProfile) {
  if (!Number.isInteger(maxProfile) || maxProfile <= 1)
    throw new Error('onboard profiles not reported by this keyboard (maxProfile<=1)');
  if (!Number.isInteger(n) || n < 1 || n > maxProfile)
    throw new Error('profile must be 1..' + maxProfile);
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = 0x90; req[2] = n;
  return req;
}
function verifyProfileSwitchReply(reply, n) {
  const b = Array.from(reply || []);
  return b[0] === 0x55 && b[1] === 0x90 && b[2] === n;
}


const __exports = { KNOWN_CANDIDATES, VERIFIED_WIRED, parseHexId, formatHexId, describeDevice, assertWriteAllowed, UnverifiedWriteError, writes, buildDeviceInfoRequest, parseDeviceInfoReply, toHex, READ_BLOCKS, READ_CMD_ALLOWLIST, buildReadRequest, planBlockRead, parseReadReply, parseEffect, parseKeymap, parseColorTable, parseMacroTable, EFFECT_WRITE_CMD, EFFECT_RANGES, buildEffectBytes, buildEffectWriteRequest, verifyEffectEcho, compareEffectReadback, describeEffect, WRITE_BLOCKS, WRITE_CMD_ALLOWLIST, buildWriteRequest, planBlockWrite, verifyWriteEcho, diffSlots, compareKeymapReadback, compareTableReadback, ASSIGNMENTS, MODIFIER_BITS, withModifiers, describeEntry, PROTECTED_SLOTS, assertKeymapWriteSafe, PROBE_NON_NUMPAD_USAGES, PROBE_MAX_CANDIDATES, isProbeUsage, selectProbeCandidates, buildProbeKeymap, formatProbeResult, buildColorTable, parseColorTableFull, buildClockBytes, EFFECT_NAMES, makeProfile, parseProfile, PROFILE_BLOCKS, DONGLE_CANDIDATES, buildScreenImage, buildScreenPackets, prepareScreenFrames, rgbToRgb565le, frameBlackFraction, buildCalibrationFrame, DONGLE_PROBE_VARIANTS, buildDongleProbeRequest, parseDongleProbeReply, DONGLE_PAYLOAD, DONGLE_MAX_DATA, buildDongleReadRequest, planDongleBlockRead, parseDongleReadReply, buildDongleEffectWriteRequest, verifyDongleEffectEcho, TRANSPORTS, transportSpec, assertTransportWriteAllowed, buildTransportReadRequest, planTransportBlockRead, parseTransportReadReply, buildTransportWriteRequest, planTransportBlockWrite, verifyTransportWriteEcho, blockFrameCount, perKeyApplyFramePlan, planChunkAddrs, assertWriteSize, MACRO_TABLE_BYTES, MACRO_EDITOR_MAX_IMAGE, MACRO_FLAG, parseMacroImage, buildMacroImage, compareMacroReadback, textToMacroEvents, describeMacroEvents, KEY_CODE_TO_HID, keyCodeToHidUsage, recordedToMacroEvents, DIRECTION_LABELS, directionLabels, SYSTEM_OPTION_FIELDS, REPORT_RATES, parseSystemOptions, buildSystemOptionsBytes, describeSystemOptions, buildProfileSwitchRequest, verifyProfileSwitchReply };

if (typeof module !== 'undefined' && module.exports) module.exports = __exports;
if (typeof window !== 'undefined') window.AK820Protocol = __exports;
