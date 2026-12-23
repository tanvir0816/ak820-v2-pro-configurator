'use strict';
const { app, BrowserWindow, session, ipcMain, clipboard, Menu, Tray, nativeImage, desktopCapturer } = require('electron');
const path = require('path');
const { wireSession } = require('./session-wire');
const { shouldHideOnClose, trayMenuItems } = require('./tray-policy');

// Background/tray state reported by the renderer. Musical Rhythm is
// streamed live from this PC (cmd 0x32, RAM only on the keyboard),
// so it can only keep playing while the app process stays alive:
// closing the window hides to the tray instead of quitting, and
// explicit Quit from the tray stops everything.
let mainWindow = null;
let tray = null;
let quitting = false;
let backgroundState = { musicActive: false, keepInTray: true };

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}
function refreshTray() {
  if (!tray) return;
  tray.setToolTip(backgroundState.musicActive
    ? 'AK820 Configurator — Musical Rhythm playing'
    : 'AK820 Configurator');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuItems(backgroundState).map((item) => ({
    label: item.label,
    type: item.type,
    enabled: item.enabled,
    click: item.action === 'open' ? showWindow
      : item.action === 'quit' ? () => { quitting = true; app.quit(); }
        : undefined,
  }))));
}
function ensureTray() {
  if (tray) { refreshTray(); return tray; }
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  refreshTray();
  return tray;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 820, minHeight: 560, resizable: true,
    title: 'AK820 Configurator',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#101218',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Keep timers + microphone analysis running at full rate while
      // hidden in the tray, or Musical Rhythm would stutter/stop.
      backgroundThrottling: false,
    },
  });
  mainWindow = win;
  win.on('close', (event) => {
    if (shouldHideOnClose({ quitting, ...backgroundState })) {
      event.preventDefault();
      ensureTray();
      win.hide();
    }
  });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

ipcMain.handle('ak820:copy-text', (_event, text) => { clipboard.writeText(String(text)); return true; });
ipcMain.handle('ak820:version', () => app.getVersion());
ipcMain.handle('ak820:background-state', (_event, state) => {
  backgroundState = {
    musicActive: !!(state && state.musicActive),
    keepInTray: !state || state.keepInTray !== false,
  };
  if (backgroundState.musicActive && backgroundState.keepInTray) ensureTray();
  refreshTray();
  return true;
});

app.on('before-quit', () => { quitting = true; });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // WebHID: allow HID permission for our window; renderer filters devices,
  // select-hid-device hands back the first match the user requested.
  // wireSession is once-per-session: contents.session is usually the same
  // defaultSession, and double-wiring crashed Electron's one-time callback.
  const displaySources = () => desktopCapturer.getSources({ types: ['screen'] });
  wireSession(session.defaultSession, { getDisplaySources: displaySources });
  app.on('web-contents-created', (_event, contents) =>
    wireSession(contents.session, { getDisplaySources: displaySources }));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
