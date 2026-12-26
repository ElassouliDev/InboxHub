const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('picker', {
  onShow: (fn) => ipcRenderer.on('screen-picker:show', (_e, state) => fn(state)),
  share: (choice) => ipcRenderer.send('screen-picker:share', choice),
  cancel: () => ipcRenderer.send('screen-picker:cancel'),
  openSettings: () => ipcRenderer.send('screen-picker:settings'),
});
