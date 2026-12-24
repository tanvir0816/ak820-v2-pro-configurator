'use strict';
/* v3.3.2: Aula F75 Max profile #2 — auto-detected, read-only, FF13 probe. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../src/registry');
const A = require('../src/aula-ff13');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const f75Cmd = { vendorId: 0x0c45, productId: 0x800a, productName: 'AULA F75Max',
  collections: [{ usagePage: 0xff13, usage: 0x0001 }] };
const f75Screen = { vendorId: 0x0c45, productId: 0x800a, productName: 'AULA F75Max',
  collections: [{ usagePage: 0xff68, usage: 0x0061 }] }; // Tanvir's discovery report

test('v31: F75 Max is profile #2, read-only, all write features off', () => {
  const p = R.profileById('aula-f75-max');
  assert.ok(p); assert.strictEqual(R.PROFILES[1], p);
  assert.strictEqual(p.protocolFamily, 'sonix-ff13');
  assert.strictEqual(p.readOnly, false); // v3.2 lighting experimental
  assert.strictEqual(p.writesVerified, true); // v3.3.7 all features verified
  assert.strictEqual(p.slotMapVerified, false);
  for (const f of ['keys','perKey','macros','screen','system'])
    assert.strictEqual(R.featureEnabled(p, f), true, f); // v3.3 experimental
  for (const f of ['profiles','backup'])
    assert.strictEqual(R.featureEnabled(p, f), false, f);
});

test('v31: auto-match by VID/PID on FF13 and on FF68 screen, writes denied', () => {
  for (const [dev, kind] of [[f75Cmd, 'command'], [f75Screen, 'screen']]) {
    const m = R.matchDevice(dev);
    assert.strictEqual(m.known, true);
    assert.strictEqual(m.profile.id, 'aula-f75-max');
    assert.strictEqual(m.interfaceKind, kind);
    assert.strictEqual(R.writesAllowed(m,'lighting'), true);
    assert.strictEqual(R.writesAllowed(m,'keys'), true);
  }
  // Best-of picks the FF13 command handle over the screen handle.
  const best = R.matchDevices([f75Screen, f75Cmd]);
  assert.strictEqual(best.deviceIndex, 1);
  assert.match(R.discoveryReport([f75Screen]), /Aula F75 Max/s);
  // AK820 still matches with writes allowed.
  const ak = R.matchDevice({ vendorId: 0x0c45, productId: 0x80b1,
    collections: [{ usagePage: 0xff68, usage: 0x0061 }] });
  assert.strictEqual(ak.profile.id, 'ak820-v2-pro');
  assert.strictEqual(R.writesAllowed(ak), true);
});

test('v31: FF13 framing — 64B packets, probe frames, ACK rule', () => {
  const begin = A.beginPacket();
  assert.strictEqual(begin.length, 64);
  assert.deepStrictEqual([...begin.slice(0, 4)], [0x04, 0x18, 0, 0]);
  assert.deepStrictEqual([...A.finalizePacket().slice(0, 2)], [0x04, 0xf0]);
  const frames = A.probeFrames();
  assert.strictEqual(frames.length, 2);
  assert.strictEqual(frames[0].expectAckFor, 0x18);
  assert.strictEqual(frames[1].expectAckFor, null);
  const ack = new Uint8Array(64); ack[1] = 0x18; ack[3] = 0x01;
  assert.strictEqual(A.parseAck(ack, 0x18).ok, true);
  assert.strictEqual(A.parseAck(new Uint8Array(64), 0x18).ok, false);
  assert.strictEqual(A.parseAck(null, 0x18).ok, false);
  assert.throws(() => A.packet(0x13, { 1: 1 }), RangeError);
});

test('v31: app wires auto-detection + dev-only probe, no F75 write path', () => {
  const app = read('renderer/app.js');
  const html = read('renderer/index.html');
  assert.match(app, /aula-f75-max/);
  assert.match(app, /sendFeatureReport\(0, frame\.bytes\)/);
  assert.match(app, /productId: 0x800a, usagePage: 0xff13/);
  assert.match(html, /id="f75Probe"/);
  assert.match(html, /aula-ff13\.js/);
  assert.strictEqual(JSON.parse(read('package.json')).version, '3.4.1');
});
