const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appLanguage', ipcRenderer.sendSync('language:get')); // for i18n.js
contextBridge.exposeInMainWorld('lock', {
  state: () => ipcRenderer.invoke('lock:state'),
  unlock: (pin) => ipcRenderer.invoke('lock:unlock', pin),
  touchId: () => ipcRenderer.invoke('lock:touch-id'),
  reset: (text) => ipcRenderer.invoke('lock:reset', text),
  onLocked: (fn) => ipcRenderer.on('lock:locked', () => fn()),
});
