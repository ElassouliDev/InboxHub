const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appLanguage', ipcRenderer.sendSync('language:get')); // for i18n.js
contextBridge.exposeInMainWorld('picker', {
  onShow: (fn) => ipcRenderer.on('screen-picker:show', (_e, state) => fn(state)),
  share: (choice) => ipcRenderer.send('screen-picker:share', choice),
  cancel: () => ipcRenderer.send('screen-picker:cancel'),
  openSettings: () => ipcRenderer.send('screen-picker:settings'),
});
