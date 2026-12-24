'use strict';
const P = window.AK820Protocol;
const L = window.AK820Layout;
const D = window.AK820Designs;
const R = window.AK820Registry;
const A = window.AulaFF13;
const AD = window.AulaDongle;
const $ = (id) => document.getElementById(id);
const hex = (v, n = 4) => v.toString(16).toUpperCase().padStart(n, '0');
const bytesHex = (buf) => P.toHex(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- log ----------
const logLines = [];
function plog(line) {
  logLines.push(new Date().toISOString() + ' ' + line);
  $('probeOut').textContent = logLines.slice(-300).join('\n');
  $('probeOut').scrollTop = $('probeOut').scrollHeight;
  $('copyLog').disabled = false;
}

// ---------- developer mode ----------
// Normal mode (default) hides diagnostics/log/wizard/probe/protocol
// detail via the body class + .dev-only CSS; DOM nodes stay in place,
// the log keeps recording, and every safety gate is unchanged.
// Normal mode also makes remapping one-click (see assignSel handler);
// Developer mode keeps the staged stage -> Apply flow (no confirm:
// same one-click apply policy as every other keyboard).
let developerMode = !!loadJSON('ak820.developerMode', false);
// Confirm policy — IDENTICAL for every keyboard/profile (v3.3.4):
// normal applies are one-click with NO confirm (lighting, per-key/
// preset, remap picker/staged, macros, system, clock, screen upload,
// restores/undo), in normal AND developer mode, like the Aula path.
// Exactly ONE confirm for destructive actions only: factory defaults,
// applying a saved profile/backup (replaces the whole setup), deleting
// or replacing a saved preset/profile, onboard profile switch, and
// developer diagnostics that temporarily rewrite keys (slot test/probe).
// Composite operations confirm at most once at the start; their inner
// gated writes always skipConfirm so OK is never asked twice.
function confirmDestructive(message) { return window.confirm(message); }

// ---------- appearance (dark / light) ----------
// Chosen in System > Appearance, applied to the whole app via the
// body class + CSS variables, persisted across restarts. Dark default.
let theme = loadJSON('ak820.theme', 'dark') === 'light' ? 'light' : 'dark';
function applyTheme(next, persist = true) {
  theme = next === 'light' ? 'light' : 'dark';
  document.body.classList.toggle('light-theme', theme === 'light');
  for (const [id, name] of [['themeDark', 'dark'], ['themeLight', 'light']]) {
    const btn = $(id);
    if (btn) { btn.classList.toggle('active', theme === name);
      btn.setAttribute && btn.setAttribute('aria-pressed', String(theme === name)); }
  }
  if (persist) saveJSON('ak820.theme', theme);
}
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((panel) =>
    panel.classList.toggle('hidden', panel.id !== 'tab-' + name));
  // Macros list is always visible; load it from the keyboard on open.
  if (name === 'macros' && cmdDevice && !macroState.loaded) readMacrosFromKeyboard();
  // System shows current return rate / response without a Read click.
  if (name === 'system' && cmdDevice && !isF75() && !systemLoaded) readSystemSettings();
  if (name === 'lighting' && cmdDevice && !lightingLoaded) loadLightingFromKeyboard();
}
function applyDeveloperMode(on, persist = true) {
  developerMode = !!on;
  document.body.classList.toggle('developer-mode', developerMode);
  const toggle = $('developerMode');
  if (toggle) toggle.checked = developerMode;
  if (persist) saveJSON('ak820.developerMode', developerMode);
  // Never leave the user on a tab that just got hidden.
  if (!developerMode) {
    const active = document.querySelectorAll('.tab').find((b) => b.classList.contains('active'));
    if (active && active.dataset.tab === 'device') switchTab('keys');
  }
  renderSystemStatus(); // plain in normal mode, detailed in dev mode
  slotGateCacheKey = null; // slot-gate copy differs per mode
  renderSlotGate();
  if (document.getElementById('assignSel')) {
    if (developerMode) closePicker();
    else if (keymapState.selected && !keymapState.selected.protected) openPicker(keymapState.selected);
    refreshButtons();
  }
}

// ---------- state ----------
let cmdDevice = null;      // FF68 wired (or FF68-over-dongle if ever exposed)
let screenDevice = null;   // FF67
let dongleDevice = null;   // FEFC FF70/FF80, discovery/passive only
let f75Device = null;      // Aula F75 Max FF13 wired / FF60 dongle handle
let f75CmdDevice = null;   // F75 dongle FF59 64B channel (dev probes)
let f75Dongle = false;     // connected via 05AC:024F dongle
let f75DongleProbeOk = false; // FF60 status ACK this session (battery/link proof)
let f75DongleLightingVariant = null; // dev probe result only; normal Apply uses verified variant
let f75DongleMacroOk = false;  // v3.8.0: dongle macros (0x09) experimental — probe-confirmed this session only; per-key/remap verified permanent
let linkKind = null;       // 'wired' | 'dongle-ff68' | 'dongle-ff80'
let dongleBattery = null;  // AK820 FF80 / F75 FF60 status battery %
let dongleReadsOk = false; // diagnostic only: effect+keymap reads succeeded this session (writes use the same gated fresh-read flow as wired)
let writeGateOpen = true;
let connectedAt = 0;
let deviceInfo = null;
let currentMatch = null; // registry match for the connected keyboard (null = none/unknown)
let listening = false;
let uploadCancelled = false;
const originals = {};      // label -> {before, restoreFn}
let currentBlocks = {};    // last read blocks for profiles
let keymapState = { layer: 'base', loaded: null, staged: new Map(), selected: null };
let pickerChoice = null; // ASSIGNMENTS index chosen in the normal-mode picker
let pickerChoiceEntry = null; // {name, entry} — same picker for every profile
let lightingLoaded = false;
let perKeyState = { colors: {}, loaded: false, tool: 'paint' };
let wizardBaseline = null;
let probeState = loadJSON('ak820.slotProbe', null); // right-side slot probe (v2.0.2), persisted
if (probeState && (!Array.isArray(probeState.candidates) || !Array.isArray(probeState.arrivals) ||
    !Array.isArray(probeState.original))) probeState = null; // corrupt/foreign state: ignore, never guess
if (probeState) { probeState.skipped = probeState.skipped || []; probeState.excluded = probeState.excluded || []; }
let writeBusy = false; // one gated write at a time (double-click / overlap guard)
let screenDecoded = null;
let macroState = { macros: [], loaded: false, names: {} };
let systemLoaded = false;
let musicState = null; // {timer, stream, ctx, analyser, demoT} // { file, frames:[Uint8Array], delays, isGif, totalFrames, w, h }
let screenPreviewTimer = null;
const boardButtons = { keyboard: new Map(), perKeyBoard: new Map() };
const listenerDevices = new Set();

function setGate(open, reason) {
  writeGateOpen = open;
  const b = $('gateBanner');
  if (!open) {
    b.textContent = '⚠ Write gate closed: ' + reason + ' Reconnect the keyboard and re-read before writing again. Official driver remains your recovery path.';
    b.classList.remove('hidden');
  } else b.classList.add('hidden');
  refreshButtons();
}
function settleRemaining() { return Math.max(0, 5000 - (Date.now() - connectedAt)); }

// ---------- HID transport ----------
let pendingWaiter = null;
function inputHandler(e) {
  const b = new Uint8Array(e.data.buffer);
  if (b[0] === 0x55 && b[1] === 0xfc) {
    plog('NOTE: 55 FC reset notice — keyboard state may have changed; write gate closed until re-read.');
    setGate(false, 'reset notice received.');
    return;
  }
  if (pendingWaiter && pendingWaiter.match(b)) {
    const w = pendingWaiter; pendingWaiter = null; w.resolve(Uint8Array.from(b));
  } else if (listening) {
    plog('INPUT reportId=' + e.reportId + ' bytes=' + e.data.byteLength + ' ' + bytesHex(b));
  }
}
async function transact(device, request, match, timeoutMs = 900, tries = 3) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    const reply = new Promise((resolve) => {
      pendingWaiter = { match, resolve };
      setTimeout(() => { if (pendingWaiter && pendingWaiter.resolve === resolve) { pendingWaiter = null; resolve(null); } }, timeoutMs);
    });
    await device.sendReport(0, request);
    const data = await reply;
    if (data) return data;
    if (attempt < tries) plog('  retry ' + attempt + '/' + tries + ' (no matching reply)');
  }
  return null;
}
function isDongle() { return linkKind === 'dongle-ff80'; }
function transportKind() { return isDongle() ? 'dongle' : 'wired'; }
function transport() { return P.TRANSPORTS[transportKind()]; }
async function readBlock(cmd, size, name, quiet) {
  const out = new Uint8Array(size);
  const plan = P.planTransportBlockRead(cmd, size, transportKind());
  const parse = (b, c, a, l) => P.parseTransportReadReply(b, c, a, l, transportKind());
  for (const chunk of plan) {
    if (isDongle()) plog('DONGLE READ ' + name + ' addr=' + chunk.addr + ' len=' + chunk.len + ' req=' + bytesHex(chunk.request));
    const reply = await transact(cmdDevice, chunk.request,
      (b) => parse(b, cmd, chunk.addr, chunk.len) !== null, isDongle() ? 1500 : 900, 3);
    if (!reply) { plog(name + ': FAILED at addr ' + chunk.addr); return null; }
    if (isDongle()) plog('DONGLE READ reply addr=' + chunk.addr + ' ' + bytesHex(reply));
    out.set(parse(reply, cmd, chunk.addr, chunk.len), chunk.addr);
  }
  if (!quiet) plog(name + ' (' + size + ' bytes): ' + bytesHex(out));
  return out;
}
async function readDeviceInfo() {
  if (isDongle()) {
    // Proven framing only: documented 32B AA 10 00... -> 55 10, battery
    // byte 25, link byte 24. IDs/firmware read 0000 truncated: untrusted.
    const reply = await transact(cmdDevice, P.buildDongleProbeRequest(),
      (b) => P.parseDongleProbeReply(b).ok, 1500, 2);
    if (!reply) return null;
    const parsed = P.parseDongleProbeReply(reply);
    dongleBattery = parsed.batteryPercent;
    deviceInfo = { batteryPercent: parsed.batteryPercent, link: parsed.link, chargeState: parsed.chargeStateRaw,
      firmwareBcd: 0, modelCode: 0, macroMemoryBytes: 0, maxScreenFrames: 0 };
    plog('Dongle status: battery ' + parsed.batteryPercent + '% link byte ' + parsed.link + ' raw=' + parsed.rawHex);
    return deviceInfo;
  }
  const data = await readBlock(0x10, 48, 'device-info', true);
  if (!data) return null;
  const fake = new Uint8Array(64); fake.set([0x55, 0x10, 48, 0, 0, 0, 1, 0], 0); fake.set(data, 8);
  const parsed = P.parseDeviceInfoReply(fake);
  deviceInfo = parsed.fields || null;
  return deviceInfo;
}
function linkLabel() {
  if (!deviceInfo) return linkKind || 'connected';
  return deviceInfo.link === 2 ? '2.4GHz (link=2)' : deviceInfo.link === 0 ? 'USB cable (link=0)' : 'link=' + deviceInfo.link;
}
async function refreshStatus() {
  if (!cmdDevice) return;
  const info = await readDeviceInfo();
  if (info) {
    $('deviceMeta').textContent = isDongle()
      ? cmdDevice.productName + ' ' + hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) +
        ' · 2.4GHz dongle config (FF80, proven on author\'s unit) · battery ' + info.batteryPercent +
        '% · link byte ' + info.link + ' · full config over dongle (lighting, remap, per-key, clock); screen upload wired-only (FF67 absent on dongle)'
      : cmdDevice.productName + ' · ' + hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) +
      ' · ' + linkLabel() + ' · battery ' + info.batteryPercent + '% (charge state ' + info.chargeState + ')' +
      ' · firmware bcd 0x' + hex(info.firmwareBcd) + ' · model 0x' + hex(info.modelCode) +
      ' · macro memory ' + info.macroMemoryBytes + ' B · max screen frames ' + info.maxScreenFrames;
    setConn('ok', 'Connected', (isDongle() ? '2.4GHz dongle' : 'USB cable') + ' · Battery ' + info.batteryPercent + '%');
    plog('Status: ' + $('deviceMeta').textContent);
  }
}

// ---------- backup / profiles ----------
function loadJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } }
function loadJSONArray(key) { const v = loadJSON(key, []); return Array.isArray(v) ? v : []; }
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { plog('Save failed (' + key + '): ' + e.message); return false; }
}
async function readAllBlocks(quiet) {
  const blocks = {};
  blocks.systemOptions = await readBlock(0x11, 56, 'system-options', quiet);
  blocks.effect = await readBlock(0x13, 16, 'lighting-effect', quiet);
  blocks.baseKeymap = await readBlock(0x12, 512, 'base-keymap', quiet);
  blocks.fnKeymap = await readBlock(0x16, 512, 'fn-keymap', quiet);
  blocks.perKeyColors = await readBlock(0x14, 512, 'per-key-colors', quiet);
  const info = deviceInfo || await readDeviceInfo();
  const macroSize = info && info.macroMemoryBytes >= 400 && info.macroMemoryBytes <= 8192 ? info.macroMemoryBytes : 400;
  blocks.macros = await readBlock(0x15, macroSize, 'macros', quiet);
  for (const k of Object.keys(blocks)) if (!blocks[k]) delete blocks[k];
  currentBlocks = blocks;
  return blocks;
}
async function autoBackup(reason) {
  try {
    const blocks = await readAllBlocks(true);
    const profile = P.makeProfile('Auto-backup ' + reason, blocks,
      { device: hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) + (isDongle() ? ' dongle' : '') });
    const backups = loadJSONArray('ak820.backups');
    backups.unshift(profile);
    saveJSON('ak820.backups', backups.slice(0, 10));
    renderProfiles();
    plog('Auto-backup saved before write (' + reason + (isDongle() ? ', over dongle' : '') + ').');
    return profile;
  } catch (e) { plog('Auto-backup failed: ' + e.message); return null; }
}

// v1.0.0: block-scoped backup for gated writes. The old path re-read
// every block (incl. 912B macros) before EVERY write — the main
// reason AK820 per-key Apply felt late vs Aula dongle (wake+mode+
// 21 chunks, no backup reads). The fresh read of the target block
// is already done, so the backup profile is built from it (+ any
// extra blocks the composite op will also change, read once here).
// Full backups still happen before profile/screen/clock/onboard
// switch via autoBackup(). Returns profile or null; caller aborts
// the write if the backup could not be persisted.
async function scopedBackup(label, blocks) {
  try {
    const profile = P.makeProfile('Auto-backup ' + label, blocks,
      { device: hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) + (isDongle() ? ' dongle' : '') });
    const backups = loadJSONArray('ak820.backups');
    backups.unshift(profile);
    if (!saveJSON('ak820.backups', backups.slice(0, 10))) return null;
    renderProfiles();
    plog('Auto-backup saved before write (' + label + ', block-scoped: ' +
      Object.keys(blocks).join('+') + (isDongle() ? ', over dongle' : '') + ').');
    return profile;
  } catch (e) { plog('Auto-backup failed: ' + e.message); return null; }
}

// ---------- gated whole-table write ----------
async function gatedTableWrite(opts) {
  if (writeBusy) { plog('A write is already in progress — wait for it to finish. No write sent.'); return false; }
  writeBusy = true; refreshButtons();
  try { return await gatedTableWriteInner(opts); }
  finally { writeBusy = false; refreshButtons(); }
}
async function gatedTableWriteInner({ cmd, readCmd, label, buildAfter, compare, summarise, skipBackup, softReadback, sizeOverride, skipConfirm, backupExtraBlocks, onBackup, knownBefore }) {
  if (!cmdDevice) return false;
  try { P.assertTransportWriteAllowed(cmd, transportKind()); }
  catch (e) { plog(e.message); return false; }
  if (!writeGateOpen) { plog('WRITE GATE CLOSED — reconnect and re-read first. No write sent.'); return false; }
  const wait = settleRemaining();
  if (wait > 0) { plog('Waiting ' + Math.ceil(wait / 1000) + 's settle time after connect…'); await sleep(wait); }
  const size = sizeOverride || P.WRITE_BLOCKS[cmd].size;
  // knownBefore: caller just read this block itself (per-key Apply
  // reads effect once for its scoped backup and reuses it for the
  // mode switch — the colour-table write cannot change it).
  const before = knownBefore && knownBefore.length === size
    ? Uint8Array.from(knownBefore)
    : await readBlock(readCmd, size, label + ' (fresh read)', true);
  if (!before) { plog(label + ': fresh read failed; no write sent.'); return false; }
  let after;
  try { after = buildAfter(Uint8Array.from(before)); }
  catch (e) { plog(label + ': ' + e.message); return false; }
  if (after.every((v, i) => v === before[i])) { plog(label + ': no change vs keyboard; nothing written.'); return true; }
  const diffs = P.diffSlots(before, after);
  const ok = skipConfirm || window.confirm(
    label + ' — write ' + size + ' bytes (AA cmd ' + hex(cmd, 2) + ') to the keyboard?\n\n' +
    summarise(before, after, diffs) + '\n\n' +
    'A backup is saved first. The table is written whole, each chunk echo-checked, ' +
     'then read back and compared. Any mismatch closes the write gate. ' +
    (isDongle() ? 'Over the 2.4GHz dongle (FF80, 24-byte chunks; dongle config proven on the author\'s unit). Restore is available after. ' : '') +
    'Official driver stays your recovery path.');
  if (!ok) { plog(label + ' cancelled; nothing written.'); return false; }
  if (!skipBackup) {
    // Block-scoped backup from the fresh read (v1.0.0): no full
    // re-read of every block, no pre-write re-read — `before` was
    // read moments ago and nothing else writes in between
    // (writeBusy serialises gated writes).
    const backupKey = { 0x22: 'baseKeymap', 0x26: 'fnKeymap', 0x23: 'effect', 0x24: 'perKeyColors', 0x25: 'macros', 0x21: 'systemOptions' }[cmd];
    const blocks = {};
    if (backupKey) blocks[backupKey] = before;
    for (const extra of backupExtraBlocks || []) {
      const data = await readBlock(extra.readCmd, extra.size, label + ' (backup ' + extra.key + ')', true);
      if (!data) {
        plog(label + ': backup read of ' + extra.key + ' failed; aborting write. No write sent.');
        return false;
      }
      blocks[extra.key] = data;
    }
    const backup = await scopedBackup(label, blocks);
    if (!backup || (backupKey && !backup.blocks[backupKey])) {
      plog(label + ': auto-backup incomplete (missing ' + (backupKey || 'profile') +
        '); aborting write so the promised backup exists. No write sent.');
      return false;
    }
    if (onBackup) onBackup(blocks);
  }
  const writeSize = after.length;
  const writeChunks = P.planTransportBlockWrite(cmd, after, transportKind());
  for (const chunk of writeChunks) {
    if (isDongle()) plog('DONGLE WRITE ' + label + ' req=' + bytesHex(chunk.request));
    const reply = await transact(cmdDevice, chunk.request,
      (b) => b[0] === 0x55 && b[1] === cmd && (b[3] | (b[4] << 8)) === chunk.addr, 1500, isDongle() ? 1 : 3);
    if (isDongle() && reply) plog('DONGLE WRITE echo ' + bytesHex(reply));
    const echoOk = reply && P.verifyTransportWriteEcho(reply, cmd, chunk.addr, chunk.data, transportKind());
    if (!echoOk) {
      plog(label + ': echo MISMATCH/timeout at addr ' + chunk.addr);
      setGate(false, label + ' echo mismatch at addr ' + chunk.addr + '.');
      return false;
    }
  }
  plog(label + ': all chunk echoes MATCH.');
  const rb = await readBlock(readCmd, writeSize, label + ' (read-back)', true);
  if (!rb) { setGate(false, label + ' read-back failed.'); return false; }
  const cmp = compare(after, rb);
  if (!cmp.ok) {
    plog(label + ': read-back MISMATCH ' + JSON.stringify(cmp.mismatches.slice(0, 8)));
    if (softReadback) {
      // Echo matched byte-for-byte and the main table already verified;
      // a read-back difference here is firmware normalisation of the
      // mode switch, not evidence the write was dropped. Surface it and
      // keep Apply usable instead of bricking the gate (2026-12-23:
      // mode 128 -> 20 closed the gate after a verified per-key apply).
      plog(label + ': read-back difference treated as firmware normalisation ' +
        '(echo matched); write gate stays OPEN — Apply again to retry the switch.');
      if (!originals[label]) originals[label] = { before: Uint8Array.from(before) };
      return false;
    }
    setGate(false, label + ' read-back mismatch (write may have been dropped).');
    return false;
  }
  for (const note of cmp.notes || []) plog(label + ': read-back note — ' + note + '; other fields verified.');
  plog(label + ': read-back VERIFIED.');
  if (!originals[label]) originals[label] = { before: Uint8Array.from(before) };
  refreshButtons();
  return true;
}
async function restoreTable(label, cmd, readCmd, opts = {}) {
  const orig = originals[label];
  if (!orig) return false;
  const done = await gatedTableWrite({
    cmd, readCmd, label: label + ' restore', skipConfirm: !!opts.skipConfirm,
    buildAfter: () => Uint8Array.from(orig.before),
    sizeOverride: orig.before.length,
    compare: cmd === 0x22 || cmd === 0x26 ? P.compareKeymapReadback : cmd === 0x23 ? P.compareEffectReadback
      : cmd === 0x25 ? P.compareMacroReadback : P.compareTableReadback,
    summarise: (b, a, d) => 'Restore original ' + label + ' (' + d.length + ' slots differ from current).',
  });
  if (done) { delete originals[label]; plog(label + ' original restored and verified.'); refreshButtons(); }
  return done;
}


// Sidebar connection card: dot + bold title + muted sub-line.
function setConn(state, title, sub) {
  $('connStatus').className = 'conn ' + state;
  $('connTitle').textContent = title;
  $('connSub').textContent = sub || '';
}

// F75 dongle battery (read-only FF60 status, verified 2026-12-25):
// query on connect (retry once for link wake), show in sidebar.
async function queryF75DongleBattery(dev) {
  if (!dev) return;
  let waiter = null;
  const handler = (e) => {
    const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const parsed = AD.parseStatus(b);
    if (parsed.ok && waiter) { const r = waiter; waiter = null; r(parsed); }
  };
  dev.addEventListener('inputreport', handler);
  try {
    if (!dev.opened) await dev.open();
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = new Promise((resolve) => { waiter = resolve;
        setTimeout(() => { if (waiter === resolve) { waiter = null; resolve(null); } }, 1500); });
      await dev.sendReport(0, AD.statusRequest());
      const parsed = await reply;
      if (parsed && parsed.battery != null) {
        dongleBattery = parsed.battery; f75DongleProbeOk = true;
        if (f75Dongle && f75Device === dev)
          setConn('ok', 'Connected', 'Aula F75 Max · 2.4GHz dongle · Battery ' + parsed.battery + '%');
        plog('F75 dongle battery ' + parsed.battery + '%');
        return;
      }
    }
  } catch (e) { plog('F75 dongle battery query failed: ' + e.message); }
  finally { dev.removeEventListener('inputreport', handler); }
}

// ---------- connection ----------
function describe(d) {
  return { productName: d.productName || '(unnamed)', vendorId: hex(d.vendorId), productId: hex(d.productId),
    opened: d.opened, collections: (d.collections || []).map((c) => ({
      usagePage: hex(c.usagePage), usage: hex(c.usage),
      inputReports: (c.inputReports || []).map((r) => r.reportId),
      outputReports: (c.outputReports || []).map((r) => r.reportId),
      featureReports: (c.featureReports || []).map((r) => r.reportId) })) };
}
function hasCollection(d, page) { return (d.collections || []).some((c) => c.usagePage === page); }

function applyProfileMatch(match, deviceForDiscovery) {
  currentMatch = match && match.known ? match : null;
  document.body.dataset.profile = currentMatch ? currentMatch.profile.id : '';
  const f75 = !!(currentMatch && currentMatch.profile.id === 'aula-f75-max');
  for (const id of ['macroRecordSlot', 'macroSlot']) $(id).max = f75 ? 99 : 19;
  document.querySelectorAll('.macro-slot-range').forEach((e) => { e.textContent = f75 ? '0–99' : '0–19'; });
  const badge = $('profileBadge');
  if (currentMatch) {
    badge.textContent = currentMatch.profile.name + ' · ' +
      (currentMatch.transportKind === 'dongle' ? '2.4GHz dongle' : 'USB-C') + ' profile';
    badge.classList.remove('unknown'); badge.title = badge.textContent;
    plog('Recognised keyboard: ' + currentMatch.profile.name + ' (profile ' +
      currentMatch.profile.id + ', ' + currentMatch.transportKind + ', matched by ' +
      (currentMatch.matchedBy || 'identity') + '). Features: ' +
      Object.entries(currentMatch.profile.features)
        .filter(([, v]) => v === true).map(([k]) => k).join(', ') +
      (R.lightBarFnOnly(currentMatch) ? '; light bar Fn+Enter only' : ''));
  } else if (deviceForDiscovery) {
    badge.textContent = 'Unknown keyboard — read-only discovery';
    badge.classList.add('unknown'); badge.title = badge.textContent;
    plog(R.discoveryReport(deviceForDiscovery));
  } else {
    badge.textContent = 'No keyboard recognised yet';
    badge.classList.remove('unknown'); badge.title = badge.textContent;
  }
  // Show only sections the profile declares (Device/About always visible).
  for (const btn of document.querySelectorAll('.tab')) {
    const feature = btn.dataset.feature;
    if (!feature) continue;
    const show = !currentMatch || R.featureEnabled(currentMatch, feature);
    btn.classList.toggle('hidden', !show);
  }
}
function attachInput(d) {
  if (listenerDevices.has(d)) return; // reconnect must not double-handle replies
  listenerDevices.add(d);
  d.addEventListener('inputreport', inputHandler);
}
async function adoptDevices(devices) {
  const registryMatch = R.matchDevices(devices);
  // Aula F75 Max (profile #2): auto-detected by VID/PID, read-only.
  // Its FF68 collection is the SCREEN channel — never send AK820 AA
  // frames to it (that is why his first discovery reads timed out).
  if (registryMatch.known && registryMatch.profile.id === 'aula-f75-max') {
    const dongleMatch = registryMatch.transportKind === 'dongle';
    const cmd = dongleMatch
      ? devices.find((d) => d.vendorId === 0x05ac && d.productId === 0x024f && hasCollection(d, 0xff60))
      : devices.find((d) => d.vendorId === 0x0c45 && d.productId === 0x800a && hasCollection(d, 0xff13));
    const scr = dongleMatch ? null
      : devices.find((d) => d.vendorId === 0x0c45 && d.productId === 0x800a && hasCollection(d, 0xff68));
    f75Dongle = dongleMatch; f75DongleProbeOk = false; f75DongleLightingVariant = null; f75DongleMacroOk = false;
    f75CmdDevice = dongleMatch
      ? (devices.find((d) => d.vendorId === 0x05ac && d.productId === 0x024f && hasCollection(d, 0xff59)) || null) : null;
    if (f75CmdDevice && !f75CmdDevice.opened) await f75CmdDevice.open();
    f75Device = cmd || null;
    if (f75Device && !f75Device.opened) await f75Device.open();
    if (scr) { screenDevice = scr; if (!screenDevice.opened) await screenDevice.open(); }
    cmdDevice = null; linkKind = 'aula-f75-max'; connectedAt = Date.now();
    applyProfileMatch(registryMatch, scr || cmd || devices[0]);
    setConn('ok', 'Connected', dongleMatch ? 'Aula F75 Max · 2.4GHz dongle' : 'Aula F75 Max · USB cable');
    $('deviceMeta').textContent = dongleMatch
      ? 'Aula F75 Max dongle recognised automatically (05AC:024F). Lighting, per-key and remap work over the dongle (verified). Macros over dongle are experimental (Developer-mode probe in Device tab). Screen/system/clock stay USB-C.'
      : 'Aula F75 Max recognised automatically (0C45:800A). Features verified (Win lock: Fn+Win on keyboard): ' +
      (cmd ? 'FF13 command channel granted.'
           : 'FF13 command channel not granted yet — reconnect and pick the F75 Max entry; FF68 alone is only its screen channel.');
    plog('Connected: Aula F75 Max ' + (dongleMatch ? '05AC:024F dongle FF60=' + (cmd?'granted':'NOT granted') + ', FF59=' + (f75CmdDevice?'granted':'not granted') : '0C45:800A (auto-detected). FF13 command=') +
      (cmd ? 'granted' : 'NOT granted') + ', FF68 screen=' + (scr ? 'granted' : 'not granted') +
      '. Collections: ' + JSON.stringify(devices.filter((d) => d.productId === 0x800a).map(describe)));
    $('deviceOut').textContent = R.discoveryReport(devices.filter((d) => d.productId === 0x800a));
    loadF75Lighting(); loadF75All(); switchTab('lighting');
    if (dongleMatch) queryF75DongleBattery(cmd);
    refreshButtons();
    return true;
  }
  const ff68 = devices.find((d) => hasCollection(d, 0xff68));
  const ff67 = devices.find((d) => hasCollection(d, 0xff67));
  // FEFC exposes several interfaces as separate WebHID devices. The probe
  // MUST use FF80:0001; picking the first FEFC device lands on FF70:0071
  // (64-byte reports), which answers 0F 01 FE 0E... (v1.0 bug).
  const dongle = devices.find((d) => d.vendorId === 0x0c45 && d.productId === 0xfefc && hasCollection(d, 0xff80)) ||
    devices.find((d) => hasCollection(d, 0xff80)) ||
    devices.find((d) => d.vendorId === 0x0c45 && d.productId === 0xfefc) ||
    devices.find((d) => hasCollection(d, 0xff70));
  if (ff67) { screenDevice = ff67; if (!screenDevice.opened) await screenDevice.open(); }
  if (dongle && !ff68) {
    dongleDevice = dongle;
    if (!dongleDevice.opened) await dongleDevice.open();
    plog('Dongle interfaces: ' + JSON.stringify(devices.filter((d) => d.vendorId === 0x0c45 && d.productId === 0xfefc).map(describe)));
    if (!hasCollection(dongle, 0xff80)) {
      linkKind = 'dongle-passive';
      setConn('warnstate', 'Dongle detected', 'No FF80 interface — config unavailable');
      $('deviceMeta').textContent = dongle.productName + ' ' + hex(dongle.vendorId) + ':' + hex(dongle.productId) +
        ' — FF80 interface not granted; config over dongle unavailable. Scan dongle candidates and pick HS USB Dongle.';
      refreshButtons();
      return true;
    }
    // FF80 transport: AA device-info forwarding proven on test unit.
    cmdDevice = dongle;
    attachInput(cmdDevice);
    connectedAt = Date.now();
    linkKind = 'dongle-ff80';
    dongleReadsOk = false;
    setGate(true);
    setConn('ok', 'Connected', '2.4GHz dongle');
    $('deviceMeta').textContent = dongle.productName + ' ' + hex(dongle.vendorId) + ':' + hex(dongle.productId) +
      ' · dongle config mode (proven on author\'s unit): lighting, remap, per-key RGB and clock work over FF80 with the same safety gates as wired. Screen image/GIF is wired-only (FF67 channel absent on dongle).';
    applyProfileMatch(registryMatch, dongle);
    plog('Dongle FF80 transport selected: ' + JSON.stringify(describe(dongle)) + ' [FF80 OK]');
    refreshButtons();
    await refreshStatus();
    await loadLightingFromKeyboard(); // current effect ready without a Read click
    await loadKeymapFromKeyboard(); // labels/picker ready without a Load click
    await readMacrosFromKeyboard(); // Your macros list ready without a Read click
    if ($('autoClock').checked) syncClock(true);
    return true;
  }
  if (!ff68) {
    // Unknown / unsupported device: read-only discovery, never writes.
    if (devices.length) {
      applyProfileMatch(null, devices[0]);
      setConn('warnstate', 'Unknown device', 'Read-only discovery');
      $('deviceMeta').textContent = 'No profile matches this device, so no configuration writes are available. ' +
        (developerMode
          ? 'See Device & log for the discovery report you can share to request a profile.'
          : 'Turn on Developer mode (sidebar) for the discovery report you can share to request a profile.');
      $('deviceOut').textContent = R.discoveryReport(devices);
      refreshButtons();
    }
    return false;
  }
  cmdDevice = ff68;
  if (!cmdDevice.opened) await cmdDevice.open();
  attachInput(cmdDevice);
  connectedAt = Date.now();
  linkKind = cmdDevice.productId === 0x80b1 ? 'wired' : 'dongle-ff68';
  setGate(true);
  setConn('ok', 'Connected', linkKind === 'wired' ? 'USB cable' : 'FF68 device ' + hex(cmdDevice.productId));
  applyProfileMatch(registryMatch, cmdDevice);
  plog('Connected: ' + cmdDevice.productName + ' ' + hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) +
    ' collections=' + JSON.stringify(describe(cmdDevice).collections));
  refreshButtons();
  await refreshStatus();
  await loadLightingFromKeyboard(); // current effect ready without a Read click
  await loadKeymapFromKeyboard(); // labels/picker ready without a Load click
  await readMacrosFromKeyboard(); // Your macros list ready without a Read click
  if ($('autoClock').checked) syncClock(true);
  return true;
}
$('connectBtn').addEventListener('click', async () => {
  if (!navigator.hid) { plog('WebHID unavailable in this runtime.'); return; }
  try {
    const filters = [
      { vendorId: 0x0c45, productId: 0x80b1, usagePage: 0xff68, usage: 0x0061 },
      { vendorId: 0x0c45, productId: 0x80b1, usagePage: 0xff67, usage: 0x0061 },
      { vendorId: 0x0c45, productId: 0xfefc, usagePage: 0xff80, usage: 0x0001 },
      { vendorId: 0x0c45, productId: 0x800a, usagePage: 0xff13 },
      { vendorId: 0x0c45, productId: 0x800a, usagePage: 0xff68, usage: 0x0061 },
      { vendorId: 0x05ac, productId: 0x024f, usagePage: 0xff60, usage: 0x0061 },
      { vendorId: 0x05ac, productId: 0x024f, usagePage: 0xff59, usage: 0x0061 },
      { vendorId: 0x0c45, productId: 0xfefc },
      ...P.DONGLE_CANDIDATES.map((c) => ({ vendorId: c.vendorId, productId: c.productId, usagePage: 0xff68, usage: 0x0061 })),
    ];
    const devices = await navigator.hid.requestDevice({ filters });
    if (!devices.length) { plog('No device selected.'); return; }
    // requestDevice returns granted devices; also pull all granted for FF67 pairing.
    const all = await navigator.hid.getDevices();
    if (!await adoptDevices([...devices, ...all])) plog('Selected device has no supported collection: ' + JSON.stringify(devices.map(describe)));
  } catch (e) { plog('Connect failed/cancelled: ' + e.message); }
});
$('disconnectBtn').addEventListener('click', async () => {
  for (const d of [cmdDevice, screenDevice, dongleDevice, f75Device, f75CmdDevice]) {
    if (d && d.opened) { try { await d.close(); } catch { /* already closed */ } }
  }
  cmdDevice = screenDevice = dongleDevice = f75Device = f75CmdDevice = null; f75Dongle = false; f75DongleProbeOk = false; f75DongleLightingVariant = null; f75DongleMacroOk = false; lightingLoaded = false; linkKind = null; deviceInfo = null; applyProfileMatch(null); dongleReadsOk = false; dongleBattery = null;
  setConn('disconnected', 'Not connected', 'Plug in USB-C or the 2.4GHz dongle');
  $('deviceMeta').textContent = 'Disconnected.';
  plog('Disconnected.');
  refreshButtons();
});
$('refreshInfo').addEventListener('click', refreshStatus);
if (navigator.hid) {
  navigator.hid.addEventListener('connect', async (e) => {
    plog('HID connect event: ' + e.device.productName + ' ' + hex(e.device.vendorId) + ':' + hex(e.device.productId));
    if (!cmdDevice && !f75Device && $('autoReconnect').checked) adoptDevices(await navigator.hid.getDevices());
  });
  navigator.hid.addEventListener('disconnect', (e) => {
    plog('HID disconnect event: ' + e.device.productName);
    let changed = false;
    if (e.device === cmdDevice) { cmdDevice = null; lightingLoaded = false; linkKind = null; deviceInfo = null; changed = true; }
    if (e.device === screenDevice) { screenDevice = null; changed = true; }
    if (e.device === dongleDevice) { dongleDevice = null; dongleBattery = null; changed = true; }
    if (changed) {
      setConn('disconnected', 'Disconnected', 'Device removed'); refreshButtons();
    }
  });
  // Auto-reconnect on launch to previously granted FF68 device.
  window.addEventListener('load', async () => {
    if (!$('autoReconnect').checked) return;
    try {
      const devices = await navigator.hid.getDevices();
      if (devices.some((d) => hasCollection(d, 0xff68) || hasCollection(d, 0xff80) || hasCollection(d, 0xff13) || hasCollection(d, 0xff60))) await adoptDevices(devices);
    } catch (e) { plog('Auto-reconnect check failed: ' + e.message); }
  });
}
function refreshButtons() {
  const c = !!cmdDevice;
  const dongle = isDongle();
  for (const id of ['disconnectBtn','refreshInfo','loadKeymap','readEffect','loadPerKey',
    'syncClock','readAll','listen','saveProfile','wizardBaseline','livePreview'])
    $(id).disabled = !c && !(id === 'disconnectBtn' && (dongleDevice || f75Device));
  if (dongle) $('livePreview').disabled = true; // cmd 32 wired-only for now
  const canWrite = c && writeGateOpen && !writeBusy && R.writesAllowed(currentMatch);
  $('applyLighting').disabled = !(canWrite || (f75Device && !writeBusy && R.writesAllowed(currentMatch,'lighting')));
  $('applyLighting').title = !c ? 'Connect the keyboard first'
    : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
    : writeBusy ? 'A write is in progress' : '';
  $('dongleReads').disabled = !dongle;
  const f75Btn = $('f75Probe'); if (f75Btn) f75Btn.disabled = !f75Device || f75Dongle;
  const f75dBtn = $('f75DongleProbe'); if (f75dBtn) f75dBtn.disabled = !f75Device || !f75Dongle;
  const f75lBtn = $('f75DongleLightingProbe'); if (f75lBtn) f75lBtn.disabled = !f75Device || !f75Dongle || writeBusy;
  const f75pkBtn = $('f75DonglePerKeyProbe'); if (f75pkBtn) f75pkBtn.disabled = !f75Device || !f75Dongle || writeBusy;
  const f75rmBtn = $('f75DongleRemapProbe'); if (f75rmBtn) f75rmBtn.disabled = !f75Device || !f75Dongle || writeBusy;
  const f75mcBtn = $('f75DongleMacroProbe'); if (f75mcBtn) f75mcBtn.disabled = !f75Device || !f75Dongle || writeBusy;
  const f75w = !!f75Device && !writeBusy && !f75Dongle; // wired F75 writes
  // v3.8.0: dongle per-key/remap hardware-verified — Apply enabled
  // on connect, no probe (like dongle lighting since v3.6.0).
  const f75DonglePerKey = !!f75Device && !writeBusy && f75Dongle;
  const f75DongleRemap = !!f75Device && !writeBusy && f75Dongle;

  if (f75Device) { $('syncClock').disabled=!f75w; $('uploadScreen').disabled=!(screenDevice&&$('screenAck').checked&&screenDecoded&&!writeBusy);
    $('uploadCalibration').disabled=!(screenDevice&&$('screenAck').checked&&!writeBusy);
    $('macroRecordSave').disabled=macroRecording||!recordedEvents().length; $('macroAdd').disabled=false; }
  $('applyKeymap').disabled = !((canWrite && slotGateOpen() && keymapState.staged.size) ||
    ((f75w || f75DongleRemap) && f75Staged.size));
  $('restoreKeymap').disabled = !((canWrite && originals[keymapLabel()]) || f75w || f75DongleRemap);
  $('defaultKeymap').disabled = !((canWrite && slotGateOpen()) || f75w || f75DongleRemap);
  $('restoreLighting').disabled = !(canWrite && originals['Lighting']);
  $('applyPerKey').disabled = !((canWrite || f75w || f75DonglePerKey) && perKeyState.loaded);
  $('applyPerKey').title = !c ? 'Connect the keyboard first'
    : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
    : writeBusy ? 'A write is in progress'
    : !perKeyState.loaded ? 'Load a preset, paint, or load a saved design first' : '';
  $('restorePerKey').disabled = !(canWrite && originals['Per-key colours']);
  // Profile row buttons track connection + gate live.
  for (const btn of document.querySelectorAll('[data-profile-apply]')) {
    btn.disabled = !canWrite;
    btn.title = !c ? 'Connect the keyboard first'
      : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
      : writeBusy ? 'A write is in progress' : '';
  }
  $('wizardDiff').disabled = !(c && wizardBaseline);
  $('wizardTest').disabled = !c || writeBusy;
  const probeActive = !!(probeState && probeState.active);
  $('probeScan').disabled = !c || writeBusy || probeActive;
  $('probeScan').title = probeActive ? 'Restore the active probe before scanning again'
    : !c ? 'Connect the keyboard first' : 'Read the base keymap and list candidate slots (read-only)';
  $('probeWrite').disabled = !(canWrite && probeState && probeState.candidates.length && !probeActive);
  $('probeRestore').disabled = !(canWrite && probeActive);
  $('probeCopy').disabled = !(probeState && (probeState.candidates.length || probeState.arrivals.length));
  $('macroRead').disabled = !(c || f75Device);
  $('macroApply').disabled = !(canWrite && macroState.loaded) && !f75w && !(f75Device && f75Dongle && f75DongleMacroOk && !writeBusy);
  $('macroRestore').disabled = !(canWrite && originals['Macros']);
  // Normal mode Save writes straight to the keyboard, so it needs a
  // writable connection; Developer mode stages for the raw Write button.
  const macroSaveReady = developerMode || canWrite || !!f75Device;
  $('macroRecordSave').disabled = macroRecording || !recordedEvents().length || !macroSaveReady;
  $('macroRecordSave').title = macroSaveReady ? '' : 'Connect the keyboard first';
  $('macroAdd').disabled = !macroSaveReady;
  $('macroAdd').title = macroSaveReady ? '' : 'Connect the keyboard first';
  $('systemRead').disabled = !c;
  $('systemApply').disabled = !((canWrite && systemLoaded) || f75w);
  $('systemApply').title = !(c || f75Device) ? 'Connect the keyboard first'
    : !f75Device && !systemLoaded ? 'Reading current settings…' : '';
  $('systemRestore').disabled = !(canWrite && originals['System settings']);
  $('musicStart').disabled = !c || dongle || !!musicState;
  $('musicStart').title = dongle ? 'Musical Rhythm live frames are wired-only for now' : '';
  $('musicStop').disabled = !musicState;
  $('mirrorRead').disabled = !c;
  const maxProfile = deviceInfo && deviceInfo.maxProfile;
  $('onboardProfileSwitch').disabled = !(canWrite && maxProfile > 1);
  if (maxProfile > 1) $('onboardProfileStatus').textContent =
    'Keyboard reports ' + maxProfile + ' onboard slots; current slot ' +
    (deviceInfo.currentProfile || '?') + ' (bundle-derived fields, unverified).';
  else if (c && deviceInfo) $('onboardProfileStatus').textContent =
    'Keyboard reports maxProfile=' + (maxProfile == null ? '?' : maxProfile) +
    ' — no onboard slot switching offered. Host profiles above are the way.';
  $('stageAssign').disabled = !(keymapState.selected || (f75Device && f75Sel));
  $('stageDefault').disabled = !(keymapState.selected || (f75Device && f75Sel));
  // One-click picker: locked while a write runs, with nothing selected,
  // or on a protected key (Knob/Fn can never be reassigned).
  const f75Pickable = f75Device && f75Sel && f75Sel !== 'fn';
  $('assignSel').disabled = writeBusy ||
    !(keymapState.selected && !keymapState.selected.protected) && !f75Pickable;
  $('pickerApply').disabled = writeBusy || pickerChoice == null ||
    !((keymapState.selected && !keymapState.selected.protected) || f75Pickable);
  $('uploadScreen').disabled = !(!isDongle() && screenDevice && $('screenAck').checked && screenDecoded);
  $('uploadCalibration').disabled = !(!isDongle() && screenDevice && $('screenAck').checked);
  $('clearScreenFile').disabled = !screenDecoded;
  $('dongleProbe').disabled = !dongleDevice;
  renderSlotGate();
}

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach((btn) =>
  btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

// ---------- keyboards (visual) ----------
function renderKeyboard(el, mode) {
  el.innerHTML = '';
  const cache = boardButtons[el.id];
  if (cache) cache.clear();
  for (const key of L.KEYS) {
    const b = document.createElement('button');
    b.className = 'key' + (key.protected ? ' protected' : '');
    b.style.flexGrow = key.width;
    b.dataset.keyId = key.id;
    b.innerHTML = '<span class="klabel">' + key.label + '</span><span class="ksub"></span>';
    b.title = key.label + ' · slot ' + L.slotFor(key) + (key.protected ? ' · protected' : '');
    if (mode === 'remap') b.addEventListener('click', () => selectKey(key, b));
    // paint board uses delegated pointer events (drag-to-paint) below
    if (cache) cache.set(key.id, b);
    el.appendChild(b);
    if (key.col === L.ROWS[key.row].length - 1) {
      const br = document.createElement('div'); br.className = 'rowbreak'; el.appendChild(br);
    }
  }
}
function keyButton(boardId, keyId) {
  const cache = boardButtons[boardId];
  return cache ? cache.get(keyId) || null
    : document.querySelector('#' + boardId + ' [data-key-id="' + keyId + '"]');
}

// ---------- slot gate / wizard ----------
// The AK820 V2 Pro profile ships a hardware-verified slot map
// (profile.slotMapVerified, anchors baked into renderer/layout.js), so
// a fresh install can remap it as soon as it is recognised. Any other
// profile still needs 4 wizard-verified anchors on that unit.
function bakedSlotMap() {
  return !!(currentMatch && currentMatch.profile && currentMatch.profile.slotMapVerified);
}
function slotGateOpen() {
  return bakedSlotMap() || Object.keys(L.verifiedAnchors()).length >= 4;
}
let slotGateCacheKey = null;
function renderSlotGate() {
  const anchors = L.verifiedAnchors();
  const baked = bakedSlotMap();
  const cacheKey = JSON.stringify(anchors) + '|' + baked + '|' + developerMode;
  if (cacheKey === slotGateCacheKey) return; // called from refreshButtons often
  slotGateCacheKey = cacheKey;
  const n = Object.keys(anchors).length;
  const bakedAnchors = L.bakedAnchors();
  // Normal mode: no banner when remapping simply works — only explain
  // when it is locked. Developer mode keeps the detailed status.
  const slotGateText = !developerMode
    ? (slotGateOpen()
      ? ''
      : '🔒 Remapping is locked for this keyboard until its key layout is verified. ' +
        'Turn on Developer mode (sidebar) to run the verification wizard. Lighting and per-key colours still work.')
    : baked
      ? '✅ Slot map hardware-verified for this profile (' + Object.keys(bakedAnchors).length +
        ' baked anchors, PgDn slot inferred). Remap writes unlocked.'
      : slotGateOpen()
        ? '✅ Slot map verified (' + n + ' anchors). Remap writes unlocked.'
        : '🔒 Remap writes locked: slot map is a hypothesis. Verify ' + (4 - n) + ' more anchor key(s) with the wizard below (' + n + '/4 done). Lighting and per-key colours are unaffected.';
  $('wizardStatus').textContent = baked
    ? 'Baked verified anchors: ' + Object.entries(bakedAnchors).map(([k, v]) => k + '→slot ' + v).join(', ') +
      (n ? ' · Your anchors: ' + Object.entries(anchors).map(([k, v]) => k + '→slot ' + v).join(', ') : '')
    : n
      ? 'Verified anchors: ' + Object.entries(anchors).map(([k, v]) => k + '→slot ' + v).join(', ')
      : 'No anchors verified yet.';
  $('wizardHint').textContent = baked
    ? '✅ This profile\'s slot map was verified on hardware (2026-12-24), right-side keys included — ' +
      'no wizard run needed. The wizard and probe below stay available to re-check any key on your unit.'
    : slotGateOpen()
      ? '✅ ' + n + ' anchors verified on this unit — remap writes are unlocked. ' +
        'Note: anchors do not prove every slot. Use the right-side slot probe below before remapping right-side keys.'
      : 'The slot→key layout is a hypothesis until verified on your unit. Remap writes stay locked ' +
        'until you verify at least 4 anchor keys (' + n + '/4 done). Two ways:';
  $('slotGate').innerHTML = slotGateText;
  $('slotGate').classList.toggle('hidden', !slotGateText);
}
function recordAnchor(key, slot) {
  L.saveOverride(key.id, slot, key.label + ' (' + key.id + ')');
  plog('Anchor verified: ' + key.label + ' = slot ' + slot + ' (' + Object.keys(L.verifiedAnchors()).length + '/4)');
  refreshButtons();
}
$('wizardReset').addEventListener('click', () => {
  L.clearVerification();
  wizardBaseline = null; plog('Your slot verification reset (baked profile anchors, if any, still apply).'); refreshButtons();
});
$('wizardBaseline').addEventListener('click', async () => {
  wizardBaseline = await readBlock(0x12, 512, 'wizard baseline base-keymap', true);
  if (wizardBaseline) plog('Wizard baseline captured. Now change ONE key (' + $('anchorSel').value + ') in the official web driver, close it, then Capture & diff.');
  refreshButtons();
});
$('wizardDiff').addEventListener('click', async () => {
  const now = await readBlock(0x12, 512, 'wizard diff base-keymap', true);
  if (!now || !wizardBaseline) return;
  const diffs = P.diffSlots(wizardBaseline, now);
  const key = L.KEYS.find((k) => k.id === $('anchorSel').value);
  if (diffs.length === 1) {
    plog('Wizard diff: slot ' + diffs[0].slot + ' changed ' + P.toHex(diffs[0].before) + ' → ' + P.toHex(diffs[0].after));
    recordAnchor(key, diffs[0].slot);
    wizardBaseline = now;
  } else {
    plog('Wizard diff: expected exactly 1 changed slot, got ' + diffs.length + ': ' +
      diffs.map((d) => 'slot ' + d.slot).join(', ') + '. Change only one key and retry (baseline kept).');
  }
});
$('wizardTest').addEventListener('click', async () => {
  const key = L.KEYS.find((k) => k.id === $('anchorSel').value);
  if (!key || key.protected) { plog('Pick a non-protected anchor key.'); return; }
  const slot = L.slotFor(key);
  const ok = window.confirm('In-app slot test: write F13 to slot ' + slot + ' for "' + key.label +
    '" (whole base keymap, gated + verified), then you press that key in the test box. ' +
    'Restore afterwards with Restore original in the Keys tab. Proceed?');
  if (!ok) return;
  const done = await gatedTableWrite({
    cmd: 0x22, readCmd: 0x12, label: 'Base keymap', skipConfirm: true,
    buildAfter: (before) => {
      const after = Uint8Array.from(before);
      after.set([0x02, 0x00, 0x68, 0x00], slot * 4); // F13
      P.assertKeymapWriteSafe(before, after);
      return after;
    },
    compare: P.compareKeymapReadback,
    summarise: () => 'Slot ' + slot + ' (' + key.label + ') → F13 for verification.',
  });
  if (done) {
    plog('Now click the key test box and press physical "' + key.label + '". If F13 arrives, anchor records automatically.');
    $('keyTest').focus();
    $('keyTest').dataset.expectAnchor = key.id;
  }
});
$('keyTest').addEventListener('keydown', (e) => {
  e.preventDefault();
  $('keyTest').value = e.key + ' (' + e.code + ')';
  plog('Key test received: ' + e.key + ' / ' + e.code);
  if (probeState && probeState.active) {
    const hit = probeState.candidates.find((c) => c.probeKey === e.key || c.probeKey === e.code);
    probeState.arrivals.push({ at: new Date().toISOString(), key: e.key, code: e.code,
      slot: hit ? hit.slot : null });
    saveProbe(); renderProbe();
    plog(hit ? 'Probe arrival: ' + hit.probeKey + ' = slot ' + hit.slot +
        ' (stored ' + hit.name + ') — the physical key you just pressed lives in slot ' + hit.slot + '.'
      : 'Probe arrival: ' + e.key + ' (' + e.code + ') arrived normally — that physical key\'s slot was not in the candidate set.');
  }
  const expectId = $('keyTest').dataset.expectAnchor;
  if (expectId && (e.key === 'F13' || e.code === 'F13')) {
    const key = L.KEYS.find((k) => k.id === expectId);
    if (key) recordAnchor(key, L.slotFor(key));
    delete $('keyTest').dataset.expectAnchor;
    plog('F13 confirmed — anchor verified. Use Restore original to put the key back.');
  }
});


// ---------- right-side slot probe (v2.0.2) ----------
const PROBE_PRESS_ORDER = 'Bksp, \\, PgUp, Enter, PgDn, Right Shift, ↑, End, ←, ↓, →, Del';
function saveProbe() { saveJSON('ak820.slotProbe', probeState); }
function renderProbe() {
  const banner = $('probeBanner');
  if (!probeState) {
    banner.classList.add('hidden');
    $('probeGlobalBanner').classList.add('hidden');
    $('probeStatus').textContent = 'No probe scan yet.';
    $('probeResults').textContent = '';
    return;
  }
  const lines = [];
  lines.push(probeState.active
    ? '⚠ PROBE ACTIVE — candidate slots currently send F13–F24 instead of their normal keys. ' +
      'Press each right-side physical key in the test box, one at a time: ' + PROBE_PRESS_ORDER +
      '. Then use "Restore original keymap" below. Do not leave the probe unrestored.'
    : probeState.restored
      ? 'Probe finished and original keymap restored and verified — keys are back to normal.'
      : 'Probe scan ready. Review the candidate list, then write the probe F-keys (you will confirm the exact list first).');
  lines.push('Candidates (' + probeState.candidates.length + '):');
  for (const c of probeState.candidates)
    lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ') -> ' + c.probeKey);
  if (probeState.skipped.length) {
    lines.push('Skipped — over the 12-candidate cap, NOT probed (run a second probe after restoring if needed):');
    for (const c of probeState.skipped)
      lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ')');
  }
  if (probeState.excluded.length) {
    lines.push('Excluded matching slots (never written):');
    for (const c of probeState.excluded)
      lines.push('  slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ') — ' + c.reason +
        (c.slot === 13 ? ' (Del cannot be probed while its usage sits in protected slot 13)' : ''));
  }
  $('probeStatus').textContent = lines.join('\n');
  $('probeResults').textContent = probeState.arrivals.length
    ? 'Arrivals:\n' + probeState.arrivals.map((a) =>
        '  ' + a.at + ' ' + a.key + ' (' + a.code + ')' +
        (a.slot != null ? ' = slot ' + a.slot : ' — normal key, its slot was not a candidate')).join('\n')
    : 'No arrivals recorded yet.';
  if (probeState.active) {
    banner.textContent = '⚠ Right-side slot probe is ACTIVE: ' +
      probeState.candidates.map((c) => 'slot ' + c.slot + '=' + c.probeKey).join(', ') +
      '. Those keys will not type normally until you restore the original keymap (Keys tab → Right-side slot probe → Restore original keymap).';
    banner.classList.remove('hidden');
    $('probeGlobalBanner').textContent = banner.textContent;
    $('probeGlobalBanner').classList.remove('hidden');
  } else { banner.classList.add('hidden'); $('probeGlobalBanner').classList.add('hidden'); }
}
$('probeScan').addEventListener('click', async () => {
  if (probeState && probeState.active) { plog('Probe already active — restore it before scanning again.'); return; }
  const before = await readBlock(0x12, 512, 'probe scan base-keymap', true);
  if (!before) { plog('Probe scan failed: base keymap read failed. Nothing written.'); return; }
  const verifiedSlots = Object.values(L.verifiedAnchors());
  const sel = P.selectProbeCandidates(before, { verifiedSlots });
  probeState = { startedAt: new Date().toISOString(), active: false, restored: false,
    candidates: sel.candidates, skipped: sel.skipped, excluded: sel.excluded,
    arrivals: [], original: Array.from(before),
    hadOriginalBefore: !!originals['Base keymap'] };
  saveProbe(); renderProbe(); refreshButtons();
  plog('Probe scan: ' + sel.candidates.length + ' candidate slot(s): ' +
    sel.candidates.map((c) => 'slot ' + c.slot + ' ' + c.name + '->' + c.probeKey).join(', ') +
    (sel.skipped.length ? '. SKIPPED over cap: ' +
      sel.skipped.map((c) => 'slot ' + c.slot + ' ' + c.name).join(', ') : '') +
    (sel.excluded.length ? '. Excluded: ' +
      sel.excluded.map((c) => 'slot ' + c.slot + ' ' + c.name + ' (' + c.reason + ')').join(', ') : '') +
    '. Nothing written yet.');
});
$('probeWrite').addEventListener('click', async () => {
  if (!probeState || probeState.active || !probeState.candidates.length) return;
  const list = probeState.candidates.map((c) =>
    'slot ' + c.slot + ': ' + c.name + ' (' + c.usageHex + ') -> ' + c.probeKey).join('\n');
  const extra = (probeState.skipped.length
      ? '\n\nSkipped (over 12-candidate cap, NOT written): ' +
        probeState.skipped.map((c) => 'slot ' + c.slot + ' ' + c.name).join(', ') : '') +
    (probeState.excluded.length
      ? '\n\nExcluded (protected/verified, NOT written): ' +
        probeState.excluded.map((c) => 'slot ' + c.slot + ' ' + c.name).join(', ') : '');
  if (!window.confirm('Right-side slot probe — write these probe F-keys?\n\n' + list + extra +
      '\n\nThe whole base keymap is written through the gated path (auto-backup, fresh read, ' +
      'echo check, read-back verify). Afterwards press each right-side key in the test box: ' +
      PROBE_PRESS_ORDER + '. Restore original keymap puts everything back exactly. Proceed?')) {
    plog('Probe write cancelled; nothing written.'); return;
  }
  const candidates = probeState.candidates;
  const done = await gatedTableWrite({
    cmd: 0x22, readCmd: 0x12, label: 'Base keymap', skipConfirm: true,
    buildAfter: (before) => P.buildProbeKeymap(before, candidates),
    compare: P.compareKeymapReadback,
    summarise: () => 'Right-side slot probe:\n' + list,
  });
  if (done) {
    probeState.active = true; probeState.restored = false;
    saveProbe(); renderProbe(); refreshButtons();
    plog('Probe F-keys written and read-back VERIFIED. Click the key test box and press, one at a time: ' +
      PROBE_PRESS_ORDER + '. Each arrival is recorded below; then Restore original keymap.');
    $('keyTest').focus();
  } else {
    plog('Probe write did not complete — see log. If a write landed, Restore original keymap in the probe area puts the scanned table back.');
    // A landed-but-unverified write still needs the restore path + banner.
    if (originals['Base keymap']) { probeState.active = true; saveProbe(); renderProbe(); refreshButtons(); }
  }
});
$('probeRestore').addEventListener('click', async () => {
  if (!probeState || !probeState.active) return;
  const original = Uint8Array.from(probeState.original);
  const done = await gatedTableWrite({
    cmd: 0x22, readCmd: 0x12, label: 'Base keymap', skipConfirm: true,
    buildAfter: () => Uint8Array.from(original),
    compare: P.compareKeymapReadback,
    summarise: (b, a, d) => 'Restore original keymap from before the right-side slot probe (' +
      d.length + ' slots differ from current).',
  });
  if (done) {
    probeState.active = false; probeState.restored = true;
    if (!probeState.hadOriginalBefore) delete originals['Base keymap'];
    saveProbe(); renderProbe(); refreshButtons();
    plog('Probe restore VERIFIED — original keymap is back; keys behave normally again. ' +
      'Copy the probe result and share it to pin the right-side slots.');
    $('loadKeymap').click();
  } else plog('Probe restore did not complete — probe is still marked ACTIVE. See log; do not assume keys are back.');
});
$('probeCopy').addEventListener('click', () => {
  if (probeState) copyText(P.formatProbeResult(probeState), 'probe result');
});

// ---------- remapping ----------
function keymapLabel() { return keymapState.layer === 'base' ? 'Base keymap' : 'Fn keymap'; }
function keymapCmds() { return keymapState.layer === 'base' ? { cmd: 0x22, readCmd: 0x12 } : { cmd: 0x26, readCmd: 0x16 }; }
function syncAssignPicker(key) {
  // Show the key's current assignment in the picker so picking the same
  // value again is a no-op and any change is a real change.
  if (!keymapState.loaded) return;
  const slot = L.slotFor(key);
  const cur = keymapState.loaded.slice(slot * 4, slot * 4 + 4);
  const idx = P.ASSIGNMENTS.findIndex((a) => a.entry.every((v, i) => v === cur[i]));
  if (idx >= 0) $('assignSel').value = String(idx);
}
function selectKey(key, btn) {
  keymapState.selected = key;
  for (const k of boardButtons.keyboard.values()) k.classList.remove('selected');
  btn.classList.add('selected');
  const slot = L.slotFor(key);
  let current = 'not loaded';
  if (keymapState.loaded) current = P.describeEntry(keymapState.loaded.slice(slot * 4, slot * 4 + 4)) +
    ' [' + P.toHex(keymapState.loaded.slice(slot * 4, slot * 4 + 4)) + ']';
  const staged = keymapState.staged.get(key.id);
  $('selectedKey').textContent = developerMode
    ? key.label + ' · slot ' + slot + (key.protected ? ' · PROTECTED (cannot reassign)' : '') +
      ' · current: ' + current + (staged ? ' · staged: ' + P.describeEntry(staged.entry) : '')
    : key.protected
      ? key.label + ' — this key can\'t be changed.'
      : key.label + (keymapState.loaded
          ? ' currently does: ' + P.describeEntry(keymapState.loaded.slice(slot * 4, slot * 4 + 4)) +
            '. Choose a new option below, then Apply.'
          : ' — connect the keyboard, then choose what this key does below.');
  syncAssignPicker(key);
  if (!developerMode && !key.protected) openPicker(key); else closePicker();
  refreshButtons();
  // Normal mode has no Load button: fetch the keymap on first select.
  if (!keymapState.loaded && cmdDevice) loadKeymapFromKeyboard();
}
let f75Staged = new Map(); // name -> {label, action} (dev staged flow, F75)
function renderStaged() {
  if (isF75()) {
    $('stagedList').textContent = f75Staged.size
      ? [...f75Staged.values()].map((s) => s.label + ' → ' + s.actionName).join('\n')
      : 'No staged changes.';
    refreshButtons();
    return;
  }
  const items = [...keymapState.staged.values()];
  $('stagedList').textContent = items.length
    ? items.map((s) => s.key.label + ' (slot ' + L.slotFor(s.key) + ') → ' + P.describeEntry(s.entry)).join('\n')
    : 'No staged changes.';
  for (const b of boardButtons.keyboard.values())
    b.classList.toggle('staged', keymapState.staged.has(b.dataset.keyId));
  refreshButtons();
}
$('stageAssign').addEventListener('click', () => {
  if (isF75()) {
    if (!f75Sel || f75Sel === 'fn') return;
    const choice = P.ASSIGNMENTS[Number($('assignSel').value)];
    const mods = [...document.querySelectorAll('.mod:checked')].map((m) => m.value);
    const entry = P.withModifiers(choice.entry, mods);
    const action = entryToF75Action(entry);
    if (!action) { $('remapStatus').textContent = choice.name + ' is not supported on this keyboard.'; return; }
    f75Staged.set(f75Sel, { label: f75SelLabel, action, actionName: choice.name });
    renderStaged();
    return;
  }
  const key = keymapState.selected; if (!key) return;
  if (key.protected) { plog(key.label + ' is protected and cannot be reassigned.'); return; }
  const entry = P.ASSIGNMENTS[Number($('assignSel').value)].entry;
  const mods = [...document.querySelectorAll('.mod:checked')].map((m) => m.value);
  keymapState.staged.set(key.id, { key, entry: P.withModifiers(entry, mods) });
  renderStaged();
});
$('stageDefault').addEventListener('click', () => {
  if (isF75()) {
    if (!f75Sel || f75Sel === 'fn') return;
    f75Staged.set(f75Sel, { label: f75SelLabel, action: null, actionName: 'Factory default' });
    renderStaged();
    return;
  }
  const key = keymapState.selected; if (!key || key.protected) return;
  keymapState.staged.set(key.id, { key, entry: [0, 0, 0, 0] });
  renderStaged();
});
$('layerSel').addEventListener('change', () => {
  keymapState.layer = $('layerSel').value;
  closePicker();
  if (isF75()) { f75Staged.clear(); renderStaged(); refreshButtons(); return; }
  keymapState.loaded = null; keymapState.staged.clear(); renderStaged(); refreshButtons();
  if (cmdDevice) loadKeymapFromKeyboard();
});
async function loadKeymapFromKeyboard() {
  const { readCmd } = keymapCmds();
  keymapState.loaded = await readBlock(readCmd, 512, keymapLabel().toLowerCase(), true);
  if (keymapState.loaded) {
    plog(keymapLabel() + ' loaded: ' + P.parseKeymap(keymapState.loaded).nonZeroSlots + ' non-zero slots.');
    for (const key of L.KEYS) {
      const slot = L.slotFor(key);
      const btn = keyButton('keyboard', key.id);
      if (btn) btn.querySelector('.ksub').textContent =
        P.describeEntry(keymapState.loaded.slice(slot * 4, slot * 4 + 4)).slice(0, 14);
    }
    if (keymapState.selected) {
      syncAssignPicker(keymapState.selected);
      const btn = keyButton('keyboard', keymapState.selected.id);
      if (btn) selectKey(keymapState.selected, btn);
    }
  }
  return keymapState.loaded;
}
$('loadKeymap').addEventListener('click', loadKeymapFromKeyboard);
// Assignment picker (normal mode): click a key on the board -> this
// panel opens with every assignable option as a button, grouped ->
// select one (highlighted) -> big Apply writes it immediately through
// the same gated path as ever (auto-backup, fresh read, echo check,
// read-back verify, busy lock), with no Stage step and no confirm
// dialog. Developer mode keeps the dropdown + staged flow instead.
function pickerGroupOf(a) {
  if (/^[A-Z]$/.test(a.name)) return 'Letters';
  if (/^F\d+$/.test(a.name)) return 'F-keys';
  if (a.group === 'Media / Consumer') return 'Media';
  if (a.group === 'Mouse') return 'Mouse';
  if (a.group === 'Macros') return 'Macros';
  if (a.group === 'Special') return 'Special';
  if (/^Numpad|^Num Lock/.test(a.name)) return 'Numpad';
  if (/^(Left|Right) (Ctrl|Shift|Alt|Win)$/.test(a.name)) return 'Modifiers';
  if (/^[`0-9\-=]/.test(a.name)) return 'Numbers';
  if (/^[\[\]\\;',./]/.test(a.name)) return 'Punctuation';
  return 'Navigation & editing';
}
const PICKER_GROUPS = ['Letters', 'Numbers', 'Punctuation', 'F-keys',
  'Navigation & editing', 'Modifiers', 'Numpad', 'Media', 'Mouse', 'Macros', 'Special'];
function currentAssignmentIndex(key) {
  if (!keymapState.loaded) return null;
  const slot = L.slotFor(key);
  const cur = keymapState.loaded.slice(slot * 4, slot * 4 + 4);
  const idx = P.ASSIGNMENTS.findIndex((a) => a.entry.every((v, i) => v === cur[i]));
  return idx >= 0 ? idx : null;
}
// Same picker options for every keyboard; only the internal entry ->
// action translation differs per protocol. Unsupported options for the
// connected hardware are not offered (mouse/media the F75 lacks).
function entryToF75Action(entry) {
  const e = Array.from(entry);
  if (e.every((v) => v === 0)) return null; // factory default
  if (e[0] === 0x05) return { kind: 'disable' };
  if (e[0] === 0x06) return { kind: 'macro', macro: e[1], mode: 'once', count: 1 };
  if (e[0] === 0x03) {
    const usage = e[1] | (e[2] << 8);
    const media = Object.keys(A.MEDIA).find((k) => A.MEDIA[k] === usage);
    return media ? { kind: 'media', media } : undefined;
  }
  if (e[0] === 0x02) {
    const mods = [];
    if (e[1] & 1) mods.push('ctrl');
    if (e[1] & 2) mods.push('shift');
    if (e[1] & 4) mods.push('alt');
    if (e[1] & 8) mods.push('win');
    if (e[2] >= 0xe0 && e[2] <= 0xe7) {
      const name = ['lctrl','lshift','lalt','lwin','rctrl','rshift','ralt','rwin'][e[2] - 0xe0];
      return { kind: 'key', key: name, mods };
    }
    const name = Object.keys(A.KEY_USAGE).find((k) => A.KEY_USAGE[k] === e[2]);
    return name ? { kind: 'key', key: name, mods } : undefined;
  }
  return undefined;
}
function describeF75Action(action) {
  if (!action) return 'Factory default';
  if (action.kind === 'disable') return 'Disabled';
  if (action.kind === 'macro') return 'Macro ' + action.macro;
  if (action.kind === 'media') return action.media;
  return ((action.mods || []).join('+') + (action.mods && action.mods.length ? '+' : '') +
    action.key.toUpperCase());
}
function pickerItems() {
  let items = P.ASSIGNMENTS.map((a, i) => ({ a, i }));
  if (isF75()) {
    items = items.filter(({ a }) => entryToF75Action(a.entry) !== undefined);
    for (let n = 20; n < 100; n++)
      items.push({ a: { name: 'Macro ' + n + ' (play once)', entry: [0x06, n, 0, 0], group: 'Macros' }, i: 1000 + n });
    items.push({ a: { name: 'Disable key', entry: [0x05, 0x03, 0, 0], group: 'Special' }, i: 2000 });
  }
  return items;
}
function renderPicker() {
  const wrap = $('pickerGroups');
  wrap.innerHTML = '';
  const query = ($('pickerSearch').value || '').trim().toLowerCase();
  for (const group of PICKER_GROUPS) {
    const items = pickerItems()
      .filter(({ a }) => pickerGroupOf(a) === group &&
        (!query || a.name.toLowerCase().includes(query)));
    if (!items.length) continue;
    const section = document.createElement('div');
    section.className = 'picker-group';
    const h = document.createElement('h4'); h.textContent = group; section.appendChild(h);
    const grid = document.createElement('div'); grid.className = 'picker-grid';
    for (const { a, i } of items) {
      const b = document.createElement('button');
      b.className = 'picker-opt' + (i === pickerChoice ? ' selected' : '');
      b.textContent = a.name;
      b.dataset.assignIndex = String(i);
      b.addEventListener('click', () => {
        pickerChoice = i;
        pickerChoiceEntry = a;
        for (const el of wrap.querySelectorAll('.picker-opt'))
          el.classList.toggle('selected', Number(el.dataset.assignIndex) === i);
        $('pickerChoice').textContent = (isF75() ? f75SelLabel
          : keymapState.selected && keymapState.selected.label)
          ? (isF75() ? f75SelLabel : keymapState.selected.label) + ' → ' + a.name : '';
        refreshButtons();
      });
      grid.appendChild(b);
    }
    section.appendChild(grid);
    wrap.appendChild(section);
  }
  if (!wrap.children.length) {
    const p = document.createElement('p');
    p.className = 'hint'; p.textContent = 'No options match that search.';
    wrap.appendChild(p);
  }
}
function openPicker(key) {
  if (isF75()) {
    pickerChoice = null; pickerChoiceEntry = null;
    const cur = f75State()[keymapState.layer][f75Sel];
    $('pickerTitle').textContent = key.label + ' — choose what this key does';
    $('pickerCurrent').textContent = 'Currently: ' + describeF75Action(cur) +
      '. Pick an option, then Apply.';
    $('pickerChoice').textContent = '';
    $('assignPicker').classList.remove('hidden');
    renderPicker();
    refreshButtons();
    return;
  }
  pickerChoice = currentAssignmentIndex(key);
  pickerChoiceEntry = pickerChoice != null ? P.ASSIGNMENTS[pickerChoice] : null;
  $('pickerTitle').textContent = key.label + ' — choose what this key does';
  $('pickerCurrent').textContent = keymapState.loaded
    ? 'Currently: ' + P.describeEntry(keymapState.loaded.slice(L.slotFor(key) * 4, L.slotFor(key) * 4 + 4)) +
      '. Pick an option, then Apply.'
    : 'Connect the keyboard to see and change what this key does.';
  $('pickerChoice').textContent = pickerChoice != null
    ? key.label + ' → ' + P.ASSIGNMENTS[pickerChoice].name : '';
  $('assignPicker').classList.remove('hidden');
  renderPicker();
  refreshButtons();
}
function closePicker() {
  const panel = $('assignPicker');
  if (panel) panel.classList.add('hidden');
}
$('pickerCancel').addEventListener('click', () => {
  closePicker();
  $('remapStatus').textContent = '';
});
$('pickerSearch').addEventListener('input', renderPicker);
$('pickerApply').addEventListener('click', async () => {
  if (isF75()) {
    const status = $('remapStatus');
    if (!f75Sel || !pickerChoiceEntry) return;
    if (f75Sel === 'fn') { status.textContent = "Fn can't be changed."; closePicker(); return; }
    const action = entryToF75Action(pickerChoiceEntry.entry);
    if (action === undefined) { status.textContent = pickerChoiceEntry.name + ' is not supported on this keyboard.'; return; }
    if (action && action.kind === 'macro' && action.macro >= f75State().macros.length) {
      status.textContent = 'Macro ' + action.macro + ' does not exist yet — record it in Macros first.';
      return;
    }
    const s = f75State();
    if (action === null) delete s[keymapState.layer][f75Sel];
    else s[keymapState.layer][f75Sel] = action;
    f75Save(s);
    status.textContent = 'Applying ' + f75SelLabel + ' → ' + pickerChoiceEntry.name + '…';
    const ok = await f75WriteKeymap(null);
    status.textContent = ok
      ? '✅ ' + f75SelLabel + ' → ' + pickerChoiceEntry.name + ' applied.'
      : '❌ ' + f75SelLabel + ' → ' + pickerChoiceEntry.name + " didn't apply — see log.";
    if (ok) closePicker();
    refreshButtons();
    return;
  }
  const key = keymapState.selected;
  const status = $('remapStatus');
  if (!key || pickerChoice == null) return;
  if (key.protected) { status.textContent = key.label + ' can\'t be changed.'; closePicker(); return; }
  const choice = pickerChoiceEntry || P.ASSIGNMENTS[pickerChoice];
  if (!cmdDevice) { status.textContent = 'Connect the keyboard first — nothing was changed.'; return; }
  if (!writeGateOpen) { status.textContent = 'Writing is paused after an earlier mismatch. Reconnect the keyboard and try again.'; return; }
  if (!slotGateOpen()) { status.textContent = 'Remapping is locked for this keyboard until its layout is verified (Developer mode).'; return; }
  if (writeBusy) { status.textContent = 'One moment — a change is still being written.'; return; }
  const { cmd, readCmd } = keymapCmds();
  status.textContent = 'Applying ' + key.label + ' → ' + choice.name + '…';
  const done = await gatedTableWrite({
    cmd, readCmd, label: keymapLabel(), skipConfirm: true,
    buildAfter: (before) => {
      const after = Uint8Array.from(before);
      after.set(choice.entry, L.slotFor(key) * 4);
      P.assertKeymapWriteSafe(before, after);
      return after;
    },
    compare: P.compareKeymapReadback,
    summarise: () => key.label + ' → ' + choice.name,
  });
  await loadKeymapFromKeyboard(); // labels/picker reflect what the keyboard holds
  if (done) {
    status.textContent = '✅ ' + key.label + ' → ' + choice.name + ' applied.';
    closePicker();
  } else {
    status.textContent = '❌ ' + key.label + ' → ' + choice.name +
      ' didn\'t apply — the key is unchanged. ' +
      (writeGateOpen ? 'Try again.' : 'Reconnect the keyboard and try again.');
    // Keep the picker open with the chosen option still highlighted.
    pickerChoice = P.ASSIGNMENTS.indexOf(choice); pickerChoiceEntry = choice;
    renderPicker();
    $('pickerChoice').textContent = key.label + ' → ' + choice.name;
  }
  refreshButtons();
});
$('applyKeymap').addEventListener('click', async () => {
  if (isF75()) {
    const s = f75State();
    for (const [name, staged] of f75Staged) {
      if (staged.action === null) delete s[keymapState.layer][name];
      else s[keymapState.layer][name] = staged.action;
    }
    f75Save(s);
    const ok = await f75WriteKeymap(null);
    $('remapStatus').textContent = ok ? '✅ Remap applied.' : '❌ Remap didn\'t apply — see log.';
    if (ok) { f75Staged.clear(); renderStaged(); }
    refreshButtons();
    return;
  }
  if (!slotGateOpen()) { plog('Remap locked until slot map verified (4 anchors).'); return; }
  const { cmd, readCmd } = keymapCmds();
  const staged = [...keymapState.staged.values()];
  const done = await gatedTableWrite({
    cmd, readCmd, label: keymapLabel(), skipConfirm: true,
    buildAfter: (before) => {
      const after = Uint8Array.from(before);
      for (const s of staged) after.set(s.entry, L.slotFor(s.key) * 4);
      P.assertKeymapWriteSafe(before, after);
      return after;
    },
    compare: P.compareKeymapReadback,
    summarise: () => staged.map((s) => s.key.label + ' (slot ' + L.slotFor(s.key) + ') → ' + P.describeEntry(s.entry)).join('\n'),
  });
  if (done) { keymapState.staged.clear(); renderStaged(); $('loadKeymap').click(); }
});
$('restoreKeymap').addEventListener('click', async () => {
  if (isF75()) {
    const s = f75State(); s[keymapState.layer] = {}; f75Save(s);
    const ok = await f75WriteKeymap(null);
    $('remapStatus').textContent = ok ? '✅ Original key assignments restored.'
      : '❌ Restore didn\'t finish — see log.';
    refreshButtons();
    return;
  }
  const { cmd, readCmd } = keymapCmds();
  // One click, no confirm — same as Aula restore.
  const done = await restoreTable(keymapLabel(), cmd, readCmd, { skipConfirm: true });
  if (done) {
    $('remapStatus').textContent = '✅ Original key assignments restored.';
    await loadKeymapFromKeyboard();
  } else if (!developerMode && originals[keymapLabel()]) {
    $('remapStatus').textContent = '❌ Restore didn\'t finish — reconnect the keyboard and try again.';
  }
});
$('defaultKeymap').addEventListener('click', async () => {
  // Destructive: exactly one confirm, identical on both keyboards.
  if (!confirmDestructive('Reset key assignments to factory defaults? Your remaps will be removed.')) return;
  if (isF75()) {
    const s = f75State(); s.base = {}; s.fn = {}; f75Save(s);
    const ok = await f75WriteKeymap(null);
    $('remapStatus').textContent = ok ? '✅ Factory defaults restored.'
      : '❌ Factory defaults didn\'t apply — see log.';
    refreshButtons();
    return;
  }
  if (!slotGateOpen()) { plog('Remap locked until slot map verified.'); return; }
  const { cmd, readCmd } = keymapCmds();
  const done = await gatedTableWrite({
    cmd, readCmd, label: keymapLabel(), skipConfirm: true,
    buildAfter: (before) => {
      const after = new Uint8Array(512);
      // Protected + firmware-function slots stay exactly as read.
      for (let s = 0; s < 128; s++) {
        const e = before.slice(s * 4, s * 4 + 4);
        if (P.PROTECTED_SLOTS.has(s) || e[0] === 0x0d) after.set(e, s * 4);
      }
      P.assertKeymapWriteSafe(before, after);
      return after;
    },
    compare: P.compareKeymapReadback,
    summarise: () => 'Reset ' + keymapLabel() + ' to factory defaults (protected/Fn-function slots preserved).',
  });
  if (done) $('loadKeymap').click();
});

// ---------- lighting ----------
function effectSummary(b) { return P.describeEffect(b).replace('mode=' + b[0], 'mode=' + b[0] + ' (' + (P.EFFECT_NAMES[b[0]] || 'per-key') + ')'); }
function loadEffectControls(b) {
  $('effect').value = String(b[0] === 0x80 ? 20 : Math.min(b[0], 21)); // 128 normalises to 20 on this firmware
  $('color').value = '#' + [b[1], b[2], b[3]].map((v) => v.toString(16).padStart(2, '0')).join('');
  $('color2').value = '#' + [b[5], b[6], b[7]].map((v) => v.toString(16).padStart(2, '0')).join('');
  $('rainbow').checked = !!b[8];
  $('brightness').min=0; $('brightness').max=6; $('brightness').value = Math.min(b[9], 6); $('brightnessVal').textContent = $('brightness').value;
  $('speed').value = Math.min(b[10], 5); $('speedVal').textContent = $('speed').value;
  $('direction').value = String(Math.min(b[11], 3));
}
function syncSliderLabel(id) { $(id + 'Val').textContent = (id==='brightness'&&linkKind==='aula-f75-max'&&Number($(id).value)===0)?'Off':$(id).value; }
$('brightness').addEventListener('input', () => syncSliderLabel('brightness'));
$('speed').addEventListener('input', () => syncSliderLabel('speed'));
async function loadLightingFromKeyboard() {
  if (!cmdDevice) return;
  const cur = await readBlock(0x13, 16, 'lighting-effect', true);
  if (!cur) { if (developerMode) $('lightingStatus').textContent = 'Effect read failed — see log.'; return; }
  lightingLoaded = true;
  loadEffectControls(cur);
  $('lightingStatus').textContent = developerMode
    ? 'Current: ' + effectSummary(cur) + ' [' + bytesHex(cur) + ']'
    : 'Current effect loaded.';
}
$('readEffect').addEventListener('click', loadLightingFromKeyboard);
async function applyEffectChanges(changes, label, opts = {}) {
  return gatedTableWrite({
    cmd: 0x23, readCmd: 0x13, label: 'Lighting',
    skipBackup: !!opts.skipBackup, softReadback: !!opts.softReadback, skipConfirm: !!opts.skipConfirm,
    knownBefore: opts.knownBefore || null,
    buildAfter: (before) => P.buildEffectBytes(before, changes),
    compare: (w, r) => P.compareEffectReadback(w, r),
    summarise: (before, after) => 'Before: ' + effectSummary(before) + '\nAfter:  ' + effectSummary(after) +
      '\n(Byte 4 FF and tail AA55 are write markers; they read back 00. Per-key mode 128 reads back as mode 20 on this firmware.)',
  });
}
function loadF75Lighting(){ $('brightness').min=0; $('brightness').max=5; $('effect').innerHTML=A.LIGHTING_MODES.map((n,i)=>'<option value="'+i+'">'+n+'</option>').join(''); $('effect').value='1'; $('brightness').value=5; $('speed').value=3; syncSliderLabel('brightness'); syncSliderLabel('speed'); try{ const s=JSON.parse(localStorage.getItem('f75.lighting')||'null'); if(!s) return;
  $('effect').value=s.mode; $('color').value=s.color; $('rainbow').checked=!!s.rainbow;
  $('brightness').value=s.brightness; $('speed').value=s.speed; $('direction').value=s.direction;
  syncSliderLabel('brightness'); syncSliderLabel('speed'); }catch{} }
async function applyF75Lighting(){
  if(!f75Device||writeBusy) return; writeBusy=true; refreshButtons();
  const c=$('color').value, state={mode:Number($('effect').value),color:c,rainbow:$('rainbow').checked,
    brightness:Math.max(0,Math.min(5,Number($('brightness').value))),speed:Math.max(1,Math.min(5,Number($('speed').value))),direction:Number($('direction').value)};
  const rgb=[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
  plog('=== F75 MAX LIGHTING APPLY '+JSON.stringify(state)+' ===');
  try{ if(f75Dongle){
      const variant = AD.lightingVariant(AD.VERIFIED_LIGHTING_VARIANT);
      const dev = variant.channel === 'ff59' ? f75CmdDevice : f75Device;
      if(!dev) throw new Error('dongle lighting variant ' + variant.id + ' needs the ' + variant.channel.toUpperCase() + ' channel — reconnect and pick 2.4G Dongle');
      if(!dev.opened) await dev.open();
      plog('F75 dongle lighting via verified variant ' + variant.id + ' (hardware-verified 2026-12-25)');
      for(const f of variant.frames({...state,rgb})){
        await dev.sendReport(0,f.bytes);
        plog('F75 dongle -> '+f.label+' ['+bytesHex(f.bytes)+']');
        if(f.delayAfter) await sleep(f.delayAfter); }
    } else {
    const dev = f75Device;
    if(!dev.opened) await dev.open();
    for(const f of A.lightingFrames({...state,rgb})){
      await dev.sendFeatureReport(0,f.bytes);
      plog('F75 -> '+f.label+' ['+bytesHex(f.bytes.slice(0,16))+' ...]');
      await sleep(A.STEP_DELAY_MS);
      if(f.expectAckFor!==null){ const reply=await f75Device.receiveFeatureReport(0);
        const bytes=new Uint8Array(reply.buffer,reply.byteOffset,reply.byteLength);
        const ack=A.parseAck(bytes,f.expectAckFor);
        plog('F75 <- ACK '+bytesHex(bytes.slice(0,16))+' ... '+(ack.ok?'OK':'FAILED: '+ack.reason));
        if(!ack.ok) throw new Error('ACK failed at '+f.label); }
      await sleep(A.STEP_DELAY_MS); } }
    localStorage.setItem('f75.lighting',JSON.stringify(state));
    $('lightingStatus').textContent='✅ Lighting applied.';
    plog('=== F75 MAX LIGHTING OK ===');
  }catch(e){ $('lightingStatus').textContent='❌ Lighting failed — see log.'; plog('F75 lighting error: '+e.message); }
  finally{ writeBusy=false; refreshButtons(); } }
$('applyLighting').addEventListener('click', async () => {
  if (linkKind === 'aula-f75-max') return applyF75Lighting();
  const c = $('color').value;
  const done = await applyEffectChanges({
    mode: Number($('effect').value),
    color: [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)],
    color2: [parseInt($('color2').value.slice(1, 3), 16), parseInt($('color2').value.slice(3, 5), 16), parseInt($('color2').value.slice(5, 7), 16)],
    rainbow: $('rainbow').checked, brightness: Number($('brightness').value),
    speed: Number($('speed').value), direction: Number($('direction').value),
  }, 'Apply lighting', { skipConfirm: true });
  if (done) { lightingLoaded = true; $('lightingStatus').textContent = '✅ Lighting applied.'; }
});
$('restoreLighting').addEventListener('click', async () => {
  if (await restoreTable('Lighting', 0x23, 0x13, { skipConfirm: true })) {
    lightingLoaded = false; await loadLightingFromKeyboard();
    if (!developerMode) $('lightingStatus').textContent = '✅ Original lighting restored.';
  }
});
$('livePreview').addEventListener('click', async () => {
  if (!cmdDevice) return;
  if (isDongle()) { $('liveStatus').textContent = 'Live preview is wired-only for now; stored per-key colours and lighting effects work over the dongle.'; return; }
  const c = $('liveColor').value;
  const rgb = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const colors = {};
  for (const key of L.KEYS) if (key.kind === 'key') colors[L.slotFor(key)] = rgb;
  const frame = P.buildColorTable(colors);
  try {
    for (const chunk of P.planBlockWrite(0x32, frame)) {
      const reply = await transact(cmdDevice, chunk.request,
        (b) => b[0] === 0x55 && b[1] === 0x32, 400, 2);
      if (!reply) throw new Error('no echo at addr ' + chunk.addr);
    }
    $('liveStatus').textContent = 'Live frame sent (RAM only). Saved effect returns in ~5s.';
    plog('Live preview frame sent.');
  } catch (e) { $('liveStatus').textContent = 'Live preview failed: ' + e.message; plog('Live preview failed: ' + e.message); }
});

// ---------- per-key RGB / Design Studio ----------
// Painting is pure canvas state (perKeyState.colors by slot): it works
// with no keyboard connected. The ONLY keyboard write is the existing
// gated Apply below (cmd 0x24 whole table + per-key mode switch).
function setPaintTool(tool) {
  perKeyState.tool = tool;
  for (const [id, t] of [['toolPaint', 'paint'], ['toolErase', 'erase'], ['toolPick', 'pick']])
    $(id).classList.toggle('active', t === tool);
}
$('toolPaint').addEventListener('click', () => setPaintTool('paint'));
$('toolErase').addEventListener('click', () => setPaintTool('erase'));
$('toolPick').addEventListener('click', () => setPaintTool('pick'));
function paintKey(key, btn) {
  if (key.kind !== 'key') return;
  const slot = L.slotFor(key);
  if (perKeyState.tool === 'pick') {
    const rgb = perKeyState.colors[slot];
    if (rgb) {
      $('paintColor').value = D.rgbToHex(rgb);
      $('perKeyStatus').textContent = 'Picked ' + D.rgbToHex(rgb) + ' from ' + key.label + '.';
    } else $('perKeyStatus').textContent = key.label + ' is unpainted (black/off) — nothing to pick.';
    setPaintTool('paint');
    return;
  }
  const rgb = perKeyState.tool === 'erase' ? [0, 0, 0] : D.hexToRgb($('paintColor').value);
  if (!rgb) return;
  perKeyState.colors[slot] = rgb;
  const wasLoaded = perKeyState.loaded;
  perKeyState.loaded = true; // canvas is authoritative for Apply now
  btn.style.background = D.rgbToHex(rgb); // touched key only, no board re-render
  btn.classList.toggle('painted', rgb.some((v) => v > 0));
  if (!wasLoaded) refreshButtons();
}
// Drag-to-paint: pointerdown paints, pointerover with a button held
// keeps painting. No pointer capture, so events keep hitting each key.
function paintBoardEvent(e, requireButton) {
  if (requireButton && !(e.buttons & 1)) return;
  const btn = e.target.closest('#perKeyBoard .key');
  if (!btn) return;
  const key = L.KEYS.find((k) => k.id === btn.dataset.keyId);
  if (key) paintKey(key, btn);
}
$('perKeyBoard').addEventListener('pointerdown', (e) => { e.preventDefault(); paintBoardEvent(e, false); });
$('perKeyBoard').addEventListener('pointerover', (e) => {
  if (perKeyState.tool !== 'pick') paintBoardEvent(e, true); // eyedropper is click-only
});
function renderPerKey() {
  for (const key of L.KEYS) {
    const btn = keyButton('perKeyBoard', key.id);
    if (!btn) continue;
    const rgb = perKeyState.colors[L.slotFor(key)];
    btn.style.background = rgb ? D.rgbToHex(rgb) : '';
    btn.classList.toggle('painted', !!rgb && rgb.some((v) => v > 0));
  }
}
// Canonical key names shared by both boards, so one preset/design
// applies the same way on AK820 and F75 Max. Old saved designs keyed
// by AK820 layout id (r3c1) still load via translation.
const AK820_CANONICAL = { Esc:'esc', '`':'grave', '-':'minus', '=':'equal',
  Bksp:'backspace', Del:'delete', Tab:'tab', '[':'lbracket', ']':'rbracket',
  '\\':'backslash', PgUp:'pgup', PgDn:'pgdn', Caps:'caps', ';':'semicolon',
  "'":'quote', Enter:'enter', End:'end', Win:'lwin', Space:'space', Fn:'fn',
  ',':'comma', '.':'period', '/':'slash', '↑':'up', '←':'left', '↓':'down', '→':'right' };
function canonicalName(key) {
  if (key.label === 'Shift') return key.col === 0 ? 'lshift' : 'rshift';
  if (key.label === 'Ctrl') return key.row === 5 && key.col === 0 ? 'lctrl' : 'rctrl';
  if (key.label === 'Alt') return 'lalt';
  if (/^[A-Z]$/.test(key.label)) return key.label.toLowerCase();
  if (/^[0-9]$/.test(key.label) || /^F\d+$/.test(key.label)) return key.label.toLowerCase();
  return AK820_CANONICAL[key.label] || key.id;
}
function isF75() { return linkKind === 'aula-f75-max'; }
function setCanvasFromKeyIds(colorsByKeyId, statusText) {
  if (isF75()) {
    f75Paint = {};
    for (const [id, rgb] of Object.entries(colorsByKeyId)) {
      let name = id;
      if (/^r\d+c\d+$/.test(id)) { // old AK820-keyed design
        const key = L.KEYS.find((k) => k.id === id);
        if (!key) continue;
        name = canonicalName(key);
      }
      const led = A.LEDS[name];
      if (led !== undefined) f75Paint[led] = rgb;
    }
    perKeyState.loaded = true;
    renderF75Board($('f75PaintBoard'), 'paint');
    $('perKeyStatus').textContent = statusText;
    refreshButtons();
    return;
  }
  perKeyState.colors = {};
  for (const key of L.KEYS) {
    if (key.kind !== 'key') continue;
    const rgb = colorsByKeyId[key.id] || colorsByKeyId[canonicalName(key)];
    if (rgb) perKeyState.colors[L.slotFor(key)] = rgb;
  }
  perKeyState.loaded = true;
  renderPerKey();
  $('perKeyStatus').textContent = statusText;
  refreshButtons();
}
// Custom presets: the user's own saved designs (localStorage
// 'ak820.designs', unchanged key/shape so existing saves keep working)
// are first-class presets in the same dropdown, under "My presets".
const CUSTOM_PRESET_PREFIX = 'custom:';
function customPresetValue(name) { return CUSTOM_PRESET_PREFIX + encodeURIComponent(name); }
function selectedCustomPreset() {
  const v = $('presetSel').value || '';
  if (!v.startsWith(CUSTOM_PRESET_PREFIX)) return null;
  const name = decodeURIComponent(v.slice(CUSTOM_PRESET_PREFIX.length));
  return loadJSONArray('ak820.designs').find((d) => d.name === name) || null;
}
function renderPresetOptions(keepValue) {
  const sel = $('presetSel');
  const current = keepValue !== undefined ? keepValue : sel.value;
  sel.innerHTML = '';
  const builtIn = document.createElement('optgroup'); builtIn.label = 'Built-in presets';
  for (const preset of D.PRESETS) {
    const o = document.createElement('option'); o.value = preset.id; o.textContent = preset.name;
    builtIn.appendChild(o);
  }
  sel.appendChild(builtIn);
  const mine = loadJSONArray('ak820.designs');
  if (mine.length) {
    const group = document.createElement('optgroup'); group.label = 'My presets';
    for (const saved of mine) {
      const o = document.createElement('option');
      o.value = customPresetValue(saved.name || 'Untitled design');
      o.textContent = saved.name || 'Untitled design';
      group.appendChild(o);
    }
    sel.appendChild(group);
  }
  const values = [];
  for (const g of sel.children) for (const o of g.children || []) values.push(o.value);
  sel.value = values.includes(current) ? current : (D.PRESETS[0] ? D.PRESETS[0].id : '');
  refreshDeletePreset();
}
function refreshDeletePreset() {
  const btn = $('deletePreset');
  if (btn) btn.disabled = !selectedCustomPreset();
}
$('presetSel').addEventListener('change', () => { refreshDeletePreset(); loadSelectedPreset(); });
$('deletePreset').addEventListener('click', () => {
  const saved = selectedCustomPreset();
  if (!saved) return;
  if (!confirmDestructive('Delete your preset "' + saved.name + '"? This cannot be undone.')) return;
  saveJSON('ak820.designs', loadJSONArray('ak820.designs').filter((d) => d.name !== saved.name));
  renderDesigns();
  $('perKeyStatus').textContent = 'Preset "' + saved.name + '" deleted.';
});
// Selecting a preset loads it onto the canvas immediately (preview);
// "Set preset on keyboard" loads AND applies in one click. Previously
// selecting did nothing and a separate Load + top Apply were needed,
// which read as "preset set doesn't work" (user report 2026-12-24).
function loadSelectedPreset() {
  const saved = selectedCustomPreset();
  if (saved) {
    try {
      loadDesignOntoCanvas(saved);
      $('perKeyStatus').textContent = 'My preset "' + saved.name + '" on canvas.' +
        ((cmdDevice || f75Device) ? ' Click Set preset on keyboard, or tweak keys then Apply.' : ' Connect the keyboard, then Set preset on keyboard.');
      plog('Custom per-key preset loaded onto canvas: ' + saved.name + ' (nothing written yet).');
      return saved.name;
    } catch (e) { $('perKeyStatus').textContent = 'Preset load failed: ' + e.message; return null; }
  }
  const preset = D.presetById($('presetSel').value);
  if (!preset) return null;
  const design = isF75()
    ? D.buildPreset(preset.id, A.layoutKeys(), A.boardSize)
    : D.buildPreset(preset.id, L.KEYS, { width: L.boardWidth, height: L.boardHeight });
  setCanvasFromKeyIds(design, 'Preset "' + preset.name + '" on canvas.' +
    ((cmdDevice || f75Device) ? ' Click Set preset on keyboard, or tweak keys then Apply.' : ' Connect the keyboard, then Set preset on keyboard.'));
  plog('Per-key preset loaded onto canvas: ' + preset.name + ' (nothing written yet).');
  return preset.name;
}
$('applyPreset').addEventListener('click', async () => {
  const name = loadSelectedPreset();
  if (!name) return;
  if (isF75()) {
    const ok = await applyF75PerKey();
    if (ok) $('perKeyStatus').textContent = '✅ Preset "' + name + '" set on keyboard.';
    return;
  }
  if (!cmdDevice) return; // canvas loaded; status already says connect first
  const ok = await applyPerKeyCanvas(true);
  if (ok) $('perKeyStatus').textContent = '✅ Preset "' + name + '" set on keyboard.';
});
// Saved designs: localStorage, keyed by layout key id (slot-independent).
function loadDesignOntoCanvas(saved) {
  const design = D.parseDesign(saved);
  setCanvasFromKeyIds(design.colors, 'Design "' + design.name + '" on canvas. Tweak, then Apply.');
  return design;
}
function renderDesigns() {
  const designs = loadJSONArray('ak820.designs');
  $('designList').innerHTML = designs.length ? '' : '<p class="hint">No saved presets yet — paint something, name it, and Save as preset.</p>';
  designs.forEach((saved) => {
    const div = document.createElement('div');
    div.className = 'design';
    div.innerHTML = '<strong></strong> <span class="hint"></span>';
    div.querySelector('strong').textContent = saved.name || 'Untitled design';
    div.querySelector('span').textContent = saved.createdAt ? new Date(saved.createdAt).toLocaleString() : '';
    const load = document.createElement('button'); load.textContent = 'Load onto canvas';
    load.addEventListener('click', () => {
      try { loadDesignOntoCanvas(saved); }
      catch (e) { $('perKeyStatus').textContent = 'Design load failed: ' + e.message; }
    });
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', () => {
      const list = loadJSONArray('ak820.designs')
        .filter((d) => !(d.name === saved.name && d.createdAt === saved.createdAt));
      saveJSON('ak820.designs', list); renderDesigns(); refreshButtons();
    });
    div.append(load, del);
    $('designList').appendChild(div);
  });
  renderPresetOptions();
  refreshButtons();
}
$('saveDesign').addEventListener('click', () => {
  const byKeyId = {};
  if (isF75()) {
    for (const [name, led] of Object.entries(A.LEDS))
      if (f75Paint[led]) byKeyId[name] = f75Paint[led];
  } else for (const key of L.KEYS) {
    const rgb = perKeyState.colors[L.slotFor(key)];
    if (key.kind === 'key' && rgb) byKeyId[canonicalName(key)] = rgb;
  }
  if (!Object.keys(byKeyId).length) { $('perKeyStatus').textContent = 'Canvas is empty — paint or load a preset before saving.'; return; }
  if (!$('designName').value.trim()) {
    $('perKeyStatus').textContent = 'Give your preset a name first, then Save as preset.';
    $('designName').focus();
    return;
  }
  const design = D.serializeDesign($('designName').value, byKeyId);
  const list = loadJSONArray('ak820.designs');
  const existing = list.findIndex((d) => d.name === design.name);
  if (existing >= 0 && !confirmDestructive('You already have a preset named "' + design.name + '". Replace it with the current canvas?')) {
    $('perKeyStatus').textContent = 'Preset "' + design.name + '" kept as it was — pick a different name to save a new one.';
    return;
  }
  if (existing >= 0) list[existing] = design; else list.unshift(design);
  if (!saveJSON('ak820.designs', list)) {
    $('perKeyStatus').textContent = 'Preset could not be saved (storage full?) — see log.';
    return;
  }
  $('designName').value = design.name; // keep name so re-save updates this preset
  $('perKeyStatus').textContent = 'Preset "' + design.name + '" saved' + (existing >= 0 ? ' (replaced previous).' : '.') +
    ' Find it under "My presets" in the Preset list above.';
  ['brightness', 'speed', 'musicGain'].forEach(syncSliderLabel);
  renderDesigns();
  renderPresetOptions(customPresetValue(design.name));
});
$('loadPerKey').addEventListener('click', async () => {
  const data = await readBlock(0x14, 512, 'per-key-colors', true);
  if (!data) { $('perKeyStatus').textContent = 'Per-key read failed — see log.'; return; }
  perKeyState.colors = P.parseColorTableFull(data);
  perKeyState.loaded = true;
  renderPerKey();
  $('perKeyStatus').textContent = developerMode ? 'Loaded: ' + P.parseColorTable(data).litEntries + ' lit entries. Paint, then Apply.' : 'Loaded from keyboard. Paint, then Apply.';
  refreshButtons();
});
$('fillAll').addEventListener('click', () => {
  const rgb = D.hexToRgb($('paintColor').value);
  if (isF75()) {
    for (const led of Object.values(A.LEDS)) f75Paint[led] = rgb;
    perKeyState.loaded = true; renderF75Board($('f75PaintBoard'), 'paint');
  } else {
    for (const key of L.KEYS) if (key.kind === 'key') perKeyState.colors[L.slotFor(key)] = rgb;
    perKeyState.loaded = true; renderPerKey();
  }
  refreshButtons();
});
$('clearAll').addEventListener('click', () => {
  if (isF75()) { f75Paint = {}; renderF75Board($('f75PaintBoard'), 'paint'); }
  else { perKeyState.colors = {}; renderPerKey(); }
  perKeyState.loaded = true;
  refreshButtons();
});
async function applyPerKeyCanvas(skipConfirm) {
  if (!cmdDevice) { $('perKeyStatus').textContent = 'Connect the keyboard first, then Apply.'; return false; }
  if (!writeGateOpen) { $('perKeyStatus').textContent = 'Write gate closed — reconnect and re-read first, then Apply.'; return false; }
  const table = P.buildColorTable(perKeyState.colors);
  let effectBefore = null;
  const done = await gatedTableWrite({
    cmd: 0x24, readCmd: 0x14, label: 'Per-key colours', skipConfirm: !!skipConfirm,
    // Scoped backup also captures effect (mode switch follows);
    // that single read is reused below instead of re-reading.
    backupExtraBlocks: [{ key: 'effect', readCmd: 0x13, size: 16 }],
    onBackup: (blocks) => { effectBefore = blocks.effect || null; },
    buildAfter: () => table,
    compare: P.compareTableReadback,
    summarise: (b, a, d) => 'Write per-key colour table (' + d.length + ' slots change), then switch effect to per-key mode (written 128, reads back 20 on this firmware).',
  });
  if (done) {
    // Scoped backup already taken (colour table + effect block). Soft
    // read-back: firmware normalises mode 128 -> 20 (2026-12-23), and
    // any remaining difference must not brick Apply.
    const eff = await applyEffectChanges({ mode: 0x80 }, 'Per-key mode',
      { skipBackup: true, softReadback: true, skipConfirm: true, knownBefore: effectBefore }); // composite: never a second OK
    $('perKeyStatus').textContent = eff
      ? 'Per-key colours applied, verified, and switched to per-key mode.'
      : 'Colours stored and verified, but effect mode switch was not verified — see log. Apply again to retry the switch.';
    refreshButtons();
    return eff;
  }
  refreshButtons();
  return false;
}
$('applyPerKey').addEventListener('click', async () => {
  if (isF75()) { await applyF75PerKey(); return; }
  await applyPerKeyCanvas(true);
});
$('restorePerKey').addEventListener('click', async () => {
  if (await restoreTable('Per-key colours', 0x24, 0x14, { skipConfirm: true })) { $('loadPerKey').click(); if (!developerMode) $('perKeyStatus').textContent = '✅ Original colours restored.'; }
});

// ---------- screen / clock ----------
async function syncClock(auto) {
  if (linkKind==='aula-f75-max') { const ok=await runF75(A.clockFrames(new Date()),'CLOCK',null); $('clockStatus').textContent=ok?'✅ Synced':'❌ Sync failed'; return; }
  if (!cmdDevice || !writeGateOpen || writeBusy) return;
  const now = new Date();
  const wait = settleRemaining(); if (wait > 0) await sleep(wait);
  if (!auto) await autoBackup('clock sync');
  const bytes = P.buildClockBytes(now);
  const chunk = P.planTransportBlockWrite(0x34, bytes, transportKind())[0];
  if (isDongle()) plog('DONGLE WRITE clock req=' + bytesHex(chunk.request));
  const reply = await transact(cmdDevice, chunk.request,
    (b) => b[0] === 0x55 && b[1] === 0x34, 1500, isDongle() ? 1 : 3);
  if (isDongle() && reply) plog('DONGLE WRITE clock echo ' + bytesHex(reply));
  const ok = reply && P.verifyTransportWriteEcho(reply, 0x34, 0, bytes, transportKind());
  $('clockStatus').textContent = ok ? '✅ Synced' : '❌ Sync failed';
  plog('Clock sync ' + (ok ? 'echo MATCH' : 'FAILED'));
  if (!ok) setGate(false, 'clock echo mismatch.');
}
$('syncClock').addEventListener('click', () => syncClock(false));
$('autoClock').addEventListener('change', () => saveJSON('ak820.autoClock', $('autoClock').checked));
$('screenAck').addEventListener('change', refreshButtons);
$('cancelUpload').addEventListener('click', () => { uploadCancelled = true; });

async function decodeFrames(file) {
  // Log exactly what the file holds: the 2026-12-23 black-screen upload
  // turned out to be a genuinely 1-frame GIF, and the old log could not
  // distinguish that from a decode fallback.
  const head = new Uint8Array(await file.slice(0, 6).arrayBuffer());
  const sig = String.fromCharCode(...head);
  const isGif = sig.startsWith('GIF8') || /\.gif$/i.test(file.name || '') || file.type === 'image/gif';
  plog('Screen file: ' + (file.name || '(unnamed)') + ' type=' + (file.type || '(none)') +
    ' size=' + file.size + 'B signature=' + (isGif ? sig : 'not-gif'));
  if (isGif && window.ImageDecoder) {
    try {
      const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: 'image/gif' });
      await dec.tracks.ready;
      const total = dec.tracks.selectedTrack.frameCount || 1;
      const count = Math.min(total, 140);
      const sources = [], delays = [];
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        sources.push(image);
        delays.push(image.duration ? Math.round(image.duration / 1000) : null);
      }
      const d0 = sources[0];
      plog('GIF decoded via ImageDecoder: ' + total + ' frame(s) in file, using ' + count +
        ', source ' + d0.displayWidth + 'x' + d0.displayHeight +
        ', frame delays ms: ' + delays.slice(0, 12).join(',') + (delays.length > 12 ? ',…' : ''));
      return { sources, delays, isGif, totalFrames: total };
    } catch (e) { plog('GIF ImageDecoder failed (' + e.message + '); falling back to single frame.'); }
  } else if (isGif) {
    plog('GIF file but ImageDecoder unavailable; decoding first frame only.');
  }
  const bmp = await createImageBitmap(file);
  plog('Decoded single frame via createImageBitmap: source ' + bmp.width + 'x' + bmp.height +
    (isGif ? ' (GIF: only frame 1 will be sent)' : ''));
  return { sources: [bmp], delays: [null], isGif, totalFrames: 1 };
}
function frameToRgb565(source, w, h) {
  const canvas = $('screenPreview');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return new Uint8Array(w * h * 2);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const sw = source.displayWidth || source.width, sh = source.displayHeight || source.height;
  const scale = Math.min(w / sw, h / sh);
  const dw = sw * scale, dh = sh * scale;
  ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const img = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 2);
  for (let i = 0; i < w * h; i++) {
    const [lo, hi] = P.rgbToRgb565le(img[i * 4], img[i * 4 + 1], img[i * 4 + 2]);
    out[i * 2] = lo; out[i * 2 + 1] = hi;
  }
  return out;
}
function drawRgb565Preview(frame, w, h) {
  const canvas = $('screenPreview');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx || !ctx.createImageData) return;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = frame[i * 2] | (frame[i * 2 + 1] << 8);
    img.data[i * 4] = ((v >> 11) & 31) << 3;
    img.data[i * 4 + 1] = ((v >> 5) & 63) << 2;
    img.data[i * 4 + 2] = (v & 31) << 3;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
async function uploadScreenFrames(rawFrames, w, h, delayMs, label, warnings) {
  if (isDongle()) { $('screenStatus').textContent = '❌ Plug in USB-C to upload.'; plog('Screen upload refused on dongle (FF67 absent).'); return; }
  if (!screenDevice) { $('screenStatus').textContent = 'Connect the keyboard (FF67) first.'; return; }
  const { frames, duplicated } = P.prepareScreenFrames(rawFrames.slice(0, 140));
  if (duplicated) plog('Single still frame duplicated to 2 identical frames so header byte 1 is a non-zero duration (1-frame header [01 00 FF…] rendered black on 2026-12-23).');
  const packets = P.buildScreenPackets(frames, delayMs);
  const header = packets[0].slice(8, 16);
  const blackPct = Math.round(P.frameBlackFraction(frames[0]) * 100);
  plog('Screen upload plan: ' + label + ' — ' + rawFrames.length + ' source frame(s), sending ' +
    frames.length + ' frame(s) at ' + w + 'x' + h + ', ' + packets.length + ' packets, header[0..7]=' +
    P.toHex(header) + ', first frame ' + blackPct + '% near-black.');
  const warnText = (warnings || []).concat(blackPct >= 99
    ? ['WARNING: the first frame is ' + blackPct + '% near-black as encoded — it will look black on the panel even if the upload works. Check the preview.'] : []);
  // One-click like Aula screen upload; the ack checkbox is the consent.
  for (const wtext of warnText) plog('Screen upload warning: ' + wtext);
  await autoBackup('screen upload');
  uploadCancelled = false;
  $('cancelUpload').disabled = false;
  $('uploadProgress').classList.remove('hidden');
  let ackWaiter = null, acks = 0, firstAck = null;
  const ackHandler = (e) => {
    const b = new Uint8Array(e.data.buffer);
    if (ackWaiter && b[0] === 0x55 && b[1] === 0x41) { const r = ackWaiter; ackWaiter = null; r(b); }
  };
  screenDevice.addEventListener('inputreport', ackHandler);
  try {
    for (let i = 0; i < packets.length; i++) {
      if (uploadCancelled) { $('screenStatus').textContent = 'Upload cancelled at packet ' + i + '/' + packets.length + ' (' + acks + ' acked). Screen may be incomplete until next upload.'; plog('Screen upload cancelled after ' + acks + '/' + packets.length + ' acks.'); return; }
      const ack = new Promise((resolve) => { ackWaiter = resolve; setTimeout(() => { if (ackWaiter === resolve) { ackWaiter = null; resolve(null); } }, 2000); });
      await screenDevice.sendReport(0, packets[i]);
      const ackBytes = await ack;
      if (!ackBytes) throw new Error('no 55 41 ack for packet ' + i + ' (' + acks + '/' + packets.length + ' acked before failure)');
      acks++; if (!firstAck) firstAck = ackBytes;
      $('uploadProgress').value = Math.round(((i + 1) / packets.length) * 100);
      $('screenStatus').textContent = 'Uploading packet ' + (i + 1) + '/' + packets.length + ' (' + acks + ' acked)…';
    }
    $('screenStatus').textContent = 'Upload complete (' + acks + '/' + packets.length + ' packets acked). Check the screen to confirm it displays as expected.';
    plog('Screen upload complete: ' + frames.length + ' frames ' + w + 'x' + h + ', packets=' + packets.length +
      ', acks=' + acks + ', first ack=' + P.toHex(firstAck.slice(0, 8)) + '. Visual result NOT verified by ack.');
  } catch (e) {
    $('screenStatus').textContent = 'Upload failed: ' + e.message + '. Screen may be incomplete; retry or use official driver.';
    plog('Screen upload failed: ' + e.message);
  } finally {
    screenDevice.removeEventListener('inputreport', ackHandler);
    $('cancelUpload').disabled = true;
  }
}
async function prepareScreenFile(file) {
  const w = 128, h = 128; // fixed, hardware-verified geometry (both profiles)
  const { sources, delays, isGif, totalFrames } = await decodeFrames(file);
  const frames = sources.map((src) => frameToRgb565(src, w, h));
  screenDecoded = { file, frames, delays, isGif, totalFrames, w, h };
  const delayText = delays.some((d) => d)
    ? 'frame delays ' + delays.slice(0, 6).map((d) => (d || '?') + 'ms').join(', ') + (delays.length > 6 ? ', …' : '')
    : 'delay ' + ($('frameDelay').value || 100) + 'ms';
  const blackPct = Math.round(P.frameBlackFraction(frames[0]) * 100);
  let info = file.name + ' · ' + totalFrames + ' frame(s) in file' +
    (frames.length !== totalFrames ? ', using first ' + frames.length : '') +
    ' · ' + delayText + ' · encoded ' + w + '×' + h + ' RGB565.';
  if (isGif && totalFrames === 1) info += ' ⚠ This GIF has only 1 frame — it will upload as a still image.';
  if (blackPct >= 99) info += ' ⚠ First frame is ' + blackPct + '% near-black — it will look black on the panel.';
  $('screenInfo').textContent = info;
  refreshButtons();
  // Animated preview at native delays (capped for sanity).
  if (screenPreviewTimer) { clearInterval(screenPreviewTimer); screenPreviewTimer = null; }
  let idx = 0;
  drawRgb565Preview(frames[0], w, h);
  if (frames.length > 1 && typeof setInterval === 'function') {
    screenPreviewTimer = setInterval(() => {
      idx = (idx + 1) % frames.length;
      drawRgb565Preview(frames[idx], w, h);
    }, Math.max(40, Math.min(1000, delays[0] || Number($('frameDelay').value) || 100)));
  }
  return screenDecoded;
}
$('screenFile').addEventListener('change', async () => {
  const file = $('screenFile').files[0];
  if (!file) return;
  try { await prepareScreenFile(file); }
  catch (e) { $('screenInfo').textContent = 'Could not decode that file: ' + e.message; }
});
function clearScreenSelection() {
  screenDecoded = null;
  if (screenPreviewTimer) { clearInterval(screenPreviewTimer); screenPreviewTimer = null; }
  $('screenFile').value = '';
  $('screenInfo').textContent = 'No file chosen yet.';
  $('screenStatus').textContent = '';
  const canvas = $('screenPreview');
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (ctx) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  refreshButtons();
}
$('clearScreenFile').addEventListener('click', clearScreenSelection);
const screenDrop = $('screenDrop');
screenDrop.addEventListener('click', () => $('screenFile').click());
screenDrop.addEventListener('dragover', (e) => { e.preventDefault(); screenDrop.classList.add('dragover'); });
screenDrop.addEventListener('dragleave', () => screenDrop.classList.remove('dragover'));
screenDrop.addEventListener('drop', async (e) => {
  e.preventDefault(); screenDrop.classList.remove('dragover');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!file) return;
  try { await prepareScreenFile(file); }
  catch (err) { $('screenInfo').textContent = 'Could not decode that file: ' + err.message; }
});
$('uploadScreen').addEventListener('click', async () => {
  const file = (screenDecoded && screenDecoded.file) || $('screenFile').files[0];
  if (!file) { $('screenStatus').textContent = 'Pick or drop a file first.'; return; }
  const w = 128, h = 128; // fixed, hardware-verified geometry (both profiles)
  const delayMs = Number($('frameDelay').value) || 100;
  const prepared = (screenDecoded && screenDecoded.file === file && screenDecoded.w === w && screenDecoded.h === h)
    ? screenDecoded : await prepareScreenFile(file);
  const warnings = [];
  if (prepared.isGif && prepared.totalFrames === 1)
    warnings.push('Note: this GIF has only 1 frame — it will be sent as a still image (duplicated to 2 identical frames).');
  const nativeDelays = prepared.delays.some((d) => d) ? prepared.delays.map((d) => d || delayMs) : delayMs;
  if (Array.isArray(nativeDelays)) plog('Using GIF-native frame delays (ms): ' + nativeDelays.slice(0, 12).join(','));
  if (linkKind==='aula-f75-max') { await f75UploadScreen(prepared.frames, nativeDelays, file.name||'image'); return; }
  await uploadScreenFrames(prepared.frames, w, h, nativeDelays, file.name || 'image', warnings);
});
$('uploadCalibration').addEventListener('click', async () => {
  const w = 128, h = 128; // fixed, hardware-verified geometry (both profiles)
  if (linkKind==='aula-f75-max') { const fr=P.buildCalibrationFrame(128,128); drawRgb565Preview(fr,128,128);
    await f75UploadScreen([fr],500,'calibration still'); return; }
  const frame = P.buildCalibrationFrame(w, h);
  drawRgb565Preview(frame, w, h);
  plog('Calibration still generated at ' + w + 'x' + h + ' (colour bars R G B W C M Y K on top; TL red/TR green/BL blue/BR white; corner blocks; centre cross). Compare the panel against the preview and report/photo what differs.');
  await uploadScreenFrames([frame], w, h, 500, 'calibration still',
    ['This is the built-in calibration pattern. After upload, compare the keyboard screen with the preview: bar order, corner colours, cropping, rotation/flip.']);
});

// ---------- profiles UI ----------
function renderProfiles() {
  const profiles = loadJSONArray('ak820.profiles');
  const backups = loadJSONArray('ak820.backups');
  $('profileList').innerHTML = profiles.length ? '' : '<p class="hint">No saved profiles yet.</p>';
  profiles.forEach((prof, idx) => {
    const div = document.createElement('div');
    div.className = 'profile';
    div.innerHTML = '<strong></strong> <span class="hint"></span>';
    div.querySelector('strong').textContent = prof.name;
    div.querySelector('span').textContent = new Date(prof.createdAt).toLocaleString() + (developerMode ? ' · ' + Object.keys(prof.blocks).join(', ') : '');
    const apply = document.createElement('button'); apply.textContent = 'Apply profile';
    apply.dataset.profileApply = '1';
    apply.addEventListener('click', () => applyProfile(prof));
    const exp = document.createElement('button'); exp.textContent = 'Export';
    exp.addEventListener('click', () => downloadJSON(prof.name.replace(/[^\w-]+/g, '_') + '.json', prof));
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', () => {
      if (!confirmDestructive('Delete profile "' + prof.name + '"?')) return;
      const list = loadJSONArray('ak820.profiles'); list.splice(idx, 1);
      saveJSON('ak820.profiles', list); renderProfiles();
    });
    div.append(apply, exp, del);
    $('profileList').appendChild(div);
  });
  $('exportProfile').disabled = !profiles.length;
  $('backupList').innerHTML = backups.length ? '' : 'No backups yet.';
  backups.forEach((prof, idx) => {
    const div = document.createElement('div');
    div.textContent = prof.name + ' · ' + new Date(prof.createdAt).toLocaleString() + ' ';
    const restore = document.createElement('button'); restore.textContent = 'Restore backup';
    restore.dataset.profileApply = '1';
    restore.addEventListener('click', () => applyProfile(prof));
    div.appendChild(restore);
    $('backupList').appendChild(div);
  });
  refreshButtons();
}
function downloadJSON(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  URL.revokeObjectURL(a.href);
}
$('saveProfile').addEventListener('click', async () => {
  const name = $('profileName').value.trim() || 'Profile ' + new Date().toLocaleString();
  const blocks = await readAllBlocks(true);
  const prof = P.makeProfile(name, blocks, { device: hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) });
  const list = loadJSONArray('ak820.profiles'); list.unshift(prof);
  saveJSON('ak820.profiles', list);
  plog('Profile saved: ' + name);
  renderProfiles();
});
$('exportProfile').addEventListener('click', () => {
  const list = loadJSONArray('ak820.profiles');
  if (list.length) downloadJSON(list[0].name.replace(/[^\w-]+/g, '_') + '.json', list[0]);
});
$('importProfile').addEventListener('change', async () => {
  const file = $('importProfile').files[0]; if (!file) return;
  try {
    const prof = JSON.parse(await file.text());
    P.parseProfile(prof); // validate
    const list = loadJSONArray('ak820.profiles'); list.unshift(prof);
    saveJSON('ak820.profiles', list);
    plog('Profile imported: ' + prof.name);
    renderProfiles();
  } catch (e) { plog('Import failed: ' + e.message); }
});
async function applyProfile(prof) {
  let parsed;
  try { parsed = P.parseProfile(prof); } catch (e) { plog('Profile invalid: ' + e.message); return; }
  const applyMsg = developerMode
    ? 'Apply profile "' + parsed.name + '"?\n\nBlocks: ' + Object.keys(parsed.blocks).join(', ') +
      '\nEach block is written through the gated verified path. Keymap blocks require slot-map verification.'
    : 'Apply profile "' + parsed.name + '"? This replaces your current keyboard setup. A backup is saved first.';
  if (!confirmDestructive(applyMsg)) return; // the single confirm; inner block writes skip
  await autoBackup('before profile ' + parsed.name);
  const jobs = [
    ['baseKeymap', 0x22, 0x12, 'Base keymap', P.compareKeymapReadback, true],
    ['fnKeymap', 0x26, 0x16, 'Fn keymap', P.compareKeymapReadback, true],
    ['perKeyColors', 0x24, 0x14, 'Per-key colours', P.compareTableReadback, false],
    ['effect', 0x23, 0x13, 'Lighting', (w, r) => P.compareEffectReadback(w, r), false],
    ['systemOptions', 0x21, 0x11, 'System settings', P.compareTableReadback, false],
    ['macros', 0x25, 0x15, 'Macros', P.compareMacroReadback, false],
  ];
  for (const [key, cmd, readCmd, label, compare, needsSlotGate] of jobs) {
    if (!parsed.blocks[key]) continue;
    if (needsSlotGate && !slotGateOpen()) { plog('Skipping ' + label + ': slot map not verified yet.'); continue; }
    const target = parsed.blocks[key];
    const done = await gatedTableWrite({
      cmd, readCmd, label, skipBackup: true, skipConfirm: true, sizeOverride: target.length,
      buildAfter: (before) => {
        const after = Uint8Array.from(target);
        if (cmd === 0x22 || cmd === 0x26) {
          for (const s of P.PROTECTED_SLOTS) after.set(before.slice(s * 4, s * 4 + 4), s * 4);
          P.assertKeymapWriteSafe(before, after);
        }
        if (cmd === 0x23) { after[4] = 0xff; after[14] = 0xaa; after[15] = 0x55; }
        return after;
      },
      compare,
      summarise: (b, a, d) => 'Profile ' + label + ': ' + d.length + ' slots change.',
    });
    if (!done) { plog('Profile apply stopped at ' + label + '.'); return; }
  }
  plog('Profile applied: ' + parsed.name);
}

// ---------- device / discovery / dongle ----------
function parseHexInput(text) {
  const c = text.trim().toLowerCase().replace(/^0x/, '');
  return /^[0-9a-f]{1,4}$/.test(c) ? parseInt(c, 16) : null;
}
$('scan').addEventListener('click', async () => {
  const vid = parseHexInput($('vid').value);
  const pid = $('pid').value.trim() ? parseHexInput($('pid').value) : null;
  if (vid === null) { $('deviceOut').textContent = 'Enter VID as hex.'; return; }
  const filter = { vendorId: vid }; if (pid !== null) filter.productId = pid;
  try {
    const devices = await navigator.hid.requestDevice({ filters: [filter] });
    $('deviceOut').textContent = JSON.stringify(devices.map(describe), null, 2);
    plog('Discovery: ' + JSON.stringify(devices.map(describe)));
  } catch (e) { $('deviceOut').textContent = 'Cancelled/failed: ' + e.message; }
});
$('granted').addEventListener('click', async () => {
  const devices = await navigator.hid.getDevices();
  $('deviceOut').textContent = JSON.stringify(devices.map(describe), null, 2);
});
$('dongleScan').addEventListener('click', async () => {
  try {
    const devices = await navigator.hid.requestDevice({ filters: [
      { vendorId: 0x0c45, productId: 0xfefc, usagePage: 0xff80, usage: 0x0001 },
      { vendorId: 0x0c45, productId: 0x800a, usagePage: 0xff13 },
      { vendorId: 0x0c45, productId: 0x800a, usagePage: 0xff68, usage: 0x0061 },
      { vendorId: 0x0c45, productId: 0xfefc },
      ...P.DONGLE_CANDIDATES.map((c) => ({ vendorId: c.vendorId, productId: c.productId })),
    ] });
    $('deviceOut').textContent = JSON.stringify(devices.map(describe), null, 2) +
      '\n\nCopy this JSON and send it for dongle identification. FF68 present = config may work; FF70/FF80 only = passive/probe research needed.';
    plog('Dongle discovery: ' + JSON.stringify(devices.map(describe)));
    if (devices.length) await adoptDevices([...devices, ...await navigator.hid.getDevices()]);
  } catch (e) { $('deviceOut').textContent = 'Cancelled/failed: ' + e.message; }
});
$('listen').addEventListener('click', async () => {
  const dev = cmdDevice || dongleDevice;
  if (!dev) return;
  listening = !listening;
  if (listening) {
    attachInput(dev);
    $('listen').textContent = 'Stop passive listen';
    plog('Passive listen ON on ' + dev.productName + ' — nothing is being sent. Press keys / turn knob / toggle Fn combos.');
  } else {
    if (dev !== cmdDevice) dev.removeEventListener('inputreport', inputHandler);
    $('listen').textContent = 'Start passive listen';
    plog('Passive listen OFF.');
  }
});
$('readAll').addEventListener('click', async () => {
  if (!window.confirm('Read ALL documented config blocks? Read-only; nothing is written. (AA reads can stop a playing macro.)')) return;
  plog('=== READ-ONLY CONFIG DUMP START' + (isDongle() ? ' (dongle FF80, 24B chunks)' : '') + ' ===');
  await refreshStatus();
  const blocks = await readAllBlocks(false);
  const factoryFn = await readBlock(0x1c, 512, 'factory-fn-keymap', false);
  const live = await readBlock(0x33, 512, 'live-colors', false);
  if (blocks.baseKeymap) plog('base-keymap non-zero slots=' + P.parseKeymap(blocks.baseKeymap).nonZeroSlots + '/128');
  if (blocks.perKeyColors) plog('per-key lit entries=' + P.parseColorTable(blocks.perKeyColors).litEntries);
  if (live) plog('live-colors lit entries=' + P.parseColorTable(live).litEntries);
  plog('=== DUMP DONE ===');
});
async function copyText(text, what) {
  try { if (window.ak820 && window.ak820.copyText) { await window.ak820.copyText(text); plog('(' + what + ' copied)'); return true; } } catch { /* fall through */ }
  try { window.focus(); await navigator.clipboard.writeText(text); plog('(' + what + ' copied)'); return true; } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  const ok = document.execCommand('copy');
  plog(ok ? '(' + what + ' copied)' : 'Copy failed — select the text manually.');
  ta.remove();
  return ok;
}
$('copyLog').addEventListener('click', () => copyText(logLines.join('\n'), 'log'));
$('clearLog').addEventListener('click', () => { logLines.length = 0; $('probeOut').textContent = ''; });


$('dongleReads').addEventListener('click', async () => {
  if (!isDongle()) return;
  if (!window.confirm('Read lighting effect + base/Fn keymaps over the dongle (FF80, 24-byte chunks)?\n\nRead-only diagnostic; nothing is written. Raw requests/replies are logged.')) return;
  plog('=== DONGLE CONFIG READS START (FF80, 32B payload, 24B data chunks) ===');
  await refreshStatus();
  const effect = await readBlock(0x13, 16, 'dongle lighting-effect', false);
  if (effect) { loadEffectControls(effect); $('lightingStatus').textContent = 'Dongle current: ' + effectSummary(effect) + ' [' + bytesHex(effect) + ']'; }
  const base = await readBlock(0x12, 512, 'dongle base-keymap', false);
  if (base) plog('dongle base-keymap non-zero slots=' + P.parseKeymap(base).nonZeroSlots + '/128');
  const fn = await readBlock(0x16, 512, 'dongle fn-keymap', false);
  if (fn) plog('dongle fn-keymap non-zero slots=' + P.parseKeymap(fn).nonZeroSlots + '/128');
  dongleReadsOk = !!(effect && base && fn);
  plog('=== DONGLE CONFIG READS ' + (dongleReadsOk ? 'OK' : 'FAILED — see log; gated writes will fail closed on their fresh read') + ' ===');
  $('deviceMeta').textContent = dongleReadsOk
    ? 'Dongle config reads OK (effect + keymaps over FF80). Full config available over dongle; screen upload wired-only.'
    : 'Dongle config reads failed — see log. Wake the keyboard in 2.4G mode and retry; wired USB-C also gives full config.';
  refreshButtons();
});
$('dongleProbe').addEventListener('click', async () => {
  // Resolve the FF80 interface specifically; never send on FF70.
  let dev = (dongleDevice && hasCollection(dongleDevice, 0xff80)) ? dongleDevice : null;
  if (!dev && navigator.hid) {
    const granted = await navigator.hid.getDevices();
    dev = granted.find((d) => d.vendorId === 0x0c45 && d.productId === 0xfefc && hasCollection(d, 0xff80)) || null;
    if (!dev) {
      try {
        const picked = await navigator.hid.requestDevice({ filters: [
          { vendorId: 0x0c45, productId: 0xfefc, usagePage: 0xff80, usage: 0x0001 }] });
        dev = picked.find((d) => hasCollection(d, 0xff80)) || null;
      } catch (e) { plog('Dongle FF80 selection cancelled/failed: ' + e.message); }
    }
  }
  if (!dev) {
    plog('Dongle probe aborted: no FF80:0001 interface granted. Use Scan dongle candidates and pick HS USB Dongle; FF70 is never probed.');
    $('deviceMeta').textContent = 'Dongle probe needs the FF80 interface — scan/pick the dongle first, then retry.';
    return;
  }
  dongleDevice = dev;
  if (!dev.opened) await dev.open();
  const ok = window.confirm(
    'Send read-only AA 10 device-info probe variants over the dongle FF80 collection?\n\n' +
    'Up to 4 documented framings (32/64-byte, truncated/wired header), stopping on a valid 55 10 reply. ' +
    'Nothing is written; FF70 is never probed. Keyboard must be awake in 2.4G mode; vendor software closed.');
  if (!ok) return;
  plog('Dongle probe v2 target: ' + JSON.stringify(describe(dev)));
  for (const c of dev.collections || []) {
    const sizes = (reports) => (reports || []).map((r) => 'id=' + r.reportId + ' items=' +
      (r.items || []).map((i) => (i.reportSize || 0) + 'x' + (i.reportCount || 0)).join(',')).join(' | ');
    plog('  collection ' + hex(c.usagePage) + ':' + hex(c.usage) +
      ' in[' + sizes(c.inputReports) + '] out[' + sizes(c.outputReports) + '] feat[' + sizes(c.featureReports) + ']');
  }
  let waiter = null;
  const handler = (e) => {
    const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const parsed = P.parseDongleProbeReply(b);
    plog('DONGLE INPUT reportId=' + e.reportId + ' bytes=' + b.length + ' ' + bytesHex(b) +
      (parsed.kind === 'ff70-status' ? '  <- FF70 status frame (wrong interface in v1.0), not AA device-info' : ''));
    if (waiter && parsed.ok) { const r = waiter; waiter = null; r(Uint8Array.from(b)); }
  };
  dev.addEventListener('inputreport', handler);
  try {
    for (const variant of P.DONGLE_PROBE_VARIANTS) {
      const reply = new Promise((resolve) => { waiter = resolve;
        setTimeout(() => { if (waiter === resolve) { waiter = null; resolve(null); } }, 1200); });
      const req = variant.build();
      plog('DONGLE PROBE [' + variant.id + '] ' + variant.label + ' SENDING ' + bytesHex(req));
      try { await dev.sendReport(0, req); }
      catch (e) { plog('DONGLE PROBE [' + variant.id + '] send failed: ' + e.message + ' (continuing to next variant)'); waiter = null; continue; }
      const data = await reply;
      if (data) {
        const parsed = P.parseDongleProbeReply(data);
        plog('Dongle probe SUCCESS variant=' + variant.id + ' reply: ' + JSON.stringify(parsed));
        $('deviceMeta').textContent = 'Dongle probe OK (' + variant.id + '): battery ' + parsed.batteryPercent +
          '% · wired IDs ' + hex(parsed.vid) + ':' + hex(parsed.pid) + ' · link byte ' + parsed.link +
          ' · firmware bcd 0x' + hex(parsed.firmwareBcd) +
          '. AA forwarding over FF80 proven on author\'s unit (reads + lighting write); full config available over dongle, screen upload wired-only.';
        dongleBattery = parsed.batteryPercent;
        return;
      }
      plog('DONGLE PROBE [' + variant.id + '] no valid 55 10 reply within 1.2s.');
    }
    plog('Dongle probe v2: no variant got a valid 55 10 reply. Keyboard awake in 2.4G? Cable unplugged? Vendor software closed? Send whole log.');
    $('deviceMeta').textContent = 'Dongle probe v2 got no valid reply on FF80. Wake keyboard in 2.4G, unplug cable, retry once; send the log either way.';
  } catch (e) { plog('Dongle probe failed: ' + e.message); }
  finally { dev.removeEventListener('inputreport', handler); refreshButtons(); }
});


// ---------- Aula F75 Max FF13 probe (Developer mode, read-only) ----------
// Documented probe: 04 18 begin -> ACK read-back -> 04 F0 finalize.
// Sends no configuration data; writes stay disabled for this profile.
$('f75Probe').addEventListener('click', async () => {
  if (!f75Device) { plog('F75 Max probe: FF13 command channel not granted — reconnect and pick the F75 Max.'); return; }
  if (!window.confirm('Run the documented F75 Max FF13 probe?\n\nSends 04 18 begin (feature report), reads the ACK, then 04 F0 finalize. No configuration is written.')) return;
  plog('=== F75 MAX FF13 PROBE START ===');
  plog('Target: ' + JSON.stringify(describe(f75Device)));
  try {
    if (!f75Device.opened) await f75Device.open();
    for (const frame of A.probeFrames()) {
      await f75Device.sendFeatureReport(0, frame.bytes);
      plog('F75 -> ' + frame.label + ' [' + bytesHex(frame.bytes.slice(0, 8)) + ' ...]');
      await sleep(A.STEP_DELAY_MS);
      if (frame.expectAckFor !== null) {
        const reply = await f75Device.receiveFeatureReport(0);
        const bytes = new Uint8Array(reply.buffer, reply.byteOffset, reply.byteLength);
        const ack = A.parseAck(bytes, frame.expectAckFor);
        plog('F75 <- ACK ' + bytesHex(bytes.slice(0, 16)) + ' ... ' + (ack.ok ? 'OK' : 'FAILED: ' + ack.reason));
        if (!ack.ok) { plog('=== F75 MAX PROBE FAILED — send this log ==='); return; }
      }
      await sleep(A.STEP_DELAY_MS);
    }
    plog('=== F75 MAX PROBE OK — FF13 channel verified on this unit ===');
    $('deviceMeta').textContent = 'Aula F75 Max FF13 probe OK. Channel verified; write features unlock one by one after hardware checks.';
  } catch (e) {
    plog('F75 Max probe error: ' + e.message + ' — send this log.');
  }
});

// ---------- Aula F75 Max dongle probe (Developer mode, read-only) ----------
// FF60 status query 20 01 + checksum; reply 20 01 00 <battery%>.
$('f75DongleProbe').addEventListener('click', async () => {
  if (!f75Device || !f75Dongle) { plog('F75 dongle probe: dongle FF60 channel not granted — reconnect and pick 2.4G Dongle.'); return; }
  if (!window.confirm('Run the F75 Max dongle probe v2?\n\nSends read-only status query variants (FF60 32B x3 with link-wake retries, then FF59 64B padded). No configuration is written. Keyboard must be awake in 2.4G mode, cable unplugged.')) return;
  plog('=== F75 MAX DONGLE PROBE START v2 ===');
  plog('Target FF60: ' + JSON.stringify(describe(f75Device)) + ' FF59=' + (f75CmdDevice ? JSON.stringify(describe(f75CmdDevice)) : 'not granted'));
  for (const [name, dev] of [['FF60', f75Device], ['FF59', f75CmdDevice]]) {
    if (!dev) continue;
    for (const c of dev.collections || []) {
      const sizes = (reports) => (reports || []).map((r) => 'id=' + r.reportId + ' items=' +
        (r.items || []).map((i) => (i.reportSize || 0) + 'x' + (i.reportCount || 0)).join(',')).join(' | ') || 'none';
      plog('  ' + name + ' collection ' + hex(c.usagePage) + ':' + hex(c.usage) +
        ' in[' + sizes(c.inputReports) + '] out[' + sizes(c.outputReports) + '] feat[' + sizes(c.featureReports) + ']');
    }
  }
  let waiter = null; let inputCount = 0;
  const mkHandler = (name) => (e) => {
    const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    inputCount++;
    plog('F75 dongle <- ' + name + ' input reportId=' + e.reportId + ' bytes=' + b.length + ' ' + bytesHex(b));
    if (waiter && AD.parseStatus(b).ok) { const r = waiter; waiter = null; r(Uint8Array.from(b)); }
  };
  const h60 = mkHandler('FF60'); const h59 = mkHandler('FF59');
  f75Device.addEventListener('inputreport', h60);
  if (f75CmdDevice) f75CmdDevice.addEventListener('inputreport', h59);
  try {
    if (!f75Device.opened) await f75Device.open();
    if (f75CmdDevice && !f75CmdDevice.opened) await f75CmdDevice.open();
    for (const variant of AD.PROBE_VARIANTS) {
      const dev = variant.channel === 'ff59' ? f75CmdDevice : f75Device;
      if (!dev) { plog('F75 DONGLE PROBE [' + variant.id + '] skipped: FF59 not granted'); continue; }
      const reply = new Promise((resolve) => { waiter = resolve;
        setTimeout(() => { if (waiter === resolve) { waiter = null; resolve(null); } }, 2500); });
      const req = variant.build();
      plog('F75 DONGLE PROBE [' + variant.id + '] ' + variant.label + ' SENDING ' + req.length + 'B ' + bytesHex(req));
      try { await dev.sendReport(0, req); }
      catch (e) { plog('F75 DONGLE PROBE [' + variant.id + '] send failed: ' + e.message + ' (next variant)'); waiter = null; continue; }
      const data = await reply;
      if (data) {
        const parsed = AD.parseStatus(data); f75DongleProbeOk = true;
        plog('=== F75 MAX DONGLE PROBE OK variant=' + variant.id + ' battery ' + (parsed.battery ?? '?') + '% ===');
        $('deviceMeta').textContent = 'Aula F75 Max dongle probe OK (' + variant.id + ')' + (parsed.battery ? ' · Battery ' + parsed.battery + '%' : '') + '. Link proven; lighting Apply over dongle is verified and enabled.';
        return;
      }
      plog('F75 DONGLE PROBE [' + variant.id + '] no valid 20 01 reply within 2.5s (inputs so far: ' + inputCount + ')');
    }
    plog('=== F75 MAX DONGLE PROBE FAILED: no variant replied (inputs: ' + inputCount + '). Keyboard awake in 2.4G mode? Cable unplugged? Press a key to wake, retry once. Send this log ===');
    $('deviceMeta').textContent = 'Dongle probe got no reply. Wake keyboard in 2.4G (press a key), cable unplugged, retry; send the log either way.';
  } catch (e) { plog('F75 dongle probe error: ' + e.message + ' — send this log.'); }
  finally {
    f75Device.removeEventListener('inputreport', h60);
    if (f75CmdDevice) f75CmdDevice.removeEventListener('inputreport', h59);
    refreshButtons();
  }
});

// ---------- Aula F75 Max dongle LIGHTING probe (Developer mode) ----------
// v3.7.0 sent wired 04 13 frames over FF59: no change (status probe
// OK, battery 79%). Documented receiver lighting is 32B commit 0F +
// LED 05 reports (Chrispsz/VitalyArt). Each variant sends a distinct
// static colour. Variant A verified 2026-12-25; probe kept dev-only
// for re-checking a unit — normal Apply no longer depends on it.
$('f75DongleLightingProbe').addEventListener('click', async () => {
  if (!f75Device || !f75Dongle) { plog('F75 dongle lighting probe: dongle FF60 channel not granted — reconnect and pick 2.4G Dongle.'); return; }
  if (writeBusy) return;
  if (!window.confirm('Run the F75 Max dongle lighting probe?\n\nSends documented receiver lighting variants one by one, each a different static colour (RED, GREEN, BLUE, MAGENTA), and asks after each whether the keyboard turned that colour. Keyboard must be awake in 2.4G mode, cable unplugged.')) return;
  writeBusy = true; refreshButtons();
  plog('=== F75 MAX DONGLE LIGHTING PROBE START v3.8.0 ===');
  plog('Status probe this session: ' + (f75DongleProbeOk ? 'OK' : 'not run/failed') + ' · FF60 granted, FF59=' + (f75CmdDevice ? 'granted' : 'NOT granted'));
  let inputCount = 0;
  const mkHandler = (name) => (e) => {
    const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    inputCount++;
    plog('F75 dongle <- ' + name + ' input reportId=' + e.reportId + ' bytes=' + b.length + ' ' + bytesHex(b));
  };
  const h60 = mkHandler('FF60'); const h59 = mkHandler('FF59');
  f75Device.addEventListener('inputreport', h60);
  if (f75CmdDevice) f75CmdDevice.addEventListener('inputreport', h59);
  try {
    if (!f75Device.opened) await f75Device.open();
    if (f75CmdDevice && !f75CmdDevice.opened) await f75CmdDevice.open();
    for (const variant of AD.LIGHTING_VARIANTS) {
      const dev = variant.channel === 'ff59' ? f75CmdDevice : f75Device;
      if (!dev) { plog('F75 DONGLE LIGHTING [' + variant.id + '] skipped: FF59 not granted'); continue; }
      const state = { mode: 1, rgb: variant.rgb, rainbow: false, brightness: 5, speed: 3, direction: 0 };
      plog('F75 DONGLE LIGHTING [' + variant.id + '] ' + variant.label + ' -> static ' + variant.colorName);
      try {
        for (const f of variant.frames(state)) {
          plog('F75 DONGLE LIGHTING [' + variant.id + '] SENDING ' + f.label + ' ' + f.bytes.length + 'B ' + bytesHex(f.bytes));
          await dev.sendReport(0, f.bytes);
          if (f.delayAfter) await sleep(f.delayAfter);
        }
      } catch (e) {
        plog('F75 DONGLE LIGHTING [' + variant.id + '] send failed: ' + e.message + ' (next variant)');
        continue;
      }
      await sleep(800);
      const worked = window.confirm('Variant ' + variant.id + ' sent static ' + variant.colorName + '.\n\nDid the keyboard lighting turn ' + variant.colorName + '?');
      plog('F75 DONGLE LIGHTING [' + variant.id + '] user reports ' + (worked ? 'WORKED (' + variant.colorName + ')' : 'no change') + ' (inputs so far: ' + inputCount + ')');
      if (worked) {
        f75DongleLightingVariant = variant.id;
        plog('=== F75 MAX DONGLE LIGHTING OK variant=' + variant.id + ' ===');
        $('deviceMeta').textContent = 'Aula F75 Max dongle lighting verified (' + variant.id + '). Lighting Apply over dongle is enabled.';
        $('lightingStatus').textContent = '✅ Dongle lighting verified (' + variant.id + ').';
        return;
      }
    }
    plog('=== F75 MAX DONGLE LIGHTING FAILED: no variant visibly worked (inputs: ' + inputCount + '). Keyboard awake in 2.4G mode? Cable unplugged? Press a key to wake, retry once. Send this log ===');
    $('deviceMeta').textContent = 'Dongle lighting probe: no variant worked. Wake keyboard in 2.4G, cable unplugged, retry; send the log either way.';
  } catch (e) { plog('F75 dongle lighting probe error: ' + e.message + ' — send this log.'); }
  finally {
    f75Device.removeEventListener('inputreport', h60);
    if (f75CmdDevice) f75CmdDevice.removeEventListener('inputreport', h59);
    writeBusy = false; refreshButtons();
  }
});


// ---------- Aula F75 Max dongle PER-KEY probe (Developer mode) ----------
// v3.7.0 probe, VERIFIED on Tanvir unit 2026-12-25 (WASD red):
// dongle per-key Apply is permanent since v3.8.0, no probe needed.
// Probe kept to re-check a unit: LED mode 0x80 + 0x14 chunks of the
// 576B persistent table, ACK-echo confirmed, ONLY W/A/S/D red.
$('f75DonglePerKeyProbe').addEventListener('click', async () => {
  if (!f75Device || !f75Dongle) { plog('F75 dongle per-key probe: dongle FF60 channel not granted — reconnect and pick 2.4G Dongle.'); return; }
  if (writeBusy) return;
  if (!window.confirm('Run the F75 Max dongle per-key probe?\n\nRe-check only — dongle per-key Apply is already verified and needs no probe. Sends receiver per-key frames (mode 0x80 + 0x14 table chunks, ACK-confirmed) painting ONLY W, A, S, D RED — every other key goes black/off and the current per-key table is overwritten. Keyboard must be awake in 2.4G mode, cable unplugged.')) return;
  writeBusy = true; refreshButtons();
  plog('=== F75 MAX DONGLE PER-KEY PROBE START v3.8.0 (WASD red, re-check) ===');
  try {
    const paint = {};
    for (const name of ['w','a','s','d']) paint[A.LEDS[name]] = [255,0,0];
    await sendF75DongleGroup(AD.perKeyReports(A.colorTablePersistent(paint), 5), 'PER-KEY PROBE', true);
    await sleep(800);
    const worked = window.confirm('Per-key probe sent (all chunks ACKed).\n\nDid ONLY the W, A, S and D keys turn RED (rest black/off)?');
    plog('F75 DONGLE PER-KEY PROBE user reports ' + (worked ? 'WORKED (WASD red)' : 'no/incorrect change — send this log'));
    $('perKeyStatus').textContent = worked
      ? '✅ Dongle per-key re-check OK (WASD red).'
      : '❌ Dongle per-key re-check not confirmed — send the log.';
  } catch (e) {
    plog('F75 dongle per-key probe error: ' + e.message + ' — keyboard awake in 2.4G? Cable unplugged? Send this log.');
    $('perKeyStatus').textContent = '❌ Dongle per-key probe failed — see log.';
  } finally { writeBusy = false; refreshButtons(); }
});

// ---------- Aula F75 Max dongle REMAP probe (Developer mode) ----------
// v3.7.0 probe, VERIFIED on Tanvir unit 2026-12-25 (Caps->Ctrl):
// dongle remap Apply is permanent since v3.8.0, no probe needed.
// Probe kept to re-check a unit: temporarily maps Caps -> Left Ctrl
// on top of the saved base layer, functional confirm, then ALWAYS
// restores the saved base layer.
$('f75DongleRemapProbe').addEventListener('click', async () => {
  if (!f75Device || !f75Dongle) { plog('F75 dongle remap probe: dongle FF60 channel not granted — reconnect and pick 2.4G Dongle.'); return; }
  if (writeBusy) return;
  if (!window.confirm('Run the F75 Max dongle remap probe?\n\nRe-check only — dongle remap Apply is already verified and needs no probe. Sends receiver keymap frames (0x10 base-layer chunks, ACK-confirmed) temporarily mapping Caps → Left Ctrl (your other saved remaps stay). You will then test Caps, answer, and the app automatically restores your saved base layer. Keyboard must be awake in 2.4G mode, cable unplugged.')) return;
  writeBusy = true; refreshButtons();
  plog('=== F75 MAX DONGLE REMAP PROBE START v3.8.0 (Caps->Ctrl, auto-restore, re-check) ===');
  const savedBase = f75State().base;
  let worked = false; let sent = false;
  try {
    const probeBase = { ...savedBase, caps: { kind: 'key', key: 'lctrl' } };
    await sendF75DongleGroup(AD.keymapLayerReports('base', A.layerTable(probeBase)), 'REMAP PROBE', true);
    sent = true;
    await sleep(500);
    worked = window.confirm('Remap probe sent (all chunks ACKed): Caps should now act as Left Ctrl.\n\nTEST NOW before answering: press Caps and watch the Caps Lock light/indicator — if it does NOT toggle, Caps is acting as Ctrl (worked). Press Caps again to be sure.\n\nDid Caps act as Ctrl (Caps Lock did not toggle)?\n\nEither way, your saved base layer is restored right after you answer.');
    plog('F75 DONGLE REMAP PROBE user reports ' + (worked ? 'WORKED (Caps acted as Ctrl)' : 'Caps still toggled / no change'));
  } catch (e) {
    plog('F75 dongle remap probe send error: ' + e.message + ' — attempting restore anyway.');
  }
  try {
    await sendF75DongleGroup(AD.keymapLayerReports('base', A.layerTable(savedBase)), 'REMAP PROBE RESTORE', true);
    plog('F75 DONGLE REMAP PROBE restore ACKed — saved base layer is back (Caps normal again).');
    $('remapStatus').textContent = (sent && worked)
      ? '✅ Dongle remap re-check OK and Caps restored.'
      : '❌ Dongle remap re-check not confirmed (Caps restored) — send the log.';
  } catch (e) {
    plog('F75 DONGLE REMAP PROBE RESTORE FAILED: ' + e.message + ' — Caps may still act as Ctrl. Apply any remap (or Restore original) over the dongle to rewrite the base layer, or plug in USB-C and apply there.');
    $('remapStatus').textContent = '⚠ Probe restore failed — Caps may still be Ctrl. See log; remap Apply rewrites it.';
  } finally { writeBusy = false; refreshButtons(); }
});

// ---------- Aula F75 Max dongle MACRO probe (Developer mode) ----------
// v3.8.0: macros receiver frame documented (VitalyArt cmd 0x09
// chunks, ACK-echo confirmed) but NOT yet hardware-verified, so
// normal dongle macro writes stay gated behind this probe. Writes
// a test macro (Caps tap) into the first empty slot, binds it to
// End on top of the saved base layer, functional confirm (End
// toggles Caps Lock light), then ALWAYS restores the saved macro
// library + base layer. Only a Yes unlocks dongle macro writes
// this session.
$('f75DongleMacroProbe').addEventListener('click', async () => {
  if (!f75Device || !f75Dongle) { plog('F75 dongle macro probe: dongle FF60 channel not granted — reconnect and pick 2.4G Dongle.'); return; }
  if (writeBusy) return;
  const state = f75State();
  const slot = Array.from({ length: 100 }, (_, i) => i)
    .find((i) => !(state.macros[i] && state.macros[i].events && state.macros[i].events.length));
  if (slot === undefined) { plog('F75 dongle macro probe: no empty macro slot for the test macro — delete one first.'); return; }
  if (!window.confirm('Run the F75 Max dongle macro probe?\n\nDongle macros are experimental. Sends the documented receiver macro frames (0x09 chunks, ACK-confirmed): a test macro (Caps tap) in empty slot ' + slot + ', temporarily bound to the End key (your saved remaps/macros stay). You will press End, answer, and the app automatically restores your saved macros + base layer. Keyboard must be awake in 2.4G mode, cable unplugged.\n\nOnly a Yes unlocks normal dongle macro writes this session.')) return;
  writeBusy = true; refreshButtons();
  plog('=== F75 MAX DONGLE MACRO PROBE START v3.8.0 (slot ' + slot + ' Caps-tap on End, auto-restore) ===');
  const savedBase = state.base;
  let worked = false; let sent = false;
  try {
    const probeMacros = state.macros.slice();
    while (probeMacros.length <= slot) probeMacros.push({ name: 'Macro ' + probeMacros.length, events: [] });
    probeMacros[slot] = { name: 'Probe', events: [
      { key: 'caps', down: true, delay: 40 }, { key: 'caps', down: false, delay: 40 }] };
    await sendF75DongleGroup(AD.macroReports(A.macroLibraryBytes(probeMacros)), 'MACRO PROBE', true);
    const probeBase = { ...savedBase, end: { kind: 'macro', macro: slot } };
    await sendF75DongleGroup(AD.keymapLayerReports('base', A.layerTable(probeBase)), 'MACRO PROBE BIND', true);
    sent = true;
    await sleep(500);
    worked = window.confirm('Macro probe sent (all chunks ACKed): End should now play a Caps-tap macro.\n\nTEST NOW before answering: press End and watch the Caps Lock light/indicator — if it TOGGLES, the macro played (worked). Press Caps afterwards to put Caps Lock back how it was.\n\nDid pressing End toggle Caps Lock?\n\nEither way, your saved macros + base layer are restored right after you answer.');
    plog('F75 DONGLE MACRO PROBE user reports ' + (worked ? 'WORKED (End toggled Caps Lock)' : 'no toggle / no change'));
  } catch (e) {
    plog('F75 dongle macro probe send error: ' + e.message + ' — attempting restore anyway.');
  }
  try {
    await sendF75DongleGroup(AD.macroReports(A.macroLibraryBytes(state.macros)), 'MACRO PROBE RESTORE', true);
    await sendF75DongleGroup(AD.keymapLayerReports('base', A.layerTable(savedBase)), 'MACRO PROBE RESTORE BIND', true);
    plog('F75 DONGLE MACRO PROBE restore ACKed — saved macros + base layer are back (End normal again).');
    f75DongleMacroOk = sent && worked;
    $('macroStatus').textContent = f75DongleMacroOk
      ? '✅ Dongle macros verified this session and restored — macro save/write now works over the dongle.'
      : '❌ Dongle macro probe not confirmed (restored) — macro writes stay USB-C. Send the log.';
    if (f75DongleMacroOk) $('deviceMeta').textContent = 'Aula F75 Max dongle: lighting/per-key/remap verified; macros probe-verified this session. Screen/system/clock stay USB-C.';
  } catch (e) {
    // Restore failed: if the probe itself worked, unlock macro
    // writes so a normal macro write can rewrite the library.
    f75DongleMacroOk = sent && worked;
    plog('F75 DONGLE MACRO PROBE RESTORE FAILED: ' + e.message + ' — End may still play the test macro. ' +
      (f75DongleMacroOk ? 'Dongle macro writes are unlocked: write macros / apply a remap to rewrite, or plug in USB-C and apply there.' : 'Plug in USB-C and apply your macros/remaps there to restore End.'));
    $('macroStatus').textContent = '⚠ Probe restore failed — End may still play the test macro. See log; USB-C apply restores it.';
  } finally { writeBusy = false; refreshButtons(); }
});

// ---------- macros (v2.5: 3-step flow) ----------
// Normal mode: 1 Record -> 2 Save to keyboard (one action, gated
// cmd 0x25 write, no confirm) -> 3 Bind to a key. "Your macros" list
// is always visible and auto-read on connect / tab open. Developer
// mode keeps the raw Read / Write / Restore buttons and staging.
function renderMacros() {
  const list = $('macroList');
  if (isF75()) {
    const macros = f75State().macros
      .map((m, slot) => ({ ...m, slot })).filter((m) => m.events && m.events.length);
    list.innerHTML = macros.length ? ''
      : '<p class="hint">No macros yet — record one in Step 1 below.</p>';
    for (const m of macros) {
      const div = document.createElement('div'); div.className = 'profile';
      div.innerHTML = '<strong></strong> <span class="hint"></span>';
      div.querySelector('strong').textContent =
        (m.name || ('Macro ' + m.slot)) + ' (Macro ' + m.slot + ')';
      div.querySelector('span').textContent = m.events.length + ' events · ' +
        m.events.map((e) => e.key.toUpperCase() + (e.down ? '↓' : '↑')).join(' ').slice(0, 120);
      const del = document.createElement('button'); del.textContent = 'Delete';
      del.addEventListener('click', async () => {
        const s = f75State();
        s.macros[m.slot] = { name: 'Macro ' + m.slot, events: [] };
        f75Save(s);
        const ok = await f75WriteKeymap('macroStatus',{macros:true});
        if (ok) $('macroStatus').textContent = '✅ Macro ' + m.slot + ' deleted from keyboard';
        else if (!(f75Dongle && !f75DongleMacroOk)) $('macroStatus').textContent = '❌ Macro ' + m.slot + ' delete did not complete — see log.';
        renderMacros(); refreshButtons();
      });
      div.appendChild(del); list.appendChild(div);
    }
    return;
  }
  list.innerHTML = macroState.macros.length ? ''
    : '<p class="hint">No macros yet — record one in Step 1 below.</p>';
  for (const m of macroState.macros) {
    const div = document.createElement('div'); div.className = 'profile';
    const name = macroState.names[m.slot] || ('Macro ' + m.slot);
    div.innerHTML = '<strong></strong> <span class="hint"></span>';
    div.querySelector('strong').textContent = name + ' (Macro ' + m.slot + ')';
    div.querySelector('span').textContent = m.events.length + ' events · ' +
      P.describeMacroEvents(m.events).slice(0, 120);
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      macroState.macros = macroState.macros.filter((x) => x.slot !== m.slot);
      renderMacros(); refreshButtons();
      if (developerMode) {
        $('macroStatus').textContent = 'Macro ' + m.slot +
          ' removed from list. Click Write macros to keyboard to apply.';
        return;
      }
      const done = await writeMacrosToKeyboard(true);
      $('macroStatus').textContent = done
        ? '✅ Macro ' + m.slot + ' deleted from keyboard'
        : '❌ Macro ' + m.slot + ' delete did not complete — see Developer mode log.';
      renderMacros(); refreshButtons();
    });
    div.appendChild(del); list.appendChild(div);
  }
}
async function readMacrosFromKeyboard() {
  if (!cmdDevice) return false;
  const info = deviceInfo || await readDeviceInfo();
  const size = info && info.macroMemoryBytes >= 400 && info.macroMemoryBytes <= 8192
    ? info.macroMemoryBytes : 912;
  const data = await readBlock(0x15, size, 'macros', true);
  if (!data) { $('macroStatus').textContent = '❌ Could not read macros from keyboard.'; return false; }
  const parsed = P.parseMacroImage(data);
  macroState.macros = parsed.macros.filter((m) => m.ok)
    .map((m) => ({ slot: m.slot, events: m.events, headerTail: m.headerTail }));
  macroState.names = loadJSON('ak820.macroNames', {});
  macroState.loaded = true;
  const bad = parsed.macros.filter((m) => !m.ok);
  $('macroStatus').textContent = developerMode
    ? 'Read ' + size + ' B: ' + macroState.macros.length + ' macro(s)' +
      (bad.length ? '; ' + bad.length + ' unreadable pointer(s) ignored (slots ' +
      bad.map((m) => m.slot).join(',') + ')' : '') + '. Bind via Keys tab → Assign → Macros.'
    : macroState.macros.length
      ? macroState.macros.length + ' macro(s) on the keyboard. Bind one in Step 3.'
      : 'No macros on the keyboard yet — record one in Step 1.';
  plog('Macros read: ' + JSON.stringify(parsed.macros.map((m) => ({ slot: m.slot, ok: m.ok, events: m.events.length }))));
  renderMacros(); refreshButtons();
  return true;
}
async function writeMacrosToKeyboard(skipConfirm) {
  let image;
  try { image = P.buildMacroImage(macroState.macros); }
  catch (e) { $('macroStatus').textContent = '❌ ' + e.message; return false; }
  // Write at least the editor cap so stale longer blocks are cleared.
  const size = Math.max(P.MACRO_EDITOR_MAX_IMAGE, image.length);
  const padded = new Uint8Array(size); padded.set(image);
  return gatedTableWrite({
    cmd: 0x25, readCmd: 0x15, label: 'Macros', sizeOverride: size,
    skipConfirm: !!skipConfirm,
    buildAfter: () => Uint8Array.from(padded),
    compare: P.compareMacroReadback,
    summarise: () => 'Write ' + macroState.macros.length + ' macro(s), image ' + image.length +
      ' B (padded to ' + size + ' B to clear stale blocks). Slots: ' +
      (macroState.macros.map((m) => m.slot).join(', ') || 'none — clears all macros') +
      '. Read-back must verify.',
  });
}
// One action: stage the macro, then (normal mode) write it straight
// to the keyboard. Existing keyboard macros are preserved because the
// list is read first if it has not been loaded yet.
async function saveMacro(slot, events, name) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 19) throw new Error('slot must be 0–19');
  if (!events.length) throw new Error('record some keys first');
  if (!macroState.loaded && cmdDevice) await readMacrosFromKeyboard();
  macroState.macros = macroState.macros.filter((m) => m.slot !== slot);
  macroState.macros.push({ slot, events });
  macroState.macros.sort((a, b) => a.slot - b.slot);
  macroState.loaded = true;
  if (name) { macroState.names[slot] = name; saveJSON('ak820.macroNames', macroState.names); }
  $('macroBindSlot').textContent = String(slot);
  renderMacros(); refreshButtons();
  if (developerMode) {
    $('macroStatus').textContent = 'Macro ' + slot + ' saved in list (' + events.length +
      ' events). Click Write macros to keyboard, then bind Macro ' + slot + ' in the Keys tab.';
    return true;
  }
  $('macroStatus').textContent = 'Saving Macro ' + slot + ' to keyboard…';
  const done = await writeMacrosToKeyboard(true);
  $('macroStatus').textContent = done
    ? '✅ Macro ' + slot + ' saved to keyboard — now bind it in Step 3.'
    : '❌ Macro ' + slot + ' did not save — check the connection and try again.';
  renderMacros(); refreshButtons();
  return done;
}
// Macro recording: capture physical keydown/keyup (any keys/combos).
let macroRecording = false; let macroRaw = []; let macroRecordStart = 0;
function recordedEvents() {
  return P.recordedToMacroEvents(macroRaw,
    { recordDelays: $('macroRecordDelays').checked, fixedDelayMs: 30 });
}
function renderRecorded() {
  const events = recordedEvents();
  const list = $('macroRecordList'); list.innerHTML = '';
  if (!events.length) {
    list.innerHTML = '<p class="hint">No keys recorded yet — click Record and press keys.</p>';
  }
  events.forEach((e, i) => {
    const div = document.createElement('span'); div.className = 'macro-chip';
    const press = (e.flag & 0x80) !== 0;
    div.innerHTML = '<span></span>';
    const named = P.ASSIGNMENTS.find((a) => a.entry[0] === 0x02 && a.entry[2] === e.code);
    div.querySelector('span').textContent =
      (named ? named.name : 'Key 0x' + e.code.toString(16).toUpperCase()) +
      (press ? ' ↓' : ' ↑') + (e.delay ? ' · ' + e.delay + ' ms' : '');
    const del = document.createElement('button'); del.textContent = '×';
    del.title = 'Delete this event';
    del.disabled = macroRecording;
    del.addEventListener('click', () => {
      const rest = events.filter((_, j) => j !== i);
      let t = 0; macroRaw = [];
      const codeByUsage = {};
      for (const [code, usage] of Object.entries(P.KEY_CODE_TO_HID))
        if (!(usage in codeByUsage)) codeByUsage[usage] = code;
      for (const ev of rest) {
        macroRaw.push({ code: codeByUsage[ev.code], press: (ev.flag & 0x80) !== 0, t });
        t += ev.delay || 30;
      }
      renderRecorded(); refreshButtons();
    });
    div.appendChild(del); list.appendChild(div);
  });
  $('macroRecordClear').disabled = macroRecording || !macroRaw.length;
  $('macroRecordStatus').textContent = macroRecording
    ? '🔴 Recording… press keys, then Stop. (' + events.length + ' events)'
    : events.length ? events.length + ' events recorded — now Step 2: Save to keyboard.'
    : 'Not recording.';
}
function macroRecordKey(e, press) {
  if (!macroRecording) return;
  if (P.keyCodeToHidUsage(e.code) === null) return;
  // Capture phase + preventDefault: keys are recorded even if focus
  // was in the name/slot field, and never type into it.
  e.preventDefault(); e.stopPropagation();
  if (press && e.repeat) return;
  macroRaw.push({ code: e.code, press, t: performance.now() - macroRecordStart });
  renderRecorded();
}
document.addEventListener('keydown', (e) => macroRecordKey(e, true), true);
document.addEventListener('keyup', (e) => macroRecordKey(e, false), true);
$('macroRecord').addEventListener('click', () => {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  macroRaw = []; macroRecording = true; macroRecordStart = performance.now();
  $('macroRecord').disabled = true; $('macroRecordStop').disabled = false;
  renderRecorded(); refreshButtons();
});
$('macroRecordStop').addEventListener('click', () => {
  macroRecording = false;
  $('macroRecord').disabled = false; $('macroRecordStop').disabled = true;
  renderRecorded(); refreshButtons();
});
$('macroRecordClear').addEventListener('click', () => { macroRaw = []; renderRecorded(); refreshButtons(); });
$('macroRecordDelays').addEventListener('change', renderRecorded);
$('macroRecordSave').addEventListener('click', async () => {
  try {
    if (linkKind==='aula-f75-max') { await f75SaveMacro(Number($('macroRecordSlot').value), recordedEvents(), $('macroRecordName').value.trim()); return; }
    await saveMacro(Number($('macroRecordSlot').value), recordedEvents(),
      $('macroRecordName').value.trim());
  } catch (err) { $('macroStatus').textContent = '❌ Could not save macro: ' + err.message; }
});
$('macroRead').addEventListener('click', () => {
  if (isF75()) { renderMacros();
    $('macroStatus').textContent = 'Macros are saved in this app (keyboard can\'t report back).';
    return; }
  readMacrosFromKeyboard();
});
$('macroAdd').addEventListener('click', async () => {
  try {
    const events = P.textToMacroEvents($('macroText').value, Number($('macroDelay').value));
    if (!events.length) throw new Error('enter some text first');
    if (linkKind==='aula-f75-max') { await f75SaveMacro(Number($('macroSlot').value), events, $('macroName').value.trim()); return; }
    await saveMacro(Number($('macroSlot').value), events, $('macroName').value.trim());
  } catch (e) { $('macroStatus').textContent = '❌ Could not save macro: ' + e.message; }
});
$('macroApply').addEventListener('click', async () => {
  if (isF75()) {
    const ok = await f75WriteKeymap('macroStatus',{macros:true});
    if (ok) $('macroStatus').textContent = 'Macros written. Bind a key in the Keys tab.';
    else if (!(f75Dongle && !f75DongleMacroOk)) $('macroStatus').textContent = 'Macro write did not complete — see log.';
    refreshButtons();
    return;
  }
  const done = await writeMacrosToKeyboard(true);
  $('macroStatus').textContent = done ? 'Macros written and read-back VERIFIED. Bind a key in the Keys tab.'
    : 'Macro write did not complete — see log. Restore original is available if a write landed.';
  refreshButtons();
});
$('macroRestore').addEventListener('click', async () => {
  if (isF75()) { $('macroStatus').textContent = 'No original to restore — macros live in this app.'; return; }
  if (await restoreTable('Macros', 0x25, 0x15, { skipConfirm: true })) readMacrosFromKeyboard();
});
$('macroBind').addEventListener('click', () => switchTab('keys'));

// ---------- system settings ----------
// Normal mode shows only return rate (polling) + key response time
// (plus Appearance, above); Win/Mac mode, knob mode, NKRO and
// wakeup are Developer-mode only. A normal-mode Apply sends ONLY the
// two visible fields, so every other system byte is preserved exactly
// from the gated write's fresh read.
let systemBytes = null;
function renderSystemStatus() {
  const el = $('systemStatus');
  if (!el || !systemBytes) return;
  if (developerMode) {
    el.textContent = 'Current: ' + P.describeSystemOptions(systemBytes) +
      ' [' + bytesHex(systemBytes) + ']';
  } else {
    const o = P.parseSystemOptions(systemBytes);
    el.textContent = 'Return rate ' + (o.reportRateHz ? o.reportRateHz + ' Hz' : '—') +
      ' · Key response ' + o.keyDelay;
  }
}
function loadSystemControls(bytes) {
  const o = P.parseSystemOptions(bytes);
  if (!o.ok) return;
  systemBytes = Uint8Array.from(bytes);
  $('sysReportRate').value = String(P.REPORT_RATES[o.reportRate] ? o.reportRate : 6);
  $('sysKeyDelay').value = Math.min(5, Math.max(1, o.keyDelay || 2));
  $('sysSystemMode').value = String(Math.min(3, o.systemMode));
  $('sysPushButton').value = String(Math.min(2, o.pushButtonMode));
  $('sysNkro').checked = !!o.nkroSwitch;
  $('sysWakeup').checked = !!o.singleKeyWakeup;
  renderSystemStatus();
}
async function readSystemSettings() {
  const data = await readBlock(0x11, 56, 'system-options', true);
  if (!data) { $('systemStatus').textContent = developerMode
    ? 'System read failed — see log.' : '❌ Could not read settings.'; return false; }
  systemLoaded = true; loadSystemControls(data); refreshButtons();
  return true;
}
$('systemRead').addEventListener('click', readSystemSettings);
$('systemApply').addEventListener('click', async () => {
  if (isF75()) {
    // Win/Alt lock controls are hidden for F75: both documented host
    // lock paths ACK but do not lock on the test unit (2026-12-25);
    // Fn+Win is the lock. Always send lock bytes 0.
    const s = { disableWin: false, disableAltF4: false,
      disableAltTab: false, fnSwitch: $('f75FnSwitch').checked,
      sleep: Number($('f75Sleep').value), response: Number($('sysKeyDelay').value) };
    const ok = await runF75(A.settingsFrames(s), 'SETTINGS', null);
    if (ok) localStorage.setItem('f75.settings', JSON.stringify(s));
    $('systemStatus').textContent = ok ? '✅ Saved.' : '❌ Could not save — see log.';
    refreshButtons();
    return;
  }
  const changes = {
    reportRate: Number($('sysReportRate').value),
    keyDelay: Number($('sysKeyDelay').value),
  };
  if (developerMode) Object.assign(changes, {
    systemMode: Number($('sysSystemMode').value),
    pushButtonMode: Number($('sysPushButton').value),
    nkroSwitch: $('sysNkro').checked ? 1 : 0,
    singleKeyWakeup: $('sysWakeup').checked ? 1 : 0,
  });
  const done = await gatedTableWrite({
    cmd: 0x21, readCmd: 0x11, label: 'System settings',
    skipConfirm: true,
    buildAfter: (before) => P.buildSystemOptionsBytes(before, changes),
    compare: P.compareTableReadback,
    summarise: (before, after) => 'Before: ' + P.describeSystemOptions(before) +
      '\nAfter:  ' + P.describeSystemOptions(after) +
      '\nSleep/clock-format/HE/reserved bytes preserved exactly. Polling-rate change re-enumerates USB (expect disconnect).',
  });
  if (done) {
    await readSystemSettings(); // refresh controls from the keyboard
    if (!developerMode) $('systemStatus').textContent = '✅ Saved.';
  } else if (!developerMode) {
    $('systemStatus').textContent = '❌ Could not save — settings unchanged.';
  }
  refreshButtons();
});
$('systemRestore').addEventListener('click', async () => {
  if (await restoreTable('System settings', 0x21, 0x11, { skipConfirm: true })) readSystemSettings();
});

// ---------- Musical Rhythm + live mirror ----------
$('musicGain').addEventListener('input', () => syncSliderLabel('musicGain'));
// Tray/background: tell the main process whether Musical Rhythm is
// streaming and whether closing the window should hide to tray
// instead of quitting, so music keeps playing with the window closed.
function syncBackgroundState() {
  if (window.ak820 && window.ak820.setBackgroundState)
    window.ak820.setBackgroundState({
      musicActive: !!musicState,
      keepInTray: $('musicTray').checked,
    }).catch(() => {});
}
$('musicTray').checked = loadJSON('ak820.musicTray', true) !== false;
$('musicTray').addEventListener('change', () => {
  saveJSON('ak820.musicTray', $('musicTray').checked);
  syncBackgroundState();
});
$('musicEffect').value = loadJSON('ak820.musicEffect', 'dance-to-the-beat');
if (!D.MUSIC_EFFECTS.some((e) => e.id === $('musicEffect').value))
  $('musicEffect').value = 'dance-to-the-beat';
$('musicSource').value = loadJSON('ak820.musicSource', 'system');
if (!['system', 'mic', 'demo'].includes($('musicSource').value)) $('musicSource').value = 'system';
$('musicSource').addEventListener('change', () => saveJSON('ak820.musicSource', $('musicSource').value));
$('musicEffect').addEventListener('change', () => saveJSON('ak820.musicEffect', $('musicEffect').value));
async function sendLiveColors(colors) {
  const frame = P.buildColorTable(colors);
  for (const chunk of P.planBlockWrite(0x32, frame)) {
    const reply = await transact(cmdDevice, chunk.request,
      (b) => b[0] === 0x55 && b[1] === 0x32, 400, 1);
    if (!reply) throw new Error('no echo at addr ' + chunk.addr);
  }
}
$('musicStart').addEventListener('click', async () => {
  if (!cmdDevice || isDongle() || musicState) return;
  const source = $('musicSource').value;
  musicState = { timer: null, stream: null, ctx: null, analyser: null, t: 0, busy: false,
    video: null, screenColor: null, source, levels: null };
  try {
    if (source === 'system' || source === 'mic') {
      if (source === 'system') {
        // Like the official driver: automatic system-audio loopback,
        // no microphone. Main process answers getDisplayMedia with
        // the primary screen + loopback audio (no picker). The video
        // track feeds Screen light linkage average-colour sampling.
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia)
          throw new Error('system audio capture is not available in this build');
        musicState.stream = await navigator.mediaDevices.getDisplayMedia(
          { video: true, audio: true });
        if (!musicState.stream.getAudioTracks().length)
          throw new Error('no system audio track was provided');
        if (musicState.stream.getVideoTracks().length) {
          musicState.video = document.createElement('video');
          musicState.video.muted = true;
          musicState.video.playsInline = true;
          musicState.video.srcObject = musicState.stream;
          musicState.video.play().catch(() => {});
        }
      } else {
        musicState.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      musicState.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = musicState.ctx.createMediaStreamSource(musicState.stream);
      musicState.analyser = musicState.ctx.createAnalyser();
      musicState.analyser.fftSize = 512;
      musicState.analyser.smoothingTimeConstant = 0.55;
      src.connect(musicState.analyser);
    }
  } catch (e) {
    if (musicState.stream) musicState.stream.getTracks().forEach((t) => t.stop());
    $('musicStatus').textContent = source === 'system'
      ? '❌ System audio unavailable: ' + e.message +
        ' — try Microphone or Demo pattern instead.'
      : '❌ Microphone unavailable: ' + e.message + ' — try Demo pattern.';
    plog('Musical Rhythm ' + source + ' capture failed: ' + e.message);
    musicState = null; refreshButtons(); return;
  }
  $('musicStatus').textContent = '🎵 Musical Rhythm running (' +
    (source === 'system' ? 'system audio' : source) +
    '). Close the window and it keeps playing from the tray (Quit from the tray icon stops it).';
  plog('Musical Rhythm started: ' + source + ', effect ' + $('musicEffect').value);
  syncBackgroundState();
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 16; sampleCanvas.height = 9;
  musicState.timer = setInterval(async () => {
    if (!musicState || musicState.busy || !cmdDevice) return;
    musicState.busy = true;
    try {
      const gain = Number($('musicGain').value) / 5;
      let levels;
      if (musicState.analyser) {
        const bins = new Uint8Array(musicState.analyser.frequencyBinCount);
        musicState.analyser.getByteFrequencyData(bins);
        const raw = Array.from({ length: 16 }, (_, i) => {
          const lo = Math.floor(Math.pow(i / 16, 1.6) * bins.length * 0.7);
          const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / 16, 1.6) * bins.length * 0.7));
          let sum = 0; for (let j = lo; j < hi; j++) sum += bins[j];
          return Math.min(1, (sum / (hi - lo) / 255) * gain * 1.6);
        });
        // Attack instantly, decay in silence so lights fade to off
        // instead of holding the last beat (gate in musicColors
        // turns near-zero levels fully black).
        levels = D.decayMusicLevels(musicState.levels, raw);
        musicState.levels = levels;
      } else {
        levels = Array.from({ length: 16 }, (_, i) =>
          Math.max(0, Math.min(1, 0.55 + 0.45 * Math.sin(musicState.t * 2 + i * 0.7) *
            Math.sin(musicState.t * 0.7 + i * 0.23))));
      }
      // Screen light linkage: average colour of the captured screen.
      // Only available with the system-audio source; mic/demo fall
      // back to an audio-level colour inside musicColors.
      if ($('musicEffect').value === 'screen-light-linkage' &&
          musicState.video && musicState.video.readyState >= 2) {
        try {
          const g = sampleCanvas.getContext('2d', { willReadFrequently: true });
          g.drawImage(musicState.video, 0, 0, 16, 9);
          const px = g.getImageData(0, 0, 16, 9).data;
          let r = 0, gg = 0, bb = 0;
          for (let i = 0; i < px.length; i += 4) { r += px[i]; gg += px[i + 1]; bb += px[i + 2]; }
          const n = px.length / 4;
          musicState.screenColor = [r / n, gg / n, bb / n];
        } catch (_e) { /* keep last colour */ }
      }
      musicState.t += 0.22;
      await sendLiveColors(D.musicColors(L.KEYS, (k) => L.slotFor(k), levels,
        { width: L.boardWidth, height: L.boardHeight }, $('musicEffect').value, musicState.t,
        { screenColor: musicState.screenColor,
          sensitivity: Number($('musicGain').value),
          demo: musicState.source === 'demo' }));
    } catch (e) {
      plog('Musical Rhythm frame failed: ' + e.message);
      $('musicStop').click();
    } finally { if (musicState) musicState.busy = false; }
  }, 66);
  refreshButtons();
});
$('musicStop').addEventListener('click', () => {
  if (!musicState) return;
  clearInterval(musicState.timer);
  if (musicState.stream) musicState.stream.getTracks().forEach((t) => t.stop());
  if (musicState.video) { musicState.video.pause(); musicState.video.srcObject = null; }
  if (musicState.ctx) musicState.ctx.close().catch(() => {});
  musicState = null;
  $('musicStatus').textContent = 'Stopped. Saved effect returns in ~5 seconds.';
  plog('Musical Rhythm stopped.');
  syncBackgroundState();
  refreshButtons();
});
$('mirrorRead').addEventListener('click', async () => {
  const data = await readBlock(0x33, 512, 'live-colors', true);
  if (!data) { $('mirrorStatus').textContent = 'Live colour read failed — see log.'; return; }
  const colors = P.parseColorTableFull(data);
  const board = $('mirrorBoard'); board.innerHTML = '';
  let lit = 0;
  for (const key of L.KEYS) {
    if (key.kind !== 'key') continue;
    const rgb = colors[L.slotFor(key)] || [0, 0, 0];
    if (rgb.some((v) => v > 8)) lit++;
    const d = document.createElement('span');
    d.className = 'mirror-key';
    d.style.left = (key.x / L.boardWidth * 100) + '%';
    d.style.top = (key.row * 16.6) + '%';
    d.style.width = (key.width / L.boardWidth * 100 - 0.4) + '%';
    d.style.background = 'rgb(' + rgb.join(',') + ')';
    d.title = key.label + ' #' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
    board.appendChild(d);
  }
  $('mirrorStatus').textContent = 'Live colours read: ' + lit + ' lit key(s) of ' +
    L.KEYS.filter((k) => k.kind === 'key').length + '.';
});

// ---------- v1.5: onboard profile switch (conditional) ----------
$('onboardProfileSwitch').addEventListener('click', async () => {
  const maxProfile = deviceInfo && deviceInfo.maxProfile;
  const n = Number($('onboardProfileSlot').value);
  let req;
  try { req = P.buildProfileSwitchRequest(n, maxProfile); }
  catch (e) { plog(e.message); return; }
  if (!confirmDestructive('Switch onboard profile to slot ' + n + ' of ' + maxProfile +
    '? Every stored setting changes at once; other slots cannot be backed up from the host. ' +
    'Save a host profile first. Proceed?')) return;
  await autoBackup('before onboard profile switch');
  const reply = await transact(cmdDevice, req, (b) => b[0] === 0x55 && b[1] === 0x90, 1500, 1);
  if (reply && P.verifyProfileSwitchReply(reply, n)) {
    plog('Onboard profile switched to slot ' + n + ' (reply verified). Re-reading status.');
    await refreshStatus();
  } else {
    plog('Onboard profile switch NOT verified (reply ' + (reply ? bytesHex(reply) : 'none') +
      '). Reconnect and re-read before writing.');
    setGate(false, 'onboard profile switch unverified.');
  }
  refreshButtons();
});
$('effect').addEventListener('change', () => {
  const mode = Number($('effect').value);
  const labels = P.directionLabels(mode);
  $('directionHint').textContent = P.DIRECTION_LABELS[mode]
    ? 'Direction (sibling-measured, verify visually): ' + labels.map((l, i) => i + '=' + l).join(' · ') +
      '. Sources conflict on codes 2/3 — trust what you see on your unit.'
    : 'Direction is ignored by most non-directional effects.';
});


// ---------- Aula F75 Max full feature set (v3.3.1, experimental) ----------
let f75Sel=null, f75SelLabel='', f75Paint={}, f75Painting=false;
function f75State(){ try{return JSON.parse(localStorage.getItem('f75.keymap')||'null')||{base:{},fn:{},macros:[]};}catch{return{base:{},fn:{},macros:[]};} }
function f75Save(s){ localStorage.setItem('f75.keymap',JSON.stringify(s)); }
// v3.7.0 dongle table writes (VitalyArt writeConfirmed): wake with
// battery query, then each 32B FF60 report resent up to 4x until an
// input report echoes its first 3 bytes (300 ms), 35 ms after ACK.
// Caller owns writeBusy. Throws on unacknowledged report.
async function sendF75DongleGroup(reports,label,verbose){
  if(!f75Device||!f75Dongle) throw new Error('F75 dongle FF60 channel not granted');
  let waiter=null;
  const mkHandler=(name)=>(e)=>{
    const b=new Uint8Array(e.data.buffer,e.data.byteOffset,e.data.byteLength);
    if(verbose||!(waiter&&waiter.header.every((v,i)=>b[i]===v)))
      plog('F75 dongle <- '+name+' input reportId='+e.reportId+' bytes='+b.length+' '+bytesHex(b));
    if(waiter&&waiter.header.every((v,i)=>b[i]===v)){ const w=waiter; waiter=null; w.resolve(true); } };
  const h60=mkHandler('FF60'); const h59=mkHandler('FF59');
  f75Device.addEventListener('inputreport',h60);
  if(f75CmdDevice) f75CmdDevice.addEventListener('inputreport',h59);
  const waitHeader=(header,ms)=>new Promise((resolve)=>{
    const w={header,resolve}; waiter=w;
    setTimeout(()=>{ if(waiter===w){ waiter=null; resolve(false); } },ms); });
  try{
    if(!f75Device.opened) await f75Device.open();
    const wake=AD.statusRequest();
    const wakeWait=waitHeader([0x20,0x01,0x00],AD.ACK_TIMEOUT_MS);
    await f75Device.sendReport(0,wake);
    plog('F75 dongle '+label+': wake 20 01 ['+bytesHex(wake)+'] reply '+(await wakeWait?'OK':'none (continuing, as documented)'));
    for(const r of reports){
      let confirmed=false;
      for(let attempt=1;attempt<=AD.ACK_ATTEMPTS&&!confirmed;attempt++){
        const wait=waitHeader(r.header,AD.ACK_TIMEOUT_MS);
        if(verbose) plog('F75 dongle '+label+' -> '+r.label+' attempt '+attempt+' ['+bytesHex(r.bytes)+']');
        await f75Device.sendReport(0,r.bytes);
        confirmed=await wait;
        if(!confirmed) plog('F75 dongle '+label+': no ACK echo '+r.header.map((v)=>v.toString(16).padStart(2,'0')).join(' ')+' for '+r.label+' (attempt '+attempt+'/'+AD.ACK_ATTEMPTS+')');
      }
      if(!confirmed) throw new Error('no ACK for '+r.label+' after '+AD.ACK_ATTEMPTS+' attempts');
      plog('F75 dongle '+label+': ACK '+r.label);
      await sleep(AD.CONFIRM_DELAY_MS);
    }
  } finally {
    f75Device.removeEventListener('inputreport',h60);
    if(f75CmdDevice) f75CmdDevice.removeEventListener('inputreport',h59);
  } }
// v3.8.0: only dongle macros remain experimental/probe-gated
// (lighting/per-key/remap hardware-verified, Apply permanent).
function f75DongleGate(kind,statusId){
  if(!f75Dongle||kind!=='macros') return true;
  if(f75DongleMacroOk) return true;
  const msg='Dongle macros are experimental and probe-gated: run the Developer-mode macro probe (End plays Caps-tap) in the Device tab and confirm it worked, or plug in USB-C. Nothing was written to the keyboard.';
  plog('F75 dongle gate: '+msg);
  if(statusId) $(statusId).textContent='🔒 '+msg;
  return false; }
async function applyF75PerKey(){
  if(f75Dongle){
    if(writeBusy) return false; writeBusy=true; refreshButtons();
    plog('=== F75 MAX DONGLE PER-KEY APPLY (verified) ===');
    try{
      await sendF75DongleGroup(AD.perKeyReports(A.colorTablePersistent(f75Paint),5),'PER-KEY',false);
      $('perKeyStatus').textContent='✅ Per-key colours applied over dongle.';
      plog('=== F75 MAX DONGLE PER-KEY OK ==='); return true;
    }catch(e){ $('perKeyStatus').textContent='❌ Dongle per-key failed — see log.'; plog('F75 dongle per-key error: '+e.message); return false; }
    finally{ writeBusy=false; refreshButtons(); } }
  return runF75(A.perKeyFrames(f75Paint,5),'PER-KEY','perKeyStatus'); }
async function runF75(frames,label,statusId){
  if(f75Dongle){ plog('F75 dongle: '+label+' via wired frames is USB-C only; dongle lighting/per-key/remap are verified, dongle macros are probe-gated, screen/system/clock stay USB-C.'); if(statusId) $(statusId).textContent='USB-C only — connect cable for this.'; return false; }
  if(!f75Device||writeBusy) return false; writeBusy=true; refreshButtons();
  plog('=== F75 MAX '+label+' START ===');
  try{ if(!f75Device.opened) await f75Device.open();
    for(const f of frames){
      if(f.readOnly){ const r=await f75Device.receiveFeatureReport(0); plog('F75 <- '+f.label+' '+bytesHex(new Uint8Array(r.buffer,r.byteOffset,Math.min(16,r.byteLength)))); await sleep(A.STEP_DELAY_MS); continue; }
      await f75Device.sendFeatureReport(0,f.bytes);
      plog('F75 -> '+f.label+' ['+bytesHex(f.bytes.slice(0,16))+' ...]');
      await sleep(A.STEP_DELAY_MS);
      if(f.expectAckFor!==null&&f.expectAckFor!==undefined){ const reply=await f75Device.receiveFeatureReport(0);
        const bytes=new Uint8Array(reply.buffer,reply.byteOffset,reply.byteLength);
        const ack=A.parseAck(bytes,f.expectAckFor);
        plog('F75 <- ACK '+bytesHex(bytes.slice(0,16))+' ... '+(ack.ok?'OK':'FAILED: '+ack.reason));
        if(!ack.ok) throw new Error('ACK failed at '+f.label); }
      else if(f.readAfter){ try{ const r=await f75Device.receiveFeatureReport(0);
        plog('F75 <- echo '+bytesHex(new Uint8Array(r.buffer,r.byteOffset,Math.min(16,r.byteLength)))); }catch{} }
      await sleep(A.STEP_DELAY_MS); }
    plog('=== F75 MAX '+label+' OK ===');
    if(statusId) $(statusId).textContent='✅ Done.';
    return true;
  }catch(e){ plog('F75 '+label+' error: '+e.message);
    if(statusId) $(statusId).textContent='❌ Failed — see log.'; return false; }
  finally{ writeBusy=false; refreshButtons(); } }
function renderF75Board(el,mode){
  el.innerHTML='';
  for(const row of A.LAYOUT){ const r=document.createElement('div'); r.className='kb-row';
    for(const [name,label,led] of row){ const b=document.createElement('button');
      b.className='key'; b.style.flexGrow=A.keyWidth(name); b.textContent=label; b.dataset.name=name; b.dataset.led=led;
      if(mode==='paint'&&f75Paint[led]) b.style.background='rgb('+f75Paint[led].join(',')+')';
      if(mode==='remap'&&f75Sel===name) b.classList.add('selected');
      const act=()=>{ if(mode==='remap'){ f75Sel=name; f75SelLabel=label;
          renderF75Board($('f75KeysBoard'),'remap');
          const cur=f75State()[keymapState.layer][name];
          $('selectedKey').textContent = name==='fn'
            ? label+" — this key can't be changed."
            : label+' currently does: '+describeF75Action(cur)+
              '. Choose a new option below, then Apply.';
          if(!developerMode && name!=='fn') openPicker({label}); else closePicker();
          refreshButtons(); }
        else if(perKeyState.tool==='pick'){ const rgb=f75Paint[led];
          if(rgb){ $('paintColor').value=D.rgbToHex(rgb);
            $('perKeyStatus').textContent='Picked '+D.rgbToHex(rgb)+' from '+label+'.'; }
          else $('perKeyStatus').textContent=label+' is unpainted (black/off) — nothing to pick.';
          setPaintTool('paint'); }
        else { const rgb=perKeyState.tool==='erase'?[0,0,0]:D.hexToRgb($('paintColor').value);
          if(!rgb) return;
          f75Paint[led]=rgb; b.style.background=D.rgbToHex(rgb);
          if(!perKeyState.loaded){ perKeyState.loaded=true; refreshButtons(); } } };
      b.addEventListener('mousedown',e=>{e.preventDefault();f75Painting=true;act();});
      b.addEventListener('mouseenter',()=>{ if(mode==='paint'&&f75Painting&&perKeyState.tool!=='pick') act(); });
      r.appendChild(b); }
    el.appendChild(r); } }
document.addEventListener('mouseup',()=>{f75Painting=false;});
function loadF75All(){
  document.querySelectorAll('.f75-only').forEach(e=>e.classList.remove('hidden'));
  renderF75Board($('f75KeysBoard'),'remap'); renderF75Board($('f75PaintBoard'),'paint');
  try{ const s=JSON.parse(localStorage.getItem('f75.settings')||'null');
    if(s){ $('f75FnSwitch').checked=!!s.fnSwitch;
      $('f75Sleep').value=String(s.sleep);$('sysKeyDelay').value=s.response; } }catch{}
  $('systemStatus').textContent='Settings are saved in this app (keyboard can\'t report back).';
  $('macroStatus').textContent=f75State().macros.filter(m=>m.events&&m.events.length).length
    ? 'Macros saved in this app. Bind one in Step 3.'
    : 'No macros yet — record one in Step 1.';
  renderMacros();
}
async function f75WriteKeymap(statusId,opts){
  const s=f75State();
  if(f75Dongle){
    // Remap writes only the keymap layers (verified). The macro
    // library (0x09) rides along only for macro writes after the
    // macro probe confirms this session, or when already unlocked.
    const withMacros=!!(opts&&opts.macros);
    if(withMacros&&!f75DongleGate('macros',statusId)) return false;
    if(writeBusy) return false; writeBusy=true; refreshButtons();
    plog('=== F75 MAX DONGLE KEYMAP'+(withMacros?'+MACROS':'')+' APPLY (verified'+(withMacros?', macros probe-verified this session':'')+') ===');
    try{
      if(withMacros) await sendF75DongleGroup(AD.macroReports(A.macroLibraryBytes(s.macros)),'MACROS',false);
      await sendF75DongleGroup(AD.keymapLayerReports('base',A.layerTable(s.base)),'KEYMAP BASE',false);
      await sendF75DongleGroup(AD.keymapLayerReports('fn',A.layerTable(s.fn)),'KEYMAP FN',false);
      if(statusId) $(statusId).textContent='✅ Done.';
      plog('=== F75 MAX DONGLE KEYMAP'+(withMacros?'+MACROS':'')+' OK ==='); return true;
    }catch(e){ if(statusId) $(statusId).textContent='❌ Failed — see log.';
      plog('F75 dongle keymap error: '+e.message); return false; }
    finally{ writeBusy=false; refreshButtons(); } }
  return runF75(A.keymapFrames(s.macros,s.base,s.fn),'KEYMAP+MACROS',statusId); }
// F75 macro save: reuse recorder; events -> documented macro buffer via keymap write
async function f75SaveMacro(slot,events,name){
  const usageToName={}; for(const [n,u] of Object.entries(A.KEY_USAGE)) if(!(u in usageToName)) usageToName[u]=n;
  const ev=events.map(e=>({key:usageToName[e.code],down:(e.flag&0x80)!==0,delay:Math.max(10,e.delay||10)}))
    .filter(e=>e.key);
  if(!ev.length) throw new Error('no usable keys recorded');
  const s=f75State(); while(s.macros.length<=slot) s.macros.push({name:'Macro '+(s.macros.length),events:[]});
  s.macros[slot]={name:name||('Macro '+slot),events:ev}; f75Save(s);
  $('macroBindSlot').textContent=String(slot);
  const ok=await f75WriteKeymap('macroStatus',{macros:true});
  if(ok) $('macroStatus').textContent='✅ Macro '+slot+' saved — bind it in Keys.';
  else if(!(f75Dongle&&!f75DongleMacroOk)) $('macroStatus').textContent='❌ Macro save failed — see log.';
  // gated dongle: gate message already shown; macro stays saved in app
  renderMacros(); refreshButtons();
  return ok; }
// F75 screen upload + clock
async function f75UploadScreen(rawFrames,delayMs,label){
  if(!screenDevice){ $('screenStatus').textContent='FF68 screen channel not granted — reconnect.'; return; }
  const frames=rawFrames.slice(0,255).map((rgb565,i)=>({rgb565,
    delay:Array.isArray(delayMs)?(delayMs[i]||100):delayMs}));
  const {stream,chunks}=A.screenStream(frames);
  plog('F75 screen upload '+label+': '+frames.length+' frame(s), '+chunks+' chunks');
  if(!await runF75(A.screenBeginFrames(chunks),'SCREEN BEGIN','screenStatus')) return;
  writeBusy=true;
  try{ let acked=0;
    const ackWait=()=>new Promise(res=>{ const h=e=>{cleanup();res(true);};
      const t=setTimeout(()=>{cleanup();res(false);},400);
      const cleanup=()=>{clearTimeout(t);screenDevice.removeEventListener('inputreport',h);};
      screenDevice.addEventListener('inputreport',h); });
    await sleep(150);
    for(let i=0;i<chunks;i++){ const p=ackWait();
      await screenDevice.sendReport(0,stream.slice(i*4096,(i+1)*4096));
      if(await p) acked++;
      $('screenStatus').textContent='Uploading chunk '+(i+1)+'/'+chunks+' ('+acked+' acked)…'; }
    plog('F75 screen chunks acked '+acked+'/'+chunks);
  }catch(e){ $('screenStatus').textContent='❌ Upload failed: '+e.message; plog('F75 screen error '+e.message); }
  finally{ writeBusy=false; }
  await runF75([{label:'apply 04 02',bytes:A.packet(A.CMD.APPLY),expectAckFor:A.CMD.APPLY}],'SCREEN APPLY','screenStatus');
  $('screenStatus').textContent='✅ Upload sent — check the screen.'; }

// ---------- init ----------
(function init() {
  renderKeyboard($('keyboard'), 'remap');
  renderKeyboard($('perKeyBoard'), 'paint');
  const assign = $('assignSel');
  let group = null, optgroup = null;
  P.ASSIGNMENTS.forEach((a, i) => {
    if (a.group !== group) { group = a.group; optgroup = document.createElement('optgroup'); optgroup.label = group; assign.appendChild(optgroup); }
    const o = document.createElement('option'); o.value = i; o.textContent = a.name; optgroup.appendChild(o);
  });
  const anchor = $('anchorSel');
  for (const key of L.KEYS.filter((k) => k.kind === 'key' && !k.protected)) {
    const o = document.createElement('option'); o.value = key.id;
    o.textContent = key.label + ' (slot ' + L.slotFor(key) + ')';
    anchor.appendChild(o);
  }
  anchor.value = L.KEYS.find((k) => k.label === 'Caps').id;
  const effect = $('effect');
  P.EFFECT_NAMES.forEach((name, i) => {
    const o = document.createElement('option'); o.value = i;
    o.textContent = i + ' — ' + name + ([10, 11, 12, 16, 18].includes(i) ? ' (directional)' : '');
    effect.appendChild(o);
  });
  // No extra 128 entry: modes 20/21 above are already the per-key
  // table, and this firmware normalises a written 128 to 20.
  effect.value = '11';
  renderDesigns(); // also builds Preset dropdown (built-ins + My presets)
  $('autoClock').checked = !!loadJSON('ak820.autoClock', false);
  $('autoReconnect').checked = loadJSON('ak820.autoReconnect', true);
  $('autoReconnect').addEventListener('change', () => saveJSON('ak820.autoReconnect', $('autoReconnect').checked));
  $('developerMode').addEventListener('change', () => applyDeveloperMode($('developerMode').checked));
  $('themeDark').addEventListener('click', () => applyTheme('dark'));
  $('themeLight').addEventListener('click', () => applyTheme('light'));
  applyTheme(theme, false);
  applyDeveloperMode(developerMode, false);
  renderStaged();
  renderMacros(); renderRecorded();
  renderProbe();
  renderProfiles();
  refreshButtons();
  plog('KeyForge Configurator v1.0.0 ready. Design per-key art any time; connect the keyboard to apply.');
})();
