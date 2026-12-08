const { app, BrowserWindow, ipcMain, session, shell, Menu, Tray, nativeImage, nativeTheme, desktopCapturer, screen, dialog, Notification, clipboard, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { SERVICES, SIGN_IN_HOSTS, SHARE } = require('./services');
const { findBrowser, signInWithBrowser, SIGNED_IN_COOKIES } = require('./browser-sign-in');
const { findUpdate, downloadUpdate } = require('./updates');
const { spawn } = require('child_process');

const APP_NAME = 'InboxHub';
// The app was called Chat Manager until 1.11. Its accounts and sign-ins stay
// in that folder, so the new name changes nothing for people who upgrade.
const DATA_FOLDER = 'Chat Manager';
const APP_ID = 'com.local.chatmanager';
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

// Same data folder whether run from source or installed.
app.setName(APP_NAME);

// "Continue with Google" buttons (Google's own button, used by Pinterest and
// many other sites) use Chrome's FedCM account picker when the browser has it.
// Electron has the API but never shows the picker, so the click does nothing.
// Without FedCM, Google opens its normal sign-in popup instead.
app.commandLine.appendSwitch('disable-features', 'FedCm');

// Who makes the app, shown in Help, the About panel and the Help menu.
const DEVELOPER = {
  name: 'Yehia Elassouli',
  email: 'elassoulidev@gmail.com',
  github: 'https://github.com/ElassouliDev',
  linkedin: 'https://www.linkedin.com/in/yehia-elassouli-a47177159/',
  issues: 'https://github.com/ElassouliDev/chat-manager/issues',
};
const RELEASES_PAGE = 'https://github.com/ElassouliDev/chat-manager/releases/latest';
const SUPPORT_MAIL = `mailto:${DEVELOPER.email}?subject=${encodeURIComponent(`${APP_NAME} help`)}`;
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  credits: `Powered by ${DEVELOPER.name}\n${DEVELOPER.email}\n${DEVELOPER.linkedin}`,
  copyright: `\u00a9 ${new Date().getFullYear()} ${DEVELOPER.name}`,
  website: DEVELOPER.github,
});
app.setPath('userData', process.env.CHAT_MANAGER_DATA || path.join(app.getPath('appData'), DATA_FOLDER));

// Windows only shows toast notifications for apps with an AppUserModelID,
// and it must match the installer's appId.
if (IS_WIN) app.setAppUserModelId(APP_ID);

// One copy at a time; opening it again brings the running window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// Earlier versions were called "Multi WhatsApp". Carry their accounts and
// logged-in sessions over so nobody has to scan QR codes again.
function migrateFromOldName() {
  const target = app.getPath('userData');
  if (fs.existsSync(path.join(target, 'accounts.json'))) return;
  for (const old of ['Multi WhatsApp', 'multi-whatsapp']) {
    const src = path.join(app.getPath('appData'), old);
    if (!fs.existsSync(path.join(src, 'accounts.json'))) continue;
    try {
      fs.mkdirSync(target, { recursive: true });
      fs.copyFileSync(path.join(src, 'accounts.json'), path.join(target, 'accounts.json'));
      if (fs.existsSync(path.join(src, 'Partitions'))) {
        fs.cpSync(path.join(src, 'Partitions'), path.join(target, 'Partitions'), {
          recursive: true,
          filter: (p) => !/Singleton|\.lock$|LOCK$/.test(path.basename(p)),
        });
      }
    } catch (err) {
      console.error('Migration from', src, 'failed:', err);
    }
    return;
  }
}
migrateFromOldName();

// Some services refuse unknown browsers, so present ourselves as the
// real Chrome version that Electron ships with.
const osPart = IS_MAC ? 'Macintosh; Intel Mac OS X 10_15_7' : IS_WIN ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
const CHROME_MAJOR = process.versions.chrome.split('.')[0];
// Real Chrome reports only its major version ("Chrome/140.0.0.0").
const CHROME_UA = `Mozilla/5.0 (${osPart}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
app.userAgentFallback = CHROME_UA;

// Pages that stay inside the app; any other link opens in the browser.

// What the chat pages may use: notifications, and microphone/camera for calls.
const ALLOWED_PERMISSIONS = new Set([
  'notifications', 'media', 'mediaKeySystem', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'speaker-selection',
  'display-capture',
]);

// ---------- stored data ----------
const DATA = app.getPath('userData');
const STORE = path.join(DATA, 'accounts.json');
const SETTINGS = path.join(DATA, 'settings.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function loadAccounts() {
  const accounts = readJson(STORE, null);
  if (!accounts) return [{ id: 'acc-' + Date.now(), name: 'Account 1', color: '#25D366', service: 'whatsapp', mutedUntil: 0 }];
  return accounts.map((a) => ({ service: 'whatsapp', mutedUntil: 0, ...a }));
}

const settings = readJson(SETTINGS, {});
const saveSettings = () => writeJson(SETTINGS, settings);

// ---------- theme ----------
// nativeTheme drives prefers-color-scheme for our sidebar and for the
// WhatsApp and Telegram pages (when their own theme is "System default").
const THEMES = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];
nativeTheme.themeSource = THEMES.some((t) => t.id === settings.theme) ? settings.theme : 'system';

const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#111b21' : '#f0f2f5');

function setTheme(theme) {
  if (!THEMES.some((t) => t.id === theme)) return;
  nativeTheme.themeSource = theme;
  settings.theme = theme;
  saveSettings();
  buildMenu();
  updateTray();
  send('theme', theme);
}

nativeTheme.on('updated', () => {
  if (win && !win.isDestroyed()) win.setBackgroundColor(windowBackground());
});

// ---------- notifications for the whole app ----------
// "Mute All Notifications" silences every account at once (no notifications,
// no message sounds, no shaking); calls still come through, as with one muted
// account. "Shake on New Messages" shakes the account's icon and, when you're
// in another app, bounces the Dock icon (Mac) or flashes the taskbar (Windows).
const allMuted = () => settings.muteAll === true;
const shakeOnMessage = () => settings.shakeOnMessage !== false;

function setMuteAll(muted) {
  settings.muteAll = Boolean(muted);
  saveSettings();
  buildMenu();
  updateTray();
  send('mute-all', settings.muteAll);
}

function setShakeOnMessage(enabled) {
  settings.shakeOnMessage = Boolean(enabled);
  saveSettings();
  buildMenu();
  updateTray();
  send('shake-on-message', settings.shakeOnMessage);
}

const notificationMenuItems = () => [
  { label: 'Mute All Notifications', type: 'checkbox', accelerator: 'CmdOrCtrl+Shift+M', checked: allMuted(), click: (item) => setMuteAll(item.checked) },
  { label: 'Shake on New Messages', type: 'checkbox', checked: shakeOnMessage(), click: (item) => setShakeOnMessage(item.checked) },
];

const themeMenuItems = () =>
  THEMES.map((t) => ({
    label: t.label,
    type: 'radio',
    checked: nativeTheme.themeSource === t.id,
    click: () => setTheme(t.id),
  }));

// ---------- window ----------
let win = null;
let tray = null;
let quitting = false;
let status = { total: 0, accounts: [] }; // latest unread info from the window

// Started by "Open at login": stay in the tray until the user opens the window.
const startHidden = process.argv.includes('--hidden') || (IS_MAC && app.getLoginItemSettings().wasOpenedAtLogin);

// Which service each account session belongs to, for the link rules below.
const serviceBySession = new Map();

// Google refuses to sign in inside apps ("This browser or app may not be
// secure"), for Gmail and Google Chat and for "Continue with Google" on
// LinkedIn, Teams, Slack and the rest. When it does, the sign-in moves to a
// real browser (browser-sign-in.js) and the result comes back into the account.
const isGoogleSignIn = (url) => Boolean(url) && onHost(url, ['accounts.google.com']);
// Google's refusal page ("This browser or app may not be secure") lives at
// addresses like /v3/signin/rejected or /signin/v2/deniedsigninrejected.
const isGoogleRefusal = (url) => isGoogleSignIn(url) && /rejected/i.test(url);
const REFUSAL_TEXT = /may not be secure|browser or app/i;

const signingIn = new WeakSet(); // sessions with a browser sign-in under way

// Explains, opens the browser, and reports problems. Resolves to the result of
// signInWithBrowser, or 'cancelled' / 'busy'.
async function runBrowserSignIn(ses, parent, reason) {
  if (signingIn.has(ses)) return 'busy';
  signingIn.add(ses);
  try {
    const browser = findBrowser();
    if (!browser) {
      await dialog.showMessageBox(parent, {
        type: 'info',
        message: 'No browser for the Google sign-in',
        detail:
          `${APP_NAME} does the Google sign-in in Google Chrome, Microsoft Edge or Brave, but none of them is installed. ` +
          'Install one of them and try again, or sign in to this service with its own email and password instead of Google.',
      });
      return 'no-browser';
    }
    // Asked once: after "Don't ask again" the browser opens straight away.
    if (!settings.browserSignInNoAsk) {
      const { response, checkboxChecked } = await dialog.showMessageBox(parent, {
        type: 'info',
        buttons: [`Sign in with ${browser.name}`, 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        message: reason,
        detail:
          `${APP_NAME} will open Google\u2019s sign-in in a private ${browser.name} window. Sign in there as usual. ` +
          `A few seconds after you\u2019re signed in, ${browser.name} closes by itself and you\u2019re signed in here.\n\n` +
          `The window uses a temporary profile that is deleted afterwards; your own ${browser.name} profile isn\u2019t touched.`,
        checkboxLabel: 'Don\u2019t ask again',
      });
      if (response !== 0) return 'cancelled';
      if (checkboxChecked) {
        settings.browserSignInNoAsk = true;
        saveSettings();
      }
    }
    const result = await signInWithBrowser(ses, { workDir: path.join(DATA, 'browser-sign-in') });
    if (result === 'signed-in') {
      // Back to InboxHub, where the account carries on signed in.
      if (parent && parent !== win && !parent.isDestroyed()) parent.focus();
      else showWindow({ steal: true });
    } else if (result === 'failed') {
      await dialog.showMessageBox(parent, {
        type: 'warning',
        message: 'The sign-in didn\u2019t come through',
        detail: `Signing in with ${browser.name} didn\u2019t finish. Try again, or use the service\u2019s own email and password.`,
      });
    }
    return result;
  } finally {
    signingIn.delete(ses);
  }
}

// Where a Google sign-in page goes once you're signed in, if it says.
function continueUrl(url) {
  let next = '';
  try {
    next = new URL(url).searchParams.get('continue') || '';
  } catch {}
  return /^https:/.test(next) ? next : '';
}

// Google refused inside a tab or popup: offer the browser, then go back to
// where the sign-in started (the account chooser, Gmail, ...).
async function offerBrowserSignIn(contents, url) {
  const parent = BrowserWindow.fromWebContents(contents) || win;
  const result = await runBrowserSignIn(contents.session, parent, 'Google doesn\u2019t allow signing in inside apps');
  if (result !== 'signed-in' || contents.isDestroyed()) return;
  const next = continueUrl(url);
  if (next) contents.loadURL(next).catch(() => {});
  else if (contents.getType() === 'webview') contents.goBack();
  else contents.close();
  const host = BrowserWindow.fromWebContents(contents);
  if (host && host !== win) host.focus();
  else showWindow({ steal: true });
}

// Watch account pages and the popups they open (they share the account's session).
function watchForGoogleRefusal(contents) {
  const isAccount = () => serviceBySession.has(contents.session);
  const check = (url) => {
    if (!isAccount() || !isGoogleSignIn(url)) return;
    if (isGoogleRefusal(url)) return offerBrowserSignIn(contents, url);
    // Same page at an address we don't know: recognise it by its text.
    setTimeout(() => {
      if (contents.isDestroyed() || !isGoogleSignIn(contents.getURL())) return;
      contents
        .executeJavaScript('document.body ? document.body.innerText.slice(0, 2000) : ""')
        .then((text) => {
          if (REFUSAL_TEXT.test(text) && /couldn.t sign you in/i.test(text)) offerBrowserSignIn(contents, contents.getURL());
        })
        .catch(() => {});
    }, 1500);
  };
  contents.on('did-navigate', (_e, url) => check(url));
  contents.on('did-navigate-in-page', (_e, url, isMainFrame) => isMainFrame && check(url));
}

// Since Google always refuses in-app, an account that isn't signed in to
// Google goes to the browser before Google's sign-in form even loads.
// Pages that ask for a password or an account; consent and account pages of a
// signed-in session never get here (see holdForBrowserSignIn).
const GOOGLE_CREDENTIAL_PAGE = /\/(ServiceLogin|AccountChooser)|\/signin(\/|$)|\/o\/oauth2\//i;
const isGoogleCredentialPage = (url) => {
  if (!isGoogleSignIn(url) || isGoogleRefusal(url)) return false;
  try {
    return GOOGLE_CREDENTIAL_PAGE.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

const noAutoBrowser = new WeakSet(); // sessions where the user said no, or the browser sign-in didn't work
const autoSignIn = new WeakMap(); // session -> its browser sign-in under way

async function hasGoogleSignIn(ses) {
  const cookies = await ses.cookies.get({ domain: 'google.com' }).catch(() => []);
  return cookies.some((c) => SIGNED_IN_COOKIES.includes(c.name));
}

// One browser sign-in per session, shared by its tab and its popups. After a
// no or a failure the session goes back to the in-app page and refusal check.
function browserSignInOnce(ses, parent, reason) {
  if (!autoSignIn.has(ses)) {
    const run = runBrowserSignIn(ses, parent, reason)
      .then((result) => {
        if (result !== 'signed-in' && result !== 'busy') noAutoBrowser.add(ses);
        return result;
      })
      .finally(() => autoSignIn.delete(ses));
    autoSignIn.set(ses, run);
  }
  return autoSignIn.get(ses);
}

// Decides what happens to a load of accounts.google.com in an account session.
// Resolves to the webRequest answer: {} lets the load go on.
async function holdForBrowserSignIn(ses, { url, resourceType, webContents: contents }) {
  if (resourceType !== 'mainFrame' || !contents || contents.isDestroyed()) return {};
  if (noAutoBrowser.has(ses) || !isGoogleCredentialPage(url)) return {};
  if (await hasGoogleSignIn(ses)) return {};
  const svc = serviceBySession.get(ses);
  const parent = BrowserWindow.fromWebContents(contents) || win;
  const result = await browserSignInOnce(ses, parent, `Sign in to Google for ${svc.label}`);
  if (result !== 'signed-in' || contents.isDestroyed()) return {};
  const host = BrowserWindow.fromWebContents(contents);
  if (host && host !== win) host.focus();
  else showWindow({ steal: true });
  // Gmail and Google Chat: go straight to where the sign-in was headed.
  if (contents.getType() === 'webview' && (svc === SERVICES.gmail || svc === SERVICES.googlechat)) {
    contents.loadURL(continueUrl(url) || svc.url).catch(() => {});
    return { cancel: true };
  }
  // Popups ("Continue with Google") and other sites: the held page now loads
  // with Google's cookies in the same window, so the account chooser and
  // consent finish in-app and the popup keeps its link to the site.
  return {};
}

// ---------- microphone and camera on macOS ----------
// macOS asks once per app whether it may use the microphone and the camera.
// It ties the answer to the app's signature, so after an update or a rename
// it can block InboxHub without asking again; pages then only say "Allow
// microphone". Ask macOS first, and when it blocks, say how to fix it.
const MEDIA_KINDS = { audio: 'microphone', video: 'camera' };
const MEDIA_SETTINGS = { microphone: 'Privacy_Microphone', camera: 'Privacy_Camera' };
let mediaFixOpen = false;

async function macMediaAccess(mediaTypes) {
  const kinds = [...new Set(mediaTypes.map((t) => MEDIA_KINDS[t]).filter(Boolean))];
  for (const kind of kinds) {
    let status = systemPreferences.getMediaAccessStatus(kind);
    if (status === 'not-determined') status = (await systemPreferences.askForMediaAccess(kind)) ? 'granted' : 'denied';
    if (status !== 'granted') {
      offerMediaFix(kind);
      return false;
    }
  }
  return true;
}

// Forgets InboxHub's microphone and camera answers, then restarts so macOS asks again.
function resetMediaAccessAndRestart() {
  const { execFileSync } = require('child_process');
  for (const service of ['Microphone', 'Camera']) {
    try {
      execFileSync('/usr/bin/tccutil', ['reset', service, APP_ID], { stdio: 'ignore' });
    } catch {}
  }
  app.relaunch();
  app.exit(0);
}

async function offerMediaFix(kind) {
  if (mediaFixOpen) return;
  mediaFixOpen = true;
  try {
    const use = kind === 'camera' ? 'video calls and video messages' : 'voice messages and calls';
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message: `macOS is blocking the ${kind} for ${APP_NAME}`,
      detail:
        `${APP_NAME} needs the ${kind} for ${use}.\n\n` +
        `Open System Settings \u2192 Privacy & Security \u2192 ${kind === 'camera' ? 'Camera' : 'Microphone'} and turn on ${APP_NAME}.\n\n` +
        `If ${APP_NAME} is already on there, or isn\u2019t in the list, choose \u201cAsk Again\u201d: ${APP_NAME} restarts and macOS asks you. Choose Allow.`,
      buttons: ['Open System Settings', 'Ask Again (restarts the app)', 'Not Now'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${MEDIA_SETTINGS[kind]}`);
    else if (response === 1) resetMediaAccessAndRestart();
  } finally {
    mediaFixOpen = false;
  }
}

async function confirmMediaReset() {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: 'Fix microphone and camera access?',
    detail:
      `If voice messages, calls or video don\u2019t work, ${APP_NAME} can make macOS forget its microphone and camera answers. ` +
      `${APP_NAME} then restarts, and macOS asks again the next time a page needs them. Choose Allow.`,
    buttons: ['Restart and Ask Again', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) resetMediaAccessAndRestart();
}

function configurePartition(partition, service) {
  const ses = session.fromPartition(partition);
  serviceBySession.set(ses, SERVICES[service] || SERVICES.whatsapp);
  ses.setUserAgent(CHROME_UA);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    // whatsapp://, tg://, fb-messenger:// and mailto: links ask to open another app.
    if (permission === 'openExternal' && wc && details && details.externalURL && offerShare(wc, details.externalURL)) return cb(false);
    if (!ALLOWED_PERMISSIONS.has(permission)) return cb(false);
    // Microphone and camera also need macOS's own permission for InboxHub.
    if (permission === 'media' && IS_MAC) {
      macMediaAccess((details && details.mediaTypes) || []).then(cb, () => cb(false));
      return;
    }
    cb(true);
  });
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
  // onBeforeRequest, not will-navigate: it also sees loadURL, server redirects and a popup's first page, and can hold the load.
  ses.webRequest.onBeforeRequest({ urls: ['https://accounts.google.com/*'] }, (details, callback) => {
    holdForBrowserSignIn(ses, details).then(callback, () => callback({}));
  });
  // Screen sharing in calls. On macOS 15+ the system picker lets you choose a
  // window or screen; elsewhere the main screen is shared.
  ses.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          if (!sources.length) return callback({});
          callback(IS_WIN ? { video: sources[0], audio: 'loopback' } : { video: sources[0] });
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );
}

function createWindow() {
  win = new BrowserWindow({
    width: 1300,
    height: 850,
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: APP_NAME,
    backgroundColor: windowBackground(),
    icon: IS_MAC ? undefined : path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => {
    if (!startHidden) win.show();
  });

  // Closing the window only hides it. Chats keep running in the background
  // so notifications and calls still arrive; quit from the tray or menu.
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (IS_WIN && tray && !settings.trayHintShown) {
      tray.displayBalloon({
        iconType: 'info',
        title: `${APP_NAME} is still running`,
        content: 'You will keep getting messages and calls. Right-click this icon to quit.',
      });
      settings.trayHintShown = true;
      saveSettings();
    }
  });
  win.on('focus', () => win.flashFrame(false));
}

function showWindow({ steal = false } = {}) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (IS_MAC && steal) app.focus({ steal: true });
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// ---------- updates ----------
// Looks for a newer version on GitHub Releases: at start-up, then every few
// hours while the app runs, and whenever you choose "Check for Updates…".
// A new version is offered in a dialog. On Windows, "Install Update" downloads
// the installer inside the app, runs it silently and restarts InboxHub; every
// account stays signed in. Mac apps that aren't signed by Apple can't replace
// themselves, so on a Mac "Download" gets the installer in the browser.
const UPDATE_CHECK = { firstDelayMs: 15 * 1000, everyMs: 6 * 60 * 60 * 1000 };
let updateTimer = null;
let checkingUpdates = false;
let offeredVersion = ''; // shown once per run by the automatic check
let installingUpdate = false;
const SELF_INSTALL = IS_WIN && app.isPackaged;

const autoUpdateCheck = () => settings.autoUpdateCheck !== false;

function setAutoUpdateCheck(enabled) {
  settings.autoUpdateCheck = enabled;
  saveSettings();
  scheduleUpdateChecks();
  buildMenu();
  updateTray();
}

function scheduleUpdateChecks() {
  clearTimeout(updateTimer);
  updateTimer = null;
  if (!autoUpdateCheck()) return;
  const run = () => {
    checkForUpdates({ manual: false }).finally(() => {
      if (autoUpdateCheck()) updateTimer = setTimeout(run, UPDATE_CHECK.everyMs);
    });
  };
  updateTimer = setTimeout(run, UPDATE_CHECK.firstDelayMs);
}

// The release notes, short enough for a dialog.
function shortNotes(notes) {
  const text = notes.replace(/\r/g, '').replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > 700 ? `${text.slice(0, 700).trimEnd()}…` : text;
}

function showUpdateProgress(info) {
  if (win && !win.isDestroyed()) win.setProgressBar(info.done || info.failed ? -1 : info.fraction || 0);
  send('update-progress', info);
}

// Windows: download the installer here, check it, run it silently and quit.
// The installer replaces this copy (accounts stay) and starts InboxHub again.
async function installUpdate(update) {
  if (installingUpdate) return;
  installingUpdate = true;
  let lastPercent = -1;
  showUpdateProgress({ version: update.version, percent: 0, fraction: 0 });
  try {
    const file = await downloadUpdate(update, path.join(app.getPath('temp'), `${APP_NAME}-update`), (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent === lastPercent) return;
      lastPercent = percent;
      showUpdateProgress({ version: update.version, percent, fraction });
    });
    showUpdateProgress({ version: update.version, done: true });
    // /S: no installer windows. --updated: an update, not a fresh install.
    // --force-run: start InboxHub again when it's done.
    spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 800);
  } catch (err) {
    console.error('Update install failed:', err);
    installingUpdate = false;
    showUpdateProgress({ version: update.version, failed: true });
    const { response } = await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
      type: 'warning',
      title: 'Update failed',
      message: `${APP_NAME} ${update.version} couldn’t be installed`,
      detail: `${err.message || err}\n\nCheck your internet connection and try again, or download it with your browser.`,
      buttons: ['Try Again', 'Download in Browser', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 0) installUpdate(update);
    else if (response === 1) shell.openExternal(update.download);
  }
}

async function offerUpdate(update, { manual }) {
  if (installingUpdate) return;
  const parent = win && !win.isDestroyed() && win.isVisible() ? win : undefined;
  const notes = shortNotes(update.notes);
  const { response } = await dialog.showMessageBox(parent, {
    type: 'info',
    buttons: [SELF_INSTALL ? 'Install Update' : 'Download', 'Release Notes', manual ? 'Later' : 'Remind Me Later', 'Skip This Version'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: 'Update available',
    message: `${APP_NAME} ${update.version} is available`,
    detail:
      `You have version ${app.getVersion()}.\n\n` +
      (notes ? `What’s new:\n${notes}\n\n` : '') +
      (SELF_INSTALL
        ? `“Install Update” downloads it here and restarts ${APP_NAME} to install it: `
        : `“Download” saves ${update.file} with your browser. Open it and install it over this copy: `) +
      'your accounts and sign-ins stay as they are.',
  });
  if (response === 0) {
    if (SELF_INSTALL) installUpdate(update);
    else shell.openExternal(update.download);
  }
  else if (response === 1) shell.openExternal(update.page);
  else if (response === 3) {
    settings.skippedVersion = update.version;
    saveSettings();
  }
}

// manual: chosen from a menu, so always answer, also when there is nothing new
// or GitHub can't be reached. The automatic check stays quiet then.
async function checkForUpdates({ manual }) {
  if (checkingUpdates) return;
  checkingUpdates = true;
  try {
    const update = await findUpdate(app.getVersion());
    const parent = win && !win.isDestroyed() && win.isVisible() ? win : undefined;
    if (!update) {
      if (manual) {
        await dialog.showMessageBox(parent, {
          type: 'info',
          title: 'No update',
          message: 'You’re up to date',
          detail: `${APP_NAME} ${app.getVersion()} is the newest version.`,
        });
      }
      return;
    }
    if (!manual && (update.version === settings.skippedVersion || update.version === offeredVersion)) return;
    offeredVersion = update.version;
    // In the tray with the window closed: a notification, so nothing pops up
    // over other apps. Clicking it opens the window and the dialog.
    if (!manual && !parent && Notification.isSupported()) {
      const note = new Notification({
        title: `${APP_NAME} ${update.version} is available`,
        body: 'Click to see what’s new and download it.',
      });
      note.on('click', () => {
        showWindow({ steal: true });
        offerUpdate(update, { manual: true });
      });
      note.show();
      return;
    }
    await offerUpdate(update, { manual });
  } catch (err) {
    console.error('Update check failed:', err);
    if (manual) {
      await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
        type: 'warning',
        title: 'Update check failed',
        message: 'Couldn’t check for updates',
        detail: 'GitHub couldn’t be reached. Check your internet connection and try again, or look at the releases page.',
        buttons: ['OK', 'Open Releases Page'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }).then(({ response }) => response === 1 && shell.openExternal(RELEASES_PAGE));
    }
  } finally {
    checkingUpdates = false;
  }
}

const updateMenuItems = () => [
  { label: 'Check for Updates…', click: () => checkForUpdates({ manual: true }) },
  { label: 'Check for Updates Automatically', type: 'checkbox', checked: autoUpdateCheck(), click: (item) => setAutoUpdateCheck(item.checked) },
];

// ---------- menus ----------
// One line per account, as the window lists them: "Work · WhatsApp (3)".
const accountLabel = (a) =>
  `${a.name} · ${a.label}${a.unread > 0 ? `  (${a.unread > 99 ? '99+' : a.unread})` : a.unread < 0 ? '  •' : ''}${a.muted ? '  — muted' : ''}`;

// The accounts you added, under their group names; the first nine get Cmd/Ctrl+1-9.
function accountMenuItems() {
  if (!status.accounts.length) return [{ label: 'No accounts yet', enabled: false }];
  const items = [];
  let group = null;
  status.accounts.forEach((a, i) => {
    if ((a.group || '') !== (group || '')) {
      if (items.length) items.push({ type: 'separator' });
      if (a.group) items.push({ label: a.group, enabled: false });
      group = a.group || null;
    }
    items.push({
      label: accountLabel(a),
      type: 'checkbox',
      checked: a.id === status.activeId,
      accelerator: i < 9 ? `CmdOrCtrl+${i + 1}` : undefined,
      click: () => {
        showWindow();
        send('switch-to', a.id);
      },
    });
  });
  return items;
}

// Rebuilding the menu bar only when what it shows changed.
let accountMenuKey = '';
function refreshAccountMenu() {
  const key = JSON.stringify([status.activeId, status.accounts.map((a) => [a.id, a.name, a.label, a.group, a.muted, a.unread])]);
  if (key === accountMenuKey) return;
  accountMenuKey = key;
  buildMenu();
}

function buildMenu() {
  const template = [
    ...(IS_MAC
      ? [{
          label: APP_NAME,
          submenu: [
            { role: 'about' },
            ...updateMenuItems(),
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add Account', accelerator: 'CmdOrCtrl+N', click: () => send('add-account') },
        { label: 'Reload Current Account', accelerator: 'CmdOrCtrl+R', click: () => send('reload-current') },
        { type: 'separator' },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+W', click: () => win && win.hide() },
        ...(IS_MAC ? [] : [{ label: 'Quit', accelerator: 'Ctrl+Q', click: () => app.quit() }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Accounts',
      submenu: [
        ...accountMenuItems(),
        { type: 'separator' },
        { label: 'Add Account…', click: () => { showWindow(); send('add-account'); } },
        { type: 'separator' },
        ...notificationMenuItems(),
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Theme', submenu: themeMenuItems() },
        { type: 'separator' },
        { role: 'toggleDevTools' }, { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: `${APP_NAME} Help`, accelerator: IS_MAC ? 'Cmd+Shift+/' : 'F1', click: () => { showWindow(); send('show-help'); } },
        { label: `Email ${DEVELOPER.name}\u2026`, click: () => shell.openExternal(SUPPORT_MAIL) },
        { label: `${DEVELOPER.name} on LinkedIn`, click: () => shell.openExternal(DEVELOPER.linkedin) },
        { label: 'Report a Problem on GitHub', click: () => shell.openExternal(DEVELOPER.issues) },
        ...(IS_MAC ? [{ type: 'separator' }, { label: 'Fix Microphone and Camera Access\u2026', click: () => confirmMediaReset() }] : []),
        ...(IS_MAC ? [] : [{ type: 'separator' }, ...updateMenuItems(), { type: 'separator' }, { label: `About ${APP_NAME}`, click: () => { showWindow(); send('show-help'); } }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isOpenAtLogin() {
  return app.getLoginItemSettings().openAtLogin;
}

function setOpenAtLogin(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, args: ['--hidden'] });
}

function createTray() {
  let image;
  if (IS_MAC) {
    image = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
    image.setTemplateImage(true);
  } else {
    image = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 32, height: 32 });
  }
  tray = new Tray(image);
  tray.setToolTip(APP_NAME);
  // Windows: left click opens the window; right click shows the menu.
  if (!IS_MAC) tray.on('click', () => showWindow());
  updateTray();
}

function updateTray() {
  if (!tray) return;
  const accountItems = status.accounts.map((a) => ({
    label: accountLabel(a),
    click: () => {
      showWindow();
      send('switch-to', a.id);
    },
  }));
  const menu = Menu.buildFromTemplate([
    { label: `Open ${APP_NAME}`, click: () => showWindow() },
    ...(accountItems.length ? [{ type: 'separator' }, ...accountItems] : []),
    { type: 'separator' },
    ...notificationMenuItems(),
    { type: 'separator' },
    { label: 'Theme', submenu: themeMenuItems() },
    { label: 'Open at login', type: 'checkbox', checked: isOpenAtLogin(), click: (item) => setOpenAtLogin(item.checked) },
    { label: 'Check for Updates…', click: () => checkForUpdates({ manual: true }) },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(
    (status.total > 0 ? `${APP_NAME} — ${status.total} unread` : APP_NAME) + (allMuted() ? ' (notifications muted)' : ''),
  );
  if (IS_MAC) tray.setTitle(status.total > 0 ? String(status.total) : status.dot ? '•' : '');
}

// ---------- chat pages ----------
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};
const onHost = (url, hosts) => {
  const host = hostOf(url);
  return hosts.some((h) => host === h || host.endsWith('.' + h));
};

// A page may stay inside the app when it belongs to the account's own service
// or is a common sign-in page. Services with company sign-in (sso) may go anywhere.
function staysInApp(svc, url) {
  if (!svc || svc.sso) return true;
  return onHost(url, [...(svc.hosts || []), ...SIGN_IN_HOSTS]);
}

// Sign-in popups ("Continue with Google", Microsoft login) open in a small
// window inside the app, in the account's own session.
const isSignInPopup = (url) => onHost(url, SIGN_IN_HOSTS);

// A service's own windows (call windows such as Messenger's, "open in new
// window" for a mail or chat) also stay inside the app, in the same session.
const isOwnWindow = (svc, url) => url === 'about:blank' || Boolean(svc && onHost(url, svc.hosts || []));

// "Share on WhatsApp", "Share on X", wa.me and mailto: links: the window asks
// which of your accounts should send it, instead of opening the browser.
// A service's own share pages stay with it (a Facebook account sharing on Facebook).
function offerShare(contents, url) {
  const share = SHARE.shareFromLink(url);
  if (!share) return false;
  const svc = serviceBySession.get(contents.session);
  // Judged by the share link itself, which may sit inside a redirect page on the account's own site.
  if (svc && /^https?:/.test(share.link) && onHost(share.link, svc.hosts || [])) return false;
  showWindow({ steal: true });
  send('share', share);
  return true;
}

app.on('web-contents-created', (_e, contents) => {
  watchForGoogleRefusal(contents);
  if (contents.getType() === 'window') {
    // Keep background accounts fully awake so their messages and calls arrive on time.
    contents.on('will-attach-webview', (_ev, webPreferences) => {
      webPreferences.backgroundThrottling = false;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
    });
    // A window an account opened (a sign-in, a call, or a site's redirect page)
    // that heads for a share link: ask which account sends it instead. A window
    // that was only passing through closes again.
    if (serviceBySession.has(contents.session)) {
      const catchShare = (ev, url) => {
        if (!offerShare(contents, url)) return;
        ev.preventDefault();
        const passingThrough = contents.navigationHistory.length() <= 1 || !/^https?:/.test(contents.getURL());
        const host = BrowserWindow.fromWebContents(contents);
        if (passingThrough && host && host !== win) host.close();
      };
      contents.on('will-navigate', catchShare);
      contents.on('will-redirect', (ev, url, _inPlace, isMainFrame) => isMainFrame && catchShare(ev, url));
    }
    // Windows opened from a chat (sign-in, calls) send further links to the browser.
    contents.setWindowOpenHandler(({ url }) => {
      if (serviceBySession.has(contents.session) && offerShare(contents, url)) return { action: 'deny' };
      if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    return;
  }
  if (contents.getType() !== 'webview') return;
  const svc = () => serviceBySession.get(contents.session);

  // Links that open a new window go to the default browser, except sign-in
  // popups and the service's own windows (calls, pop-outs).
  contents.setWindowOpenHandler(({ url }) => {
    if (offerShare(contents, url)) return { action: 'deny' };
    if (isSignInPopup(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true } };
    }
    if (isOwnWindow(svc(), url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 720, autoHideMenuBar: true } };
    }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Links that would take the account to another site open in the browser instead.
  // A server redirect to a share link (a site's redirect page opened in the tab).
  contents.on('will-redirect', (ev, url, _inPlace, isMainFrame) => {
    if (isMainFrame && offerShare(contents, url)) ev.preventDefault();
  });
  contents.on('will-navigate', (ev, url) => {
    if (offerShare(contents, url)) {
      ev.preventDefault();
      return;
    }
    if (!staysInApp(svc(), url)) {
      ev.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
});

// ---------- messages from the window ----------
ipcMain.handle('accounts:load', () => {
  const accounts = loadAccounts();
  accounts.forEach((a) => configurePartition(`persist:${a.id}`, a.service));
  return {
    accounts,
    platform: process.platform,
    version: app.getVersion(),
    developer: DEVELOPER,
    theme: nativeTheme.themeSource,
    muteAll: allMuted(),
    shakeOnMessage: shakeOnMessage(),
    userAgent: CHROME_UA,
    webviewPreload: pathToFileURL(path.join(__dirname, 'webview-preload.js')).href,
  };
});

ipcMain.handle('accounts:save', (_e, accounts) => {
  accounts.forEach((a) => configurePartition(`persist:${a.id}`, a.service));
  writeJson(STORE, accounts);
});

ipcMain.handle('accounts:wipe', async (_e, id) => {
  // Log the removed account out for good by deleting its stored session.
  await session.fromPartition(`persist:${id}`).clearStorageData();
});

ipcMain.on('badge:set', (_e, next) => {
  status = next;
  const { total, dot } = next;
  if (IS_MAC) app.dock.setBadge(total > 0 ? String(total) : dot ? '•' : '');
  else app.setBadgeCount(total);
  if (IS_WIN && win) {
    // The Windows taskbar has no badge API, so draw the count as an overlay.
    const overlay = next.overlay ? nativeImage.createFromDataURL(next.overlay) : null;
    win.setOverlayIcon(overlay, total > 0 ? `${total} unread` : '');
    if (total > 0 && !win.isFocused()) win.flashFrame(true);
  }
  if (win) win.setTitle(total > 0 ? `(${total}) ${APP_NAME}` : APP_NAME);
  updateTray();
  refreshAccountMenu();
});

ipcMain.on('window:focus', () => showWindow());

ipcMain.on('mute-all:set', (_e, muted) => setMuteAll(muted));

// A message arrived while you're in another app (or the window is in the
// tray): bounce the Dock icon once (Mac) or flash the taskbar button until
// you come back (Windows). The window has already checked the mute settings.
ipcMain.on('attention', () => {
  if (!win || win.isDestroyed() || allMuted() || !shakeOnMessage()) return;
  if (win.isVisible() && win.isFocused()) return;
  if (IS_MAC) app.dock.bounce('informational');
  else win.flashFrame(true);
});

// "Sign in to Google with browser" from an account's menu.
ipcMain.handle('account:google-sign-in', (_e, id) =>
  runBrowserSignIn(session.fromPartition(`persist:${id}`), win, 'Sign in to Google in your browser'),
);
ipcMain.on('theme:set', (_e, theme) => setTheme(theme));
ipcMain.on('updates:check', () => checkForUpdates({ manual: true }));
// The share picker: copy the message, or open the link the usual way.
ipcMain.on('clipboard:write', (_e, text) => clipboard.writeText(String(text || '')));
ipcMain.on('link:open', (_e, url) => {
  if (/^(https?|mailto|whatsapp|tg|fb-messenger):/i.test(String(url || ''))) shell.openExternal(url);
});

// ---------- incoming-call popup ----------
// A small always-on-top window in the corner of the screen, like the WhatsApp
// and Telegram desktop apps. It appears without taking focus, even while the
// main window is hidden in the tray.
const CALL_POPUP = { width: 372, height: 162, margin: 12, timeoutMs: 60 * 1000 };
let callWin = null;
let currentCall = null;
let callTimer = null;

function placeCallPopup() {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const x = workArea.x + workArea.width - CALL_POPUP.width - CALL_POPUP.margin;
  // Top-right on Mac (below the menu bar), bottom-right on Windows (above the taskbar).
  const y = IS_MAC ? workArea.y + CALL_POPUP.margin : workArea.y + workArea.height - CALL_POPUP.height - CALL_POPUP.margin;
  callWin.setBounds({ x, y, width: CALL_POPUP.width, height: CALL_POPUP.height });
}

function showCallPopup(info) {
  currentCall = info;
  if (!callWin || callWin.isDestroyed()) {
    callWin = new BrowserWindow({
      // On macOS a "panel" floats without waking the app, so a hidden main
      // window stays hidden while the popup shows.
      ...(IS_MAC ? { type: 'panel' } : {}),
      width: CALL_POPUP.width,
      height: CALL_POPUP.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: 'Incoming call',
      webPreferences: { preload: path.join(__dirname, 'call-preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    callWin.setAlwaysOnTop(true, 'screen-saver');
    if (IS_MAC) callWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    callWin.on('closed', () => {
      callWin = null;
    });
    callWin.loadFile(path.join(__dirname, 'call.html'));
  }
  placeCallPopup();
  const deliver = () => callWin && !callWin.isDestroyed() && callWin.webContents.send('call:show', info);
  if (callWin.webContents.isLoading()) callWin.webContents.once('did-finish-load', deliver);
  else deliver();
  callWin.showInactive();
  if (IS_MAC) app.dock.bounce('critical');
  if (IS_WIN && win) win.flashFrame(true);
  clearTimeout(callTimer);
  callTimer = setTimeout(hideCallPopup, CALL_POPUP.timeoutMs);
}

function hideCallPopup() {
  clearTimeout(callTimer);
  currentCall = null;
  if (callWin && !callWin.isDestroyed()) callWin.hide();
}

// An account is ringing.
ipcMain.on('call:incoming', (_e, info) => showCallPopup(info));

// The service closed its call notification (answered, declined or missed).
ipcMain.on('call:ended', (_e, accountId) => {
  if (currentCall && currentCall.accountId === accountId) hideCallPopup();
});

// Buttons in the popup.
ipcMain.on('call:action', (_e, action) => {
  const call = currentCall;
  hideCallPopup();
  if (!call) return;
  if (action === 'answer' || action === 'open') {
    showWindow({ steal: true });
    send('call-action', { accountId: call.accountId, action });
  } else if (action === 'decline') {
    send('call-action', { accountId: call.accountId, action });
  }
});

// ---------- app lifecycle ----------
app.on('second-instance', () => showWindow());
app.on('before-quit', () => {
  quitting = true;
});

app.whenReady().then(() => {
  // Installed builds take their icon from the app bundle; this covers `npm start`.
  const devIcon = path.join(__dirname, 'assets', 'icon.png');
  if (IS_MAC && !app.isPackaged && fs.existsSync(devIcon)) app.dock.setIcon(devIcon);
  buildMenu();
  createWindow();
  createTray();
  scheduleUpdateChecks();
});

app.on('activate', () => {
  if (win) showWindow();
});
