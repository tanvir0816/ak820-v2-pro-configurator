'use strict';

// Wire WebHID permission + device selection onto an Electron session,
// exactly once per session object.
//
// Bug fixed in 1.0.2: main.js wired session.defaultSession at startup AND
// again via 'web-contents-created' (contents.session IS the default session),
// registering two 'select-hid-device' listeners. Both invoked Electron's
// one-time callback -> "One-time callback was called more than once" crash.
// The WeakSet makes repeat wiring a no-op, and the per-event guard makes the
// callback strictly once even if a duplicate listener ever exists.
const wiredSessions = new WeakSet();

function wireSession(ses) {
  if (!ses || wiredSessions.has(ses)) return false;
  wiredSessions.add(ses);
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
  ses.setDevicePermissionHandler((details) => details.deviceType === 'hid');
  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    let called = false;
    const once = (deviceId) => {
      if (called) return;
      called = true;
      callback(deviceId);
    };
    // Renderer filters requestDevice() to the interface it wants
    // (FF68 wired / FF80 dongle), so first match is the requested device.
    if (details.deviceList && details.deviceList.length > 0) once(details.deviceList[0].deviceId);
    else once();
  });
  return true;
}

module.exports = { wireSession };
