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
  await assert.rejects(() => p.writes.remapKey(), /UNVERIFIED/);
  await assert.rejects(() => p.writes.setLighting(), /gated cmd-0x23/);
  await assert.rejects(() => p.writes.setScreenClock(), /UNVERIFIED/);
  await assert.rejects(() => p.writes.uploadScreenGif(), /UNVERIFIED/);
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
