const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('accounts:load'),
  save: (accounts) => ipcRenderer.invoke('accounts:save', accounts),
  wipe: (id) => ipcRenderer.invoke('accounts:wipe', id),
  setBadge: (status) => ipcRenderer.send('badge:set', status),
  focusWindow: () => ipcRenderer.send('window:focus'),
  incomingCall: (info) => ipcRenderer.send('call:incoming', info),
  callEnded: (accountId) => ipcRenderer.send('call:ended', accountId),
  setTheme: (theme) => ipcRenderer.send('theme:set', theme),
  googleSignIn: (id) => ipcRenderer.invoke('account:google-sign-in', id),
  checkUpdates: () => ipcRenderer.send('updates:check'),
  updateState: () => ipcRenderer.invoke('update:state'),
  startUpdate: () => ipcRenderer.send('update:start'),
  restartToUpdate: () => ipcRenderer.send('update:restart'),
  pauseUpdate: () => ipcRenderer.send('update:pause'),
  skipUpdate: () => ipcRenderer.send('update:skip'),
  updateNotes: () => ipcRenderer.send('update:notes'),
  copyText: (text) => ipcRenderer.send('clipboard:write', text),
  openLink: (url) => ipcRenderer.send('link:open', url),
  setMuteAll: (muted) => ipcRenderer.send('mute-all:set', muted),
  attention: () => ipcRenderer.send('attention'),
  notify: (info) => ipcRenderer.send('notify:show', info),
  closeNotification: (accountId, id) => ipcRenderer.send('notify:close', { accountId, id }),
  shareApp: () => ipcRenderer.send('app:share'),
  micSilent: () => ipcRenderer.send('media:silent'),
  accountShown: (id) => ipcRenderer.send('account:shown', id),
  busyWith: (id) => ipcRenderer.invoke('account:busy-with', id),
  sleepExplained: () => ipcRenderer.send('sleep:explained'),
  on: (channel, fn) => {
    const allowed = [
      'switch-index', 'switch-to', 'add-account', 'reload-current', 'theme', 'call-action', 'show-help', 'share', 'update-state', 'update-note',
      'mute-all', 'shake-on-message', 'notify-click', 'notify-reply', 'switcher', 'switch-by',
    ];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
