'use strict';
const P = window.AK820Protocol;
const L = window.AK820Layout;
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
let perKeyState = { colors: {}, loaded: false };
let wizardBaseline = null;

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
    plog('Status: ' + $('deviceMeta').textContent);
  }
}

// ---------- backup / profiles ----------
function loadJSON(key, fallback) { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } }
function saveJSON(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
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
    const backups = loadJSON('ak820.backups', []);
    backups.unshift(profile);
    saveJSON('ak820.backups', backups.slice(0, 10));
    renderProfiles();
    plog('Auto-backup saved before write (' + reason + (isDongle() ? ', over dongle' : '') + ').');
    return profile;
  } catch (e) { plog('Auto-backup failed: ' + e.message); return null; }
}

// ---------- gated whole-table write ----------
async function gatedTableWrite({ cmd, readCmd, label, buildAfter, compare, summarise, skipBackup }) {
  if (!cmdDevice) return false;
  try { P.assertTransportWriteAllowed(cmd, transportKind()); }
  catch (e) { plog(e.message); return false; }
  if (!writeGateOpen) { plog('WRITE GATE CLOSED — reconnect and re-read first. No write sent.'); return false; }
  const wait = settleRemaining();
  if (wait > 0) { plog('Waiting ' + Math.ceil(wait / 1000) + 's settle time after connect…'); await sleep(wait); }
  const size = P.WRITE_BLOCKS[cmd].size;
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
  if (!skipBackup) await autoBackup(label);
  // Re-read after backup (backup reads may have taken time; state must be fresh).
  const before2 = await readBlock(readCmd, size, label + ' (pre-write re-read)', true);
  if (!before2 || !before2.every((v, i) => v === before[i])) {
    plog(label + ': keyboard state changed during backup; aborting write. Re-apply to retry.');
    return false;
  }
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
  const rb = await readBlock(readCmd, size, label + ' (read-back)', true);
  if (!rb) { setGate(false, label + ' read-back failed.'); return false; }
  const cmp = compare(after, rb);
  if (!cmp.ok) {
    plog(label + ': read-back MISMATCH ' + JSON.stringify(cmp.mismatches.slice(0, 8)));
    setGate(false, label + ' read-back mismatch (write may have been dropped).');
    return false;
  }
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
    compare: cmd === 0x22 || cmd === 0x26 ? P.compareKeymapReadback : P.compareTableReadback,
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
    cmdDevice.addEventListener('inputreport', inputHandler);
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
  cmdDevice.addEventListener('inputreport', inputHandler);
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
    if (cmdDevice && e.device === cmdDevice) {
      cmdDevice = null; $('connStatus').textContent = '● Disconnected (device removed)';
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
  for (const id of ['disconnectBtn','refreshInfo','loadKeymap','readEffect','applyLighting','loadPerKey',
    'syncClock','readAll','listen','saveProfile','wizardBaseline','livePreview'])
    $(id).disabled = !c && !(id === 'disconnectBtn' && dongleDevice);
  if (dongle) {
    // Dongle config is proven: lighting, remap, per-key and clock use
    // the same gated flow as wired (24B chunks). Live preview (cmd 32)
    // stays wired-only for now; screen upload needs FF67 (absent).
    $('livePreview').disabled = true;
    $('applyLighting').disabled = !writeGateOpen;
  }
  $('dongleReads').disabled = !dongle;
  $('applyKeymap').disabled = !(c && writeGateOpen && slotGateOpen() && keymapState.staged.size);
  $('restoreKeymap').disabled = !(c && originals[keymapLabel()]);
  $('defaultKeymap').disabled = !(c && writeGateOpen && slotGateOpen());
  $('restoreLighting').disabled = !(c && originals['Lighting']);
  $('applyPerKey').disabled = !(c && writeGateOpen && perKeyState.loaded);
  $('restorePerKey').disabled = !(c && originals['Per-key colours']);
  $('wizardDiff').disabled = !(c && wizardBaseline);
  $('wizardTest').disabled = !c;
  $('stageAssign').disabled = !keymapState.selected;
  $('stageDefault').disabled = !keymapState.selected;
  $('uploadScreen').disabled = !(!isDongle() && screenDevice && $('screenAck').checked);
  $('dongleProbe').disabled = !dongleDevice;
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
  for (const key of L.KEYS) {
    const b = document.createElement('button');
    b.className = 'key' + (key.protected ? ' protected' : '');
    b.style.flexGrow = key.width;
    b.dataset.keyId = key.id;
    b.innerHTML = '<span class="klabel">' + key.label + '</span><span class="ksub"></span>';
    b.title = key.label + ' · predicted slot ' + key.predictedSlot + (key.protected ? ' · protected' : '');
    b.addEventListener('click', () => mode === 'remap' ? selectKey(key, b) : paintKey(key, b));
    el.appendChild(b);
    if (key.col === L.ROWS[key.row].length - 1) {
      const br = document.createElement('div'); br.className = 'rowbreak'; el.appendChild(br);
    }
  }
}
function keyButton(boardId, keyId) { return document.querySelector('#' + boardId + ' [data-key-id="' + keyId + '"]'); }

// ---------- slot gate / wizard ----------
function slotGateOpen() { return Object.keys(L.verifiedAnchors()).length >= 4; }
function renderSlotGate() {
  const anchors = L.verifiedAnchors();
  const n = Object.keys(anchors).length;
  $('slotGate').innerHTML = slotGateOpen()
    ? '✅ Slot map verified (' + n + ' anchors). Remap writes unlocked.'
    : '🔒 Remap writes locked: slot map is a hypothesis. Verify ' + (4 - n) + ' more anchor key(s) with the wizard below (' + n + '/4 done). Lighting and per-key colours are unaffected.';
  $('wizardStatus').textContent = n
    ? 'Verified anchors: ' + Object.entries(anchors).map(([k, v]) => k + '→slot ' + v).join(', ')
    : 'No anchors verified yet.';
}
function recordAnchor(key, slot) {
  const anchors = L.verifiedAnchors(); anchors[key.label + ' (' + key.id + ')'] = slot;
  saveJSON('ak820.verifiedAnchors', anchors);
  const ov = L.overrides(); ov[key.id] = slot; saveJSON('ak820.slotOverrides', ov);
  plog('Anchor verified: ' + key.label + ' = slot ' + slot + ' (' + Object.keys(anchors).length + '/4)');
  refreshButtons();
}
$('wizardReset').addEventListener('click', () => {
  localStorage.removeItem('ak820.verifiedAnchors');
  localStorage.removeItem('ak820.slotOverrides');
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
  document.querySelectorAll('#keyboard .key').forEach((k) => k.classList.remove('selected'));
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
  document.querySelectorAll('#keyboard .key').forEach((b) =>
    b.classList.toggle('staged', keymapState.staged.has(b.dataset.keyId)));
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
  $('effect').value = String(Math.min(b[0], 21));
  $('color').value = '#' + [b[1], b[2], b[3]].map((v) => v.toString(16).padStart(2, '0')).join('');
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
async function applyEffectChanges(changes, label) {
  return gatedTableWrite({
    cmd: 0x23, readCmd: 0x13, label: 'Lighting',
    buildAfter: (before) => P.buildEffectBytes(before, changes),
    compare: (w, r) => P.compareEffectReadback(w, r),
    summarise: (before, after) => 'Before: ' + effectSummary(before) + '\nAfter:  ' + effectSummary(after) +
      '\n(Byte 4 FF and tail AA55 are write markers; they read back 00. Per-key/off modes read back as mode 0.)',
  });
}
$('applyLighting').addEventListener('click', async () => {
  const c = $('color').value;
  const done = await applyEffectChanges({
    mode: Number($('effect').value),
    color: [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)],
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

// ---------- per-key RGB ----------
function paintKey(key, btn) {
  const c = $('paintColor').value;
  const rgb = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  perKeyState.colors[L.slotFor(key)] = rgb;
  btn.style.background = c;
  btn.classList.add('painted');
}
function renderPerKey() {
  for (const key of L.KEYS) {
    const btn = keyButton('perKeyBoard', key.id);
    const rgb = perKeyState.colors[L.slotFor(key)];
    if (btn && rgb) btn.style.background = 'rgb(' + rgb.join(',') + ')';
  }
}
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
  const c = $('paintColor').value;
  const rgb = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  for (const key of L.KEYS) if (key.kind === 'key') perKeyState.colors[L.slotFor(key)] = rgb;
  perKeyState.loaded = true; renderPerKey(); refreshButtons();
});
$('clearAll').addEventListener('click', () => {
  perKeyState.colors = {}; perKeyState.loaded = true;
  document.querySelectorAll('#perKeyBoard .key').forEach((b) => b.style.background = '');
  refreshButtons();
});
$('rainbowFill').addEventListener('click', () => {
  L.KEYS.filter((k) => k.kind === 'key').forEach((key, i, arr) => {
    const hue = (i / arr.length) * 360;
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = 'hsl(' + hue + ',100%,55%)';
    const hexv = c.fillStyle;
    perKeyState.colors[L.slotFor(key)] = [parseInt(hexv.slice(1, 3), 16), parseInt(hexv.slice(3, 5), 16), parseInt(hexv.slice(5, 7), 16)];
  });
  perKeyState.loaded = true; renderPerKey(); refreshButtons();
});
$('applyPerKey').addEventListener('click', async () => {
  const table = P.buildColorTable(perKeyState.colors);
  const done = await gatedTableWrite({
    cmd: 0x24, readCmd: 0x14, label: 'Per-key colours',
    buildAfter: () => table,
    compare: P.compareTableReadback,
    summarise: (b, a, d) => 'Write per-key colour table (' + d.length + ' slots change), then switch effect to per-key mode (0x80).',
  });
  if (done) {
    const eff = await applyEffectChanges({ mode: 0x80 }, 'Per-key mode');
    $('perKeyStatus').textContent = eff
      ? 'Per-key colours applied, verified, and switched to per-key mode.'
      : 'Colours stored and verified, but effect mode switch was not verified — see log.';
  }
});
$('restorePerKey').addEventListener('click', async () => {
  if (await restoreTable('Per-key colours', 0x24, 0x14)) $('loadPerKey').click();
});

// ---------- screen / clock ----------
async function syncClock(auto) {
  if (!cmdDevice || !writeGateOpen) return;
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

async function decodeFrames(file, w, h, delayMs) {
  const frames = [];
  if (window.ImageDecoder && file.type === 'image/gif') {
    try {
      const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: 'image/gif' });
      await dec.tracks.ready;
      const count = Math.min(dec.tracks.selectedTrack.frameCount || 1, 140);
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        frames.push(image);
      }
      return frames;
    } catch (e) { plog('GIF frame decode fell back to single frame: ' + e.message); }
  }
  const bmp = await createImageBitmap(file);
  return [bmp];
}
function frameToRgb565(source, w, h) {
  const canvas = $('screenPreview');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const scale = Math.min(w / source.width, h / source.height);
  const dw = source.width * scale, dh = source.height * scale;
  ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const img = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 2);
  for (let i = 0; i < w * h; i++) {
    const r = img[i * 4] >> 3, g = img[i * 4 + 1] >> 2, b = img[i * 4 + 2] >> 3;
    const v = (r << 11) | (g << 5) | b;
    out[i * 2] = v & 0xff; out[i * 2 + 1] = (v >> 8) & 0xff;
  }
  return out;
}
$('uploadScreen').addEventListener('click', async () => {
  if (isDongle()) { $('screenStatus').textContent = 'Screen image/GIF upload is wired-only: it needs the FF67 channel, which the 2.4GHz dongle does not expose. Plug in USB-C. (Clock sync above works over the dongle.)'; plog('Screen upload refused on dongle (FF67 absent).'); return; }
  const file = $('screenFile').files[0];
  if (!file || !screenDevice) { $('screenStatus').textContent = 'Pick a file and connect the keyboard (FF67) first.'; return; }
  const [w, h] = $('screenGeom').value.split('x').map(Number);
  const delayMs = Number($('frameDelay').value) || 100;
  const maxFrames = 140; // hard cap: reported 255 untrusted; exceeding sibling limit overwrote menu graphics
  const sources = await decodeFrames(file, w, h, delayMs);
  const frames = sources.slice(0, maxFrames).map((s) => frameToRgb565(s, w, h));
  const packets = P.buildScreenPackets(frames, delayMs);
  const ok = window.confirm('EXPERIMENTAL screen upload: ' + frames.length + ' frame(s) at ' + w + '×' + h +
    ', ' + packets.length + ' packets over FF67.\n\nGeometry is unverified on this model. This may replace the factory screen animation; ' +
    'recovery may need the official driver or a reset combo. The command channel stays silent during upload. Proceed?');
  if (!ok) return;
  await autoBackup('screen upload');
  uploadCancelled = false;
  $('cancelUpload').disabled = false;
  $('uploadProgress').classList.remove('hidden');
  let ackWaiter = null;
  const ackHandler = (e) => {
    const b = new Uint8Array(e.data.buffer);
    if (ackWaiter && b[0] === 0x55 && b[1] === 0x41) { const r = ackWaiter; ackWaiter = null; r(true); }
  };
  screenDevice.addEventListener('inputreport', ackHandler);
  try {
    for (let i = 0; i < packets.length; i++) {
      if (uploadCancelled) { $('screenStatus').textContent = 'Upload cancelled at packet ' + i + '/' + packets.length + '. Screen may be incomplete until next upload.'; plog('Screen upload cancelled.'); return; }
      const ack = new Promise((resolve) => { ackWaiter = resolve; setTimeout(() => { if (ackWaiter === resolve) { ackWaiter = null; resolve(false); } }, 2000); });
      await screenDevice.sendReport(0, packets[i]);
      if (!await ack) throw new Error('no 55 41 ack for packet ' + i);
      $('uploadProgress').value = Math.round(((i + 1) / packets.length) * 100);
      $('screenStatus').textContent = 'Uploading packet ' + (i + 1) + '/' + packets.length + '…';
    }
    $('screenStatus').textContent = 'Upload complete (' + packets.length + ' packets acked). Ack proves delivery, not that geometry was right — check the screen.';
    plog('Screen upload complete: ' + frames.length + ' frames ' + w + 'x' + h);
  } catch (e) {
    $('screenStatus').textContent = 'Upload failed: ' + e.message + '. Screen may be incomplete; retry or use official driver.';
    plog('Screen upload failed: ' + e.message);
  } finally {
    screenDevice.removeEventListener('inputreport', ackHandler);
    $('cancelUpload').disabled = true;
  }
});

// ---------- profiles UI ----------
function renderProfiles() {
  const profiles = loadJSON('ak820.profiles', []);
  const backups = loadJSON('ak820.backups', []);
  $('profileList').innerHTML = profiles.length ? '' : '<p class="hint">No saved profiles yet.</p>';
  profiles.forEach((prof, idx) => {
    const div = document.createElement('div');
    div.className = 'profile';
    div.innerHTML = '<strong></strong> <span class="hint"></span>';
    div.querySelector('strong').textContent = prof.name;
    div.querySelector('span').textContent = new Date(prof.createdAt).toLocaleString() + ' · ' + Object.keys(prof.blocks).join(', ');
    const apply = document.createElement('button'); apply.textContent = 'Apply profile…';
    apply.disabled = !cmdDevice;
    apply.addEventListener('click', () => applyProfile(prof));
    const exp = document.createElement('button'); exp.textContent = 'Export';
    exp.addEventListener('click', () => downloadJSON(prof.name.replace(/[^\w-]+/g, '_') + '.json', prof));
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.addEventListener('click', () => {
      const list = loadJSON('ak820.profiles', []); list.splice(idx, 1);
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
    restore.disabled = !cmdDevice;
    restore.addEventListener('click', () => applyProfile(prof));
    div.appendChild(restore);
    $('backupList').appendChild(div);
  });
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
  const list = loadJSON('ak820.profiles', []); list.unshift(prof);
  saveJSON('ak820.profiles', list);
  plog('Profile saved: ' + name);
  renderProfiles();
});
$('exportProfile').addEventListener('click', () => {
  const list = loadJSON('ak820.profiles', []);
  if (list.length) downloadJSON(list[0].name.replace(/[^\w-]+/g, '_') + '.json', list[0]);
});
$('importProfile').addEventListener('change', async () => {
  const file = $('importProfile').files[0]; if (!file) return;
  try {
    const prof = JSON.parse(await file.text());
    P.parseProfile(prof); // validate
    const list = loadJSON('ak820.profiles', []); list.unshift(prof);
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
  ];
  for (const [key, cmd, readCmd, label, compare, needsSlotGate] of jobs) {
    if (!parsed.blocks[key]) continue;
    if (needsSlotGate && !slotGateOpen()) { plog('Skipping ' + label + ': slot map not verified yet.'); continue; }
    const target = parsed.blocks[key];
    const done = await gatedTableWrite({
      cmd, readCmd, label, skipBackup: true,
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
    dev.addEventListener('inputreport', inputHandler);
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
$('copyLog').addEventListener('click', async () => {
  const text = logLines.join('\n');
  try { if (window.ak820 && window.ak820.copyText) { await window.ak820.copyText(text); plog('(log copied)'); return; } } catch { /* fall through */ }
  try { window.focus(); await navigator.clipboard.writeText(text); plog('(log copied)'); return; } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  plog(document.execCommand('copy') ? '(log copied)' : 'Copy failed — select log manually.');
  ta.remove();
});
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
  const pk = document.createElement('option'); pk.value = 0x80; pk.textContent = '128 — Per-key table';
  effect.appendChild(pk);
  effect.value = '11';
  $('autoClock').checked = !!loadJSON('ak820.autoClock', false);
  $('autoReconnect').checked = loadJSON('ak820.autoReconnect', true);
  $('autoReconnect').addEventListener('change', () => saveJSON('ak820.autoReconnect', $('autoReconnect').checked));
  renderStaged();
  renderProfiles();
  refreshButtons();
  plog('AK820 Configurator v1.2.0 ready. Connect the keyboard to begin.');
})();
