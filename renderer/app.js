'use strict';
const $ = (id) => document.getElementById(id);
const out = $('deviceOut');

function hex(v) { return v.toString(16).toUpperCase().padStart(4, '0'); }
function parseHex(text) {
  const c = text.trim().toLowerCase().replace(/^0x/, '');
  return /^[0-9a-f]{1,4}$/.test(c) ? parseInt(c, 16) : null;
}
function describe(d) {
  return {
    productName: d.productName || '(unnamed)',
    vendorId: hex(d.vendorId),
    productId: hex(d.productId),
    opened: d.opened,
    collections: (d.collections || []).map((c) => ({
      usagePage: hex(c.usagePage),
      usage: hex(c.usage),
      inputReports: (c.inputReports || []).map((r) => r.reportId),
      outputReports: (c.outputReports || []).map((r) => r.reportId),
      featureReports: (c.featureReports || []).map((r) => r.reportId),
    })),
  };
}
function show(devices) {
  out.textContent = devices.length
    ? JSON.stringify(devices.map(describe), null, 2)
    : 'No devices returned. Check USB-C wired mode, close the official driver, and retry.';
}

$('scan').addEventListener('click', async () => {
  if (!navigator.hid) { out.textContent = 'WebHID unavailable in this runtime.'; return; }
  const vid = parseHex($('vid').value);
  const pidText = $('pid').value.trim();
  const pid = pidText ? parseHex(pidText) : null;
  if (vid === null || (pidText && pid === null)) { out.textContent = 'Enter VID/PID as 1-4 hex digits.'; return; }
  const filter = { vendorId: vid };
  if (pid !== null) filter.productId = pid;
  try {
    const devices = await navigator.hid.requestDevice({ filters: [filter] });
    show(devices);
  } catch (e) {
    out.textContent = 'Request cancelled or failed: ' + e.message;
  }
});

$('granted').addEventListener('click', async () => {
  if (!navigator.hid) { out.textContent = 'WebHID unavailable in this runtime.'; return; }
  show(await navigator.hid.getDevices());
});

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    ['remap', 'rgb', 'screen'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== btn.dataset.tab));
  });
});

// 81-key shell (labels approximate the 75% layout; exact matrix TBD after verification)
const rows = [
  ['Esc','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','Del','Knob'],
  ['`','1','2','3','4','5','6','7','8','9','0','-','=','Bksp','Home'],
  ['Tab','Q','W','E','R','T','Y','U','I','O','P','[',']','\\','PgUp'],
  ['Caps','A','S','D','F','G','H','J','K','L',';','\'','Enter','','PgDn'],
  ['Shift','Z','X','C','V','B','N','M',',','.','/','Shift','↑','End',''],
  ['Ctrl','Win','Alt','','','','Space','','','','Alt','Fn','←','↓','→'],
];
const kb = $('keyboard');
rows.flat().forEach((label) => {
  const b = document.createElement('button');
  b.className = 'key';
  b.textContent = label;
  b.disabled = !label;
  b.addEventListener('click', () => {
    document.querySelectorAll('.key').forEach((k) => k.classList.remove('selected'));
    b.classList.add('selected');
    $('selectedKey').textContent = 'Selected: ' + label + ' (remap writing disabled — unverified)';
  });
  kb.appendChild(b);
});

// Modes 0-19 built-in (Keymotion AA docs); names not verified per-mode on
// tthe author's board, so numbered. Directional modes documented: 10,11,12,16,18.
const effect = $('effect');
for (let i = 0; i <= 19; i++) {
  const o = document.createElement('option');
  o.value = i;
  o.textContent = 'Mode ' + i + (i === 0 ? ' (off)' : [10,11,12,16,18].includes(i) ? ' (directional)' : '');
  effect.appendChild(o);
}
effect.value = '11';


// --- FF68 probe: passive listen + gated read-only AA 10 query ---
const probeOut = $('probeOut');
let cmdDevice = null;
let listening = false;
const logLines = [];
function plog(line) {
  logLines.push(new Date().toISOString() + ' ' + line);
  probeOut.textContent = logLines.slice(-200).join('\n');
  $('copyLog').disabled = false;
}
function bytesHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
function onInputReport(e) {
  plog('INPUT reportId=' + e.reportId + ' bytes=' + e.data.byteLength + ' ' + bytesHex(e.data.buffer));
}
$('connectCmd').addEventListener('click', async () => {
  if (!navigator.hid) { plog('WebHID unavailable in this runtime.'); return; }
  try {
    const devices = await navigator.hid.requestDevice({
      filters: [{ vendorId: 0x0c45, productId: 0x80b1, usagePage: 0xff68, usage: 0x0061 }],
    });
    cmdDevice = devices.find((d) => (d.collections || []).some((c) => c.usagePage === 0xff68)) || devices[0];
    if (!cmdDevice) { plog('No FF68 device returned. Check USB wired mode and retry.'); return; }
    if (!cmdDevice.opened) await cmdDevice.open();
    plog('Connected: ' + cmdDevice.productName + ' ' + hex(cmdDevice.vendorId) + ':' + hex(cmdDevice.productId) +
      ' collections=' + JSON.stringify(describe(cmdDevice).collections));
    $('listen').disabled = false;
    $('devInfo').disabled = false;
    $('readAll').disabled = false;
    $('readEffect').disabled = false;
    $('applyLighting').disabled = false;
    $('lightingStatus').textContent = 'Connected. Read current effect, adjust, then Apply.';
  } catch (e) { plog('Connect failed/cancelled: ' + e.message); }
});
$('listen').addEventListener('click', () => {
  if (!cmdDevice) return;
  listening = !listening;
  if (listening) {
    cmdDevice.addEventListener('inputreport', onInputReport);
    $('listen').textContent = 'Stop passive listen';
    plog('Passive listen ON. Nothing is being sent. Press keys, turn the knob, toggle Fn combos, wait ~10s, then stop and copy the log.');
  } else {
    cmdDevice.removeEventListener('inputreport', onInputReport);
    $('listen').textContent = 'Start passive listen';
    plog('Passive listen OFF.');
  }
});
$('devInfo').addEventListener('click', async () => {
  if (!cmdDevice) return;
  const ok = window.confirm(
    'Send ONE read-only device-info query (AA 10, 64-byte output report on FF68)?\n\n' +
    'This asks the keyboard to describe itself (IDs, firmware, battery). ' +
    'It changes no settings and writes nothing to flash. ' +
    'Keep the official web driver closed; it remains your recovery path.');
  if (!ok) { plog('Device-info query cancelled by user.'); return; }
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = 0x10; req[2] = 48; req[6] = 1;
  const wasListening = listening;
  if (!wasListening) cmdDevice.addEventListener('inputreport', onInputReport);
  try {
    plog('SENDING ' + bytesHex(req.buffer));
    await cmdDevice.sendReport(0, req);
    plog('Sent. Waiting ~2s for a 55 10 reply in the INPUT lines above/below…');
    await new Promise((r) => setTimeout(r, 2000));
    plog('Done waiting. Copy the log and send it back.');
  } catch (e) {
    plog('Send failed: ' + e.message);
  } finally {
    if (!wasListening) cmdDevice.removeEventListener('inputreport', onInputReport);
  }
});
$('copyLog').addEventListener('click', async () => {
  const text = logLines.join('\n');
  // 1) Electron clipboard via preload IPC (no focus requirement).
  try { if (window.ak820 && window.ak820.copyText) { await window.ak820.copyText(text); plog('(log copied to clipboard)'); return; } } catch (e) { /* fall through */ }
  // 2) Focus first, then async clipboard API.
  try { window.focus(); await navigator.clipboard.writeText(text); plog('(log copied to clipboard)'); return; } catch (e) { /* fall through */ }
  // 3) Legacy textarea + execCommand fallback.
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    plog(ok ? '(log copied to clipboard)' : 'Copy failed — select the log text manually (click in log, Ctrl+A, Ctrl+C).');
  } catch (e) { plog('Copy failed: ' + e.message + ' — select the log text manually.'); }
});


// --- Read-only config dump (AA/55 documented reads only) ---
// Mirrors src/protocol.js READ_BLOCKS (renderer has no bundler). Write
// commands (22/23/24/25/26/32/34/50/0F) are refused by construction:
// buildRead() throws for anything not in READ_ALLOWLIST.
const READ_ALLOWLIST = new Set([0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x1c, 0x33]);
function buildRead(cmd, addr, len, last) {
  if (!READ_ALLOWLIST.has(cmd)) throw new Error('Refused non-read AA command ' + cmd.toString(16));
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = cmd; req[2] = len;
  req[3] = addr & 0xff; req[4] = (addr >> 8) & 0xff;
  req[6] = last ? 1 : 0;
  return req;
}
let pendingWaiter = null;
function dumpInputHandler(e) {
  const b = new Uint8Array(e.data.buffer);
  if (pendingWaiter && b[0] === 0x55 && b[1] === pendingWaiter.cmd &&
      b[2] === pendingWaiter.len && (b[3] | (b[4] << 8)) === pendingWaiter.addr) {
    const w = pendingWaiter; pendingWaiter = null;
    w.resolve(Uint8Array.from(b.slice(8, 8 + w.len)));
  } else if (b[0] === 0x55 && b[1] === 0xfc) {
    plog('NOTE: 55 FC reset notice from keyboard — state may have changed.');
  }
}
async function readChunk(cmd, addr, len, last) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const reply = new Promise((resolve) => {
      pendingWaiter = { cmd, addr, len, resolve };
      setTimeout(() => { if (pendingWaiter && pendingWaiter.resolve === resolve) { pendingWaiter = null; resolve(null); } }, 700);
    });
    await cmdDevice.sendReport(0, buildRead(cmd, addr, len, last));
    const data = await reply;
    if (data) return data;
    plog('  retry ' + attempt + '/3 cmd=' + cmd.toString(16).toUpperCase() + ' addr=' + addr);
  }
  return null;
}
async function readBlock(cmd, size, name) {
  const out = new Uint8Array(size);
  for (let addr = 0; addr < size; addr += 56) {
    const len = Math.min(56, size - addr);
    const data = await readChunk(cmd, addr, len, addr + len >= size);
    if (!data) { plog(name + ': FAILED at addr ' + addr + ' (no matching 55 reply after 3 tries)'); return null; }
    out.set(data, addr);
  }
  plog(name + ' (' + size + ' bytes): ' + bytesHex(out.buffer));
  return out;
}
function summarise(name, b) {
  if (!b) return;
  if (name === 'device-info' && b.length >= 29) {
    plog('  -> macroMem=' + (b[2] | (b[3] << 8)) + ' VID/PID=' + hex(b[4] | (b[5] << 8)) + ':' + hex(b[6] | (b[7] << 8)) +
      ' fwBcd=0x' + hex(b[8] | (b[9] << 8)) + ' model=0x' + hex(b[14] | (b[15] << 8)) +
      ' link=' + b[16] + ' battery=' + b[17] + '% chargeState=' + b[18] +
      ' maxFrames=' + (b[22] | (b[23] << 8)) + ' orientation=' + b[28]);
  } else if (name === 'lighting-effect' && b.length >= 16) {
    plog('  -> mode=' + b[0] + ' color=' + bytesHex(b.slice(1, 4).buffer) + ' rainbow=' + b[8] +
      ' brightness=' + b[9] + ' speed=' + b[10] + ' direction=' + b[11] +
      ' tail=' + bytesHex(b.slice(14, 16).buffer));
  } else if (name.endsWith('keymap')) {
    let nz = 0; const pages = {};
    for (let i = 0; i + 4 <= b.length; i += 4) {
      if (b[i] || b[i + 1] || b[i + 2] || b[i + 3]) { nz++; pages[b[i]] = (pages[b[i]] || 0) + 1; }
    }
    plog('  -> non-zero slots=' + nz + '/128 pages=' + JSON.stringify(pages) + ' (slot->key map not yet verified)');
  } else if (name === 'per-key-colors' || name === 'live-colors') {
    let valid = 0, lit = 0;
    for (let i = 0; i + 4 <= b.length; i += 4) { if (b[i] === i / 4) valid++; if (b[i + 1] || b[i + 2] || b[i + 3]) lit++; }
    plog('  -> validTags=' + valid + '/128 litEntries=' + lit);
  } else if (name === 'macros') {
    const ptrs = [];
    for (let i = 0; i < 100 && i * 4 + 4 <= b.length; i++) {
      const addr = (b[i * 4] | (b[i * 4 + 1] << 8) | (b[i * 4 + 2] << 16) | (b[i * 4 + 3] << 24)) >>> 0;
      if (addr) ptrs.push(i + '@' + addr);
    }
    plog('  -> non-empty macro slots=' + ptrs.length + (ptrs.length ? ' ' + ptrs.join(',') : ''));
  }
}
$('readAll').addEventListener('click', async () => {
  if (!cmdDevice) return;
  const ok = window.confirm(
    'Read ALL documented config blocks from the keyboard?\n\n' +
    'READ-ONLY: device info, system options, lighting effect, base/Fn/factory-Fn ' +
    'keymaps, per-key colors, live colors, macros. Nothing is written, no ' +
    'settings change, nothing goes to flash. (Note: AA reads can stop a ' +
    'currently-playing macro.) Keep the official driver closed.');
  if (!ok) { plog('Read-all cancelled by user.'); return; }
  $('readAll').disabled = true;
  cmdDevice.addEventListener('inputreport', dumpInputHandler);
  try {
    plog('=== READ-ONLY CONFIG DUMP START ===');
    const blocks = [
      [0x10, 48, 'device-info'], [0x11, 56, 'system-options'],
      [0x13, 16, 'lighting-effect'], [0x12, 512, 'base-keymap'],
      [0x16, 512, 'fn-keymap'], [0x1c, 512, 'factory-fn-keymap'],
      [0x14, 512, 'per-key-colors'], [0x33, 512, 'live-colors'],
    ];
    let macroMem = 0;
    for (const [cmd, size, name] of blocks) {
      const data = await readBlock(cmd, size, name);
      summarise(name, data);
      if (name === 'device-info' && data) macroMem = data[2] | (data[3] << 8);
    }
    // Macros: full macro memory only if device-info reported a sane size.
    const macroSize = (macroMem >= 400 && macroMem <= 8192) ? macroMem : 400;
    plog('macros: reading ' + macroSize + ' bytes (macroMem reported=' + macroMem + ')');
    summarise('macros', await readBlock(0x15, macroSize, 'macros'));
    plog('=== DUMP DONE — Copy log and send the whole log back ===');
  } catch (e) {
    plog('Dump failed: ' + e.message);
  } finally {
    cmdDevice.removeEventListener('inputreport', dumpInputHandler);
    $('readAll').disabled = false;
    $('readEffect').disabled = false;
    $('applyLighting').disabled = false;
    $('lightingStatus').textContent = 'Connected. Read current effect, adjust, then Apply.';
  }
});

// --- v0.4 lighting write (cmd 0x23 ONLY, gated) ---
// Mirrors src/protocol.js buildEffectBytes/buildEffectWriteRequest/
// verifyEffectEcho/compareEffectReadback (renderer has no bundler).
let writeGateOpen = true;
let originalEffect = null; // pre-change bytes for Restore
function effectSummary(b) {
  const hx = (v) => v.toString(16).toUpperCase().padStart(2, '0');
  return 'mode=' + b[0] + ' color=#' + [b[1],b[2],b[3]].map(hx).join('') +
    ' rainbow=' + (b[8] ? 'on' : 'off') + ' brightness=' + b[9] +
    ' speed=' + b[10] + ' direction=' + b[11];
}
function buildEffectBytes(current, changes) {
  const b = Uint8Array.from(current.slice(0, 16));
  if ('mode' in changes) b[0] = changes.mode;
  if (changes.color) { b[1] = changes.color[0]; b[2] = changes.color[1]; b[3] = changes.color[2]; }
  b[4] = 0xff; // driverSetting: always FF in encoders, reads back 00
  if ('rainbow' in changes) b[8] = changes.rainbow ? 1 : 0;
  if ('brightness' in changes) b[9] = changes.brightness;
  if ('speed' in changes) b[10] = changes.speed;
  if ('direction' in changes) b[11] = changes.direction;
  if (!(b[9] >= 0 && b[9] <= 6)) throw new Error('brightness must be 0..6');
  if (!(b[10] >= 0 && b[10] <= 5)) throw new Error('speed must be 0..5');
  if (!(b[11] >= 0 && b[11] <= 3)) throw new Error('direction must be 0..3');
  b[14] = 0xaa; b[15] = 0x55;
  return b;
}
async function readEffectFresh() {
  cmdDevice.addEventListener('inputreport', dumpInputHandler);
  try { return await readBlock(0x13, 16, 'lighting-effect (fresh)'); }
  finally { cmdDevice.removeEventListener('inputreport', dumpInputHandler); }
}
function loadControls(b) {
  $('effect').value = String(Math.min(b[0], 19));
  $('color').value = '#' + [b[1],b[2],b[3]].map((v) => v.toString(16).padStart(2,'0')).join('');
  $('rainbow').checked = !!b[8];
  $('brightness').value = b[9]; $('brightnessVal').textContent = b[9];
  $('speed').value = b[10]; $('speedVal').textContent = b[10];
  $('direction').value = String(b[11]);
}
$('brightness').addEventListener('input', () => $('brightnessVal').textContent = $('brightness').value);
$('speed').addEventListener('input', () => $('speedVal').textContent = $('speed').value);
$('readEffect').addEventListener('click', async () => {
  if (!cmdDevice) return;
  const cur = await readEffectFresh();
  if (!cur) { $('lightingStatus').textContent = 'Effect read failed — see log.'; return; }
  loadControls(cur);
  $('lightingStatus').textContent = 'Current: ' + effectSummary(cur) + '  [' + bytesHex(cur.buffer) + ']';
  plog('Lighting controls loaded from keyboard: ' + effectSummary(cur));
});
async function gatedEffectWrite(changes, label) {
  if (!cmdDevice) return false;
  if (!writeGateOpen) { plog('WRITE GATE CLOSED after earlier mismatch — reconnect / use official driver. No write sent.'); return false; }
  const before = await readEffectFresh();
  if (!before) { plog(label + ': fresh read failed; no write sent.'); return false; }
  let after;
  try { after = buildEffectBytes(before, changes); }
  catch (e) { plog(label + ': ' + e.message); return false; }
  const ok = window.confirm(
    label + ' — write lighting effect (AA cmd 23, 16 bytes) to the keyboard?\n\n' +
    'Before: ' + effectSummary(before) + '\n  ' + bytesHex(before.buffer) + '\n' +
    'After:  ' + effectSummary(after) + '\n  ' + bytesHex(after.buffer) + '\n\n' +
    'Byte 4 (FF) and tail (AA 55) are write-side markers; they read back as 00. ' +
    'The echo and a read-back will be verified. Official driver stays your recovery path.');
  if (!ok) { plog(label + ' cancelled by user; nothing written.'); return false; }
  if (!originalEffect) originalEffect = Uint8Array.from(before);
  // Single write, echo must repeat data byte-for-byte.
  const echoPromise = new Promise((resolve) => {
    const handler = (e) => {
      const b = new Uint8Array(e.data.buffer);
      if (b[0] === 0x55 && b[1] === 0x23) { cmdDevice.removeEventListener('inputreport', handler); resolve(Uint8Array.from(b)); }
    };
    cmdDevice.addEventListener('inputreport', handler);
    setTimeout(() => { cmdDevice.removeEventListener('inputreport', handler); resolve(null); }, 1500);
  });
  const req = new Uint8Array(64);
  req[0] = 0xaa; req[1] = 0x23; req[2] = 16; req[6] = 1; req.set(after, 8);
  plog(label + ' SENDING ' + bytesHex(req.buffer));
  await cmdDevice.sendReport(0, req);
  const echo = await echoPromise;
  const echoOk = echo && echo[2] === 16 && after.every((v, i) => echo[8 + i] === v);
  plog(label + ' echo ' + (echo ? bytesHex(echo.buffer) : '(none — timeout)') + ' -> ' + (echoOk ? 'MATCH' : 'MISMATCH'));
  if (!echoOk) { writeGateOpen = false; $('applyLighting').disabled = true; $('restoreLighting').disabled = true;
    plog('WRITE GATE CLOSED: echo mismatch/timeout. Do not retry blindly; check keyboard, official driver is recovery.'); return false; }
  await new Promise((r) => setTimeout(r, 300));
  const rb = await readEffectFresh();
  if (!rb) { writeGateOpen = false; plog('WRITE GATE CLOSED: read-back failed.'); return false; }
  const quirk = [0, 20, 21, 0x80].includes(after[0]);
  const mism = [];
  if (quirk ? rb[0] !== 0 : rb[0] !== after[0]) mism.push('mode written=' + after[0] + ' read=' + rb[0]);
  for (const [i, n] of [[8,'rainbow'],[9,'brightness'],[10,'speed'],[11,'direction']])
    if (rb[i] !== after[i]) mism.push(n + ' written=' + after[i] + ' read=' + rb[i]);
  plog(label + ' read-back ' + effectSummary(rb) + ' [' + bytesHex(rb.buffer) + '] -> ' +
    (mism.length ? 'MISMATCH: ' + mism.join('; ') : 'VERIFIED'));
  if (mism.length) { writeGateOpen = false; $('applyLighting').disabled = true; $('restoreLighting').disabled = true;
    plog('WRITE GATE CLOSED: read-back mismatch (write may have been dropped, e.g. power-on animation). Wait, reconnect, or use official driver.');
    $('lightingStatus').textContent = 'Write NOT verified — gate closed. See log.';
    return false; }
  loadControls(rb);
  $('restoreLighting').disabled = false;
  $('lightingStatus').textContent = 'Verified: ' + effectSummary(rb) + '. Restore original is available.';
  return true;
}
$('applyLighting').addEventListener('click', async () => {
  const hexColor = $('color').value;
  await gatedEffectWrite({
    mode: Number($('effect').value),
    color: [parseInt(hexColor.slice(1,3),16), parseInt(hexColor.slice(3,5),16), parseInt(hexColor.slice(5,7),16)],
    rainbow: $('rainbow').checked,
    brightness: Number($('brightness').value),
    speed: Number($('speed').value),
    direction: Number($('direction').value),
  }, 'Apply lighting');
});
$('restoreLighting').addEventListener('click', async () => {
  if (!originalEffect) return;
  const o = originalEffect;
  const done = await gatedEffectWrite({
    mode: o[0], color: [o[1], o[2], o[3]], rainbow: !!o[8],
    brightness: o[9], speed: o[10], direction: o[11],
  }, 'Restore original');
  if (done) { originalEffect = null; $('restoreLighting').disabled = true; plog('Original effect restored and verified.'); }
});
