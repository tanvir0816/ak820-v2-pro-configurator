'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { wireSession } = require('../src/session-wire');

function fakeSession() {
  const ses = new EventEmitter();
  ses.setPermissionCheckHandler = (fn) => { ses._permCheck = fn; };
  ses.setDevicePermissionHandler = (fn) => { ses._devPerm = fn; };
  ses.setDisplayMediaRequestHandler = (fn) => { ses._displayMedia = fn; };
  return ses;
}

test('wireSession wires a session exactly once (regression: duplicate select-hid-device callback crash)', () => {
  const ses = fakeSession();
  assert.equal(wireSession(ses), true);
  // Simulates web-contents-created firing with the same default session.
  assert.equal(wireSession(ses), false);
  assert.equal(wireSession(ses), false);
  assert.equal(ses.listenerCount('select-hid-device'), 1);
});

test('select-hid-device callback is invoked exactly once with first device', () => {
  const ses = fakeSession();
  wireSession(ses);
  wireSession(ses); // duplicate wiring attempt must not add a listener
  let calls = 0;
  let chosen = null;
  const event = { preventDefault() {} };
  ses.emit('select-hid-device', event, { deviceList: [{ deviceId: 'ff80' }, { deviceId: 'ff70' }] },
    (id) => { calls++; chosen = id; });
  assert.equal(calls, 1);
  assert.equal(chosen, 'ff80');
});

test('select-hid-device with empty list calls back once with undefined', () => {
  const ses = fakeSession();
  wireSession(ses);
  let calls = 0;
  let chosen = 'sentinel';
  ses.emit('select-hid-device', { preventDefault() {} }, { deviceList: [] },
    (id) => { calls++; chosen = id; });
  assert.equal(calls, 1);
  assert.equal(chosen, undefined);
});

test('permission handlers allow hid + media (musical rhythm audio), nothing else', () => {
  const ses = fakeSession();
  wireSession(ses);
  assert.equal(ses._permCheck(null, 'hid'), true);
  assert.equal(ses._permCheck(null, 'media'), true);
  assert.equal(ses._permCheck(null, 'geolocation'), false);
  assert.equal(ses._devPerm({ deviceType: 'hid' }), true);
  assert.equal(ses._devPerm({ deviceType: 'serial' }), false);
});

test('display-media handler answers primary screen + loopback audio (system audio, no mic)', async () => {
  const ses = fakeSession();
  wireSession(ses, { getDisplaySources: async () => [
    { id: 'window:1:0' }, { id: 'screen:0:0' }] });
  const got = await new Promise((resolve) => ses._displayMedia({}, resolve));
  assert.equal(got.video.id, 'screen:0:0');
  assert.equal(got.audio, 'loopback');
});

test('display-media handler fails closed when no source / capture throws', async () => {
  const ses = fakeSession();
  wireSession(ses, { getDisplaySources: async () => [] });
  assert.deepEqual(await new Promise((r) => ses._displayMedia({}, r)), {});
  const ses2 = fakeSession();
  wireSession(ses2, { getDisplaySources: async () => { throw new Error('nope'); } });
  assert.deepEqual(await new Promise((r) => ses2._displayMedia({}, r)), {});
});
