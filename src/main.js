'use strict';
const { app, BrowserWindow, session, ipcMain, clipboard, Menu } = require('electron');
const path = require('path');
const { wireSession } = require('./session-wire');

function createWindow() {
  const win = new BrowserWindow({
    width: 1240, height: 860, minWidth: 900, minHeight: 640,
    title: 'AK820 Configurator',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#101218',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

ipcMain.handle('ak820:copy-text', (_event, text) => { clipboard.writeText(String(text)); return true; });
ipcMain.handle('ak820:version', () => app.getVersion());

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // WebHID: allow HID permission for our window; renderer filters devices,
  // select-hid-device hands back the first match the user requested.
  // wireSession is once-per-session: contents.session is usually the same
  // defaultSession, and double-wiring crashed Electron's one-time callback.
  wireSession(session.defaultSession);
  app.on('web-contents-created', (_event, contents) => wireSession(contents.session));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
