'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { wireSession } = require('../src/session-wire');

function fakeSession() {
  const ses = new EventEmitter();
  ses.setPermissionCheckHandler = (fn) => { ses._permCheck = fn; };
  ses.setDevicePermissionHandler = (fn) => { ses._devPerm = fn; };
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

test('permission handlers allow only hid', () => {
  const ses = fakeSession();
  wireSession(ses);
  assert.equal(ses._permCheck(null, 'hid'), true);
  assert.equal(ses._permCheck(null, 'media'), false);
  assert.equal(ses._devPerm({ deviceType: 'hid' }), true);
  assert.equal(ses._devPerm({ deviceType: 'serial' }), false);
});
