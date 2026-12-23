'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ak820', {
  platform: process.platform,
  copyText: (text) => ipcRenderer.invoke('ak820:copy-text', String(text)),
  version: () => ipcRenderer.invoke('ak820:version'),
  // Musical Rhythm tray/background: { musicActive, keepInTray }.
  setBackgroundState: (state) => ipcRenderer.invoke('ak820:background-state', state || {}),
});
