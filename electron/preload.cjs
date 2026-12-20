'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Expose only a narrow, typed desktop bridge to the renderer process.
// Raw ipcRenderer, fs, and Node modules are never exposed.
contextBridge.exposeInMainWorld('serendipiaDesktop', {
  isElectron: true,
  getRuntimeInfo: () => ipcRenderer.invoke('serendipia:get-runtime-info'),
  fetchWeb: (url) => ipcRenderer.invoke('serendipia:fetch-web', url),
  fetchYouTubeTranscript: (payload) =>
    ipcRenderer.invoke('serendipia:fetch-youtube-transcript', payload),
  verifyWebInteractive: (url) =>
    ipcRenderer.invoke('serendipia:verify-web-interactive', url),
  saveFile: (payload) => ipcRenderer.invoke('serendipia:save-file', payload),
  openFiles: (options) => ipcRenderer.invoke('serendipia:open-files', options),
  openExternal: (url) => ipcRenderer.invoke('serendipia:open-external', url),
});
