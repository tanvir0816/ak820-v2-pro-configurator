'use strict';
/* v1.0.0 AK820 per-key Apply speed (Tanvir 2026-12-25: Aula dongle
 * per-key fast, Ajazz late). Root cause was frame count, not chunk
 * size: old gated write re-read every block for a full auto-backup
 * + pre-write re-read + 2x300ms sleeps before the final mode
 * switch made anything visible. Aula dongle = wake + mode + 21
 * chunks of 28B, no backup/fresh/read-back reads. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const P = require('../src/protocol.js');
const AD = require('../src/aula-dongle.js');

test('v1.0.0 per-key frame counts before/after', () => {
  assert.strictEqual(JSON.parse(fs.readFileSync('package.json', 'utf8')).version, '1.0.0');
  // Chunk limits are documented payload limits, unchanged:
  // wired 64B report - 8B header = 56B, dongle 32B - 8B = 24B.
  assert.strictEqual(P.TRANSPORTS.wired.maxData, 56);
  assert.strictEqual(P.TRANSPORTS.dongle.maxData, 24);
  assert.strictEqual(P.blockFrameCount(512, 'wired'), 10);
  assert.strictEqual(P.blockFrameCount(512, 'dongle'), 22);
  const legacyWired = P.perKeyApplyFramePlan('wired', { legacy: true });
  const newWired = P.perKeyApplyFramePlan('wired');
  const legacyDongle = P.perKeyApplyFramePlan('dongle', { legacy: true });
  const newDongle = P.perKeyApplyFramePlan('dongle');
  assert.strictEqual(legacyWired.total, 92);
  assert.strictEqual(newWired.total, 33);
  assert.strictEqual(legacyDongle.total, 199);
  assert.strictEqual(newDongle.total, 69);
  assert.strictEqual(legacyWired.parts.fullBackup, 49);
  assert.strictEqual(legacyDongle.parts.fullBackup, 108);
  assert.strictEqual(legacyWired.artificialDelayMs, 600);
  assert.strictEqual(newWired.artificialDelayMs, 0);
  assert.strictEqual(newDongle.artificialDelayMs, 0);
  // Aula dongle comparison: wake + mode + ceil(576/28)=21 chunks.
  assert.strictEqual(AD.perKeyReports(new Uint8Array(576), 5).length, 22);
});

test('v1.0.0 scoped backup, no artificial sleep, safety kept', () => {
  const app = fs.readFileSync('renderer/app.js', 'utf8');
  assert.match(app, /async function scopedBackup/);
  assert.match(app, /backupExtraBlocks: \[\{ key: 'effect', readCmd: 0x13, size: 16 \}\]/);
  assert.match(app, /knownBefore: effectBefore/);
  assert.doesNotMatch(app, /await sleep\(300\)/);
  assert.doesNotMatch(app, /label + ' (pre-write re-read)'/);
  // Echo-check per chunk + full read-back verification unchanged.
  assert.match(app, /verifyTransportWriteEcho/);
  assert.match(app, /read-back VERIFIED/);
  assert.match(app, /echo MISMATCH\/timeout/);
  // Full backup still used where the whole setup is at stake.
  assert.match(app, /autoBackup\('before profile '/);
  assert.match(app, /autoBackup\('screen upload'\)/);
});
