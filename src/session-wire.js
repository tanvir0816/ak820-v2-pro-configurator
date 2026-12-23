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

function wireSession(ses, opts) {
  if (!ses || wiredSessions.has(ses)) return false;
  wiredSessions.add(ses);
  // 'media' is for Musical Rhythm audio capture (system-audio loopback
  // via display media, or the optional microphone). Nothing is recorded.
  ses.setPermissionCheckHandler((_wc, permission) =>
    permission === 'hid' || permission === 'media');
  // System-audio loopback (like the official driver: no microphone).
  // Renderer calls getDisplayMedia({video:true,audio:true}); we hand
  // back the primary screen + 'loopback' audio automatically, no picker.
  // The video track also feeds Screen light linkage colour sampling.
  if (ses.setDisplayMediaRequestHandler && opts && opts.getDisplaySources) {
    ses.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await opts.getDisplaySources();
        const screen = (sources || []).find((src) => String(src.id).startsWith('screen:'))
          || (sources || [])[0];
        if (screen) callback({ video: screen, audio: 'loopback' });
        else callback({});
      } catch (_e) { callback({}); }
    }, { useSystemPicker: false });
  }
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
