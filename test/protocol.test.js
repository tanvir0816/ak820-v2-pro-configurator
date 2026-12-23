'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/protocol');

test('parseHexId accepts hex with/without 0x', () => {
  assert.strictEqual(p.parseHexId('0C45'), 0x0c45);
  assert.strictEqual(p.parseHexId('0x8009'), 0x8009);
  assert.strictEqual(p.parseHexId('zz'), null);
  assert.strictEqual(p.parseHexId('12345'), null);
});

test('formatHexId pads to 4 digits', () => {
  assert.strictEqual(p.formatHexId(0xc45), '0C45');
});

test('describeDevice summarises collections', () => {
  const d = p.describeDevice({
    productName: 'Test', vendorId: 0x0c45, productId: 0x8009, opened: false,
    collections: [{ usagePage: 0xff13, usage: 1, inputReports: [], outputReports: [{ reportId: 0 }], featureReports: [{ reportId: 0 }] }],
  });
  assert.strictEqual(d.vendorHex, '0C45');
  assert.strictEqual(d.collections[0].usagePageHex, 'FF13');
});

test('all writes are disabled while unverified', async () => {
  await assert.rejects(() => p.writes.remapKey(), /gated whole-table/);
  await assert.rejects(() => p.writes.setLighting(), /gated cmd-0x23/);
  await assert.rejects(() => p.writes.setScreenClock(), /gated cmd-0x34/);
  await assert.rejects(() => p.writes.uploadScreenGif(), /experimental-gated/);
});

test('verified writes still need user confirmation', () => {
  assert.throws(() => p.assertWriteAllowed('x', { verified: true }), /confirmation/);
  assert.doesNotThrow(() => p.assertWriteAllowed('x', { verified: true, userConfirmed: true }));
});

test('only the enumerated 80B1 identity is verified for V2 Pro', () => {
  const verified = p.KNOWN_CANDIDATES.filter((c) => c.verifiedForV2Pro);
  assert.strictEqual(verified.length, 1);
  assert.strictEqual(verified[0].vendorId, 0x0c45);
  assert.strictEqual(verified[0].productId, 0x80b1);
  assert.strictEqual(verified[0].commandUsagePage, 0xff68);
  assert.strictEqual(verified[0].screenUsagePage, 0xff67);
});

test('device-info request is the documented AA 10 read, 64 bytes', () => {
  const req = p.buildDeviceInfoRequest();
  assert.strictEqual(req.length, 64);
  assert.deepStrictEqual(Array.from(req.slice(0, 8)), [0xaa, 0x10, 48, 0, 0, 0, 1, 0]);
  assert.ok(req.slice(8).every((b) => b === 0));
});

test('device-info reply parser recognises 55 10 and VID/PID echo', () => {
  const reply = new Uint8Array(64);
  reply.set([0x55, 0x10, 0x30, 0, 0, 0, 1, 0], 0);
  reply.set([0x45, 0x0c, 0xb1, 0x80], 13);
  const parsed = p.parseDeviceInfoReply(reply);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.vidPidEchoFound, true);
  assert.strictEqual(p.parseDeviceInfoReply(new Uint8Array([1, 2, 3])).ok, false);
});

test('device-info parser decodes hardware 2026-12-19 reply fields', () => {
  const hex = '55 10 30 00 00 00 01 00 00 00 00 12 45 0C B1 80 38 01 00 00 01 00 29 00 00 22 01 00 00 00 FF 00 00 02 00 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00';
  const reply = Uint8Array.from(hex.split(' ').map((h) => parseInt(h, 16)));
  const r = p.parseDeviceInfoReply(reply);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.vidPidEchoFound, true);
  assert.strictEqual(r.fields.vid, 0x0c45);
  assert.strictEqual(r.fields.pid, 0x80b1);
  assert.strictEqual(r.fields.macroMemoryBytes, 0x1200);
  assert.strictEqual(r.fields.firmwareBcd, 0x0138);
  assert.strictEqual(r.fields.modelCode, 0x0029);
  assert.strictEqual(r.fields.batteryPercent, 0x22);
});

test('read allowlist refuses every write command', () => {
  for (const cmd of [0x0f, 0x22, 0x23, 0x24, 0x25, 0x26, 0x32, 0x34, 0x50]) {
    assert.throws(() => p.buildReadRequest(cmd, 0, 16, true), /not a documented read/);
  }
  for (const b of p.READ_BLOCKS) assert.doesNotThrow(() => p.buildReadRequest(b.cmd, 0, 16, true));
});

test('512-byte block plans 10 chunks, LAST only on final 8-byte chunk', () => {
  const chunks = p.planBlockRead(0x12, 512);
  assert.strictEqual(chunks.length, 10);
  assert.deepStrictEqual(chunks.map((c) => c.len), [56,56,56,56,56,56,56,56,56,8]);
  assert.ok(chunks.slice(0, 9).every((c) => !c.last && c.request[6] === 0));
  assert.strictEqual(chunks[9].addr, 504);
  assert.strictEqual(chunks[9].request[6], 1);
  assert.deepStrictEqual(Array.from(chunks[1].request.slice(0, 8)), [0xaa, 0x12, 56, 56, 0, 0, 0, 0]);
});

test('read reply parser matches cmd/addr/len and extracts data', () => {
  const reply = new Uint8Array(64);
  reply.set([0x55, 0x13, 16, 0, 0, 0, 1, 0], 0);
  reply.set([11, 255, 0, 0, 255, 0, 0, 0, 1, 5, 3, 0, 0, 0, 0xaa, 0x55], 8);
  const data = p.parseReadReply(reply, 0x13, 0, 16);
  assert.strictEqual(data.length, 16);
  assert.strictEqual(p.parseReadReply(reply, 0x13, 56, 16), null);
  assert.strictEqual(p.parseReadReply(reply, 0x12, 0, 16), null);
  const eff = p.parseEffect(data);
  assert.deepStrictEqual([eff.mode, eff.brightness, eff.speed, eff.tailOk], [11, 5, 3, true]);
});

test('keymap/color/macro parsers summarise documented layouts', () => {
  const km = new Uint8Array(512);
  km.set([0x02, 0x02, 0x04, 0x00], 4 * 5);       // slot 5 Shift+A
  km.set([0x03, 0xe9, 0x00, 0x00], 4 * 9);       // slot 9 volume up
  const k = p.parseKeymap(km);
  assert.strictEqual(k.nonZeroSlots, 2);
  assert.strictEqual(k.slots[0].pageName, 'key');
  assert.strictEqual(k.slots[1].pageName, 'consumer');

  const ct = new Uint8Array(512);
  for (let i = 0; i < 128; i++) ct[i * 4] = i;
  ct.set([7, 255, 0, 0], 4 * 7);
  const c = p.parseColorTable(ct);
  assert.strictEqual(c.validTags, 128);
  assert.strictEqual(c.litEntries, 1);

  const mt = new Uint8Array(400);
  mt.set([0x90, 0x01, 0x00, 0x00], 0);           // slot 0 -> addr 400
  const m = p.parseMacroTable(mt);
  assert.deepStrictEqual(m.pointers, [{ slot: 0, addr: 400 }]);
});

test('v0.4 effect write: only cmd 0x23 buildable, others refused', () => {
  const cur = Uint8Array.from([0x0b,255,255,255,0,0,0,0,1,6,3,0,0,0,0,0]); // hardware dump
  const next = p.buildEffectBytes(cur, { brightness: 5 });
  assert.deepStrictEqual(Array.from(next), [0x0b,255,255,255,0xff,0,0,0,1,5,3,0,0,0,0xaa,0x55]);
  const req = p.buildEffectWriteRequest(next);
  assert.deepStrictEqual(Array.from(req.slice(0,8)), [0xaa,0x23,16,0,0,0,1,0]);
  assert.deepStrictEqual(Array.from(req.slice(8,24)), Array.from(next));
  for (const cmd of [0x0f,0x22,0x24,0x25,0x26,0x32,0x34,0x50])
    assert.throws(() => p.buildEffectWriteRequest(next, cmd), /only lighting-effect/);
});

test('v0.4 effect ranges: brightness 6 observed allowed, 7 refused', () => {
  const cur = Uint8Array.from([11,255,255,255,0,0,0,0,1,6,3,0,0,0,0,0]);
  assert.doesNotThrow(() => p.buildEffectBytes(cur, { brightness: 6 }));
  assert.throws(() => p.buildEffectBytes(cur, { brightness: 7 }), /brightness/);
  assert.throws(() => p.buildEffectBytes(cur, { speed: 6 }), /speed/);
  assert.throws(() => p.buildEffectBytes(cur, { direction: 4 }), /direction/);
  assert.throws(() => p.buildEffectBytes(cur, { mode: 22 }), /mode/);
});

test('v0.4 echo + read-back comparison with documented quirks', () => {
  const written = p.buildEffectBytes(Uint8Array.from([11,255,0,0,0,0,0,0,0,5,3,0,0,0,0,0]), {});
  const echo = new Uint8Array(64); echo.set([0x55,0x23,16,0,0,0,1,0],0); echo.set(written,8);
  assert.strictEqual(p.verifyEffectEcho(echo, written), true);
  echo[10] ^= 1; assert.strictEqual(p.verifyEffectEcho(echo, written), false);
  // read-back: byte4/tail 00, custom color FFFFFF -> still ok
  const rb = Uint8Array.from(written); rb[4]=0; rb[14]=0; rb[15]=0; rb[1]=rb[2]=rb[3]=255;
  assert.strictEqual(p.compareEffectReadback(written, rb).ok, true);
  rb[9]=4; const bad=p.compareEffectReadback(written, rb);
  assert.strictEqual(bad.ok,false); assert.match(bad.mismatches[0],/brightness/);
  // per-key mode 0x80 reads back 0
  const pk=p.buildEffectBytes(Uint8Array.from([0x80,255,255,255,0,0,0,0,1,5,3,0,0,0,0,0]),{});
  const pkRb=Uint8Array.from(pk); pkRb[0]=0;
  assert.strictEqual(p.compareEffectReadback(pk,pkRb).ok,true);
});

test('v1.0 write allowlist: only documented cmds buildable', () => {
  for (const cmd of [0x22, 0x26, 0x24, 0x32, 0x34]) assert.ok(p.WRITE_CMD_ALLOWLIST.has(cmd));
  for (const cmd of [0x0f, 0x35, 0x51, 0x10])
    assert.throws(() => p.buildWriteRequest(cmd, 0, new Uint8Array(16), true), /allowlist/);
  assert.throws(() => p.buildWriteRequest(0x50, 0, new Uint8Array(16), true), /FF67/);
});

test('v1.0 whole-table write plan + bounds', () => {
  const chunks = p.planBlockWrite(0x22, new Uint8Array(512));
  assert.strictEqual(chunks.length, 10);
  assert.deepStrictEqual(chunks.map((c) => c.len), [56,56,56,56,56,56,56,56,56,8]);
  assert.throws(() => p.planBlockWrite(0x22, new Uint8Array(100)), /written whole/);
  assert.throws(() => p.buildWriteRequest(0x22, 508, new Uint8Array(8), true), /past end/);
  assert.throws(() => p.buildWriteRequest(0x22, 0, new Uint8Array(10), false), /multiple of 4/);
  const echo = new Uint8Array(64); echo.set(chunks[0].request, 0); echo[0] = 0x55;
  assert.strictEqual(p.verifyWriteEcho(echo, 0x22, 0, chunks[0].data), true);
});

test('v1.0 keymap safety: protected slots + firmware entries refused', () => {
  const before = new Uint8Array(512);
  before.set([0x02,0,0xaf,0], 85*4);
  const ok = Uint8Array.from(before); ok.set([0x02,0,0x68,0], 50*4);
  assert.strictEqual(p.assertKeymapWriteSafe(before, ok), true);
  const badFn = Uint8Array.from(before); badFn.set([0x02,0,0x04,0], 85*4);
  assert.throws(() => p.assertKeymapWriteSafe(before, badFn), /protected slot 85/);
  const badFw = Uint8Array.from(before); badFw.set([0x0d,0,0,1], 50*4);
  assert.throws(() => p.assertKeymapWriteSafe(before, badFw), /introduce/);
  // erased protected slot may be restored to zero
  const erased = new Uint8Array(512).fill(0xff);
  assert.strictEqual(p.assertKeymapWriteSafe(erased, new Uint8Array(512)), true);
});

test('v1.0 keymap read-back: zero entries accept factory substitution', () => {
  const written = new Uint8Array(512); written.set([0x02,0,0x68,0], 50*4);
  const rb = Uint8Array.from(written); rb.set([0x02,0,0x39,0], 51*4); // factory Caps
  assert.strictEqual(p.compareKeymapReadback(written, rb).ok, true);
  rb.set([0x02,0,0x04,0], 50*4);
  assert.strictEqual(p.compareKeymapReadback(written, rb).ok, false);
});

test('v1.0 assignments + modifiers + describe', () => {
  const a = p.ASSIGNMENTS.find((x) => x.name === 'A');
  assert.deepStrictEqual(p.withModifiers(a.entry, ['ctrl','shift']), [0x02,0x03,0x04,0]);
  assert.strictEqual(p.describeEntry([0x03,0xe9,0,0]), 'Volume Up');
  assert.strictEqual(p.describeEntry([0,0,0,0]), 'Factory default');
  assert.ok(p.ASSIGNMENTS.some((x) => x.name === 'F13'));
});

test('v1.0 color table tags + clock bytes', () => {
  const t = p.buildColorTable({ 5: [255,0,0] });
  assert.deepStrictEqual(Array.from(t.slice(20,24)), [5,255,0,0]);
  assert.deepStrictEqual(Array.from(t.slice(24,28)), [6,0,0,0]);
  const clock = p.buildClockBytes(new Date(2026,11,19,17,30,5)); // Sat
  assert.deepStrictEqual(Array.from(clock.slice(0,10)), [0x5a,0x01,0x5a,26,12,19,17,30,5,6]);
  assert.strictEqual(clock.length, 24);
  assert.strictEqual(p.planBlockWrite(0x34, clock).length, 1);
});

test('v1.0 profile round-trip + validation', () => {
  const prof = p.makeProfile('Test', { baseKeymap: new Uint8Array(512), effect: new Uint8Array(16) });
  const parsed = p.parseProfile(JSON.parse(JSON.stringify(prof)));
  assert.strictEqual(parsed.blocks.baseKeymap.length, 512);
  assert.throws(() => p.parseProfile({ app: 'other' }), /Not an AK820/);
  assert.throws(() => p.parseProfile({ app:'ak820-configurator', profileVersion:1, blocks:{ effect: Buffer.from([1]).toString('base64') } }), /wrong size/);
});

test('v1.0 screen packets experimental framing', () => {
  const frame = new Uint8Array(240*135*2);
  const packets = p.buildScreenPackets([frame], 100);
  assert.strictEqual(packets.length, 16);
  assert.ok(packets.every((pk) => pk.length === 4104));
  assert.deepStrictEqual(Array.from(packets[0].slice(0,8)), [0xaa,0x50,0,0,16,0,0x50,0x06]);
  assert.strictEqual(packets[0][8], 1); // frame count in header
  assert.throws(() => p.buildScreenPackets([], 100), /1\.\.140/);
});

test('v1.0 effect names + dongle candidates', () => {
  assert.strictEqual(p.EFFECT_NAMES[11], 'Rolling');
  assert.strictEqual(p.EFFECT_NAMES.length, 22);
  assert.ok(p.DONGLE_CANDIDATES.some((c) => c.productId === 0xfefc));
});

test('v1.0 dongle probe framing + parse', () => {
  const req = p.buildDongleProbeRequest();
  assert.strictEqual(req.length, 32);
  assert.deepStrictEqual(Array.from(req.slice(0,3)), [0xaa,0x10,0]);
  const reply = new Uint8Array(32);
  reply.set([0x55,0x10],0); reply.set([0x45,0x0c,0xb1,0x80],12);
  reply[24]=2; reply[25]=87;
  const parsed = p.parseDongleProbeReply(reply);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.batteryPercent, 87);
  assert.strictEqual(parsed.pid, 0x80b1);
  assert.strictEqual(p.parseDongleProbeReply(new Uint8Array(32)).ok, false);
});

test('v1.0.1 dongle probe variants + FF70 status classification', () => {
  const v = p.DONGLE_PROBE_VARIANTS;
  assert.deepStrictEqual(v.map((x) => x.id),
    ['ff80-32-documented', 'ff80-32-wired-header', 'ff80-64-documented', 'ff80-64-wired-header']);
  assert.deepStrictEqual(v.map((x) => x.build().length), [32, 32, 64, 64]);
  assert.deepStrictEqual(Array.from(v[0].build().slice(0, 8)), [0xaa, 0x10, 0, 0, 0, 0, 0, 0]);
  assert.deepStrictEqual(Array.from(v[1].build().slice(0, 8)), [0xaa, 0x10, 0x30, 0, 0, 0, 0x01, 0]);
  assert.ok(v.every((x) => x.build()[0] === 0xaa && x.build()[1] === 0x10));
  const ff70 = new Uint8Array(64); ff70.set([0x0f, 0x01, 0xfe, 0x0e], 0);
  assert.deepStrictEqual(
    (({ ok, kind }) => ({ ok, kind }))(p.parseDongleProbeReply(ff70)),
    { ok: false, kind: 'ff70-status' });
  const reply64 = new Uint8Array(64);
  reply64.set([0x55, 0x10], 0); reply64.set([0x45, 0x0c, 0xb1, 0x80], 12);
  reply64[24] = 2; reply64[25] = 35;
  const parsed = p.parseDongleProbeReply(reply64);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.batteryPercent, 35);
});

test('v1.1 dongle transport chunking (32B payload, 24B data)', () => {
  assert.strictEqual(p.DONGLE_PAYLOAD, 32);
  assert.strictEqual(p.DONGLE_MAX_DATA, 24);
  const plan = p.planDongleBlockRead(0x12, 512);
  assert.strictEqual(plan.length, 22);
  assert.ok(plan.every((c) => c.request.length === 32 && c.len <= 24));
  assert.strictEqual(plan.reduce((n, c) => n + c.len, 0), 512);
  assert.strictEqual(plan[21].addr, 504);
  assert.strictEqual(plan[21].len, 8);
  assert.strictEqual(plan[21].last, true);
  assert.deepStrictEqual(Array.from(plan[1].request.slice(0, 8)),
    [0xaa, 0x12, 24, 24, 0, 0, 0, 0]);
  const eff = p.planDongleBlockRead(0x13, 16);
  assert.strictEqual(eff.length, 1);
  assert.deepStrictEqual(Array.from(eff[0].request.slice(0, 8)),
    [0xaa, 0x13, 16, 0, 0, 0, 1, 0]);
  assert.throws(() => p.buildDongleReadRequest(0x12, 0, 25, false), /1\.\.24/);
  assert.throws(() => p.buildDongleReadRequest(0x23, 0, 16, true), /not a documented read/);
});

test('v1.1 dongle read reply strictness', () => {
  const reply = new Uint8Array(32);
  reply.set([0x55, 0x13, 16, 0, 0, 0, 1, 0], 0);
  reply.set([11, 255, 255, 255, 0, 0, 0, 0, 1, 6, 3, 0, 0, 0, 0, 0], 8);
  const data = p.parseDongleReadReply(reply, 0x13, 0, 16);
  assert.strictEqual(p.parseEffect(data).brightness, 6);
  assert.strictEqual(p.parseDongleReadReply(new Uint8Array(64), 0x13, 0, 16), null);
  assert.strictEqual(p.parseDongleReadReply(reply, 0x12, 0, 16), null);
  assert.strictEqual(p.parseDongleReadReply(reply, 0x13, 24, 16), null);
});

test('v1.1 dongle write: lighting only, 32B, echo verified', () => {
  const effect = p.buildEffectBytes(
    Uint8Array.from([11,255,255,255,0,0,0,0,1,6,3,0,0,0,0,0]), { brightness: 5 });
  const req = p.buildDongleEffectWriteRequest(effect);
  assert.strictEqual(req.length, 32);
  assert.deepStrictEqual(Array.from(req.slice(0, 8)), [0xaa, 0x23, 16, 0, 0, 0, 1, 0]);
  assert.deepStrictEqual(Array.from(req.slice(8, 24)), Array.from(effect));
  assert.ok(req.slice(24).every((v) => v === 0));
  const echo = Uint8Array.from(req); echo[0] = 0x55;
  assert.strictEqual(p.verifyDongleEffectEcho(echo, effect), true);
  echo[17] ^= 1;
  assert.strictEqual(p.verifyDongleEffectEcho(echo, effect), false);
  assert.throws(() => p.buildDongleEffectWriteRequest(effect, 0x22), /only builds lighting/);
  assert.throws(() => p.buildDongleEffectWriteRequest(effect, 0x24), /only builds lighting/);
  assert.throws(() => p.buildDongleEffectWriteRequest(effect, 0x34), /only builds lighting/);
  assert.strictEqual(p.TRANSPORTS.dongle.maxData, 24);
  assert.strictEqual(p.TRANSPORTS.wired.maxData, 56);
});

test('v1.2 dongle full config: whole-table writes chunk at 24B, 32B payload', () => {
  for (const cmd of [0x22, 0x26, 0x24]) {
    const plan = p.planTransportBlockWrite(cmd, new Uint8Array(512), 'dongle');
    assert.strictEqual(plan.length, 22);
    assert.deepStrictEqual(plan.map((c) => c.len), [...Array(21).fill(24), 8]);
    assert.ok(plan.every((c) => c.request.length === 32 && c.len % 4 === 0));
    assert.strictEqual(plan.reduce((n, c) => n + c.len, 0), 512);
    assert.strictEqual(plan[21].addr, 504);
    assert.strictEqual(plan[21].last, true);
    assert.ok(plan.slice(0, 21).every((c) => !c.last && c.request[6] === 0));
    assert.deepStrictEqual(Array.from(plan[1].request.slice(0, 8)),
      [0xaa, cmd, 24, 24, 0, 0, 0, 0]);
  }
  // lighting effect (16B) and clock (24B) each fit one dongle chunk
  const effect = p.buildEffectBytes(
    Uint8Array.from([11,255,255,255,0,0,0,0,1,6,3,0,0,0,0,0]), { brightness: 5 });
  const effPlan = p.planTransportBlockWrite(0x23, effect, 'dongle');
  assert.strictEqual(effPlan.length, 1);
  assert.deepStrictEqual(Array.from(effPlan[0].request.slice(0, 8)), [0xaa, 0x23, 16, 0, 0, 0, 1, 0]);
  const clock = p.buildClockBytes(new Date(2026, 11, 19, 17, 30, 5));
  const clockPlan = p.planTransportBlockWrite(0x34, clock, 'dongle');
  assert.strictEqual(clockPlan.length, 1);
  assert.strictEqual(clockPlan[0].request.length, 32);
  assert.deepStrictEqual(Array.from(clockPlan[0].request.slice(0, 8)), [0xaa, 0x34, 24, 0, 0, 0, 1, 0]);
  // wired chunking unchanged
  assert.deepStrictEqual(p.planTransportBlockWrite(0x22, new Uint8Array(512), 'wired').map((c) => c.len),
    [56,56,56,56,56,56,56,56,56,8]);
  assert.ok(p.planTransportBlockWrite(0x22, new Uint8Array(512), 'wired')
    .every((c) => c.request.length === 64));
});

test('v1.2 per-transport gating: config writes both, screen wired-only', () => {
  for (const cmd of [0x22, 0x23, 0x24, 0x26, 0x32, 0x34, 0x25, 0x21]) {
    assert.strictEqual(p.assertTransportWriteAllowed(cmd, 'wired'), true);
    assert.strictEqual(p.assertTransportWriteAllowed(cmd, 'dongle'), true);
  }
  // light-box/side-light writes removed in v2.0 (firmware rejects them):
  // refused on BOTH transports, not merely wired-only.
  for (const cmd of [0x2b, 0x2d]) {
    assert.throws(() => p.assertTransportWriteAllowed(cmd, 'wired'), /allowlist/);
    assert.throws(() => p.assertTransportWriteAllowed(cmd, 'dongle'), /allowlist/);
  }
  assert.strictEqual(p.assertTransportWriteAllowed(0x50, 'wired'), true);
  assert.throws(() => p.assertTransportWriteAllowed(0x50, 'dongle'), /wired-only.*FF67/);
  assert.throws(() => p.planTransportBlockWrite(0x50, new Uint8Array(4104), 'dongle'), /wired-only/);
  assert.throws(() => p.buildTransportWriteRequest(0x50, 0, new Uint8Array(16), true, 'dongle'), /wired-only/);
  for (const cmd of [0x0f, 0x10]) {
    assert.throws(() => p.assertTransportWriteAllowed(cmd, 'wired'), /allowlist/);
    assert.throws(() => p.assertTransportWriteAllowed(cmd, 'dongle'), /allowlist/);
  }
  assert.strictEqual(p.TRANSPORTS.dongle.configWrites, 'allowlisted');
  assert.strictEqual(p.TRANSPORTS.dongle.screenUpload, false);
  assert.strictEqual(p.TRANSPORTS.wired.screenUpload, true);
  assert.throws(() => p.transportSpec('bluetooth'), /Unknown transport/);
});

test('v1.2 dongle write bounds + echo strictness', () => {
  assert.throws(() => p.buildTransportWriteRequest(0x22, 0, new Uint8Array(28), false, 'dongle'), /1\.\.24/);
  assert.throws(() => p.buildTransportWriteRequest(0x22, 0, new Uint8Array(10), false, 'dongle'), /multiple of 4/);
  assert.throws(() => p.buildTransportWriteRequest(0x22, 500, new Uint8Array(24), true, 'dongle'), /past end/);
  assert.throws(() => p.planTransportBlockWrite(0x24, new Uint8Array(100), 'dongle'), /written whole/);
  const plan = p.planTransportBlockWrite(0x22, new Uint8Array(512), 'dongle');
  const echo = Uint8Array.from(plan[3].request); echo[0] = 0x55;
  assert.strictEqual(p.verifyTransportWriteEcho(echo, 0x22, plan[3].addr, plan[3].data, 'dongle'), true);
  assert.strictEqual(p.verifyTransportWriteEcho(echo, 0x22, 0, plan[3].data, 'dongle'), false);
  const echo64 = new Uint8Array(64); echo64.set(echo, 0);
  assert.strictEqual(p.verifyTransportWriteEcho(echo64, 0x22, plan[3].addr, plan[3].data, 'dongle'), false);
  assert.strictEqual(p.verifyTransportWriteEcho(null, 0x22, 0, plan[0].data, 'dongle'), false);
});

test('v1.2 transport reads: dongle 24B / wired 56B, strict reply length', () => {
  assert.strictEqual(p.planTransportBlockRead(0x14, 512, 'dongle').length, 22);
  assert.strictEqual(p.planTransportBlockRead(0x14, 512, 'wired').length, 10);
  assert.throws(() => p.buildTransportReadRequest(0x12, 0, 25, false, 'dongle'), /1\.\.24/);
  assert.throws(() => p.buildTransportReadRequest(0x22, 0, 16, true, 'dongle'), /not a documented read/);
  const reply = new Uint8Array(32);
  reply.set([0x55, 0x12, 24, 24, 0, 0, 0, 0], 0);
  assert.strictEqual(p.parseTransportReadReply(reply, 0x12, 24, 24, 'dongle').length, 24);
  assert.strictEqual(p.parseTransportReadReply(reply, 0x12, 24, 24, 'wired'), null);
});

test('v1.3.1 rainbow-only read-back normalisation accepted with note; others strict', () => {
  const written = p.buildEffectBytes(Uint8Array.from([11,255,0,0,0,0,0,0,0,5,3,0,0,0,0,0]), {});
  const rb = Uint8Array.from(written); rb[4]=0; rb[14]=0; rb[15]=0; rb[8]=1; // 2026-12-23 hardware result
  const cmp = p.compareEffectReadback(written, rb);
  assert.strictEqual(cmp.ok, true);
  assert.deepStrictEqual(cmp.mismatches, []);
  assert.match(cmp.notes[0], /rainbow normalised.*written=0 read=1/);
  // rainbow + brightness mismatch still fails
  rb[9]=4; const bad = p.compareEffectReadback(written, rb);
  assert.strictEqual(bad.ok, false); assert.match(bad.mismatches[0], /brightness/);
  // mode/speed/direction remain strict
  for (const [i,v,name] of [[0,7,/mode/],[10,1,/speed/],[11,2,/direction/]]) {
    const r2 = Uint8Array.from(written); r2[i]=v;
    const c2 = p.compareEffectReadback(written, r2);
    assert.strictEqual(c2.ok, false); assert.match(c2.mismatches.join(' '), name);
  }
});

test('v1.3.3 per-key mode 128 reads back 20 on author unit; accepted with note', () => {
  const cur = Uint8Array.from([11,255,255,255,0,0,0,0,1,6,3,0,0,0,0,0]);
  const written = p.buildEffectBytes(cur, { mode: 0x80 });
  // 2026-12-23 hardware: echo MATCH, read-back mode=20, gate closed.
  for (const readMode of [20, 21, 0]) {
    const rb = Uint8Array.from(written); rb[0] = readMode; rb[4] = 0; rb[14] = 0; rb[15] = 0;
    const cmp = p.compareEffectReadback(written, rb);
    assert.strictEqual(cmp.ok, true, '128 -> ' + readMode);
    assert.match(cmp.notes.join(' '), /per-key mode normalised.*written=128 read=/);
  }
  // Written 20/21 (dropdown per-key entries) read back as per-key too.
  for (const wMode of [20, 21]) {
    const w = p.buildEffectBytes(cur, { mode: wMode });
    const rb = Uint8Array.from(w); rb[0] = 20; rb[4] = 0; rb[14] = 0; rb[15] = 0;
    assert.strictEqual(p.compareEffectReadback(w, rb).ok, true, wMode + ' -> 20');
  }
  // Strict elsewhere: off/built-in modes must read back exactly, and a
  // per-key write reading back a built-in mode still fails.
  for (const [wMode, rMode] of [[0, 20], [11, 20], [0x80, 11], [20, 11]]) {
    const w = p.buildEffectBytes(cur, { mode: wMode });
    const rb = Uint8Array.from(w); rb[0] = rMode; rb[4] = 0; rb[14] = 0; rb[15] = 0;
    const cmp = p.compareEffectReadback(w, rb);
    assert.strictEqual(cmp.ok, false, wMode + ' -> ' + rMode + ' must fail');
    assert.match(cmp.mismatches.join(' '), /mode written=/);
  }
});

test('v1.3.1 screen bytes pinned: 2-frame header, packets, RGB565-LE, padding', () => {
  // 2x1 frames: [red, green] then [blue, white]
  const f0 = Uint8Array.from([...p.rgbToRgb565le(255,0,0), ...p.rgbToRgb565le(0,255,0)]);
  const f1 = Uint8Array.from([...p.rgbToRgb565le(0,0,255), ...p.rgbToRgb565le(255,255,255)]);
  assert.deepStrictEqual(Array.from(f0), [0x00,0xf8, 0xe0,0x07]); // red, green LE
  assert.deepStrictEqual(Array.from(f1), [0x1f,0x00, 0xff,0xff]); // blue, white LE
  const img = p.buildScreenImage([f0, f1], 100);
  assert.strictEqual(img.length, 256 + 8);
  assert.deepStrictEqual(Array.from(img.slice(0,5)), [2, 50, 0, 0xff, 0xff]); // count, delay 100ms/2, terminator, FF pad
  assert.ok(img.slice(3,256).every((b) => b === 0xff));
  assert.deepStrictEqual(Array.from(img.slice(256)), [...f0, ...f1]);
  const packets = p.buildScreenPackets([f0, f1], 100);
  assert.strictEqual(packets.length, 1);
  assert.deepStrictEqual(Array.from(packets[0].slice(0,8)), [0xaa,0x50,0,0,1,0,0x50,0x06]);
  assert.deepStrictEqual(Array.from(packets[0].slice(8,13)), [2,50,0,0xff,0xff]);
  assert.ok(packets[0].slice(8 + 264).every((b) => b === 0)); // zero tail padding (AA family)
  // per-frame delays array
  const img3 = p.buildScreenImage([f0, f1, f0], [100, 40, 999]);
  assert.deepStrictEqual(Array.from(img3.slice(0,5)), [3, 50, 20, 0, 0xff]);
});

test('v1.3.1 single still duplicated; 128x128 packet plan', () => {
  const frame = new Uint8Array(128*128*2).fill(0xff);
  const prep = p.prepareScreenFrames([frame]);
  assert.strictEqual(prep.duplicated, true);
  assert.strictEqual(prep.frames.length, 2);
  const packets = p.buildScreenPackets(prep.frames, 500);
  assert.strictEqual(packets.length, 17); // 256 + 2*32768 = 65792 -> 17 chunks (was 9 for 1 frame)
  assert.deepStrictEqual(Array.from(packets[0].slice(8,12)), [2, 250, 0, 0xff]);
  assert.deepStrictEqual(Array.from(packets[16].slice(0,8)), [0xaa,0x50,16,0,17,0,0x50,0x06]);
  assert.strictEqual(p.prepareScreenFrames([frame, frame]).duplicated, false);
});

test('v1.3.1 calibration frame + black fraction', () => {
  const f = p.buildCalibrationFrame(128, 128);
  assert.strictEqual(f.length, 128*128*2);
  const px = (x,y) => [f[(y*128+x)*2], f[(y*128+x)*2+1]];
  assert.deepStrictEqual(px(0,0), p.rgbToRgb565le(255,0,0));     // first colour bar = red
  assert.deepStrictEqual(px(127,0), p.rgbToRgb565le(0,0,0));     // last bar = black
  assert.deepStrictEqual(px(32,40), p.rgbToRgb565le(200,0,0));    // TL quadrant red
  assert.deepStrictEqual(px(96,40), p.rgbToRgb565le(0,180,0));    // TR quadrant green
  assert.deepStrictEqual(px(32,100), p.rgbToRgb565le(0,0,220));   // BL quadrant blue
  assert.ok(p.frameBlackFraction(f) < 0.2);
  assert.strictEqual(p.frameBlackFraction(new Uint8Array(128*128*2)), 1);
});
