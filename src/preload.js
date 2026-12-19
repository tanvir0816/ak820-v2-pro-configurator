'use strict';
// Renderer uses navigator.hid directly (WebHID). Only clipboard copy is
// exposed, because navigator.clipboard.writeText fails when the document
// is not focused (seen 2026-12-19); Electron's clipboard has no such rule.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ak820', {
  platform: process.platform,
  readOnlyBuild: true,
  copyText: (text) => ipcRenderer.invoke('ak820:copy-text', String(text)),
});
