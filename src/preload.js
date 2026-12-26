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
  closeNotification: (accountId, id, load) => ipcRenderer.send('notify:close', { accountId, id, load }),
  inboxIcon: (accountId, url) => ipcRenderer.invoke('inbox:icon', accountId, url),
  shareApp: () => ipcRenderer.send('app:share'),
  micSilent: () => ipcRenderer.send('media:silent'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.send('settings:set', key, value),
  renameWorkHoursGroup: (from, to) => ipcRenderer.send('work-hours:rename-group', from, to),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  chooseBackup: () => ipcRenderer.invoke('backup:choose'),
  restoreBackup: (options) => ipcRenderer.invoke('backup:restore', options),
  on: (channel, fn) => {
    const allowed = [
      'switch-index', 'switch-to', 'add-account', 'reload-current', 'theme', 'call-action', 'show-help', 'share', 'update-state', 'update-note',
      'mute-all', 'shake-on-message', 'notify-click', 'notify-reply',
      'settings', 'open-settings', 'work-hours-on', 'recheck-work-hours', 'show-inbox',
    ];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
