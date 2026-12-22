'use strict';
const P = window.AK820Protocol;
const L = window.AK820Layout;
const D = window.AK820Designs;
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

// ---------- state ----------
let cmdDevice = null;      // FF68 wired (or FF68-over-dongle if ever exposed)
let screenDevice = null;   // FF67
let dongleDevice = null;   // FEFC FF70/FF80, discovery/passive only
let linkKind = null;       // 'wired' | 'dongle-ff68' | 'dongle-ff80'
let dongleBattery = null;  // from FF80 AA 10 probe/status
let dongleReadsOk = false; // diagnostic only: effect+keymap reads succeeded this session (writes use the same gated fresh-read flow as wired)
let writeGateOpen = true;
let connectedAt = 0;
let deviceInfo = null;
let listening = false;
let uploadCancelled = false;
const originals = {};      // label -> {before, restoreFn}
let currentBlocks = {};    // last read blocks for profiles
let keymapState = { layer: 'base', loaded: null, staged: new Map(), selected: null };
let perKeyState = { colors: {}, loaded: false, tool: 'paint' };
let lightBarBaseline = null; // { blocks: {name: Uint8Array}, missing: [name] } — all read blocks
let wizardBaseline = null;
let writeBusy = false; // one gated write at a time (double-click / overlap guard)
let lightBarCaptureCount = 0;
let lightBarReading = false; // all-blocks capture in progress (many HID reads)
let lightBarCapturesCache = null; // in-memory copy; localStorage is persistence only
let lightBarListen = null; // { startedAt, reports: [] } while a round-3 window is open
let lightBarListenSteps = null; // cached round-3 steps
let screenDecoded = null;
let macroState = { macros: [], loaded: false, names: {} };
let systemLoaded = false;
let lightBoxReads = {}; // name -> Uint8Array(24) fresh reads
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
  if (lightBarListen) {
    lightBarListen.reports.push({
      offsetMs: Date.now() - lightBarListen.startedAt,
      reportId: e.reportId, hex: bytesHex(b),
    });
    plog('Light-bar listen: INPUT reportId=' + e.reportId + ' ' + bytesHex(b));
  }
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

// ---------- gated whole-table write ----------
async function gatedTableWrite(opts) {
  if (writeBusy) { plog('A write is already in progress — wait for it to finish. No write sent.'); return false; }
  writeBusy = true; refreshButtons();
  try { return await gatedTableWriteInner(opts); }
  finally { writeBusy = false; refreshButtons(); }
}
async function gatedTableWriteInner({ cmd, readCmd, label, buildAfter, compare, summarise, skipBackup, softReadback, sizeOverride }) {
  if (!cmdDevice) return false;
  try { P.assertTransportWriteAllowed(cmd, transportKind()); }
  catch (e) { plog(e.message); return false; }
  if (!writeGateOpen) { plog('WRITE GATE CLOSED — reconnect and re-read first. No write sent.'); return false; }
  const wait = settleRemaining();
  if (wait > 0) { plog('Waiting ' + Math.ceil(wait / 1000) + 's settle time after connect…'); await sleep(wait); }
  const size = sizeOverride || P.WRITE_BLOCKS[cmd].size;
  const before = await readBlock(readCmd, size, label + ' (fresh read)', true);
  if (!before) { plog(label + ': fresh read failed; no write sent.'); return false; }
  let after;
  try { after = buildAfter(Uint8Array.from(before)); }
  catch (e) { plog(label + ': ' + e.message); return false; }
  if (after.every((v, i) => v === before[i])) { plog(label + ': no change vs keyboard; nothing written.'); return true; }
  const diffs = P.diffSlots(before, after);
  const ok = window.confirm(
    label + ' — write ' + size + ' bytes (AA cmd ' + hex(cmd, 2) + ') to the keyboard?\n\n' +
    summarise(before, after, diffs) + '\n\n' +
    'A backup is saved first. The table is written whole, each chunk echo-checked, ' +
     'then read back and compared. Any mismatch closes the write gate. ' +
    (isDongle() ? 'Over the 2.4GHz dongle (FF80, 24-byte chunks; dongle config proven on the author\'s unit). Restore is available after. ' : '') +
    'Official driver stays your recovery path.');
  if (!ok) { plog(label + ' cancelled; nothing written.'); return false; }
  if (!skipBackup) {
    const backup = await autoBackup(label);
    const backupKey = { 0x22: 'baseKeymap', 0x26: 'fnKeymap', 0x23: 'effect', 0x24: 'perKeyColors', 0x25: 'macros', 0x21: 'systemOptions' }[cmd];
    if (!backup || (backupKey && !backup.blocks[backupKey])) {
      plog(label + ': auto-backup incomplete (missing ' + (backupKey || 'profile') +
        '); aborting write so the promised backup exists. No write sent.');
      return false;
    }
    // Re-read after backup (backup reads may have taken time; state must be fresh).
    const before2 = await readBlock(readCmd, size, label + ' (pre-write re-read)', true);
    if (!before2 || !before2.every((v, i) => v === before[i])) {
      plog(label + ': keyboard state changed during backup; aborting write. Re-apply to retry.');
      return false;
    }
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
  await sleep(300);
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
async function restoreTable(label, cmd, readCmd) {
  const orig = originals[label];
  if (!orig) return false;
  const done = await gatedTableWrite({
    cmd, readCmd, label: label + ' restore',
    buildAfter: () => Uint8Array.from(orig.before),
    sizeOverride: orig.before.length,
    compare: cmd === 0x22 || cmd === 0x26 ? P.compareKeymapReadback : cmd === 0x23 ? P.compareEffectReadback
      : cmd === 0x25 ? P.compareMacroReadback : P.compareTableReadback,
    summarise: (b, a, d) => 'Restore original ' + label + ' (' + d.length + ' slots differ from current).',
  });
  if (done) { delete originals[label]; plog(label + ' original restored and verified.'); refreshButtons(); }
  return done;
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
function attachInput(d) {
  if (listenerDevices.has(d)) return; // reconnect must not double-handle replies
  listenerDevices.add(d);
  d.addEventListener('inputreport', inputHandler);
}
async function adoptDevices(devices) {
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
      $('connStatus').textContent = '● Dongle detected (no FF80 interface)';
      $('connStatus').className = 'conn warnstate';
      $('deviceMeta').textContent = dongle.productName + ' ' + hex(dongle.vendorId) + ':' + hex(dongle.productId) +
        ' — FF80 interface not granted; config over dongle unavailable. Scan dongle candidates and pick HS USB Dongle.';
      refreshButtons();
      return true;
    }
    // FF80 transport: AA device-info forwarding proven on author's unit.
    cmdDevice = dongle;
    attachInput(cmdDevice);
    connectedAt = Date.now();
    linkKind = 'dongle-ff80';
    dongleReadsOk = false;
    setGate(true);
    $('connStatus').textContent = '● Connected — 2.4GHz dongle (FF80 config)';
    $('connStatus').className = 'conn ok';
    $('deviceMeta').textContent = dongle.productName + ' ' + hex(dongle.vendorId) + ':' + hex(dongle.productId) +
      ' · dongle config mode (proven on author\'s unit): lighting, remap, per-key RGB and clock work over FF80 with the same safety gates as wired. Screen image/GIF is wired-only (FF67 channel absent on dongle).';
    plog('Dongle FF80 transport selected: ' + JSON.stringify(describe(dongle)) + ' [FF80 OK]');
    refreshButtons();
    await refreshStatus();
    if ($('autoClock').checked) syncClock(true);
    return true;
  }
  if (!ff68) return false;
  cmdDevice = ff68;
  if (!cmdDevice.opened) await cmdDevice.open();
  attachInput(cmdDevice);
  connectedAt = Date.now();
  linkKind = cmdDevice.productId === 0x80b1 ? 'wired' : 'dongle-ff68';
  setGate(true);
  $('connStatus').textContent = '● Connected — ' + (linkKind === 'wired' ? 'USB cable' : 'FF68 device ' + hex(cmdDevice.productId));
  $('connStatus').className = 'conn ok';
  plog('Connected: ' + cmdDevice.productName + ' ' + hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) +
    ' collections=' + JSON.stringify(describe(cmdDevice).collections));
  refreshButtons();
  await refreshStatus();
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
      { vendorId: 0x0c45, productId: 0xfefc },
      ...P.DONGLE_CANDIDATES.map((c) => ({ vendorId: c.vendorId, productId: c.productId, usagePage: 0xff68, usage: 0x0061 })),
    ];
    const devices = await navigator.hid.requestDevice({ filters });
    if (!devices.length) { plog('No device selected.'); return; }
    // requestDevice returns granted devices; also pull all granted for FF67 pairing.
    const all = await navigator.hid.getDevices();
    if (!await adoptDevices([...devices, ...all])) plog('Selected device has no FF68 collection: ' + JSON.stringify(devices.map(describe)));
  } catch (e) { plog('Connect failed/cancelled: ' + e.message); }
});
$('disconnectBtn').addEventListener('click', async () => {
  for (const d of [cmdDevice, screenDevice, dongleDevice]) {
    if (d && d.opened) { try { await d.close(); } catch { /* already closed */ } }
  }
  cmdDevice = screenDevice = dongleDevice = null; linkKind = null; deviceInfo = null; dongleReadsOk = false; dongleBattery = null;
  $('connStatus').textContent = '● Not connected'; $('connStatus').className = 'conn disconnected';
  $('deviceMeta').textContent = 'Disconnected.';
  plog('Disconnected.');
  refreshButtons();
});
$('refreshInfo').addEventListener('click', refreshStatus);
if (navigator.hid) {
  navigator.hid.addEventListener('connect', async (e) => {
    plog('HID connect event: ' + e.device.productName + ' ' + hex(e.device.vendorId) + ':' + hex(e.device.productId));
    if (!cmdDevice && $('autoReconnect').checked) adoptDevices(await navigator.hid.getDevices());
  });
  navigator.hid.addEventListener('disconnect', (e) => {
    plog('HID disconnect event: ' + e.device.productName);
    let changed = false;
    if (e.device === cmdDevice) { cmdDevice = null; linkKind = null; deviceInfo = null; changed = true; }
    if (e.device === screenDevice) { screenDevice = null; changed = true; }
    if (e.device === dongleDevice) { dongleDevice = null; dongleBattery = null; changed = true; }
    if (changed) {
      $('connStatus').textContent = '● Disconnected (device removed)';
      $('connStatus').className = 'conn disconnected'; refreshButtons();
    }
  });
  // Auto-reconnect on launch to previously granted FF68 device.
  window.addEventListener('load', async () => {
    if (!$('autoReconnect').checked) return;
    try {
      const devices = await navigator.hid.getDevices();
      if (devices.some((d) => hasCollection(d, 0xff68) || hasCollection(d, 0xff80))) await adoptDevices(devices);
    } catch (e) { plog('Auto-reconnect check failed: ' + e.message); }
  });
}
function refreshButtons() {
  const c = !!cmdDevice;
  const dongle = isDongle();
  for (const id of ['disconnectBtn','refreshInfo','loadKeymap','readEffect','loadPerKey',
    'syncClock','readAll','listen','saveProfile','wizardBaseline','livePreview'])
    $(id).disabled = !c && !(id === 'disconnectBtn' && dongleDevice);
  if (dongle) $('livePreview').disabled = true; // cmd 32 wired-only for now
  const canWrite = c && writeGateOpen && !writeBusy;
  $('applyLighting').disabled = !canWrite;
  $('applyLighting').title = !c ? 'Connect the keyboard first'
    : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
    : writeBusy ? 'A write is in progress' : '';
  $('dongleReads').disabled = !dongle;
  $('applyKeymap').disabled = !(canWrite && slotGateOpen() && keymapState.staged.size);
  $('restoreKeymap').disabled = !(canWrite && originals[keymapLabel()]);
  $('defaultKeymap').disabled = !(canWrite && slotGateOpen());
  $('restoreLighting').disabled = !(canWrite && originals['Lighting']);
  $('applyPerKey').disabled = !(canWrite && perKeyState.loaded);
  $('applyPerKey').title = !c ? 'Connect the keyboard first'
    : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
    : writeBusy ? 'A write is in progress'
    : !perKeyState.loaded ? 'Load a preset, paint, or load a saved design first' : '';
  $('restorePerKey').disabled = !(canWrite && originals['Per-key colours']);
  // Saved-design / profile row buttons track connection + gate live,
  // instead of only at render time (they stayed disabled after connect).
  for (const btn of document.querySelectorAll('[data-design-apply]')) {
    btn.disabled = !canWrite;
    btn.title = !c ? 'Connect the keyboard first, then Apply'
      : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
      : writeBusy ? 'A write is in progress' : 'Load this design and apply it to the keyboard';
  }
  for (const btn of document.querySelectorAll('[data-profile-apply]')) {
    btn.disabled = !canWrite;
    btn.title = !c ? 'Connect the keyboard first'
      : !writeGateOpen ? 'Write gate closed — reconnect and re-read first'
      : writeBusy ? 'A write is in progress' : '';
  }
  $('wizardDiff').disabled = !(c && wizardBaseline);
  $('lightBarBaseline').disabled = !c || lightBarReading;
  $('lightBarDiff').disabled = !(c && lightBarBaseline) || lightBarReading;
  $('lightBarCopy').disabled = !lightBarCaptureCount;
  $('lightBarListenStart').disabled = !c || !!lightBarListen || lightBarReading;
  $('lightBarListenCopy').disabled = !(lightBarListenSteps && lightBarListenSteps.length);
  $('wizardTest').disabled = !c || writeBusy;
  $('macroRead').disabled = !c;
  $('macroApply').disabled = !(canWrite && macroState.loaded);
  $('macroRestore').disabled = !(canWrite && originals['Macros']);
  $('systemRead').disabled = !c;
  $('systemApply').disabled = !(canWrite && systemLoaded);
  $('systemRestore').disabled = !(canWrite && originals['System settings']);
  $('lightBoxRead').disabled = !c;
  $('lightBoxApply').disabled = !(canWrite && !dongle && $('lightBoxAck').checked &&
    lightBoxReads[$('lightBoxBlock').value]);
  $('lightBoxApply').title = dongle ? 'Experimental light-box write is wired-only'
    : !$('lightBoxAck').checked ? 'Tick the experimental acknowledgement first'
    : !lightBoxReads[$('lightBoxBlock').value] ? 'Read the blocks first (round 4)' : '';
  $('lightBoxRestore').disabled = !(canWrite && !dongle &&
    (originals['Light box'] || originals['Side light']));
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
  $('stageAssign').disabled = !keymapState.selected;
  $('stageDefault').disabled = !keymapState.selected;
  $('uploadScreen').disabled = !(!isDongle() && screenDevice && $('screenAck').checked);
  $('uploadCalibration').disabled = $('uploadScreen').disabled;
  $('dongleProbe').disabled = !dongleDevice;
  renderLightBar();
  renderSlotGate();
}

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + btn.dataset.tab));
}));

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
    b.title = key.label + ' · predicted slot ' + key.predictedSlot + (key.protected ? ' · protected' : '');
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
function slotGateOpen() { return Object.keys(L.verifiedAnchors()).length >= 4; }
let slotGateCacheKey = null;
function renderSlotGate() {
  const anchors = L.verifiedAnchors();
  const cacheKey = JSON.stringify(anchors);
  if (cacheKey === slotGateCacheKey) return; // called from refreshButtons often
  slotGateCacheKey = cacheKey;
  const n = Object.keys(anchors).length;
  $('slotGate').innerHTML = slotGateOpen()
    ? '✅ Slot map verified (' + n + ' anchors). Remap writes unlocked.'
    : '🔒 Remap writes locked: slot map is a hypothesis. Verify ' + (4 - n) + ' more anchor key(s) with the wizard below (' + n + '/4 done). Lighting and per-key colours are unaffected.';
  $('wizardStatus').textContent = n
    ? 'Verified anchors: ' + Object.entries(anchors).map(([k, v]) => k + '→slot ' + v).join(', ')
    : 'No anchors verified yet.';
}
function recordAnchor(key, slot) {
  L.saveOverride(key.id, slot, key.label + ' (' + key.id + ')');
  plog('Anchor verified: ' + key.label + ' = slot ' + slot + ' (' + Object.keys(L.verifiedAnchors()).length + '/4)');
  refreshButtons();
}
$('wizardReset').addEventListener('click', () => {
  L.clearVerification();
  wizardBaseline = null; plog('Slot verification reset.'); refreshButtons();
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
  const ok = window.confirm('In-app slot test: write F13 to predicted slot ' + slot + ' for "' + key.label +
    '" (whole base keymap, gated + verified), then you press that key in the test box. ' +
    'Restore afterwards with Restore original in the Keys tab. Proceed?');
  if (!ok) return;
  const done = await gatedTableWrite({
    cmd: 0x22, readCmd: 0x12, label: 'Base keymap',
    buildAfter: (before) => {
      const after = Uint8Array.from(before);
      after.set([0x02, 0x00, 0x68, 0x00], slot * 4); // F13
      P.assertKeymapWriteSafe(before, after);
      return after;
    },
    compare: P.compareKeymapReadback,
    summarise: () => 'Slot ' + slot + ' (' + key.label + ' predicted) → F13 for verification.',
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
  const expectId = $('keyTest').dataset.expectAnchor;
  if (expectId && (e.key === 'F13' || e.code === 'F13')) {
    const key = L.KEYS.find((k) => k.id === expectId);
    if (key) recordAnchor(key, L.slotFor(key));
    delete $('keyTest').dataset.expectAnchor;
    plog('F13 confirmed — anchor verified. Use Restore original to put the key back.');
  }
});

// ---------- remapping ----------
function keymapLabel() { return keymapState.layer === 'base' ? 'Base keymap' : 'Fn keymap'; }
function keymapCmds() { return keymapState.layer === 'base' ? { cmd: 0x22, readCmd: 0x12 } : { cmd: 0x26, readCmd: 0x16 }; }
function selectKey(key, btn) {
  keymapState.selected = key;
  for (const k of boardButtons.keyboard.values()) k.classList.remove('selected');
  btn.classList.add('selected');
  const slot = L.slotFor(key);
  let current = 'not loaded';
  if (keymapState.loaded) current = P.describeEntry(keymapState.loaded.slice(slot * 4, slot * 4 + 4)) +
    ' [' + P.toHex(keymapState.loaded.slice(slot * 4, slot * 4 + 4)) + ']';
  const staged = keymapState.staged.get(key.id);
  $('selectedKey').textContent = key.label + ' · slot ' + slot + (key.protected ? ' · PROTECTED (cannot reassign)' : '') +
    ' · current: ' + current + (staged ? ' · staged: ' + P.describeEntry(staged.entry) : '');
  refreshButtons();
}
function renderStaged() {
  const items = [...keymapState.staged.values()];
  $('stagedList').textContent = items.length
    ? items.map((s) => s.key.label + ' (slot ' + L.slotFor(s.key) + ') → ' + P.describeEntry(s.entry)).join('\n')
    : 'No staged changes.';
  for (const b of boardButtons.keyboard.values())
    b.classList.toggle('staged', keymapState.staged.has(b.dataset.keyId));
  refreshButtons();
}
$('stageAssign').addEventListener('click', () => {
  const key = keymapState.selected; if (!key) return;
  if (key.protected) { plog(key.label + ' is protected and cannot be reassigned.'); return; }
  const entry = P.ASSIGNMENTS[Number($('assignSel').value)].entry;
  const mods = [...document.querySelectorAll('.mod:checked')].map((m) => m.value);
  keymapState.staged.set(key.id, { key, entry: P.withModifiers(entry, mods) });
  renderStaged();
});
$('stageDefault').addEventListener('click', () => {
  const key = keymapState.selected; if (!key || key.protected) return;
  keymapState.staged.set(key.id, { key, entry: [0, 0, 0, 0] });
  renderStaged();
});
$('layerSel').addEventListener('change', () => {
  keymapState.layer = $('layerSel').value;
  keymapState.loaded = null; keymapState.staged.clear(); renderStaged(); refreshButtons();
});
$('loadKeymap').addEventListener('click', async () => {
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
  }
});
$('applyKeymap').addEventListener('click', async () => {
  if (!slotGateOpen()) { plog('Remap locked until slot map verified (4 anchors).'); return; }
  const { cmd, readCmd } = keymapCmds();
  const staged = [...keymapState.staged.values()];
  const done = await gatedTableWrite({
    cmd, readCmd, label: keymapLabel(),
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
  const { cmd, readCmd } = keymapCmds();
  if (await restoreTable(keymapLabel(), cmd, readCmd)) $('loadKeymap').click();
});
$('defaultKeymap').addEventListener('click', async () => {
  if (!slotGateOpen()) { plog('Remap locked until slot map verified.'); return; }
  const { cmd, readCmd } = keymapCmds();
  const done = await gatedTableWrite({
    cmd, readCmd, label: keymapLabel(),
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
  $('brightness').value = Math.min(b[9], 6); $('brightnessVal').textContent = b[9];
  $('speed').value = Math.min(b[10], 5); $('speedVal').textContent = b[10];
  $('direction').value = String(Math.min(b[11], 3));
}
$('brightness').addEventListener('input', () => $('brightnessVal').textContent = $('brightness').value);
$('speed').addEventListener('input', () => $('speedVal').textContent = $('speed').value);
$('readEffect').addEventListener('click', async () => {
  const cur = await readBlock(0x13, 16, 'lighting-effect', true);
  if (!cur) { $('lightingStatus').textContent = 'Effect read failed — see log.'; return; }
  loadEffectControls(cur);
  $('lightingStatus').textContent = 'Current: ' + effectSummary(cur) + ' [' + bytesHex(cur) + ']';
});
async function applyEffectChanges(changes, label, opts = {}) {
  return gatedTableWrite({
    cmd: 0x23, readCmd: 0x13, label: 'Lighting',
    skipBackup: !!opts.skipBackup, softReadback: !!opts.softReadback,
    buildAfter: (before) => P.buildEffectBytes(before, changes),
    compare: (w, r) => P.compareEffectReadback(w, r),
    summarise: (before, after) => 'Before: ' + effectSummary(before) + '\nAfter:  ' + effectSummary(after) +
      '\n(Byte 4 FF and tail AA55 are write markers; they read back 00. Per-key mode 128 reads back as mode 20 on this firmware.)',
  });
}
$('applyLighting').addEventListener('click', async () => {
  const c = $('color').value;
  const done = await applyEffectChanges({
    mode: Number($('effect').value),
    color: [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)],
    color2: [parseInt($('color2').value.slice(1, 3), 16), parseInt($('color2').value.slice(3, 5), 16), parseInt($('color2').value.slice(5, 7), 16)],
    rainbow: $('rainbow').checked, brightness: Number($('brightness').value),
    speed: Number($('speed').value), direction: Number($('direction').value),
  }, 'Apply lighting');
  if (done) $('lightingStatus').textContent = 'Lighting applied and verified. Restore original is available.';
});
$('restoreLighting').addEventListener('click', async () => {
  if (await restoreTable('Lighting', 0x23, 0x13)) $('readEffect').click();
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
function setCanvasFromKeyIds(colorsByKeyId, statusText) {
  perKeyState.colors = {};
  for (const key of L.KEYS) {
    if (key.kind === 'key' && colorsByKeyId[key.id])
      perKeyState.colors[L.slotFor(key)] = colorsByKeyId[key.id];
  }
  perKeyState.loaded = true;
  renderPerKey();
  $('perKeyStatus').textContent = statusText;
  refreshButtons();
}
$('applyPreset').addEventListener('click', () => {
  const preset = D.presetById($('presetSel').value);
  if (!preset) return;
  const design = D.buildPreset(preset.id, L.KEYS, { width: L.boardWidth, height: L.boardHeight });
  setCanvasFromKeyIds(design, 'Preset "' + preset.name + '" on canvas. Tweak any keys, then Apply per-key colours' +
    (cmdDevice ? '.' : ' (connect the keyboard first).'));
  plog('Per-key preset loaded onto canvas: ' + preset.name + ' (nothing written yet).');
});
// Saved designs: localStorage, keyed by layout key id (slot-independent).
function loadDesignOntoCanvas(saved) {
  const design = D.parseDesign(saved);
  setCanvasFromKeyIds(design.colors, 'Design "' + design.name + '" on canvas. Tweak, then Apply.');
  return design;
}
function renderDesigns() {
  const designs = loadJSONArray('ak820.designs');
  $('designList').innerHTML = designs.length ? '' : '<p class="hint">No saved designs yet — paint something and Save design.</p>';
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
    const apply = document.createElement('button');
    apply.textContent = 'Apply to keyboard…';
    apply.className = 'primary';
    apply.dataset.designApply = '1';
    apply.addEventListener('click', async () => {
      try { loadDesignOntoCanvas(saved); }
      catch (e) { $('perKeyStatus').textContent = 'Design load failed: ' + e.message; return; }
      await applyPerKeyCanvas();
    });
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', () => {
      const list = loadJSONArray('ak820.designs')
        .filter((d) => !(d.name === saved.name && d.createdAt === saved.createdAt));
      saveJSON('ak820.designs', list); renderDesigns(); refreshButtons();
    });
    div.append(load, apply, del);
    $('designList').appendChild(div);
  });
  refreshButtons();
}
$('saveDesign').addEventListener('click', () => {
  const byKeyId = {};
  for (const key of L.KEYS) {
    const rgb = perKeyState.colors[L.slotFor(key)];
    if (key.kind === 'key' && rgb) byKeyId[key.id] = rgb;
  }
  if (!Object.keys(byKeyId).length) { $('perKeyStatus').textContent = 'Canvas is empty — paint or load a preset before saving.'; return; }
  const design = D.serializeDesign($('designName').value, byKeyId);
  const list = loadJSONArray('ak820.designs');
  const existing = list.findIndex((d) => d.name === design.name);
  if (existing >= 0) list[existing] = design; else list.unshift(design);
  if (!saveJSON('ak820.designs', list)) {
    $('perKeyStatus').textContent = 'Design could not be saved (storage full?) — see log.';
    return;
  }
  $('designName').value = design.name; // keep name so re-save updates this design
  $('perKeyStatus').textContent = 'Design "' + design.name + '" saved' + (existing >= 0 ? ' (replaced previous).' : '.') +
    ' Use its Apply button below, or Apply per-key colours above.';
  renderDesigns();
});
$('loadPerKey').addEventListener('click', async () => {
  const data = await readBlock(0x14, 512, 'per-key-colors', true);
  if (!data) { $('perKeyStatus').textContent = 'Per-key read failed — see log.'; return; }
  perKeyState.colors = P.parseColorTableFull(data);
  perKeyState.loaded = true;
  renderPerKey();
  $('perKeyStatus').textContent = 'Loaded: ' + P.parseColorTable(data).litEntries + ' lit entries. Paint, then Apply.';
  refreshButtons();
});
$('fillAll').addEventListener('click', () => {
  const rgb = D.hexToRgb($('paintColor').value);
  for (const key of L.KEYS) if (key.kind === 'key') perKeyState.colors[L.slotFor(key)] = rgb;
  perKeyState.loaded = true; renderPerKey(); refreshButtons();
});
$('clearAll').addEventListener('click', () => {
  perKeyState.colors = {}; perKeyState.loaded = true;
  renderPerKey();
  refreshButtons();
});
$('rainbowFill').addEventListener('click', () => {
  L.KEYS.filter((k) => k.kind === 'key').forEach((key, i, arr) => {
    perKeyState.colors[L.slotFor(key)] = D.hslToRgb((i / arr.length) * 360, 1, 0.55);
  });
  perKeyState.loaded = true; renderPerKey(); refreshButtons();
});
async function applyPerKeyCanvas() {
  if (!cmdDevice) { $('perKeyStatus').textContent = 'Connect the keyboard first, then Apply.'; return false; }
  if (!writeGateOpen) { $('perKeyStatus').textContent = 'Write gate closed — reconnect and re-read first, then Apply.'; return false; }
  const table = P.buildColorTable(perKeyState.colors);
  const done = await gatedTableWrite({
    cmd: 0x24, readCmd: 0x14, label: 'Per-key colours',
    buildAfter: () => table,
    compare: P.compareTableReadback,
    summarise: (b, a, d) => 'Write per-key colour table (' + d.length + ' slots change), then switch effect to per-key mode (written 128, reads back 20 on this firmware).',
  });
  if (done) {
    // Backup already taken for the colour table (it includes the effect
    // block); a second full backup here doubled apply time. Soft
    // read-back: firmware normalises mode 128 -> 20 (2026-12-23), and
    // any remaining difference must not brick Apply.
    const eff = await applyEffectChanges({ mode: 0x80 }, 'Per-key mode',
      { skipBackup: true, softReadback: true });
    $('perKeyStatus').textContent = eff
      ? 'Per-key colours applied, verified, and switched to per-key mode.'
      : 'Colours stored and verified, but effect mode switch was not verified — see log. Apply again to retry the switch.';
    refreshButtons();
    return eff;
  }
  refreshButtons();
  return false;
}
$('applyPerKey').addEventListener('click', applyPerKeyCanvas);
$('restorePerKey').addEventListener('click', async () => {
  if (await restoreTable('Per-key colours', 0x24, 0x14)) $('loadPerKey').click();
});

// ---------- screen / clock ----------
async function syncClock(auto) {
  if (!cmdDevice || !writeGateOpen || writeBusy) return;
  const now = new Date();
  if (!auto && !window.confirm('Sync keyboard clock to ' + now.toLocaleString() + '?' + (isDongle() ? ' (over the 2.4GHz dongle, FF80)' : '') + '\n\nCmd 34, echo-checked only — there is no clock read-back, so verify on the keyboard screen.')) return;
  const wait = settleRemaining(); if (wait > 0) await sleep(wait);
  if (!auto) await autoBackup('clock sync');
  const bytes = P.buildClockBytes(now);
  const chunk = P.planTransportBlockWrite(0x34, bytes, transportKind())[0];
  if (isDongle()) plog('DONGLE WRITE clock req=' + bytesHex(chunk.request));
  const reply = await transact(cmdDevice, chunk.request,
    (b) => b[0] === 0x55 && b[1] === 0x34, 1500, isDongle() ? 1 : 3);
  if (isDongle() && reply) plog('DONGLE WRITE clock echo ' + bytesHex(reply));
  const ok = reply && P.verifyTransportWriteEcho(reply, 0x34, 0, bytes, transportKind());
  $('clockStatus').textContent = ok
    ? 'Clock sync sent ' + now.toLocaleTimeString() + ', echo MATCH. Verify on the keyboard screen (no read-back exists).'
    : 'Clock sync echo mismatch/timeout — gate closed.';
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
  if (isDongle()) { $('screenStatus').textContent = 'Screen image/GIF upload is wired-only: it needs the FF67 channel, which the 2.4GHz dongle does not expose. Plug in USB-C. (Clock sync above works over the dongle.)'; plog('Screen upload refused on dongle (FF67 absent).'); return; }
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
  const ok = window.confirm('EXPERIMENTAL screen upload: ' + label + '\n' + frames.length + ' frame(s) at ' + w + '×' + h +
    ', ' + packets.length + ' packets over FF67.' +
    (warnText.length ? '\n\n' + warnText.join('\n') : '') +
    '\n\nGeometry is unverified on this model. This may replace the factory screen animation; ' +
    'recovery may need the official driver or a reset combo. The command channel stays silent during upload. Proceed?');
  if (!ok) { plog('Screen upload cancelled at confirmation.'); return; }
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
    $('screenStatus').textContent = 'Upload complete (' + acks + '/' + packets.length + ' packets acked). Ack proves delivery, not that geometry was right — check the screen and report what you see.';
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
  const [w, h] = $('screenGeom').value.split('x').map(Number);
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
$('screenGeom').addEventListener('change', async () => {
  if (screenDecoded) { try { await prepareScreenFile(screenDecoded.file); } catch (e) { /* keep old preview */ } }
});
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
  const [w, h] = $('screenGeom').value.split('x').map(Number);
  const delayMs = Number($('frameDelay').value) || 100;
  const prepared = (screenDecoded && screenDecoded.file === file && screenDecoded.w === w && screenDecoded.h === h)
    ? screenDecoded : await prepareScreenFile(file);
  const warnings = [];
  if (prepared.isGif && prepared.totalFrames === 1)
    warnings.push('Note: this GIF has only 1 frame — it will be sent as a still image (duplicated to 2 identical frames).');
  const nativeDelays = prepared.delays.some((d) => d) ? prepared.delays.map((d) => d || delayMs) : delayMs;
  if (Array.isArray(nativeDelays)) plog('Using GIF-native frame delays (ms): ' + nativeDelays.slice(0, 12).join(','));
  await uploadScreenFrames(prepared.frames, w, h, nativeDelays, file.name || 'image', warnings);
});
$('uploadCalibration').addEventListener('click', async () => {
  const [w, h] = $('screenGeom').value.split('x').map(Number);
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
    div.querySelector('span').textContent = new Date(prof.createdAt).toLocaleString() + ' · ' + Object.keys(prof.blocks).join(', ');
    const apply = document.createElement('button'); apply.textContent = 'Apply profile…';
    apply.dataset.profileApply = '1';
    apply.addEventListener('click', () => applyProfile(prof));
    const exp = document.createElement('button'); exp.textContent = 'Export';
    exp.addEventListener('click', () => downloadJSON(prof.name.replace(/[^\w-]+/g, '_') + '.json', prof));
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', () => {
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
    const restore = document.createElement('button'); restore.textContent = 'Restore backup…';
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
  if (!window.confirm('Apply profile "' + parsed.name + '"?\n\nBlocks: ' + Object.keys(parsed.blocks).join(', ') +
    '\nEach block is written through the gated verified path. Keymap blocks require slot-map verification.')) return;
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
      cmd, readCmd, label, skipBackup: true, sizeOverride: target.length,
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

// ---------- light-bar calibration (READ-ONLY) ----------
// The bar's app command is undocumented, so this writes NOTHING for
// the bar. Round 1 (v1.4.0, 2026-12-23) captured system-options (0x11)
// + lighting-effect (0x13) over 7 Fn+Enter steps: no byte changed, so
// the bar state is not in those two blocks. Round 2 (v1.4.1) captures
// EVERY documented read block (P.READ_BLOCKS, the read allowlist)
// before/after one Fn+Enter press and diffs them all. A block whose
// read fails is marked missing and skipped, never diffed against
// nothing. See docs/light-bar.md.
const LIGHT_BAR_TARGET = 7; // manual: 6 modes + off; 7 steps walks the full cycle
// Round-2 captures live under a new key so the round-1 (two-block)
// captures in the old key don't show as a finished 7/7 wizard.
const LIGHT_BAR_STORAGE = 'ak820.lightBarCalibration.v3'; // round 4: + light-box/side-light/factory-base reads
const LIGHT_BAR_LEGACY_STORAGE = 'ak820.lightBarCalibration.v2';
function getLightBarCaptures() {
  if (!lightBarCapturesCache) lightBarCapturesCache = loadJSONArray(LIGHT_BAR_STORAGE);
  return lightBarCapturesCache;
}
async function readLightBarBlocks() {
  const blocks = {}, missing = [];
  for (const spec of P.READ_BLOCKS) {
    let data = null;
    try {
      data = await readBlock(spec.cmd, spec.size,
        'light-bar calibration ' + spec.name, true);
    } catch (e) {
      plog('Light-bar calibration: ' + spec.name + ' read threw: ' + e.message);
    }
    if (data) blocks[spec.name] = data;
    else { missing.push(spec.name); plog('Light-bar calibration: ' + spec.name + ' read FAILED — marked missing, continuing.'); }
  }
  if (!Object.keys(blocks).length) return null; // every read failed
  return { blocks, missing };
}
function lightBarSnapshotHex(snapshot) {
  const out = {};
  for (const spec of P.READ_BLOCKS)
    out[spec.name] = snapshot.blocks[spec.name] ? bytesHex(snapshot.blocks[spec.name]) : null;
  return out;
}
async function withLightBarReading(fn) {
  if (lightBarReading) return;
  lightBarReading = true;
  $('lightBarPrompt').textContent = 'Reading all ' + P.READ_BLOCKS.length +
    ' documented blocks… (a few seconds' + (isDongle() ? ', longer over the dongle' : '') + ')';
  refreshButtons();
  try { await fn(); }
  finally { lightBarReading = false; renderLightBar(); refreshButtons(); }
}
function renderLightBar() {
  const captures = getLightBarCaptures();
  lightBarCaptureCount = captures.length;
  const n = captures.length;
  const analysis = D.analyzeCalibration(captures);
  $('lightBarStatus').textContent = n
    ? D.formatCalibration(captures)
    : (lightBarBaseline
      ? 'Baseline captured (' + Object.keys(lightBarBaseline.blocks).length + '/' +
        P.READ_BLOCKS.length + ' blocks' +
        (lightBarBaseline.missing.length ? '; missing: ' + lightBarBaseline.missing.join(', ') : '') +
        '). Press Fn + Enter ONCE — confirm the bar visibly changes — then capture.'
      : 'No calibration captures yet.');
  $('lightBarCopy').disabled = !n;
  $('lightBarCount').textContent = n + ' / ' + LIGHT_BAR_TARGET + ' captures';
  $('lightBarProgress').style.width = Math.min(100, Math.round((n / LIGHT_BAR_TARGET) * 100)) + '%';
  const verdict = $('lightBarVerdict');
  if (n) { verdict.textContent = analysis.verdict; verdict.classList.remove('hidden'); }
  else verdict.classList.add('hidden');
  if (lightBarReading) return; // prompt already says "reading…"
  if (!cmdDevice) {
    $('lightBarStep').textContent = 'Connect the keyboard to start';
    $('lightBarPrompt').textContent = 'USB-C or the 2.4GHz dongle both work — calibration only reads.';
  } else if (!lightBarBaseline && !n) {
    $('lightBarStep').textContent = 'Step 1 · capture baseline';
    $('lightBarPrompt').textContent = 'Leave the light bar as it is and capture the baseline (all ' +
      P.READ_BLOCKS.length + ' documented read blocks).';
  } else if (n >= LIGHT_BAR_TARGET) {
    $('lightBarStep').textContent = 'Done · full cycle captured';
    $('lightBarPrompt').textContent = 'Copy the result and paste it to Thor — that is everything needed to enable real light-bar control.';
  } else {
    $('lightBarStep').textContent = 'Capture ' + (n + 1) + ' of ' + LIGHT_BAR_TARGET;
    $('lightBarPrompt').textContent = 'Press Fn + Enter ONCE on the keyboard and CONFIRM the light bar visibly changes (only the bar should change). If it does not change, stop and tell Thor instead of capturing. Then click capture. Repeat until the bar has cycled through off and back.';
  }
}
$('lightBarBaseline').addEventListener('click', () => withLightBarReading(async () => {
  const snapshot = await readLightBarBlocks();
  if (!snapshot) { $('lightBarStatus').textContent = 'Baseline read failed — see Device & log. Wake the keyboard and retry.'; return; }
  lightBarBaseline = snapshot;
  plog('Light-bar calibration baseline (round 2, all blocks): ' +
    P.READ_BLOCKS.map((spec) => spec.name + '=' +
      (snapshot.blocks[spec.name] ? '#' + D.blockHash(snapshot.blocks[spec.name]) : 'MISSING')).join(' '));
}));
$('lightBarDiff').addEventListener('click', () => withLightBarReading(async () => {
  if (!lightBarBaseline) return;
  const after = await readLightBarBlocks();
  if (!after) { $('lightBarStatus').textContent = 'Capture read failed — baseline kept. Wake the keyboard and retry step 2.'; return; }
  const diffs = D.diffNamedBlocks(lightBarBaseline.blocks, after.blocks);
  const capture = {
    at: new Date().toISOString(),
    link: isDongle() ? '2.4GHz dongle (FF80)' : 'USB-C wired',
    blockMeta: P.READ_BLOCKS.map((spec) => ({ name: spec.name, cmd: spec.cmd, size: spec.size })),
    baseline: lightBarSnapshotHex(lightBarBaseline),
    after: lightBarSnapshotHex(after),
    missing: { baseline: lightBarBaseline.missing, after: after.missing },
    diffs,
  };
  const captures = getLightBarCaptures();
  captures.push(capture);
  if (!saveJSON(LIGHT_BAR_STORAGE, captures))
    plog('Light-bar calibration: captures kept in memory but localStorage save failed — Copy the result before closing the app.');
  plog('Light-bar calibration step ' + captures.length + ': ' +
    (diffs.length ? D.formatDiffs(diffs).replace(/\n/g, '; ')
      : 'NO bytes changed in any documented read block') +
    (after.missing.length ? ' (missing: ' + after.missing.join(', ') + ')' : ''));
  // Each capture becomes the next baseline: press Fn+Enter again for the next mode.
  lightBarBaseline = after;
}));
$('lightBarCopy').addEventListener('click', async () => {
  const captures = getLightBarCaptures();
  if (await copyText(D.formatCalibration(captures), 'light-bar calibration'))
    $('lightBarStatus').textContent = D.formatCalibration(captures) + '\n\n(Copied — paste it to Thor.)';
});
$('lightBarClear').addEventListener('click', () => {
  localStorage.removeItem(LIGHT_BAR_STORAGE);
  localStorage.removeItem(LIGHT_BAR_LEGACY_STORAGE);
  lightBarCapturesCache = [];
  lightBarBaseline = null;
  plog('Light-bar calibration captures cleared.');
  renderLightBar();
  refreshButtons();
});

// Round 3 (v1.4.2): passive listen. Rounds 1-2 proved no documented
// read block moves when Fn+Enter cycles the bar. Last check: does the
// firmware emit a vendor input report on bar change? Read-only —
// nothing is sent; we only record what arrives for a few seconds.
const LIGHT_BAR_LISTEN_STORAGE = 'ak820.lightBarListen.v3';
const LIGHT_BAR_LISTEN_WINDOW_MS = 6000;
function getLightBarListenSteps() {
  if (!lightBarListenSteps) lightBarListenSteps = loadJSONArray(LIGHT_BAR_LISTEN_STORAGE);
  return lightBarListenSteps;
}
function renderLightBarListen() {
  const steps = getLightBarListenSteps();
  const el = $('lightBarListenStatus');
  if (lightBarListen) {
    el.textContent = 'Listening… press Fn + Enter ONCE now (confirm the bar ' +
      'visibly changes). Recording every input report for ' +
      (LIGHT_BAR_LISTEN_WINDOW_MS / 1000) + 's — nothing is being sent.';
  } else if (steps.length) {
    el.textContent = D.formatListenCaptures(steps);
  } else {
    el.textContent = 'No listen captures yet.';
  }
  $('lightBarListenCount').textContent = steps.length + ' listen step(s)';
}
$('lightBarListenStart').addEventListener('click', async () => {
  if (!cmdDevice || lightBarListen) return;
  attachInput(cmdDevice);
  lightBarListen = { startedAt: Date.now(), reports: [] };
  plog('Light-bar passive listen ON — nothing is being sent. Press Fn+Enter once.');
  renderLightBarListen(); refreshButtons();
  await sleep(LIGHT_BAR_LISTEN_WINDOW_MS);
  const step = {
    at: new Date(lightBarListen.startedAt).toISOString(),
    link: isDongle() ? '2.4GHz dongle (FF80)' : 'USB-C wired',
    windowMs: LIGHT_BAR_LISTEN_WINDOW_MS,
    reports: lightBarListen.reports,
  };
  lightBarListen = null;
  const steps = getLightBarListenSteps();
  steps.push(step);
  if (!saveJSON(LIGHT_BAR_LISTEN_STORAGE, steps))
    plog('Light-bar listen: steps kept in memory but localStorage save failed — Copy before closing.');
  plog('Light-bar listen step ' + steps.length + ': ' + step.reports.length +
    ' input report(s) captured.');
  renderLightBarListen(); refreshButtons();
});
$('lightBarListenCopy').addEventListener('click', async () => {
  if (await copyText(D.formatListenCaptures(getLightBarListenSteps()), 'light-bar listen'))
    $('lightBarListenStatus').textContent =
      D.formatListenCaptures(getLightBarListenSteps()) + '\n\n(Copied — paste it to Thor.)';
});
$('lightBarListenClear').addEventListener('click', () => {
  localStorage.removeItem(LIGHT_BAR_LISTEN_STORAGE);
  lightBarListenSteps = [];
  plog('Light-bar listen captures cleared.');
  renderLightBarListen(); refreshButtons();
});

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

// ---------- v1.5: macros ----------
function renderMacros() {
  const list = $('macroList');
  list.innerHTML = macroState.macros.length ? '' : '<p class="hint">No macros in list. Read from keyboard or add a text macro.</p>';
  for (const m of macroState.macros) {
    const div = document.createElement('div'); div.className = 'profile';
    const name = macroState.names[m.slot] || ('Macro ' + m.slot);
    div.innerHTML = '<strong></strong> <span class="hint"></span>';
    div.querySelector('strong').textContent = name + ' (slot ' + m.slot + ')';
    div.querySelector('span').textContent = m.events.length + ' events · ' +
      P.describeMacroEvents(m.events).slice(0, 120);
    const del = document.createElement('button'); del.textContent = 'Delete from list';
    del.addEventListener('click', () => {
      macroState.macros = macroState.macros.filter((x) => x.slot !== m.slot);
      renderMacros(); refreshButtons();
    });
    div.appendChild(del); list.appendChild(div);
  }
}
$('macroRead').addEventListener('click', async () => {
  const info = deviceInfo || await readDeviceInfo();
  const size = info && info.macroMemoryBytes >= 400 && info.macroMemoryBytes <= 8192
    ? info.macroMemoryBytes : 912;
  const data = await readBlock(0x15, size, 'macros', true);
  if (!data) { $('macroStatus').textContent = 'Macro read failed — see log.'; return; }
  const parsed = P.parseMacroImage(data);
  macroState.macros = parsed.macros.filter((m) => m.ok)
    .map((m) => ({ slot: m.slot, events: m.events, headerTail: m.headerTail }));
  macroState.names = loadJSON('ak820.macroNames', {});
  macroState.loaded = true;
  const bad = parsed.macros.filter((m) => !m.ok);
  $('macroStatus').textContent = 'Read ' + size + ' B: ' + macroState.macros.length +
    ' macro(s)' + (bad.length ? '; ' + bad.length + ' unreadable pointer(s) ignored (slots ' +
    bad.map((m) => m.slot).join(',') + ')' : '') + '. Bind via Keys tab → Assign → Macros.';
  plog('Macros read: ' + JSON.stringify(parsed.macros.map((m) => ({ slot: m.slot, ok: m.ok, events: m.events.length }))));
  renderMacros(); refreshButtons();
});
$('macroAdd').addEventListener('click', () => {
  try {
    const slot = Number($('macroSlot').value);
    const events = P.textToMacroEvents($('macroText').value, Number($('macroDelay').value));
    if (!events.length) throw new Error('enter some text first');
    macroState.macros = macroState.macros.filter((m) => m.slot !== slot);
    macroState.macros.push({ slot, events });
    macroState.macros.sort((a, b) => a.slot - b.slot);
    macroState.loaded = true;
    const name = $('macroName').value.trim();
    if (name) { macroState.names[slot] = name; saveJSON('ak820.macroNames', macroState.names); }
    $('macroStatus').textContent = 'Macro ' + slot + ' staged in list (' + events.length +
      ' events). Nothing written yet — click Write to apply through the gates.';
    renderMacros(); refreshButtons();
  } catch (e) { $('macroStatus').textContent = 'Could not add macro: ' + e.message; }
});
$('macroApply').addEventListener('click', async () => {
  let image;
  try { image = P.buildMacroImage(macroState.macros); }
  catch (e) { $('macroStatus').textContent = e.message; return; }
  // Write at least the editor cap so stale longer blocks are cleared.
  const size = Math.max(P.MACRO_EDITOR_MAX_IMAGE, image.length);
  const padded = new Uint8Array(size); padded.set(image);
  const done = await gatedTableWrite({
    cmd: 0x25, readCmd: 0x15, label: 'Macros', sizeOverride: size,
    buildAfter: () => Uint8Array.from(padded),
    compare: P.compareMacroReadback,
    summarise: () => 'Write ' + macroState.macros.length + ' macro(s), image ' + image.length +
      ' B (padded to ' + size + ' B to clear stale blocks). Slots: ' +
      (macroState.macros.map((m) => m.slot).join(', ') || 'none — clears all macros') +
      '. First macro write on this unit is unverified; read-back must verify.',
  });
  $('macroStatus').textContent = done ? 'Macros written and read-back VERIFIED. Bind a key in the Keys tab.'
    : 'Macro write did not complete — see log. Restore original is available if a write landed.';
  refreshButtons();
});
$('macroRestore').addEventListener('click', async () => {
  if (await restoreTable('Macros', 0x25, 0x15)) $('macroRead').click();
});

// ---------- v1.5: system settings ----------
function loadSystemControls(bytes) {
  const o = P.parseSystemOptions(bytes);
  if (!o.ok) return;
  $('sysReportRate').value = String(P.REPORT_RATES[o.reportRate] ? o.reportRate : 6);
  $('sysKeyDelay').value = Math.min(5, Math.max(1, o.keyDelay || 2));
  $('sysSystemMode').value = String(Math.min(3, o.systemMode));
  $('sysPushButton').value = String(Math.min(2, o.pushButtonMode));
  $('sysLockWin').checked = !!(o.gameModeLocks & 1);
  $('sysLockAltTab').checked = !!(o.gameModeLocks & 2);
  $('sysLockAltF4').checked = !!(o.gameModeLocks & 4);
  $('sysTftTime').value = String(o.tftDisplayTime ? 1 : 0);
  $('sysNkro').checked = !!o.nkroSwitch;
  $('sysWakeup').checked = !!o.singleKeyWakeup;
  $('systemStatus').textContent = 'Current: ' + P.describeSystemOptions(bytes) +
    ' [' + bytesHex(bytes) + ']';
}
$('systemRead').addEventListener('click', async () => {
  const data = await readBlock(0x11, 56, 'system-options', true);
  if (!data) { $('systemStatus').textContent = 'System read failed — see log.'; return; }
  systemLoaded = true; loadSystemControls(data); refreshButtons();
});
$('systemApply').addEventListener('click', async () => {
  const changes = {
    reportRate: Number($('sysReportRate').value),
    keyDelay: Number($('sysKeyDelay').value),
    systemMode: Number($('sysSystemMode').value),
    pushButtonMode: Number($('sysPushButton').value),
    gameModeLocks: ($('sysLockWin').checked ? 1 : 0) | ($('sysLockAltTab').checked ? 2 : 0) |
      ($('sysLockAltF4').checked ? 4 : 0),
    tftDisplayTime: Number($('sysTftTime').value),
    nkroSwitch: $('sysNkro').checked ? 1 : 0,
    singleKeyWakeup: $('sysWakeup').checked ? 1 : 0,
  };
  const done = await gatedTableWrite({
    cmd: 0x21, readCmd: 0x11, label: 'System settings',
    buildAfter: (before) => P.buildSystemOptionsBytes(before, changes),
    compare: P.compareTableReadback,
    summarise: (before, after) => 'Before: ' + P.describeSystemOptions(before) +
      '\nAfter:  ' + P.describeSystemOptions(after) +
      '\nSleep/HE/reserved bytes preserved. Polling-rate change re-enumerates USB (expect disconnect).',
  });
  if (done) $('systemRead').click();
  refreshButtons();
});
$('systemRestore').addEventListener('click', async () => {
  if (await restoreTable('System settings', 0x21, 0x11)) $('systemRead').click();
});

// ---------- v1.5: experimental light box / side light ----------
function lightBoxLabel() { return $('lightBoxBlock').value === 'light-box' ? 'Light box' : 'Side light'; }
$('lightBoxRead').addEventListener('click', async () => {
  const lines = [];
  for (const [name, spec] of Object.entries(P.LIGHT_BOX_BLOCKS)) {
    const data = await readBlock(spec.readCmd, 24, name, true);
    if (data) {
      lightBoxReads[name] = data;
      lines.push(name + ' (0x' + spec.readCmd.toString(16).toUpperCase() + '): ' +
        P.describeLightBox(data) + ' [' + bytesHex(data) + ']');
    } else lines.push(name + ': read FAILED (block may be unimplemented)');
  }
  $('lightBoxStatus').textContent = lines.join('\n');
  const cur = lightBoxReads[$('lightBoxBlock').value];
  if (cur) {
    const e = P.parseLightBox(cur);
    $('lightBoxMode').value = Math.min(15, e.mode);
    $('lightBoxColor').value = '#' + e.color.map((v) => v.toString(16).padStart(2, '0')).join('');
    $('lightBoxRainbow').checked = !!e.colorMode;
    $('lightBoxBrightness').value = Math.min(6, e.brightness);
    $('lightBoxBrightnessVal').textContent = e.brightness;
    $('lightBoxSpeed').value = Math.min(5, e.speed);
    $('lightBoxSpeedVal').textContent = e.speed;
  }
  refreshButtons();
});
$('lightBoxBlock').addEventListener('change', refreshButtons);
$('lightBoxAck').addEventListener('change', refreshButtons);
$('lightBoxBrightness').addEventListener('input', () => $('lightBoxBrightnessVal').textContent = $('lightBoxBrightness').value);
$('lightBoxSpeed').addEventListener('input', () => $('lightBoxSpeedVal').textContent = $('lightBoxSpeed').value);
$('lightBoxApply').addEventListener('click', async () => {
  const name = $('lightBoxBlock').value;
  const spec = P.LIGHT_BOX_BLOCKS[name];
  const c = $('lightBoxColor').value;
  const changes = {
    mode: Number($('lightBoxMode').value),
    color: [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)],
    colorMode: $('lightBoxRainbow').checked ? 1 : 0,
    brightness: Number($('lightBoxBrightness').value),
    speed: Number($('lightBoxSpeed').value),
  };
  if (!window.confirm('EXPERIMENTAL ' + name + ' write (cmd 0x' + spec.writeCmd.toString(16).toUpperCase() +
    '): the official light-box control disconnects this keyboard, and mode values are undocumented. ' +
    'This writes a fresh read with only your fields changed, echo + read-back checked. ' +
    'Expect a possible disconnect. Proceed?')) return;
  const done = await gatedTableWrite({
    cmd: spec.writeCmd, readCmd: spec.readCmd, label: lightBoxLabel(),
    buildAfter: (before) => P.buildLightBoxBytes(before, changes),
    compare: P.compareTableReadback,
    summarise: (before, after) => 'Before: ' + P.describeLightBox(before) +
      '\nAfter:  ' + P.describeLightBox(after) + '\nUnknown bytes preserved from fresh read.',
  });
  $('lightBoxStatus').textContent = done
    ? lightBoxLabel() + ' written and read-back VERIFIED. Watch the bar and report what mode ' + changes.mode + ' does.'
    : lightBoxLabel() + ' write did not verify — see log. If the keyboard disconnected, reconnect and re-read.';
  refreshButtons();
});
$('lightBoxRestore').addEventListener('click', async () => {
  const name = originals['Light box'] ? 'light-box' : 'side-light';
  const spec = P.LIGHT_BOX_BLOCKS[name];
  $('lightBoxBlock').value = name;
  if (await restoreTable(lightBoxLabel(), spec.writeCmd, spec.readCmd)) $('lightBoxRead').click();
});

// ---------- v1.5: Musical Rhythm + live mirror ----------
$('musicGain').addEventListener('input', () => $('musicGainVal').textContent = $('musicGain').value);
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
  musicState = { timer: null, stream: null, ctx: null, analyser: null, t: 0, busy: false };
  try {
    if (source === 'mic') {
      musicState.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      musicState.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = musicState.ctx.createMediaStreamSource(musicState.stream);
      musicState.analyser = musicState.ctx.createAnalyser();
      musicState.analyser.fftSize = 512;
      musicState.analyser.smoothingTimeConstant = 0.55;
      src.connect(musicState.analyser);
    }
  } catch (e) {
    $('musicStatus').textContent = 'Microphone unavailable: ' + e.message + ' — try Demo pattern.';
    musicState = null; refreshButtons(); return;
  }
  $('musicStatus').textContent = 'Musical Rhythm running (' + source + ', live frames, RAM only). Stop returns to saved effect in ~5s.';
  plog('Musical Rhythm started: ' + source);
  musicState.timer = setInterval(async () => {
    if (!musicState || musicState.busy || !cmdDevice) return;
    musicState.busy = true;
    try {
      const gain = Number($('musicGain').value) / 5;
      let levels;
      if (musicState.analyser) {
        const bins = new Uint8Array(musicState.analyser.frequencyBinCount);
        musicState.analyser.getByteFrequencyData(bins);
        levels = Array.from({ length: 16 }, (_, i) => {
          const lo = Math.floor(Math.pow(i / 16, 1.6) * bins.length * 0.7);
          const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / 16, 1.6) * bins.length * 0.7));
          let sum = 0; for (let j = lo; j < hi; j++) sum += bins[j];
          return Math.min(1, (sum / (hi - lo) / 255) * gain * 1.6);
        });
      } else {
        musicState.t += 0.22;
        levels = Array.from({ length: 16 }, (_, i) =>
          Math.max(0, Math.min(1, 0.55 + 0.45 * Math.sin(musicState.t * 2 + i * 0.7) *
            Math.sin(musicState.t * 0.7 + i * 0.23))));
      }
      await sendLiveColors(D.spectrumColors(L.KEYS, (k) => L.slotFor(k), levels, L.boardWidth));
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
  if (musicState.ctx) musicState.ctx.close().catch(() => {});
  musicState = null;
  $('musicStatus').textContent = 'Stopped. Saved effect returns in ~5 seconds.';
  plog('Musical Rhythm stopped.');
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
  if (!window.confirm('Switch onboard profile to slot ' + n + ' of ' + maxProfile +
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
    o.textContent = key.label + ' (predicted slot ' + key.predictedSlot + ')';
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
  for (const preset of D.PRESETS) {
    const o = document.createElement('option'); o.value = preset.id; o.textContent = preset.name;
    $('presetSel').appendChild(o);
  }
  renderDesigns();
  renderLightBar();
  renderLightBarListen();
  $('autoClock').checked = !!loadJSON('ak820.autoClock', false);
  $('autoReconnect').checked = loadJSON('ak820.autoReconnect', true);
  $('autoReconnect').addEventListener('change', () => saveJSON('ak820.autoReconnect', $('autoReconnect').checked));
  renderStaged();
  renderProfiles();
  refreshButtons();
  plog('AK820 Configurator v1.5.0 ready. Design per-key art any time; connect the keyboard to apply.');
})();
