// Runs in Google's sign-in pages (accounts.google.com) inside the app, from
// any account, sign-in popups included.
// Google refuses to sign in from apps built on Chrome's engine ("This browser
// or app may not be secure") but accepts Firefox. The main process makes
// these pages report Firefox's name; this removes the Chrome-only extras that
// Firefox doesn't have.
const { webFrame } = require('electron');

webFrame.executeJavaScript(`
  (() => {
    try { delete Navigator.prototype.userAgentData; } catch {}
    try { delete window.chrome; } catch {}
  })();
`);
