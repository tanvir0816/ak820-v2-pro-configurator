'use strict';
const { app, BrowserWindow, session, ipcMain, clipboard } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    title: 'AK820 Offline Configurator v0.3 (read-only)',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

ipcMain.handle('ak820:copy-text', (_event, text) => { clipboard.writeText(text); return true; });

app.whenReady().then(() => {
  // WebHID in Electron: allow HID permission checks for our own window only,
  // and auto-select nothing silently — the renderer asks the user to pick a
  // device via navigator.hid.requestDevice(), which fires select-hid-device.
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
  session.defaultSession.setDevicePermissionHandler((details) => details.deviceType === 'hid');

  app.on('web-contents-created', (_event, contents) => {
    contents.session.on('select-hid-device', (event, details, callback) => {
      event.preventDefault();
      // Read-only discovery build: hand back the first matching device the
      // user requested. The renderer filters by VID/PID before requesting.
      if (details.deviceList && details.deviceList.length > 0) {
        callback(details.deviceList[0].deviceId);
      } else {
        callback();
      }
    });
    contents.session.setPermissionCheckHandler((_wc, permission) => permission === 'hid');
    contents.session.setDevicePermissionHandler((details) => details.deviceType === 'hid');
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
