// Runs webview-preload.js outside Electron. The preload is sandboxed, so its
// parts can't be separate files the tests could load; it is run whole instead,
// with stand-ins for Electron and the page.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'src', 'webview-preload.js');

// { callDetector, callButtonMatch, chatNames, pageScript }: the functions themselves, and the script the page gets.
function loadPreload() {
  let pageScript = '';
  const electron = {
    ipcRenderer: { on() {}, sendToHost() {} },
    webFrame: { executeJavaScript: (code) => { pageScript = code; } },
  };
  const context = vm.createContext({ window: { addEventListener() {} }, require: () => electron });
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), context, { filename: FILE });
  return { callDetector: context.callDetector, callButtonMatch: context.callButtonMatch, chatNames: context.chatNames, pageScript };
}

// A bare page with the script in it. types() lists what it told the app, apart
// from the messages' text, which is in posted().
function openPage(hostname) {
  const { pageScript } = loadPreload();
  const posted = [];
  const shown = [];
  const listeners = [];
  const window = {
    addEventListener: (type, fn) => type === 'message' && listeners.push(fn),
    postMessage: (data) => posted.push(data.__chatMgr),
    Notification: class extends EventTarget {
      static permission = 'granted';
      constructor(title, opts) { super(); shown.push({ title, ...opts }); }
      close() {}
    },
    ServiceWorkerRegistration: class {
      async showNotification(title, opts) { shown.push({ title, ...opts }); }
    },
  };
  const context = vm.createContext({
    window,
    location: { hostname, host: hostname, href: `https://${hostname}/` },
    navigator: { userAgent: '' },
    document: { readyState: 'loading', addEventListener() {} },
    HTMLMediaElement: class { play() {} },
    EventTarget, Event, URL, setTimeout,
  });
  vm.runInContext(pageScript, context);
  return {
    window,
    shown,
    types: () => posted.map((m) => m.type).filter((t) => t !== 'notify' && t !== 'inbox'),
    posted: (type) => posted.filter((m) => m.type === type),
    hostSays: (msg, { from = window } = {}) => listeners.forEach((fn) => fn({ source: from, data: { __chatMgrHost: msg } })),
  };
}

module.exports = { loadPreload, openPage };
