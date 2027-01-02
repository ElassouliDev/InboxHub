const { app, BrowserWindow, ipcMain, session, shell, Menu, Tray, nativeImage, nativeTheme, screen, dialog, webContents, Notification, clipboard, systemPreferences, powerMonitor, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { SERVICES, SIGN_IN_HOSTS, SHARE } = require('./services');
const { isCustom, serviceFor, siteHosts, within } = require('./custom-sites');
const { domainNow, findDomain } = require('./site-domain');
const { KINDS, kindsOf, askingOrigin, originOf, cleanSites, sitesOfAccounts, createSitePermissions } = require('./site-permissions');
const { cleanReplies } = require('./reply-list');
const { insertReply, rememberBox } = require('./insert-reply');
const { findBrowser, signInWithBrowser, SIGNED_IN_COOKIES } = require('./browser-sign-in');
const { createStore, isAccountList, isObject, rebuildAccounts } = require('./storage');
const { findUpdate, downloadUpdate } = require('./updates');
const { noWorkHours, cleanWorkHours, renameGroup, keepGroups } = require('./quiet');
const { cleanSetting } = require('./app-settings');
const { setUpBackup } = require('./backup-files');
const { serializeMenu, runMenuItem, watchMenuBarKeys } = require('./app-menu');
const { attachChatMenu, closeChatMenu } = require('./chat-menu');
const { setUpSpelling } = require('./spelling');
const { findShortcut } = require('./find-keys');
const { createScreenShare } = require('./screen-share');
const { appKey, cleanRecent, touchRecent } = require('./account-switching');
const { createSleepCheck } = require('./sleep-check');
const { createAppLock } = require('./app-lock');
const { TO_WINDOW_WHILE_LOCKED, onlyAutomaticChanges } = require('./lock-rules');
const I18N = require('./i18n');
const { named, withRoleWords } = require('./menu-words');
const { createCaptureGuard } = require('./capture-guard');
const { createMedia } = require('./media');
const { setUpAgent } = require('./agent-main');
const { createLocalVoice } = require('./local-voice');
const { isSafePicture, readAtMost } = require('./picture-check');
const { spawn, execFile } = require('child_process');

const { tr, trKey } = I18N;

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
  issues: 'https://github.com/ElassouliDev/InboxHub/issues',
};
const RELEASES_PAGE = 'https://github.com/ElassouliDev/InboxHub/releases/latest';
// "Share InboxHub…": the download page, sent from one of your own accounts.
const SHARE_PAGE = 'https://github.com/ElassouliDev/InboxHub/releases/latest';
const SUPPORT_MAIL = `mailto:${DEVELOPER.email}?subject=${encodeURIComponent(`${APP_NAME} help`)}`;
const setAboutPanel = () => app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  credits: `${tr('Powered by {name}', { name: DEVELOPER.name })}\n${DEVELOPER.email}\n${DEVELOPER.linkedin}`,
  copyright: `\u00a9 ${new Date().getFullYear()} ${DEVELOPER.name}`,
  website: DEVELOPER.github,
});
app.setPath('userData', process.env.CHAT_MANAGER_DATA || path.join(app.getPath('appData'), DATA_FOLDER));

// Windows only shows toast notifications for apps with an AppUserModelID,
// and it must match the installer's appId. Run from the code it needs one of
// its own: Electron makes a Start menu shortcut for it, and Windows would show
// Electron's name and logo for the installed InboxHub.
if (IS_WIN) app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`);

// One copy at a time; opening it again brings the running window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// Earlier versions were called "Multi WhatsApp". Carry their accounts and
// logged-in sessions over so nobody has to scan QR codes again.
function migrateFromOldName() {
  const target = app.getPath('userData');
  // With only the backup left, the accounts come back from that (storage.js).
  if (['accounts.json', 'accounts.json.bak'].some((f) => fs.existsSync(path.join(target, f)))) return;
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

const accountStore = createStore(STORE, isAccountList);
const settingsStore = createStore(SETTINGS, isObject);

function loadAccounts() {
  const firstRun = () => [{ id: 'acc-' + Date.now(), name: tr('Account 1'), color: '#25D366', service: 'whatsapp', mutedUntil: 0 }];
  const accounts = accountStore.load(firstRun, () => {
    const rebuilt = rebuildAccounts(path.join(DATA, 'Partitions'), cleanSites(settings.customSites));
    return rebuilt.length ? rebuilt : firstRun();
  });
  return accounts.map((a) => ({ service: 'whatsapp', mutedUntil: 0, ...a }));
}

const settings = settingsStore.load(() => ({}));
function saveSettings() {
  try {
    settingsStore.save(settings);
  } catch (err) {
    // The choice still applies until the app quits.
    console.error('Could not save settings:', err);
  }
}

// ---------- app lock ----------
// Created before any message handler, so that all of them follow it (app-lock.js).
const appLock = createAppLock({
  settings,
  save: () => settingsStore.save(settings),
  getWindow: () => win,
  isCallPopup: (w) => w === callWin,
  background: () => windowBackground(),
  accountOf: (contents) => accountBySession.get(contents.session),
  isAccount: (id) => accountIds.includes(id),
  frameUsesMedia: (contents) => sleepCheck.frameUsesMedia(contents),
  removeAllAccounts,
  reopen: () => win.loadFile(path.join(__dirname, 'index.html')),
  changed: lockChanged,
  accountsChanged: accountLocksChanged,
});

let afterUnlock = null; // the notification or call that was clicked while locked
let afterAccountUnlock = null; // { id, answer }: a call to answer once its account is unlocked

function lockChanged() {
  if (appLock.isLocked()) {
    afterUnlock = null;
    closeChatMenu();
    // They show names and messages, also in the notification centre.
    shownNotes.forEach((note) => note.close());
    shownNotes.clear();
  }
  refreshCallPopup();
  matchWindowButtons();
  showCounts();
  media.update();
  settingsChanged();
  if (appLock.isLocked()) return;
  const open = afterUnlock;
  afterUnlock = null;
  send('unlocked');
  if (open) open();
}

// Single accounts were locked or unlocked.
function accountLocksChanged() {
  closeChatMenu();
  for (const [key, note] of [...shownNotes]) {
    if (!appLock.isAccountLocked(key.split(':')[0])) continue;
    shownNotes.delete(key);
    note.close();
  }
  refreshCallPopup();
  media.update();
  if (win && win.isFocused() && !appLock.isLocked()) win.webContents.focus(); // the PIN is typed there, not in the page
  settingsChanged();
  if (!afterAccountUnlock || appLock.isAccountLocked(afterAccountUnlock.id)) return;
  const { answer } = afterAccountUnlock;
  afterAccountUnlock = null;
  answer();
}

// Forgot the PIN: signs every account out, deletes its data and empties the
// list. The list goes last, so if anything fails it can be done again.
async function removeAllAccounts() {
  hideCallPopup();
  BrowserWindow.getAllWindows().filter((w) => w !== win && accountBySession.has(w.webContents.session)).forEach((w) => w.destroy());
  await win.loadURL('about:blank'); // closes their pages, which could store something again
  for (const ses of accountBySession.keys()) {
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
  }
  accountStore.save([]);
  savedAccounts = [];
  accountIds = [];
  status = { total: 0, accounts: [] };
  settings.recentAccounts = [];
  settings.workHours = noWorkHours(); // names the groups
  settings.savedReplies = [];
  settings.customSites = {};
  agent.forgetAll();
}

// A message box that waits until InboxHub is unlocked, and closes (as if
// cancelled) when it is locked.
async function showMessage(parent, options) {
  const goOn = await appLock.whenUnlocked();
  if (!goOn || !parent || parent.isDestroyed()) return { response: options.cancelId ?? 0, checkboxChecked: false };
  return dialog.showMessageBox(parent, options); // closed by the lock, as every message box (app-lock.js)
}

const lockItem = () => (appLock.hasPin()
  ? { ...named('Lock InboxHub'), accelerator: 'CmdOrCtrl+L', click: () => appLock.lock() }
  : { ...named('Set Up App Lock\u2026'), click: () => { showWindow(); send('open-settings', 'privacy'); } });

// ---------- settings page ----------
// The Settings page, the menus, the tray and the sidebar all change the same
// settings, through the setters below. Each one ends here, so that wherever a
// setting is changed, the others show it at once.
const workHours = () => cleanWorkHours(settings.workHours) || noWorkHours();
const savedReplies = () => cleanReplies(settings.savedReplies) || [];

const settingsView = () => ({
  language: settings.language || 'system',
  theme: nativeTheme.themeSource,
  openAtLogin: isOpenAtLogin(),
  muteAll: allMuted(),
  shakeOnMessage: shakeOnMessage(),
  pauseVideos: pauseVideos(),
  autoUpdateCheck: autoUpdateCheck(),
  autoInstallUpdates: autoInstallUpdates(),
  workHours: workHours(),
  savedReplies: savedReplies(),
  canOpenAtLogin: IS_MAC || IS_WIN,
  canInstallUpdates: canSelfInstall(),
  hasPin: appLock.hasPin(),
  lockedAccounts: appLock.lockedAccounts(),
  canTouchId: appLock.canTouchId(),
  lockOnSleep: settings.lockOnSleep !== false,
  lockAfter: settings.lockAfter || 'off',
  lockOnHide: settings.lockOnHide === true,
  lockAtStart: settings.lockAtStart !== false,
  lockTouchId: settings.lockTouchId !== false,
});

function settingsChanged() {
  buildMenu();
  updateTray();
  send('settings', settingsView());
}

const SETTING_SETTERS = {
  language: (v) => setLanguage(v),
  theme: (v) => setTheme(v),
  openAtLogin: (v) => setOpenAtLogin(v),
  muteAll: (v) => setMuteAll(v),
  shakeOnMessage: (v) => setShakeOnMessage(v),
  pauseVideos: (v) => {
    settings.pauseVideos = v;
    saveSettings();
    settingsChanged();
    media.update();
  },
  autoUpdateCheck: (v) => setAutoUpdateCheck(v),
  autoInstallUpdates: (v) => setAutoInstallUpdates(v),
  workHours: (v) => setWorkHours(v),
  savedReplies: (v) => {
    settings.savedReplies = v;
    saveSettings();
    settingsChanged();
  },
  ...Object.fromEntries(['lockOnSleep', 'lockAfter', 'lockOnHide', 'lockAtStart', 'lockTouchId'].map((key) => [key, (v) => {
    settings[key] = v;
    saveSettings();
    settingsChanged();
  }])),
};

// From the Settings page or a backup file: only settings we know, with a value that makes sense.
function applySetting(key, value) {
  const clean = cleanSetting(key, value);
  if (clean === undefined || JSON.stringify(clean) === JSON.stringify(settingsView()[key])) return;
  SETTING_SETTERS[key](clean);
}

function setWorkHours(next) {
  settings.workHours = next;
  saveSettings();
  settingsChanged();
}

const settingsItem = () => ({ ...named('Settings\u2026'), accelerator: 'CmdOrCtrl+,', click: () => { showWindow(); send('open-settings'); } });

// ---------- recently used accounts ----------
// Kept for the quick switcher; the first one is opened at the next start.
// Switching accounts happens all the time, so it is written a while after the
// last switch, and when the app quits.
const RECENT_SAVE_MS = 10 * 1000;
let accountIds = []; // the accounts there are now
let recentTimer = null;

function accountShown(id) {
  if (!accountIds.includes(id)) return;
  const recent = cleanRecent(settings.recentAccounts, accountIds);
  if (recent[0] === id) return;
  settings.recentAccounts = touchRecent(recent, id);
  clearTimeout(recentTimer);
  recentTimer = setTimeout(saveRecent, RECENT_SAVE_MS);
}

function saveRecent() {
  if (!recentTimer) return; // nothing new
  clearTimeout(recentTimer);
  recentTimer = null;
  saveSettings();
}

// ---------- language ----------
// The window is translated where it stands (language-switch.js). Loading it
// again would load every account again, and lose calls and half-written messages.
function applyLanguage() {
  const language = I18N.pickLanguage(settings.language, app.getPreferredSystemLanguages());
  I18N.setLanguage({ language, locale: I18N.pickLocale(language, app.getLocaleCountryCode()) });
  setAboutPanel();
}

function setLanguage(language) {
  settings.language = language;
  saveSettings();
  applyLanguage();
  send('language', languageView());
  settingsChanged();
  showCounts();
  appLock.languageChanged();
  if (callWin && !callWin.isDestroyed()) {
    callWin.webContents.once('did-finish-load', refreshCallPopup);
    callWin.webContents.reload();
  }
}

// Asked by every window's preload while it loads, so the first thing on screen
// is already in the right language.
const languageView = () => ({ language: I18N.language, locale: I18N.locale });
ipcMain.on('language:get', (e) => { e.returnValue = languageView(); });

// ---------- theme ----------
// nativeTheme drives prefers-color-scheme for our sidebar and for the
// WhatsApp and Telegram pages (when their own theme is "System default").
const THEMES = [
  { id: 'system', label: trKey('System') },
  { id: 'light', label: trKey('Light') },
  { id: 'dark', label: trKey('Dark') },
];
nativeTheme.themeSource = THEMES.some((t) => t.id === settings.theme) ? settings.theme : 'system';

const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#111b21' : '#f0f2f5');

// The window draws its own title bar (titlebar.js); the system adds only the
// window buttons on top, in the title bar's colours (--side and --text in
// styles.css). The title bar is one pixel higher, for the line below it. The
// lock screen has no title bar: there they are on its plain background.
const TITLE_BAR_HEIGHT = 37;
const windowButtons = () => (IS_MAC
  ? { height: TITLE_BAR_HEIGHT }
  : {
      color: appLock.isLocked() ? windowBackground() : nativeTheme.shouldUseDarkColors ? '#202c33' : '#ffffff',
      symbolColor: nativeTheme.shouldUseDarkColors ? '#e9edef' : '#111b21',
      height: TITLE_BAR_HEIGHT,
    });
function matchWindowButtons() {
  if (!IS_MAC && win && !win.isDestroyed()) win.setTitleBarOverlay(windowButtons());
}

function setTheme(theme) {
  if (!THEMES.some((t) => t.id === theme)) return;
  nativeTheme.themeSource = theme;
  settings.theme = theme;
  saveSettings();
  settingsChanged();
  send('theme', theme);
}

nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(windowBackground());
  matchWindowButtons();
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
  settingsChanged();
  send('mute-all', settings.muteAll);
}

function setShakeOnMessage(enabled) {
  settings.shakeOnMessage = Boolean(enabled);
  saveSettings();
  settingsChanged();
  send('shake-on-message', settings.shakeOnMessage);
}

// ---------- videos and sound (media.js) ----------
const pauseVideos = () => settings.pauseVideos !== false;
let inTray = false; // the window was closed; the app goes on
const media = createMedia({
  pages: () => webContents.getAllWebContents()
    .filter((c) => !c.isDestroyed() && c.getType() === 'webview' && accountBySession.has(c.session))
    .map((contents) => ({ id: accountBySession.get(contents.session), contents })),
  shown: () => (inTray || appLock.isLocked() || appLock.isAccountLocked(status.activeId) ? null : status.activeId),
  enabled: pauseVideos,
  changed: (ids) => send('playing', ids),
});
ipcMain.handle('sound:stop', (_e, id) => media.stop(id));

const notificationMenuItems = () => [
  { ...named('Mute All Notifications'), type: 'checkbox', accelerator: 'CmdOrCtrl+Shift+M', checked: allMuted(), click: (item) => setMuteAll(item.checked) },
  { ...named('Shake on New Messages'), type: 'checkbox', checked: shakeOnMessage(), click: (item) => setShakeOnMessage(item.checked) },
  ...workHoursMenuItems(),
];

// Outside work hours: "Quiet until Mon 09:00", and a way to turn notifications
// on anyway. The window works this out (work-hours.js) and sends it with the counts.
function workHoursMenuItems() {
  const { note, action } = status.workHours || {};
  if (!note) return [];
  return [
    { type: 'separator' },
    { label: note, enabled: false },
    action === 'follow'
      ? { ...named('Follow Work Hours Again'), click: () => send('work-hours-on', false) }
      : { ...named('Turn On Until Next Work Period'), click: () => send('work-hours-on', true) },
  ];
}

const themeMenuItems = () =>
  THEMES.map((t) => ({
    ...named(t.label),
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
const accountBySession = new Map(); // session -> account id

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
  if (!(await appLock.whenUnlocked())) return 'cancelled';
  if (signingIn.has(ses)) return 'busy';
  signingIn.add(ses);
  try {
    const browser = findBrowser();
    if (!browser) {
      await showMessage(parent, {
        type: 'info',
        message: tr('No browser for the Google sign-in'),
        detail:
          tr('InboxHub does the Google sign-in in Google Chrome, Microsoft Edge or Brave, but none of them is installed. Install one of them and try again, or sign in to this service with its own email and password instead of Google.'),
      });
      return 'no-browser';
    }
    // Asked once: after "Don't ask again" the browser opens straight away.
    if (!settings.browserSignInNoAsk) {
      const { response, checkboxChecked } = await showMessage(parent, {
        type: 'info',
        buttons: [tr('Sign in with {browser}', { browser: browser.name }), tr('Cancel')],
        defaultId: 0,
        cancelId: 1,
        message: reason,
        detail:
          `${tr('InboxHub will open Google\u2019s sign-in in a private {browser} window. Sign in there as usual. A few seconds after you\u2019re signed in, {browser} closes by itself and you\u2019re signed in here.', { browser: browser.name })}\n\n` +
          tr('The window uses a temporary profile that is deleted afterwards; your own {browser} profile isn\u2019t touched.', { browser: browser.name }),
        checkboxLabel: tr('Don\u2019t ask again'),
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
      await showMessage(parent, {
        type: 'warning',
        message: tr('The sign-in didn\u2019t come through'),
        detail: tr('Signing in with {browser} didn\u2019t finish. Try again, or use the service\u2019s own email and password.', { browser: browser.name }),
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
  const result = await runBrowserSignIn(contents.session, parent, tr('Google doesn\u2019t allow signing in inside apps'));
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
  const result = await browserSignInOnce(ses, parent, tr('Sign in to Google for {service}', { service: svc.label }));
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

// Windows never asks: desktop apps get the microphone and camera only while
// Settings > Privacy & security > Microphone (Camera) allows it, including
// "Let desktop apps access your microphone". Blocked, a page still gets a
// microphone, but it records silence. So check, and say where to fix it.
const WIN_MEDIA_SETTINGS = { microphone: 'ms-settings:privacy-microphone', camera: 'ms-settings:privacy-webcam' };

function winMediaAccess(mediaTypes) {
  const kinds = [...new Set(mediaTypes.map((t) => MEDIA_KINDS[t]).filter(Boolean))];
  for (const kind of kinds) {
    let status = 'granted';
    try {
      status = systemPreferences.getMediaAccessStatus(kind);
    } catch {}
    if (status === 'denied' || status === 'restricted') {
      offerMediaFix(kind);
      return;
    }
  }
}

// First launch on Windows: check the microphone once, so a blocked one is
// fixed before the first voice message. "unknown" (older Windows) is left alone.
function checkMicrophoneOnFirstLaunch() {
  if (!IS_WIN || settings.micCheckedOnce) return;
  settings.micCheckedOnce = true;
  saveSettings();
  let status = 'granted';
  try {
    status = systemPreferences.getMediaAccessStatus('microphone');
  } catch {}
  if (status === 'denied' || status === 'restricted') offerMediaFix('microphone');
}

// For the sentences below.
const deviceWords = (kind) => (kind === 'camera'
  ? { device: tr('camera'), name: tr('Camera'), use: tr('video calls and video messages') }
  : { device: tr('microphone'), name: tr('Microphone'), use: tr('voice messages and calls') });

async function offerWinMediaFix(kind, { silent = false } = {}) {
  const words = deviceWords(kind);
  const { response } = await showMessage(win, {
    type: 'warning',
    message: silent ? tr('InboxHub hears nothing from the microphone') : tr('Windows is blocking the {device} for InboxHub', words),
    detail:
      tr('InboxHub needs the {device} for {use}.', words) +
      (silent ? ` ${tr('Voice messages and calls are recording silence.')}` : '') +
      `\n\n${tr('Open Settings \u2192 Privacy & security \u2192 {name} and turn on \u201c{name} access\u201d and \u201cLet desktop apps access your {device}\u201d. Then try again.', words)}` +
      (silent ? `\n\n${tr('If those are already on, check that the microphone isn\u2019t muted and is the one Windows uses (Settings \u2192 System \u2192 Sound).')}` : ''),
    buttons: [tr('Open {name} Settings', words), tr('Not Now')],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) shell.openExternal(WIN_MEDIA_SETTINGS[kind]);
}

async function offerMediaFix(kind, options) {
  if (mediaFixOpen) return;
  mediaFixOpen = true;
  try {
    if (IS_WIN) return await offerWinMediaFix(kind, options);
    const words = deviceWords(kind);
    const { response } = await showMessage(win, {
      type: 'warning',
      message: tr('macOS is blocking the {device} for InboxHub', words),
      detail:
        `${tr('InboxHub needs the {device} for {use}.', words)}\n\n` +
        `${tr('Open System Settings \u2192 Privacy & Security \u2192 {name} and turn on InboxHub.', words)}\n\n` +
        tr('If InboxHub is already on there, or isn\u2019t in the list, choose \u201cAsk Again\u201d: InboxHub restarts and macOS asks you. Choose Allow.'),
      buttons: [tr('Open System Settings'), tr('Ask Again (restarts the app)'), tr('Not Now')],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${MEDIA_SETTINGS[kind]}`);
    else if (response === 1) resetMediaAccessAndRestart();
  } finally {
    mediaFixOpen = false;
  }
}

// Help > Fix Microphone and Camera Access… on Windows.
async function openWinMediaSettings() {
  const { response } = await showMessage(win, {
    type: 'question',
    message: tr('Fix microphone and camera access?'),
    detail:
      tr('If voice messages record silence, or calls and video don\u2019t work, Windows may be blocking InboxHub. In Settings, turn on access and \u201cLet desktop apps access\u2026\u201d for the microphone and the camera.'),
    buttons: [tr('Open Microphone Settings'), tr('Open Camera Settings'), tr('Cancel')],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 0) shell.openExternal(WIN_MEDIA_SETTINGS.microphone);
  else if (response === 1) shell.openExternal(WIN_MEDIA_SETTINGS.camera);
}

async function confirmMediaReset() {
  const { response } = await showMessage(win, {
    type: 'question',
    message: tr('Fix microphone and camera access?'),
    detail:
      tr('If voice messages, calls or video don\u2019t work, InboxHub can make macOS forget its microphone and camera answers. InboxHub then restarts, and macOS asks again the next time a page needs them. Choose Allow.'),
    buttons: [tr('Restart and Ask Again'), tr('Cancel')],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) resetMediaAccessAndRestart();
}

// Screen sharing in calls: a picker, saying which account asks (screen-share.js).
const screenShare = createScreenShare({
  account: (ses) => status.accounts.find((a) => a.id === accountBySession.get(ses)),
  ownSite: (ses, origin) => onHost(origin, (serviceBySession.get(ses) || {}).hosts || []),
  bringUp: (parent) => {
    if (parent === win) return showWindow({ steal: true });
    if (parent.isMinimized()) parent.restore();
    parent.show();
  },
});

// Before an account's page is unloaded: is it in the middle of something?
const sleepCheck = createSleepCheck({
  allContents: () => webContents.getAllWebContents(),
  isRinging: (ses) => ringing.some((c) => session.fromPartition(`persist:${c.accountId}`) === ses),
  isSigningIn: (ses) => signingIn.has(ses) || autoSignIn.has(ses),
});

// ---------- websites added by their address ----------
// The question a website's page asks, answered once per account and site
// (site-permissions.js). The built-in services never get here.
const SITE_ASKS = {
  notifications: trKey('show notifications'), microphone: trKey('use your microphone'), camera: trKey('use your camera'),
  screen: trKey('share your screen'), clipboard: trKey('read what you copied (the clipboard)'),
};
const sitePermissions = createSitePermissions({
  read: () => cleanSites(settings.customSites),
  write: (sites) => {
    settings.customSites = sites;
    saveSettings();
    send('site-notify', sitesMayNotify());
  },
  canAsk: (contents, id) => {
    if (appLock.isLocked() || appLock.isAccountLocked(id)) return false;
    const host = BrowserWindow.fromWebContents(contents);
    if (!host || !host.isVisible() || host.isMinimized()) return false;
    return contents.getType() !== 'webview' || status.activeId === id;
  },
  ask: async ({ id, origin, kinds, contents }) => {
    const acc = savedAccounts.find((a) => a.id === id) || {};
    const { response } = await showMessage(BrowserWindow.fromWebContents(contents) || win, {
      type: 'question',
      message: tr('Let {site} {actions}?', { site: new URL(origin).host, actions: kinds.map((k) => tr(SITE_ASKS[k])).join(tr(' and ')) }),
      detail:
        tr('This website is open in your account \u201c{name}\u201d. InboxHub remembers your answer for this account. To change it later, right-click the account and choose \u201c{command}\u201d.', { name: acc.name || '', command: tr('Website permissions\u2026') }),
      buttons: [tr('Allow'), tr('Block'), tr('Not Now')],
      defaultId: 2, // Enter pressed while typing in the page gives nothing away
      cancelId: 2,
    });
    if (appLock.isLocked()) return null; // the lock closed it: that was no answer
    return ['allow', 'block', 'later'][response];
  },
});

// Accounts of websites that may notify; the window ignores messages from the others.
const sitesMayNotify = () => savedAccounts.filter((a) => isCustom(a) && sitePermissions.mayNotify(a.id)).map((a) => a.id);

// New, changed and removed websites: their answers follow the accounts.
function keepSites(accounts) {
  const before = cleanSites(settings.customSites);
  const now = sitesOfAccounts(before, accounts);
  if (JSON.stringify(before) === JSON.stringify(now)) return;
  settings.customSites = now;
  saveSettings();
}

// Widens "chat.example.com" to all of example.com, so that a site may send you
// to its own sign-in page. Meanwhile the account keeps to the host itself.
async function widenSites(accounts) {
  await Promise.all(accounts.filter(isCustom).map(async ({ id }) => {
    const svc = serviceBySession.get(session.fromPartition(`persist:${id}`));
    if (svc && svc.site) svc.hosts = siteHosts(await findDomain(svc.site), svc.port);
  }));
}

// Only getDisplayMedia, where you choose what to share, may record the screen.
const captureGuard = createCaptureGuard();
ipcMain.on('capture:display', (e, started) => captureGuard.announced(e.sender, started));

function configurePartition(partition, acc) {
  const ses = session.fromPartition(partition);
  sleepCheck.watch(ses);
  captureGuard.watch(ses);
  const svc = serviceFor(acc);
  if (svc.custom && svc.site) svc.hosts = siteHosts(domainNow(svc.site), svc.port);
  const id = partition.replace(/^persist:/, '');
  serviceBySession.set(ses, svc);
  accountBySession.set(ses, id);
  setUpSpelling(ses, { preferred: app.getPreferredSystemLanguages(), isMac: IS_MAC });
  ses.setUserAgent(CHROME_UA);
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    // whatsapp://, tg://, fb-messenger:// and mailto: links ask to open another app.
    if (permission === 'openExternal' && wc && details && details.externalURL && offerShare(wc, details.externalURL)) return cb(false);
    if (!ALLOWED_PERMISSIONS.has(permission)) return cb(false);
    // Electron asks this for every notification a page shows by itself, with its
    // text. While locked the page hands them to us instead (webview-preload.js).
    const locked = () => appLock.isLocked() || appLock.isAccountLocked(id);
    if (locked() && /^(notifications|display-capture)$/.test(permission)) return cb(false);
    // Settled before any question to the person: the guard only listens for a moment.
    const sharing = permission === 'display-capture' ? captureGuard.isDisplayMedia(wc) : null;
    if (!svc.custom) return allow(wc, permission, cb, details, sharing);
    const origin = wc ? askingOrigin({ requesting: (details && (details.securityOrigin || details.requestingUrl)) || '', page: wc.getURL() }, svc.hosts) : '';
    sitePermissions.request({ id, origin, kinds: kindsOf(permission, details), contents: wc })
      .then((yes) => (yes ? allow(wc, permission, cb, details, sharing) : cb(false)), () => cb(false));
  });
  // A page that may use this gets it, once the system and the screen picker agree.
  const allow = (wc, permission, cb, details, sharing) => {
    if (/^(media|display-capture)$/.test(permission) && wc && details && details.isMainFrame === false) sleepCheck.frameAsksForMedia(wc);
    if (permission === 'display-capture') {
      sharing.then((yes) => yes && !appLock.isLocked() && !appLock.isAccountLocked(id) && screenShare.allow(wc, details)).then(cb, () => cb(false));
      return;
    }
    // Microphone and camera also need macOS's own permission for InboxHub.
    if (permission === 'media' && IS_MAC) {
      macMediaAccess((details && details.mediaTypes) || []).then(cb, () => cb(false));
      return;
    }
    if (permission === 'media' && IS_WIN) winMediaAccess((details && details.mediaTypes) || []);
    cb(true);
  };
  ses.setPermissionCheckHandler((wc, permission, requesting, details = {}) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) return false;
    if (!svc.custom) return true;
    const origin = askingOrigin({ requesting, page: wc ? wc.getURL() : '', embedding: details.embeddingOrigin }, svc.hosts);
    return sitePermissions.check({ id, origin, permission, mediaType: details.mediaType });
  });
  // onBeforeRequest, not will-navigate: it also sees loadURL, server redirects and a popup's first page, and can hold the load.
  ses.webRequest.onBeforeRequest({ urls: ['https://accounts.google.com/*'] }, (details, callback) => {
    holdForBrowserSignIn(ses, details).then(callback, () => callback({}));
  });
  // On macOS 15+ the system's own picker asks instead, and this isn't called.
  ses.setDisplayMediaRequestHandler(screenShare.give, { useSystemPicker: true });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1300,
    height: 850,
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: APP_NAME,
    titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
    titleBarOverlay: windowButtons(),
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
  // Locked: the window shows the lock screen, and its own page isn't ready to show until later.
  const lockShown = appLock.attach(win);
  if (lockShown) lockShown.then(() => { if (!startHidden) showWindow(); });
  win.once('ready-to-show', () => {
    if (!startHidden && !lockShown) win.show();
    setTimeout(checkMicrophoneOnFirstLaunch, 1500);
  });
  win.on('minimize', appLock.windowHidden);
  // A Mac also says "hide" when another window merely covers this one.
  win.on('hide', () => { if (!IS_MAC || app.isHidden()) appLock.windowHidden(); });

  // Closing the window only hides it. Chats keep running in the background
  // so notifications and calls still arrive; quit from the tray or menu.
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    hideWindow();
    if (IS_WIN && tray && !settings.trayHintShown) {
      tray.displayBalloon({
        iconType: 'info',
        title: tr('InboxHub is still running'),
        content: tr('You will keep getting messages and calls. Right-click this icon to quit.'),
      });
      settings.trayHintShown = true;
      saveSettings();
    }
  });
  win.on('focus', () => win.flashFrame(false));
  win.on('show', () => {
    inTray = false;
    media.update();
  });
  for (const seen of ['show', 'restore']) win.on(seen, () => sitePermissions.recheck());
  // In full screen there are no window buttons to leave room for.
  win.on('enter-full-screen', () => send('full-screen', true));
  win.on('leave-full-screen', () => send('full-screen', false));
  watchMenuBarKeys(win.webContents, focusMenuBar);
  // Windows is shutting down or signing out: save the sign-in cookies first.
  win.on('session-end', () => {
    shuttingDown = true;
    saveRecent();
    flushCookies();
  });
}

function hideWindow() {
  win.hide();
  inTray = true;
  media.update();
  appLock.windowHidden();
}

function showWindow({ steal = false } = {}) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  appLock.focusScreen();
  if (IS_MAC && steal) app.focus({ steal: true });
}

function send(channel, ...args) {
  if (appLock.isLocked() && !TO_WINDOW_WHILE_LOCKED.has(channel)) return;
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// ---------- share the app ----------
// Opens the share picker with a short invitation and the download page: send
// it from WhatsApp, Telegram, Gmail or any account, or copy it.
function shareApp() {
  showWindow({ steal: true });
  send('share', {
    service: '',
    text: tr('I use InboxHub to keep WhatsApp, Telegram, Gmail, Slack, Teams and more in one window. It\u2019s free for Windows and Mac:'),
    url: SHARE_PAGE,
    phone: '',
    chat: '',
    to: '',
    subject: tr('Try InboxHub'),
    link: '',
  });
}
const shareAppItem = () => ({ ...named('Share InboxHub\u2026'), click: shareApp });

// ---------- updates ----------
// Looks for a newer version on GitHub Releases: at start-up, then every few
// hours while the app runs, and whenever you choose "Check for Updates…".
// Nothing pops up. An "Update" button appears at the bottom of the sidebar and
// in the app and tray menus. Clicking it downloads the update in the
// background while the button shows the progress (click it again to pause or
// continue); then "Restart" installs it and opens InboxHub again. Every
// account stays signed in.
// Windows runs the downloaded installer silently. On a Mac, InboxHub swaps its
// own app for the new one once it has quit. Where neither is possible (Linux,
// or a Mac copy run from the disk image or a folder it can't write to),
// "Update" downloads the installer in the browser instead.
const UPDATE_CHECK = { firstDelayMs: 15 * 1000, everyMs: 6 * 60 * 60 * 1000 };
let updateTimer = null;
let checkingUpdates = false;
let notifiedVersion = ''; // the tray notification, once per version
// phase: idle | available | downloading | paused | ready | installing | failed
let upd = { phase: 'idle', update: null, percent: 0, error: '', file: '', preparing: false };
let menuStep = -1; // menus are rebuilt every 10% while downloading
let updateAbort = null; // stops the download for Pause

// The running app bundle (…/InboxHub.app) on a Mac.
const MAC_APP = IS_MAC && app.isPackaged ? path.resolve(process.execPath, '..', '..', '..') : '';
const MAC_STAGED = MAC_APP ? path.join(path.dirname(MAC_APP), `.${APP_NAME}-update.app`) : '';
const MAC_OLD = MAC_APP ? `${MAC_APP}.old` : '';

function macCanReplaceItself() {
  if (!MAC_APP.endsWith('.app') || MAC_APP.includes('/AppTranslocation/') || MAC_APP.startsWith('/Volumes/')) return false;
  try {
    fs.accessSync(path.dirname(MAC_APP), fs.constants.W_OK);
    fs.accessSync(MAC_APP, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
const canSelfInstall = () => app.isPackaged && (IS_WIN || (IS_MAC && macCanReplaceItself()));

const autoUpdateCheck = () => settings.autoUpdateCheck !== false;
// "Install Updates Automatically" (off until you turn it on): a new version
// downloads in the background as soon as it is found, and installs when you
// quit or restart InboxHub. Only where the app can update itself.
const autoInstallUpdates = () => settings.autoInstallUpdates === true;

function setAutoInstallUpdates(enabled) {
  settings.autoInstallUpdates = Boolean(enabled);
  saveSettings();
  scheduleUpdateChecks();
  settingsChanged();
  if (enabled && (upd.phase === 'available' || upd.phase === 'paused')) startUpdate();
  else if (enabled && upd.phase === 'idle') checkForUpdates({ manual: false });
}

function setAutoUpdateCheck(enabled) {
  settings.autoUpdateCheck = enabled;
  saveSettings();
  scheduleUpdateChecks();
  settingsChanged();
}

function scheduleUpdateChecks() {
  clearTimeout(updateTimer);
  updateTimer = null;
  const checking = () => autoUpdateCheck() || autoInstallUpdates();
  if (!checking()) return;
  const run = () => {
    checkForUpdates({ manual: false }).finally(() => {
      if (checking()) updateTimer = setTimeout(run, UPDATE_CHECK.everyMs);
    });
  };
  updateTimer = setTimeout(run, UPDATE_CHECK.firstDelayMs);
}

// What the window shows.
const updateView = () => ({
  phase: upd.phase,
  version: upd.update ? upd.update.version : '',
  percent: upd.percent,
  preparing: upd.preparing,
  error: upd.error,
  inBrowser: !canSelfInstall(),
});

function setUpdate(patch) {
  const phaseChanged = patch.phase && patch.phase !== upd.phase;
  upd = { ...upd, ...patch };
  if (win && !win.isDestroyed()) win.setProgressBar(upd.phase === 'downloading' ? upd.percent / 100 : -1);
  send('update-state', updateView());
  const step = upd.phase === 'downloading' ? Math.floor(upd.percent / 10) : -1;
  if (phaseChanged || step !== menuStep || 'preparing' in patch) {
    menuStep = step;
    buildMenu();
    updateTray();
  }
}

// A short message at the bottom of the window, for "Check for Updates…".
function updateNote(text) {
  showWindow({ steal: true });
  send('update-note', text);
}

const runTool = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });

// Who signed an app: its bundle id and Apple team ("" for an ad-hoc signature).
async function macSigner(appPath) {
  const { stderr } = await runTool('/usr/bin/codesign', ['-dv', appPath]);
  const field = (name) => ((stderr.match(new RegExp(`^${name}=(.*)$`, 'm')) || [])[1] || '').trim();
  const team = field('TeamIdentifier');
  return { id: field('Identifier'), team: team === 'not set' ? '' : team };
}

// Mac: copy the app out of the downloaded disk image next to this one, and
// make sure it is the right app, intact and signed like this copy.
async function stageMacUpdate(dmg, version) {
  fs.rmSync(MAC_STAGED, { recursive: true, force: true });
  const mount = fs.mkdtempSync(path.join(app.getPath('temp'), `${APP_NAME}-dmg-`));
  try {
    await runTool('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mount]);
    try {
      const name = fs.readdirSync(mount).find((n) => n.endsWith('.app'));
      if (!name) throw new Error(tr('The download has no app in it.'));
      await runTool('/usr/bin/ditto', [path.join(mount, name), MAC_STAGED]);
    } finally {
      await runTool('/usr/bin/hdiutil', ['detach', mount, '-force']).catch(() => {});
    }
    await runTool('/usr/bin/codesign', ['--verify', '--deep', '--strict', MAC_STAGED]);
    const [mine, theirs] = await Promise.all([macSigner(MAC_APP), macSigner(MAC_STAGED)]);
    if (theirs.id !== mine.id || (mine.team && theirs.team !== mine.team)) throw new Error(tr('The download isn’t signed like this copy of InboxHub.'));
    const { stdout } = await runTool('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(MAC_STAGED, 'Contents', 'Info.plist')]);
    if (stdout.trim() !== version) throw new Error(tr('The download is version {found}, not {version}.', { found: stdout.trim(), version }));
    return MAC_STAGED;
  } catch (err) {
    fs.rmSync(MAC_STAGED, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(mount, { recursive: true, force: true });
    fs.rmSync(dmg, { force: true });
  }
}

// Left behind by an update that was interrupted, or by the last one.
const UPDATE_DIR = () => path.join(app.getPath('temp'), `${APP_NAME}-update`);

function cleanUpOldUpdate() {
  fs.rm(UPDATE_DIR(), { recursive: true, force: true }, () => {});
  if (!MAC_APP) return;
  for (const leftover of [MAC_STAGED, MAC_OLD]) {
    if (leftover && fs.existsSync(leftover)) fs.rm(leftover, { recursive: true, force: true }, () => {});
  }
}

async function startUpdate() {
  const update = upd.update;
  if (!update || upd.phase === 'downloading' || upd.phase === 'installing') return;
  if (upd.phase === 'ready') return restartToUpdate();
  if (!canSelfInstall()) {
    shell.openExternal(update.download);
    return;
  }
  // After Pause (or a dropped connection) the download continues where it stopped.
  setUpdate({ phase: 'downloading', percent: upd.phase === 'available' ? 0 : upd.percent, error: '', preparing: false });
  const abort = new AbortController();
  updateAbort = abort;
  try {
    const file = await downloadUpdate(update, UPDATE_DIR(), (fraction) => {
      const percent = Math.min(99, Math.floor(fraction * 100));
      if (percent !== upd.percent) setUpdate({ percent });
    }, { signal: abort.signal });
    updateAbort = null;
    // Mac: a few seconds to unpack the download and check its signature.
    if (IS_MAC) setUpdate({ percent: 100, preparing: true });
    const ready = IS_MAC ? await stageMacUpdate(file, update.version) : file;
    setUpdate({ phase: 'ready', percent: 100, file: ready, preparing: false });
    if ((!win || !win.isVisible()) && Notification.isSupported()) {
      const body = autoInstallUpdates() ? tr('It installs when you quit InboxHub. Click to restart and update now.') : tr('Click to restart and update.');
      const note = new Notification({ title: tr('InboxHub {version} is ready', { version: update.version }), body });
      note.on('click', () => restartToUpdate());
      note.show();
    }
  } catch (err) {
    if (updateAbort === abort) updateAbort = null;
    if (abort.signal.aborted) return; // paused: the state already says so
    console.error('Update failed:', err);
    setUpdate({ phase: 'failed', error: (err && err.message) || String(err), preparing: false });
  }
}

function pauseUpdate() {
  if (upd.phase !== 'downloading' || upd.preparing || !updateAbort) return;
  updateAbort.abort();
  updateAbort = null;
  setUpdate({ phase: 'paused' });
}

// Quits, installs the downloaded update and opens InboxHub again.
function restartToUpdate() {
  if (!installDownloadedUpdate({ relaunch: true })) return;
  setTimeout(() => app.quit(), 300);
}

// Starts installing the downloaded update once InboxHub has quit. relaunch:
// open InboxHub again afterwards (Restart); without it (Quit) it stays closed.
function installDownloadedUpdate({ relaunch }) {
  if (upd.phase !== 'ready' || !upd.file) return false;
  setUpdate({ phase: 'installing' });
  if (IS_WIN) {
    // /S: no installer windows. --updated: an update, not a fresh install.
    // --force-run: start InboxHub again when it's done.
    spawn(upd.file, ['/S', '--updated', ...(relaunch ? ['--force-run'] : [])], { detached: true, stdio: 'ignore' }).unref();
  } else {
    // Waits for InboxHub to quit, swaps the apps (putting the old one back if
    // that fails) and opens the new one.
    const script = [
      'pid="$1"; app="$2"; new="$3"; old="$4"; i=0',
      'while kill -0 "$pid" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && exit 1; sleep 0.1; done',
      'rm -rf "$old"',
      'if mv "$app" "$old"; then if mv "$new" "$app"; then rm -rf "$old"; else mv "$old" "$app"; fi; fi',
      'xattr -dr com.apple.quarantine "$app" 2>/dev/null',
      ...(relaunch ? ['open "$app"'] : []),
    ].join('\n');
    spawn('/bin/sh', ['-c', script, 'inboxhub-update', String(process.pid), MAC_APP, upd.file, MAC_OLD], { detached: true, stdio: 'ignore' }).unref();
  }
  return true;
}

function skipUpdate() {
  if (!upd.update || upd.phase === 'downloading' || upd.phase === 'installing') return;
  settings.skippedVersion = upd.update.version;
  saveSettings();
  if (upd.phase === 'ready' && IS_MAC) fs.rm(upd.file, { recursive: true, force: true }, () => {});
  fs.rm(UPDATE_DIR(), { recursive: true, force: true }, () => {});
  setUpdate({ phase: 'idle', update: null, percent: 0, error: '', file: '' });
}

// manual: chosen from a menu, so always answer, also when there is nothing new
// or GitHub can't be reached. The automatic check stays quiet then.
async function checkForUpdates({ manual }) {
  if (['downloading', 'paused', 'ready', 'installing'].includes(upd.phase)) {
    if (manual) {
      const at = { version: upd.update.version, percent: upd.percent };
      if (upd.phase === 'paused') updateNote(tr('The InboxHub {version} download is paused at {percent}%. Click the button at the bottom of the sidebar to continue.', at));
      else updateNote(upd.phase === 'downloading' ? (upd.preparing ? tr('Checking InboxHub {version}…', at) : tr('Downloading InboxHub {version}… {percent}%', at)) : tr('InboxHub {version} is ready. Click {button} at the bottom of the sidebar.', { ...at, button: tr('Restart') }));
    }
    return;
  }
  if (checkingUpdates) return;
  checkingUpdates = true;
  try {
    const update = await findUpdate(app.getVersion());
    if (!update) {
      if (upd.phase !== 'idle') setUpdate({ phase: 'idle', update: null, percent: 0, error: '' });
      if (manual) updateNote(tr('You’re up to date. InboxHub {version} is the newest version.', { version: app.getVersion() }));
      return;
    }
    if (!manual && update.version === settings.skippedVersion) return;
    const isNew = !upd.update || upd.update.version !== update.version;
    if (isNew || upd.phase === 'failed' || upd.phase === 'idle') setUpdate({ phase: 'available', update, percent: 0, error: '', file: '' });
    if (autoInstallUpdates() && canSelfInstall() && update.version !== settings.skippedVersion) {
      // Downloads quietly; installs when you quit or restart.
      startUpdate();
      if (manual) updateNote(tr('InboxHub {version} is downloading. It installs the next time you quit or restart InboxHub.', { version: update.version }));
      return;
    }
    if (manual) {
      updateNote(tr('InboxHub {version} is available. Click {button} at the bottom of the sidebar.', { version: update.version, button: tr('Update') }));
    } else if ((!win || !win.isVisible()) && notifiedVersion !== update.version && Notification.isSupported()) {
      // In the tray with the window closed: one quiet notification.
      notifiedVersion = update.version;
      const note = new Notification({ title: tr('InboxHub {version} is available', { version: update.version }), body: tr('Click to open InboxHub and update.') });
      note.on('click', () => showWindow({ steal: true }));
      note.show();
    }
  } catch (err) {
    console.error('Update check failed:', err);
    if (manual) updateNote(tr('Couldn’t check for updates. Check your internet connection and try again.'));
  } finally {
    checkingUpdates = false;
  }
}

// The one update action that fits right now, for the app and tray menus.
function updateActionItem() {
  const version = upd.update ? upd.update.version : '';
  const { percent } = upd;
  switch (upd.phase) {
    case 'available':
      return { label: canSelfInstall() ? tr('Update to InboxHub {version}', { version }) : tr('Download InboxHub {version}…', { version }), click: startUpdate };
    case 'failed':
      return { label: tr('Try Updating to {version} Again', { version }), click: startUpdate };
    case 'downloading':
      return upd.preparing ? { ...named('Checking Update…'), enabled: false } : { label: tr('Pause Update ({percent}%)', { percent }), click: pauseUpdate };
    case 'paused':
      return { label: tr('Resume Update ({percent}%)', { percent }), click: startUpdate };
    case 'ready':
      return { ...named('Restart to Update'), click: restartToUpdate };
    case 'installing':
      return { ...named('Installing Update…'), enabled: false };
    default:
      return { ...named('Check for Updates…'), click: () => checkForUpdates({ manual: true }) };
  }
}

const updateMenuItems = () => [
  { id: `update-${upd.phase}`, ...updateActionItem() },
  { ...named('Check for Updates Automatically'), type: 'checkbox', checked: autoUpdateCheck(), click: (item) => setAutoUpdateCheck(item.checked) },
  ...(canSelfInstall()
    ? [{ ...named('Install Updates Automatically'), type: 'checkbox', checked: autoInstallUpdates(), click: (item) => setAutoInstallUpdates(item.checked) }]
    : []),
];

// ---------- menus ----------
// One line per account, as the window lists them: "Work · WhatsApp (3)".
const accountLabel = (a) =>
  `${I18N.isolate(a.name)} · ${I18N.isolate(a.label)}${a.unread > 0 ? `  (${a.unread > 99 ? '99+' : a.unread})` : a.unread < 0 ? '  •' : ''}${a.muted ? `  — ${tr('muted')}` : ''}`;

// The accounts you added, under their group names; the first nine get Cmd/Ctrl+1-9.
function accountMenuItems() {
  if (!status.accounts.length) return [{ ...named('No accounts yet'), enabled: false }];
  const items = [];
  let group = null;
  status.accounts.forEach((a, i) => {
    if ((a.group || '') !== (group || '')) {
      if (items.length) items.push({ type: 'separator' });
      if (a.group) items.push({ label: a.group, enabled: false });
      group = a.group || null;
    }
    items.push({
      id: `account-${a.id}`,
      label: accountLabel(a),
      type: 'checkbox',
      checked: a.id === status.activeId,
      accelerator: i < 9 ? `CmdOrCtrl+${i + 1}` : undefined,
      click: (item) => {
        item.checked = a.id === status.activeId; // the click unticked the account you're already in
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
  const key = JSON.stringify([status.activeId, status.workHours, status.accounts.map((a) => [a.id, a.name, a.label, a.group, a.muted, a.unread])]);
  if (key === accountMenuKey) return;
  accountMenuKey = key;
  buildMenu();
}

// Zooms the account you're in, or the sign-in or call window in front. Electron's
// own zoom items go to the page it believes has the keyboard, but every account's
// page says so, which made the shortcuts zoom an account you couldn't see.
function zoomTarget() {
  const front = BrowserWindow.getFocusedWindow();
  if (front && front !== win) return front.webContents;
  const ses = status.activeId ? session.fromPartition(`persist:${status.activeId}`) : null;
  return (ses && webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.session === ses)) || win.webContents;
}

function zoomMenuItems() {
  const zoom = (level) => () => {
    const page = zoomTarget();
    page.setZoomLevel(level(page.getZoomLevel()));
  };
  return [
    { ...named('Actual Size'), accelerator: 'CmdOrCtrl+0', click: zoom(() => 0) },
    { ...named('Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: zoom((now) => now + 0.5) },
    { ...named('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: zoom((now) => now - 0.5) },
  ];
}

// The usual Edit menu, plus find in page. In a chat page the keys are caught
// earlier (watchFindKeys); these entries answer them everywhere else.
function editMenuItems() {
  const find = (action) => (_item, focused) => {
    // A call or sign-in window has no find bar.
    if (!focused || focused === win) send('find', action);
  };
  return [
    { role: 'undo' }, { role: 'redo' },
    { type: 'separator' },
    { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
    ...(IS_MAC ? [{ role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }] : [{ role: 'delete' }, { type: 'separator' }, { role: 'selectAll' }]),
    { type: 'separator' },
    { ...named('Find in Page…'), accelerator: 'CmdOrCtrl+F', click: find('open') },
    { ...named('Find Next'), accelerator: IS_MAC ? 'Cmd+G' : 'F3', click: find('next') },
    { ...named('Find Previous'), accelerator: IS_MAC ? 'Cmd+Shift+G' : 'Shift+F3', click: find('previous') },
    { type: 'separator' },
    { ...named('Insert Saved Reply…'), accelerator: 'CmdOrCtrl+;', click: openReplies },
    ...(IS_MAC
      ? [
          { type: 'separator' },
          { ...named('Substitutions'), submenu: [{ role: 'showSubstitutions' }, { type: 'separator' }, { role: 'toggleSmartQuotes' }, { role: 'toggleSmartDashes' }, { role: 'toggleTextReplacement' }] },
          { ...named('Speech'), submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
        ]
      : []),
  ];
}

// Slack, Discord, Gmail, WhatsApp and others use Ctrl/Cmd+F for their own
// search. Here the app's find wins, so the same keys do the same thing in every
// account; the services' search stays a click away on their page.
function watchFindKeys(contents) {
  contents.on('before-input-event', (e, input) => {
    const action = findShortcut(input, IS_MAC);
    if (!action) return;
    e.preventDefault(); // neither the page nor the menu gets the key as well
    send('find', action);
  });
}

function openSwitcher() {
  if (appLock.isLocked()) return;
  showWindow();
  // The keyboard may be in an account's page, which is separate from the window's own.
  if (win) win.webContents.focus();
  send('switcher');
}
function switchBy(step) {
  showWindow();
  send('switch-by', step);
}

// ---------- saved replies ----------
// The list opens over the account; the text goes where you were typing.
const accountPage = (id) => {
  const ses = id && accountIds.includes(id) ? session.fromPartition(`persist:${id}`) : null;
  return (ses && webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.session === ses)) || null;
};
// Where the cursor was each time the list was asked for: { frame, account or
// popup }. Numbered, because asking again while the list is open only moves on
// in it: the text still goes where it was opened.
const replyPlaces = new Map();
let replyPlaceSeq = 0;

async function openReplies() {
  // First of all: showing the window can take the keyboard from the page.
  const focused = BrowserWindow.getFocusedWindow();
  // A chat in a window of its own.
  const popup = focused && focused !== win && accountBySession.has(focused.webContents.session) ? focused : null;
  const account = appLock.isAccountLocked(status.activeId) ? null : status.activeId;
  const page = popup ? popup.webContents : accountPage(account);
  const frame = page && (page.focusedFrame || page.mainFrame);
  const place = ++replyPlaceSeq;
  replyPlaces.set(place, { frame, account, popup });
  if (replyPlaces.size > 100) replyPlaces.delete(replyPlaces.keys().next().value);
  if (frame) await rememberBox(frame);
  showWindow();
  if (win) win.webContents.focus();
  send('saved-replies', 'pick', place);
}

const REPLY_COPIED = {
  'no-box': trKey('Copied. Click in a message box and paste it.'),
  failed: trKey('InboxHub couldn\u2019t type it in this box, so it\u2019s copied. If it isn\u2019t there, paste it.'),
};
async function insertReplyIn(frame, reply) {
  const result = await insertReply(frame, reply.text);
  if (REPLY_COPIED[result]) send('update-note', tr(REPLY_COPIED[result]));
}
ipcMain.handle('replies:insert', (e, index, place) => {
  const reply = win && e.sender === win.webContents && savedReplies()[index];
  const { frame, account, popup } = replyPlaces.get(place) || {};
  replyPlaces.clear();
  if (!reply) return undefined;
  if (popup) {
    if (!popup.isDestroyed()) popup.focus();
    return insertReplyIn(frame, reply);
  }
  // Another account came on screen meanwhile: only copied, so that it can't end up in a chat you don't see.
  return insertReplyIn(account === status.activeId && !appLock.isAccountLocked(account) ? frame : null, reply);
});

// Ctrl/Cmd+W closes the window you are in: a chat's own window for good, the
// main one to the tray. The call popup has its own buttons.
function closeWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && focused === callWin) return;
  if (focused && focused !== win) focused.close();
  else if (win) hideWindow();
}

const APP_KEYS = { replies: openReplies, switcher: openSwitcher, next: () => switchBy(1), previous: () => switchBy(-1), lock: () => appLock.lock() };

// While locked: no account names, and nothing that shows, changes or opens anything.
function lockedMenu() {
  const quit = IS_MAC ? { role: 'quit' } : { ...named('Quit'), accelerator: 'Ctrl+Q', click: () => app.quit() };
  return [
    ...(IS_MAC ? [{ label: APP_NAME, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, quit] }] : []),
    { ...named('File'), submenu: [{ ...named('Close Window'), accelerator: 'CmdOrCtrl+W', click: closeWindow }, ...(IS_MAC ? [] : [quit])] },
    { ...named('Edit'), submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role })) },
    { ...named('Window'), submenu: [{ role: 'minimize' }] },
  ];
}

// A menu that was open when InboxHub was locked still has the old items.
const unlessLocked = (items) => items.map((item) => ({
  ...item,
  ...(item.click ? { click: (...args) => { if (!appLock.isLocked()) item.click(...args); } } : {}),
  ...(Array.isArray(item.submenu) ? { submenu: unlessLocked(item.submenu) } : {}),
}));

function buildMenu() {
  const template = appLock.isLocked() ? lockedMenu() : unlessLocked([
    ...(IS_MAC
      ? [{
          label: APP_NAME,
          submenu: [
            { role: 'about' },
            shareAppItem(),
            ...updateMenuItems(),
            { type: 'separator' },
            settingsItem(),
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
      ...named('File'),
      submenu: [
        { ...named('Add Account'), accelerator: 'CmdOrCtrl+N', click: () => send('add-account') },
        { ...named('Reload Current Account'), accelerator: 'CmdOrCtrl+R', click: () => send('reload-current') },
        { type: 'separator' },
        lockItem(),
        { type: 'separator' },
        { ...named('Close Window'), accelerator: 'CmdOrCtrl+W', click: closeWindow },
        ...(IS_MAC ? [] : [settingsItem(), { type: 'separator' }, { ...named('Quit'), accelerator: 'Ctrl+Q', click: () => app.quit() }]),
      ],
    },
    { role: 'editMenu', submenu: editMenuItems() },
    {
      ...named('Accounts'),
      submenu: [
        ...accountMenuItems(),
        { type: 'separator' },
        { ...named('Switch Account…'), accelerator: 'CmdOrCtrl+P', click: openSwitcher },
        // The same on Ctrl/Cmd+K. As a menu shortcut it only gets the keys a page
        // leaves alone, so Slack, Discord and Teams keep their own Ctrl/Cmd+K.
        { ...named('Switch Account…'), accelerator: 'CmdOrCtrl+K', visible: false, click: openSwitcher },
        { ...named('Next Account'), accelerator: 'Ctrl+Tab', click: () => switchBy(1) },
        { ...named('Previous Account'), accelerator: 'Ctrl+Shift+Tab', click: () => switchBy(-1) },
        { type: 'separator' },
        { ...named('Add Account…'), click: () => { showWindow(); send('add-account'); } },
        { type: 'separator' },
        ...notificationMenuItems(),
      ],
    },
    {
      ...named('View'),
      submenu: [
        // Not Ctrl+Shift+I: that opens the developer tools on Windows and Linux.
        { ...named('Inbox'), accelerator: 'CmdOrCtrl+Shift+J', click: () => { showWindow(); send('show-inbox'); } },
        { type: 'separator' },
        { ...named('Theme'), submenu: themeMenuItems() },
        { type: 'separator' },
        { role: 'toggleDevTools' }, { role: 'togglefullscreen' }, ...zoomMenuItems(),
      ],
    },
    IS_MAC
      ? { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] }
      : {
          ...named('Window'),
          submenu: [
            { role: 'minimize' },
            { ...named('Maximize'), click: () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()) },
            { role: 'close' },
          ],
        },
    {
      role: 'help',
      submenu: [
        { ...named('InboxHub Help'), accelerator: IS_MAC ? 'Cmd+Shift+/' : 'F1', click: () => { showWindow(); send('show-help'); } },
        { ...named('Email {name}\u2026', { name: DEVELOPER.name }), click: () => shell.openExternal(SUPPORT_MAIL) },
        { ...named('{name} on LinkedIn', { name: DEVELOPER.name }), click: () => shell.openExternal(DEVELOPER.linkedin) },
        { ...named('Report a Problem on GitHub'), click: () => shell.openExternal(DEVELOPER.issues) },
        { type: 'separator' },
        shareAppItem(),
        ...(IS_MAC || IS_WIN
          ? [{ type: 'separator' }, { ...named('Fix Microphone and Camera Access\u2026'), click: () => (IS_WIN ? openWinMediaSettings() : confirmMediaReset()) }]
          : []),
        ...(IS_MAC ? [] : [{ type: 'separator' }, ...updateMenuItems(), { type: 'separator' }, { ...named('About InboxHub'), click: () => { showWindow(); send('show-help'); } }]),
      ],
    },
  ]);
  Menu.setApplicationMenu(Menu.buildFromTemplate(withRoleWords(template)));
  if (!IS_MAC) send('app-menu', serializeMenu());
}

// Alt or F10 on Windows and Linux.
function focusMenuBar() {
  if (!IS_MAC) send('focus-menu-bar');
}

function isOpenAtLogin() {
  // Windows compares the arguments as well, so they must match the ones set below.
  const login = app.getLoginItemSettings({ args: LOGIN_ARGS });
  // Turned off in Task Manager: still listed there, but Windows won't open it.
  return login.openAtLogin && !(IS_WIN && login.executableWillLaunchAtLogin === false);
}
const LOGIN_ARGS = ['--hidden'];

function setOpenAtLogin(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, args: LOGIN_ARGS });
  settingsChanged(); // shows what the system says now, which may still be no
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
  const locked = appLock.isLocked();
  const menu = Menu.buildFromTemplate(locked ? [
    { ...named('Open InboxHub'), click: () => showWindow() },
    { type: 'separator' },
    { ...named('Quit InboxHub'), click: () => app.quit() },
  ] : unlessLocked([
    { ...named('Open InboxHub'), click: () => showWindow() },
    ...(accountItems.length ? [{ type: 'separator' }, ...accountItems] : []),
    { type: 'separator' },
    ...notificationMenuItems(),
    { type: 'separator' },
    { ...named('Theme'), submenu: themeMenuItems() },
    { ...named('Open at login'), type: 'checkbox', checked: isOpenAtLogin(), click: (item) => setOpenAtLogin(item.checked) },
    updateActionItem(),
    ...(canSelfInstall()
      ? [{ ...named('Install Updates Automatically'), type: 'checkbox', checked: autoInstallUpdates(), click: (item) => setAutoInstallUpdates(item.checked) }]
      : []),
    shareAppItem(),
    settingsItem(),
    lockItem(),
    { type: 'separator' },
    { ...named('Quit InboxHub'), click: () => app.quit() },
  ]));
  tray.setContextMenu(menu);
  const state = locked ? tr('locked') : allMuted() ? tr('notifications muted') : status.workHours?.note;
  tray.setToolTip(
    (status.total > 0 ? `${APP_NAME} — ${tr('{n} unread', { n: status.total })}` : APP_NAME) + (state ? ` (${state})` : ''),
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

// "Download the app" links in the services' pages (app stores, desktop
// downloads): InboxHub already is the desktop app, so a click does nothing.
const DOWNLOAD_PAGES = [
  /^ms-windows-store:/i,
  /^https?:\/\/(get|apps)\.microsoft\.com\//i,
  /^https?:\/\/(www\.)?microsoft\.com\/([a-z-]+\/)?(store\/|microsoft-teams\/download-app)/i,
  /^https?:\/\/(apps|itunes)\.apple\.com\//i,
  /^https?:\/\/play\.google\.com\/store\/apps/i,
  /^https?:\/\/(www\.)?whatsapp\.com\/download/i,
  /^https?:\/\/(desktop\.telegram\.org|(www\.)?telegram\.org\/(apps|dl))/i,
  /^https?:\/\/(www\.)?slack\.com\/(intl\/[a-z-]+\/)?downloads?\b/i,
  /^https?:\/\/(www\.)?discord\.com\/(api\/)?download/i,
  /^https?:\/\/dl\.discordapp\.net\//i,
  /^https?:\/\/aka\.ms\/getteams/i,
  /^https?:\/\/(www\.)?messenger\.com\/desktop/i,
];
const isDownloadPage = (url) => DOWNLOAD_PAGES.some((re) => re.test(String(url || '')));

// Calls while a VPN is on. Once a page may use the microphone, WebRTC offers
// every network adapter, so a call's audio could leave through Wi-Fi, around the
// VPN, while the chat itself goes through it, and the call fails to connect.
// This policy keeps calls on the route the system uses for everything else. It
// follows the VPN being turned on or off, and is the normal route without one.
const CALL_NETWORK_POLICY = 'default_public_and_private_interfaces';

// A window an account opens. While locked it stays hidden until you unlock.
const allowWindow = (width, height) => ({
  action: 'allow',
  overrideBrowserWindowOptions: { width, height, autoHideMenuBar: true, webPreferences: { ...captureGuard.framePreferences } },
});

app.on('web-contents-created', (_e, contents) => {
  contents.setWebRTCIPHandlingPolicy(CALL_NETWORK_POLICY);
  watchForGoogleRefusal(contents);
  attachChatMenu(contents, { isChat: () => serviceBySession.has(contents.session), sessions: () => serviceBySession.keys(), replies: {
    list: savedReplies,
    insert: (frame, reply) => insertReplyIn(frame, reply),
    manage: () => { showWindow(); send('saved-replies', 'manage'); },
  } });
  if (contents.getType() === 'webview') media.watch(contents);
  if (contents.getType() === 'window') {
    // Keep background accounts fully awake so their messages and calls arrive on time.
    contents.on('will-attach-webview', (_ev, webPreferences, params) => {
      // Read by webview-preload.js: this page has to ask before it may notify.
      const acc = savedAccounts.find((a) => `persist:${a.id}` === params.partition);
      if (acc && isCustom(acc)) webPreferences.additionalArguments = ['--inboxhub-website'];
      webPreferences.backgroundThrottling = false;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      Object.assign(webPreferences, captureGuard.framePreferences);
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
  watchMenuBarKeys(contents, focusMenuBar);
  watchFindKeys(contents);
  const svc = () => serviceBySession.get(contents.session);

  // Keys for switching accounts work while you type in a chat, whatever the page does with them.
  contents.on('before-input-event', (ev, input) => {
    const key = appKey(input, IS_MAC);
    if (!key || (key === 'lock' && !appLock.hasPin())) return;
    ev.preventDefault(); // neither the page nor the menu gets it as well
    APP_KEYS[key]();
  });

  // Links that open a new window go to the default browser, except sign-in
  // popups and the service's own windows (calls, pop-outs).
  contents.setWindowOpenHandler(({ url }) => {
    if (isDownloadPage(url)) return { action: 'deny' };
    if (offerShare(contents, url)) return { action: 'deny' };
    if (isSignInPopup(url)) {
      return allowWindow(520, 720);
    }
    if (isOwnWindow(svc(), url)) {
      return allowWindow(1000, 720);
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
    if (isDownloadPage(url)) {
      ev.preventDefault();
      return;
    }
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
let savedAccounts = []; // as the window last loaded or saved them

ipcMain.handle('accounts:load', async () => {
  const accounts = loadAccounts();
  savedAccounts = accounts;
  keepSites(accounts);
  accounts.forEach((a) => configurePartition(`persist:${a.id}`, a));
  accountIds = accounts.map((a) => a.id);
  await widenSites(accounts);
  return {
    accounts,
    recent: cleanRecent(settings.recentAccounts, accountIds),
    sleepExplained: settings.sleepExplained === true,
    platform: process.platform,
    version: app.getVersion(),
    developer: DEVELOPER,
    theme: nativeTheme.themeSource,
    muteAll: allMuted(),
    shakeOnMessage: shakeOnMessage(),
    settings: settingsView(),
    siteNotify: sitesMayNotify(),
    userAgent: CHROME_UA,
    webviewPreload: pathToFileURL(path.join(__dirname, 'webview-preload.js')).href,
  };
});

ipcMain.handle('accounts:save', async (_e, accounts) => {
  if (appLock.isLocked() && !onlyAutomaticChanges(savedAccounts, accounts)) throw new Error(`${APP_NAME} is locked`);
  accounts.forEach((a) => configurePartition(`persist:${a.id}`, a));
  accountStore.save(accounts);
  savedAccounts = accounts;
  keepSites(accounts);
  // The last account left a group: its work hours go with it.
  const hours = keepGroups(workHours(), accounts.map((a) => a.group));
  if (hours.groups.length < workHours().groups.length) setWorkHours(hours);
  accountIds = accounts.map((a) => a.id);
  send('site-notify', sitesMayNotify());
  await widenSites(accounts); // last: a later save must never be overtaken by this one
});

// "Website permissions…" in the menu of a website's account.
ipcMain.handle('site:permissions', (_e, id) => {
  const page = accountIds.includes(id) ? accountPage(id) : null;
  const svc = page && serviceBySession.get(page.session);
  const origin = page ? originOf(page.getURL()) : '';
  return sitePermissions.list(id, svc && origin && svc.hosts.some((h) => within(new URL(origin).host, h)) ? origin : '');
});
ipcMain.handle('site:permission-set', (_e, id, origin, kind, value) => {
  const svc = accountIds.includes(id) && serviceBySession.get(session.fromPartition(`persist:${id}`));
  if (!svc || !svc.custom || !KINDS.includes(kind) || !['ask', 'allow', 'block'].includes(value)) return;
  if (!origin || originOf(origin) !== origin || !svc.hosts.some((h) => within(new URL(origin).host, h))) return;
  sitePermissions.set(id, origin, kind, value === 'ask' ? undefined : value === 'allow');
});

ipcMain.handle('accounts:wipe', async (_e, id) => {
  // Its notifications can't be opened or answered any more.
  for (const [key, note] of [...shownNotes]) {
    if (!key.startsWith(`${id}:`)) continue;
    shownNotes.delete(key);
    note.close();
  }
  appLock.forgetAccount(id);
  agent.forgetAccount(id);
  // Log the removed account out for good by deleting its stored session.
  await session.fromPartition(`persist:${id}`).clearStorageData();
  if (Array.isArray(settings.recentAccounts) && settings.recentAccounts.includes(id)) {
    settings.recentAccounts = settings.recentAccounts.filter((r) => r !== id);
    saveSettings();
  }
});

ipcMain.on('account:shown', (_e, id) => accountShown(id));
ipcMain.on('sleep:explained', () => {
  settings.sleepExplained = true;
  saveSettings();
});
// "How to enable AI" opens by itself only once. Asking counts as having seen it.
ipcMain.handle('agent-guide:due', () => {
  if (appLock.isLocked() || settings.agentGuideShown === true) return false;
  settings.agentGuideShown = true;
  saveSettings();
  return true;
});
ipcMain.handle('account:busy-with', (_e, id) => (accountIds.includes(id) ? sleepCheck.busyWith(session.fromPartition(`persist:${id}`)) : ['unknown']));

ipcMain.on('badge:set', (_e, next) => {
  const before = status.total;
  status = next;
  media.update(); // another account may be on screen now
  showCounts(before);
});

// The unread count on the Dock, taskbar, tray and window title. While locked it
// is only a number on the icon.
function showCounts(before = status.total) {
  const { total, dot, overlay: picture } = status;
  if (IS_MAC) app.dock.setBadge(total > 0 ? String(total) : dot ? '•' : '');
  else app.setBadgeCount(total);
  if (IS_WIN && win) {
    // The Windows taskbar has no badge API, so draw the count as an overlay.
    const overlay = picture ? nativeImage.createFromDataURL(picture) : null;
    win.setOverlayIcon(overlay, total > 0 ? tr('{n} unread', { n: total }) : '');
    // Only for more unread than before: quiet accounts aren't in the total, so they never flash.
    if (total > before && !allMuted() && !win.isFocused()) win.flashFrame(true);
  }
  if (win) win.setTitle(total > 0 && !appLock.isLocked() ? `(${total}) ${APP_NAME}` : APP_NAME);
  updateTray();
  refreshAccountMenu();
  sitePermissions.recheck(); // another account may be on screen now
}

ipcMain.on('window:focus', () => showWindow());
// A page's microphone recorded only silence (Windows blocks it without saying so).
ipcMain.on('media:silent', () => {
  if (IS_WIN) offerMediaFix('microphone', { silent: true });
});

// Settings page. Asked for again each time it opens or the window gets the
// focus: "Open at login" can also be changed in the system's own settings.
ipcMain.handle('settings:get', () => {
  updateTray();
  return settingsView();
});
ipcMain.on('settings:set', (_e, key, value) => applySetting(key, value));
ipcMain.on('work-hours:rename-group', (_e, from, to) => {
  if (typeof from !== 'string' || typeof to !== 'string' || !to) return;
  if (workHours().groups.some((g) => g.group === from)) setWorkHours(renameGroup(workHours(), from, to));
});
setUpBackup({
  getWindow: () => win,
  folder: () => app.getPath('documents'),
  version: app.getVersion(),
  accounts: () => savedAccounts,
  settings: settingsView,
  applySetting,
});

// The AI agent: its settings, what it learned and the AI service it asks.
const localVoice = createLocalVoice({ folder: path.join(DATA, 'voice-models'), changed: () => send('agent-voice', localVoice.view()) });
const agent = setUpAgent({
  localVoice,
  file: path.join(DATA, 'agent.json'),
  ipcMain,
  dialog,
  safeStorage,
  getWindow: () => win,
  send,
  isAccount: (id) => accountIds.includes(id),
  savedReplies,
});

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

// ---------- message notifications with Reply ----------
// Chats (WhatsApp, Telegram, Messenger, Slack, Teams, Discord) hand their
// message notifications to the app, which shows them with a Reply box, on
// Windows and on the Mac. Replying sends the text in that chat without opening
// the window; clicking opens the chat. The notifications are kept here until
// they close, or their events would be lost when they are garbage-collected.
const shownNotes = new Map(); // noteKey -> Notification
// Pages number their notifications from 1 on every load; `load` tells the loads apart.
const noteKey = ({ accountId, id, load }) => `${accountId}:${String(load || '').slice(0, 64)}:${id | 0}`;
const NOTE_ICON_MS = 2500;

// The page's picture, fetched with the account's own sign-in (no CORS here).
// Checked before it is unpacked (picture-check.js); without one the app's icon shows.
async function notificationIcon(accountId, icon) {
  if (!icon) return null;
  if (icon.startsWith('data:image/png;base64,')) {
    const data = Buffer.from(icon.slice(icon.indexOf(',') + 1), 'base64');
    if (!isSafePicture(data)) return null;
    const img = nativeImage.createFromBuffer(data);
    return img.isEmpty() ? null : img;
  }
  if (!/^https:/.test(icon)) return null;
  try {
    const ses = session.fromPartition(`persist:${accountId}`);
    const res = await ses.fetch(icon, { signal: AbortSignal.timeout(NOTE_ICON_MS) });
    if (!res.ok) return null;
    const data = await readAtMost(res);
    if (!data || !isSafePicture(data)) return null;
    const img = nativeImage.createFromBuffer(data);
    return img.isEmpty() ? null : img.resize({ width: 96, height: 96 });
  } catch {
    return null;
  }
}

async function showMessageNotification(info) {
  if (!Notification.isSupported() || !info || typeof info.accountId !== 'string') return;
  const key = noteKey(info);
  const load = String(info.load || '').slice(0, 64);
  const icon = (await notificationIcon(info.accountId, String(info.icon || ''))) || path.join(__dirname, 'assets', 'icon.png');
  if (!accountIds.includes(info.accountId)) return; // removed while the picture loaded
  const where = [info.account, info.service].filter(Boolean).join(' \u00b7 ');
  const locked = appLock.isLocked(); // asked only now: it may have changed while the picture loaded
  const accountLocked = appLock.isAccountLocked(info.accountId);
  const note = new Notification(locked || accountLocked ? {
    // No text and no Reply; with all of InboxHub locked, not even which account.
    id: info.tag ? `${info.accountId}:${String(info.tag).slice(0, 120)}` : undefined,
    title: (!locked && where) || APP_NAME,
    body: tr('New message'),
    icon: path.join(__dirname, 'assets', 'icon.png'),
    silent: Boolean(info.silent),
  } : {
    // Same tag: the new notification takes the old one's place, as in the browser.
    id: info.tag ? `${info.accountId}:${String(info.tag).slice(0, 120)}` : undefined,
    title: String(info.title || where || APP_NAME),
    subtitle: IS_MAC ? where : undefined,
    body: String(info.body || ''),
    icon,
    silent: Boolean(info.silent),
    hasReply: info.canReply !== false,
    replyPlaceholder: where ? tr('Reply from {account}', { account: where }) : tr('Reply'),
    groupId: IS_WIN ? info.accountId : undefined,
    groupTitle: IS_WIN && where ? where : undefined,
  });
  const forget = () => {
    if (shownNotes.get(key) === note) shownNotes.delete(key);
  };
  note.on('click', () => {
    showWindow({ steal: true });
    const open = () => send('notify-click', { accountId: info.accountId, id: info.id | 0, load });
    if (appLock.isLocked()) afterUnlock = open;
    else open();
  });
  note.on('reply', (details, legacy) => {
    const text = String((details && details.reply) || legacy || '').trim();
    if (text && !appLock.isLocked() && !appLock.isAccountLocked(info.accountId)) send('notify-reply', { accountId: info.accountId, id: info.id | 0, load, text });
    forget();
  });
  // Timed out means moved to the notification center, where Reply still works.
  note.on('close', (details) => {
    if (!details || details.reason !== 'timedOut') forget();
  });
  note.on('failed', forget);
  shownNotes.get(key)?.close();
  shownNotes.set(key, note);
  // Old ones still in the notification center keep working until there are many.
  if (shownNotes.size > 200) shownNotes.delete(shownNotes.keys().next().value);
  note.show();
}

ipcMain.on('notify:show', (_e, info) => {
  if (allMuted()) return;
  showMessageNotification(info).catch((err) => console.error('Notification failed:', err));
});
// The chat closed its notification (read on another device, for example).
ipcMain.on('notify:close', (_e, info) => {
  const key = noteKey(info || {});
  const note = shownNotes.get(key);
  if (!note) return;
  shownNotes.delete(key);
  note.close();
});

// A sender's picture for the Inbox. The window can't load pictures from the web
// itself, so it gets this one as a small PNG.
ipcMain.handle('inbox:icon', async (_e, accountId, icon) => {
  if (typeof icon !== 'string' || icon.length > 4000 || !icon.startsWith('https:')) return '';
  if (!status.accounts.some((a) => a.id === accountId)) return '';
  const img = await notificationIcon(accountId, icon);
  return img ? img.toDataURL() : '';
});

// "Sign in to Google with browser" from an account's menu.
ipcMain.handle('account:google-sign-in', (_e, id) =>
  runBrowserSignIn(session.fromPartition(`persist:${id}`), win, tr('Sign in to Google in your browser')),
);
// The title bar's menus (Windows and Linux): what to draw, and what was clicked.
ipcMain.handle('menu:get', () => (IS_MAC ? [] : serializeMenu()));
ipcMain.on('menu:run', (e, id, pageId) => {
  if (!win || e.sender !== win.webContents) return;
  // Copy, Paste, Undo... act on this account's page, or on the window itself.
  const page = Number.isInteger(pageId) ? webContents.fromId(pageId) : null;
  const usable = page && page.hostWebContents === win.webContents && !appLock.isAccountLocked(accountBySession.get(page.session));
  runMenuItem(id, win, usable ? page : win.webContents);
});
ipcMain.on('theme:set', (_e, theme) => setTheme(theme));
ipcMain.on('updates:check', () => checkForUpdates({ manual: true }));
ipcMain.handle('update:state', () => updateView());
ipcMain.on('update:start', () => startUpdate());
ipcMain.on('update:restart', () => restartToUpdate());
ipcMain.on('update:pause', () => pauseUpdate());
ipcMain.on('update:skip', () => skipUpdate());
ipcMain.on('update:notes', () => upd.update && shell.openExternal(upd.update.page));
// The share picker: copy the message, or open the link the usual way.
ipcMain.on('app:share', () => shareApp());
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
let ringing = []; // every call that rings now, the newest last: { accountId, id, load, until, ... }
let currentCall = null; // the one in the popup
let callTimer = null;
let callToAnswer = null; // the call that is answered after unlocking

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
      title: tr('Incoming call'),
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
  const deliver = () => callWin && !callWin.isDestroyed() && callWin.webContents.send('call:show', callView());
  if (callWin.webContents.isLoading()) callWin.webContents.once('did-finish-load', deliver);
  else deliver();
  callWin.showInactive();
  if (IS_MAC) app.dock.bounce('critical');
  if (IS_WIN && win) win.flashFrame(true);
  clearTimeout(callTimer);
  callTimer = setTimeout(() => endCalls((c) => c === info || c.until <= Date.now()), info.until - Date.now());
}

// What the popup shows: while locked, only that somebody is calling. When only
// the account is locked, also which one to unlock: the sidebar shows that too.
function callView() {
  if (appLock.isLocked() || !currentCall) return { locked: true };
  return appLock.isAccountLocked(currentCall.accountId) ? { locked: true, name: currentCall.name } : currentCall;
}

// Locked or unlocked while it rings. Hidden, it still holds the last caller's name.
function refreshCallPopup() {
  if (callWin && !callWin.isDestroyed() && !callWin.webContents.isLoading()) callWin.webContents.send('call:show', callView());
}

function hideCallPopup() {
  clearTimeout(callTimer);
  ringing = [];
  currentCall = null;
  if (callWin && !callWin.isDestroyed()) callWin.hide();
}

// These calls no longer ring. If the one in the popup is among them, the popup
// shows another that still does, or goes.
function endCalls(over) {
  ringing = ringing.filter((c) => !over(c));
  if (!currentCall || ringing.includes(currentCall)) return;
  if (ringing.length) showCallPopup(ringing.at(-1));
  else hideCallPopup();
}

// An account is ringing. A service may show the notification of one call again,
// with a new number, and close the old one: that is still the same call.
ipcMain.on('call:incoming', (_e, info) => {
  const call = { ...info, until: Date.now() + CALL_POPUP.timeoutMs };
  ringing = ringing.filter((c) => c.accountId !== call.accountId || c.title !== call.title || c.body !== call.body);
  ringing.push(call);
  showCallPopup(call);
});

// The service closed its call notification (answered, declined or missed).
// Without a call: every one of this account, whose page is gone.
ipcMain.on('call:ended', (_e, accountId, call) => {
  const over = (c) => c.accountId === accountId && (!call || (c.id === call.id && c.load === call.load));
  endCalls(over);
  if (callToAnswer && over(callToAnswer)) callToAnswer = null;
});

// Shows the call's account, and answers if asked to: when the account is locked,
// once it is unlocked, unless the call stopped ringing meanwhile.
function takeCall(call, action, until) {
  const { accountId } = call;
  if (action === 'answer' && appLock.isAccountLocked(accountId)) {
    callToAnswer = call;
    afterAccountUnlock = { id: accountId, answer: () => { if (callToAnswer === call && Date.now() < until) send('call-action', { accountId, action: 'answer' }); } };
    action = 'open';
  }
  send('call-action', { accountId, action });
}

// Buttons in the popup.
ipcMain.on('call:action', (_e, action) => {
  const call = currentCall;
  if (!call) return hideCallPopup();
  endCalls((c) => c.accountId === call.accountId); // the button is pressed in its page, for whichever call that shows
  if (action === 'answer' || action === 'open') {
    showWindow({ steal: true });
    const until = Date.now() + CALL_POPUP.timeoutMs;
    if (appLock.isLocked()) {
      // Answered after unlocking, unless it stopped ringing meanwhile.
      callToAnswer = action === 'answer' ? call : null;
      afterUnlock = () => takeCall(call, callToAnswer === call && Date.now() < until ? 'answer' : 'open', until);
      return;
    }
    takeCall(call, action, until);
  } else if (action === 'decline') {
    send('call-action', { accountId: call.accountId, action });
  }
});

// ---------- app lifecycle ----------
app.on('second-instance', () => showWindow());
// Google renews its sign-in cookies every few minutes, and the cookie store
// writes them to disk only every 30 seconds or so. If the app is closed in
// between (Windows shutting down, an update, Quit) the old cookie stays on
// disk, Google no longer accepts it, and Gmail asks you to sign in again. So
// the cookies are saved often, and always before the app quits.
const COOKIE_FLUSH_MS = 60 * 1000;
const flushCookies = () =>
  Promise.race([
    Promise.all([...serviceBySession.keys()].map((ses) => ses.cookies.flushStore().catch(() => {}))),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
let cookiesSaved = false;
// The computer is shutting down: no time to install an update then.
let shuttingDown = false;

app.on('before-quit', (e) => {
  quitting = true;
  if (cookiesSaved) return;
  e.preventDefault();
  saveRecent();
  flushCookies().finally(() => {
    cookiesSaved = true;
    // A downloaded update installs now, when "Install Updates Automatically" is on.
    if (autoInstallUpdates() && !shuttingDown) installDownloadedUpdate({ relaunch: false });
    app.quit();
  });
});

app.whenReady().then(() => {
  // Installed builds take their icon from the app bundle; this covers `npm start`.
  const devIcon = path.join(__dirname, 'assets', 'icon.png');
  if (IS_MAC && !app.isPackaged && fs.existsSync(devIcon)) app.dock.setIcon(devIcon);
  applyLanguage(); // first of all: everything after it has words
  appLock.start({ inBackground: startHidden });
  buildMenu();
  createWindow();
  createTray();
  cleanUpOldUpdate();
  scheduleUpdateChecks();
  setInterval(flushCookies, COOKIE_FLUSH_MS);
  // Shutting down or signing out of Windows/macOS closes the app without "before-quit".
  powerMonitor.on('shutdown', () => {
    shuttingDown = true;
    saveRecent();
    flushCookies();
  });
  powerMonitor.on('suspend', () => { flushCookies(); });
  // Work hours may have started or ended while the computer slept.
  powerMonitor.on('resume', () => send('recheck-work-hours'));
});

app.on('activate', () => {
  if (win) showWindow();
});
