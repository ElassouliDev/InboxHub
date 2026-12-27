// The app lock: a PIN that keeps people at this computer out of the chats.
//
// While locked, the window shows another page altogether (lock.html): the view
// with the sidebar and the accounts is taken out of the window, not covered. It
// keeps running, so messages and calls still arrive. The keyboard is kept away
// from it as well, because a page can take the focus even when it isn't in a
// window. main.js asks isLocked() before it shows a name or a message anywhere
// else: the menus, the tray, notifications and the call popup.
//
// One account can be locked by itself as well, with the same PIN. The window then
// shows account-lock.js in place of its page, and the rest here covers what the
// window can't: the keyboard, the account's own windows and the developer tools.
//
// The files on the disk are not encrypted. The lock screen says so in Settings.
const { app, BrowserWindow, WebContentsView, dialog, ipcMain, powerMonitor, systemPreferences, webContents } = require('electron');
const path = require('path');
const { cleanPin, hashPin, pinFits, addTry, waitLeft, idleVerdict, guardMessages, MIN_PIN } = require('./lock-rules');
const { tr, confirmsReset } = require('./i18n');

const IDLE_CHECK_MS = 15 * 1000;
const ANSWER_MS = 1000;

// settings, save(): settings.json; save throws when it can't be written.
// getWindow(): the main window. isCallPopup(window). background(): its colour.
// accountOf(contents): the id of the account a page belongs to (also its windows), if any.
// isAccount(id): whether there is such an account.
// frameUsesMedia(contents): whether a frame in it asked for the microphone.
// removeAllAccounts(): for a forgotten PIN. changed(): locked or unlocked just now.
// accountsChanged(): the same, for single accounts.
function createAppLock({
  settings, save, getWindow, isCallPopup, background, accountOf, isAccount, frameUsesMedia, removeAllAccounts, reopen, changed, accountsChanged,
  isMac = process.platform === 'darwin',
}) {
  let locked = false;
  let screen = null; // the lock page's view
  let content = null; // the window's own view, while it is out of the window
  let hidden = []; // windows accounts opened, hidden while locked
  let dialogs = new AbortController(); // closes message boxes when the lock comes on
  let waiting = []; // functions to call after unlocking, with true, or with false when it won't be the same app any more
  let resetting = false;

  const hasPin = () => Object.hasOwn(settings, 'appLock');
  const isLocked = () => locked;
  const accountPage = (contents) => accountOf(contents) !== undefined;
  // Accounts locked by themselves. Kept in settings.json, so they stay locked after a restart.
  const lockedAccounts = () => (hasPin() && Array.isArray(settings.lockedAccounts) ? settings.lockedAccounts.filter(isAccount) : []);
  const isAccountLocked = (id) => lockedAccounts().includes(id);
  const pageLocked = (contents) => locked || isAccountLocked(accountOf(contents));
  guardMessages(ipcMain, isLocked);

  // Message boxes, also those of a page: Electron shows a page's alert() and
  // confirm(), in any frame or window, with this same function. None opens while
  // locked and the lock closes the open ones, both as if cancelled. The page
  // isn't kept waiting for the PIN, because it stands still until it is answered.
  const showBox = dialog.showMessageBox;
  dialog.showMessageBox = (...args) => {
    const options = args.pop();
    if (locked) return Promise.resolve({ response: options.cancelId ?? 0, checkboxChecked: false });
    const signal = options.signal ? AbortSignal.any([options.signal, dialogs.signal]) : dialogs.signal;
    return showBox.call(dialog, ...args, { ...options, signal });
  };

  function saveQuietly() {
    try {
      save();
      return true;
    } catch (err) {
      console.error('Could not save settings:', err);
      return false;
    }
  }

  const canTouchId = () => {
    try {
      return isMac && systemPreferences.canPromptTouchID();
    } catch {
      return false;
    }
  };
  const touchIdOn = () => canTouchId() && settings.lockTouchId !== false;

  // ---------- the lock screen ----------
  function createScreen() {
    if (screen && !screen.webContents.isDestroyed()) return;
    screen = new WebContentsView({
      webPreferences: { preload: path.join(__dirname, 'lock-preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    // Only this page's own messages arrive here.
    const { ipc } = screen.webContents;
    ipc.handle('lock:state', state);
    ipc.handle('lock:unlock', (_e, pin) => unlockWithPin(pin));
    ipc.handle('lock:touch-id', unlockWithTouchId);
    ipc.handle('lock:reset', (_e, text) => reset(text));
    screen.webContents.on('render-process-gone', () => { if (locked) load(); });
    load();
  }
  const load = () => screen.webContents.loadFile(path.join(__dirname, 'lock.html')).catch((err) => console.error('The lock screen did not load:', err));
  const state = () => ({ waitMs: waitLeft(settings.lockTries, Date.now()), touchId: touchIdOn() });
  const focusScreen = () => {
    if (locked && screen && !screen.webContents.isDestroyed()) screen.webContents.focus();
  };

  function swap() {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    if (locked && !content) {
      createScreen();
      screen.setBackgroundColor(background());
      content = win.contentView;
      win.contentView = screen;
      if (win.isFocused()) focusScreen();
    } else if (!locked && content) {
      win.contentView = content;
      content = null;
      if (win.isFocused()) win.webContents.focus();
    }
  }

  // ---------- other windows and pages ----------
  // Windows accounts opened (calls, sign-ins) are hidden, the call popup stays
  // (it shows no name then), and any other (the screen picker) is closed.
  function hideWindow(w) {
    if (!w.isVisible() && !w.isMinimized()) return;
    if (!hidden.some((h) => h.window === w)) hidden.push({ window: w, minimized: w.isMinimized() });
    w.hide();
  }
  function hideOthers() {
    const others = BrowserWindow.getAllWindows().filter((w) => w !== getWindow() && !isCallPopup(w));
    others.filter((w) => !accountPage(w.webContents)).forEach((w) => w.destroy());
    others.filter((w) => !w.isDestroyed()).forEach(hideWindow);
  }
  function showOthers() {
    const windows = hidden.filter(({ window: w }) => !w.isDestroyed());
    hidden = windows.filter(({ window: w }) => pageLocked(w.webContents));
    windows.filter((h) => !hidden.includes(h)).forEach(({ window: w, minimized }) => (minimized ? w.minimize() : w.showInactive()));
  }

  const eachAccountPage = (fn) => webContents.getAllWebContents().filter((c) => !c.isDestroyed() && accountPage(c)).forEach(fn);
  const tellPage = (contents) => {
    if (!contents.isDestroyed()) contents.send('chat-mgr:locked', pageLocked(contents));
  };
  // A video in its own small window stays on top of everything.
  const CLOSE_VIDEO = 'if (document.pictureInPictureElement) document.exitPictureInPicture(); 0';
  const closeVideos = (contents) => contents.mainFrame.framesInSubtree.forEach((f) => f.executeJavaScript(CLOSE_VIDEO).catch(() => {}));

  // The window's own tools could show a locked account's page.
  const noDevTools = (contents) => pageLocked(contents) || (lockedAccounts().length > 0 && contents === getWindow()?.webContents);
  const closeDevTools = () => webContents.getAllWebContents().forEach((c) => { if (c.isDevToolsOpened() && noDevTools(c)) c.closeDevTools(); });

  // A page out of the window must not get the keyboard, whatever takes the focus.
  const isOurs = (contents) => {
    const w = BrowserWindow.fromWebContents(contents);
    return (screen && contents === screen.webContents) || Boolean(w && isCallPopup(w));
  };
  app.on('web-contents-created', (_e, contents) => {
    contents.on('before-input-event', (e) => {
      if (!pageLocked(contents) || isOurs(contents)) return;
      e.preventDefault();
      focusScreen();
    });
    contents.on('focus', () => { if (locked && !isOurs(contents)) setImmediate(focusScreen); });
    contents.on('devtools-opened', () => { if (noDevTools(contents)) contents.closeDevTools(); });
    contents.on('dom-ready', () => { if (accountPage(contents)) tellPage(contents); });
  });
  app.on('browser-window-created', (_e, w) => {
    const keepHidden = () => { if (w !== getWindow() && !isCallPopup(w) && pageLocked(w.webContents)) hideWindow(w); };
    w.on('show', keepHidden);
    w.on('restore', keepHidden);
  });

  // ---------- locking ----------
  function lock() {
    if (locked || !hasPin()) return;
    locked = true;
    // Remembered, so the app is still locked after a restart, an update or a crash.
    settings.locked = true;
    saveQuietly();
    dialogs.abort();
    closeDevTools();
    swap();
    hideOthers();
    eachAccountPage(tellPage);
    eachAccountPage(closeVideos);
    if (screen && !screen.webContents.isLoading()) screen.webContents.send('lock:locked');
    changed();
  }

  function unlock() {
    if (!locked) return;
    locked = false;
    delete settings.locked;
    delete settings.lockTries;
    saveQuietly();
    dialogs = new AbortController();
    swap();
    showOthers();
    eachAccountPage(tellPage);
    changed();
    const after = waiting;
    waiting = [];
    after.forEach((fn) => fn(true));
  }

  // ---------- locking single accounts ----------
  function setLockedAccounts(ids) {
    const before = lockedAccounts();
    if (ids.length) settings.lockedAccounts = ids;
    else delete settings.lockedAccounts;
    saveQuietly();
    closeDevTools();
    BrowserWindow.getAllWindows().filter((w) => w !== getWindow() && isAccountLocked(accountOf(w.webContents))).forEach(hideWindow);
    if (!locked) showOthers();
    eachAccountPage((c) => {
      const id = accountOf(c);
      if (before.includes(id) === ids.includes(id)) return;
      tellPage(c);
      if (ids.includes(id)) closeVideos(c);
    });
    accountsChanged();
  }

  // ---------- the PIN ----------
  // One try at a time, and each is counted and saved before it is checked, so
  // neither many at once nor quitting halfway gives free tries.
  let turn = Promise.resolve();
  function check(pin) {
    const result = turn.then(async () => {
      const waitMs = waitLeft(settings.lockTries, Date.now());
      if (waitMs) return { ok: false, waitMs };
      const clean = cleanPin(pin);
      if (!clean) return { ok: false, waitMs: 0 }; // too short to be the PIN: not worth a try
      settings.lockTries = addTry(settings.lockTries, Date.now());
      saveQuietly();
      if (!(await pinFits(clean, settings.appLock))) return { ok: false, waitMs: waitLeft(settings.lockTries, Date.now()) };
      delete settings.lockTries;
      saveQuietly();
      return { ok: true, waitMs: 0 };
    });
    turn = result.catch(() => {});
    return result;
  }

  async function unlockWithPin(pin) {
    if (!locked || resetting) return { ok: false, waitMs: 0 };
    const answer = await check(pin);
    if (answer.ok) unlock();
    return answer;
  }

  let asking = null;
  function unlockWithTouchId() {
    if (!locked || resetting || !touchIdOn()) return { ok: false };
    asking ||= systemPreferences.promptTouchID(tr('unlock InboxHub'))
      .then(() => { if (!resetting) unlock(); return { ok: true }; }, () => ({ ok: false })) // cancelled, or not recognised
      .finally(() => { asking = null; });
    return asking;
  }

  // Forgot the PIN: everything it protects goes, then the PIN.
  async function reset(text) {
    if (!locked || resetting || !confirmsReset(text)) return { ok: false };
    resetting = true;
    try {
      hidden = [];
      const dropped = waiting;
      waiting = [];
      dropped.forEach((fn) => fn(false)); // they were about accounts that are going
      await removeAllAccounts();
      delete settings.appLock;
      delete settings.lockTries;
      delete settings.lockedAccounts;
      saveQuietly();
      await reopen();
      unlock();
      return { ok: true };
    } catch (err) {
      // Still locked: some accounts may still be there.
      console.error('Could not remove the accounts:', err);
      await reopen();
      return { ok: false, failed: true };
    } finally {
      resetting = false;
    }
  }

  // ---------- from the Settings page ----------
  const fromWindow = (e) => {
    const win = getWindow();
    return Boolean(win) && e.sender === win.webContents;
  };
  const wrong = ({ waitMs }) => ({ ok: false, error: 'wrong', waitMs });

  // Sets the first PIN, or changes it with the current one.
  ipcMain.handle('lock:set', async (e, current, next) => {
    if (!fromWindow(e)) return { ok: false };
    const clean = cleanPin(next);
    if (!clean) return { ok: false, error: 'short', min: MIN_PIN };
    if (hasPin()) {
      const answer = await check(current);
      if (!answer.ok) return wrong(answer);
    }
    const before = settings.appLock;
    settings.appLock = await hashPin(clean);
    if (!saveQuietly()) {
      if (before) settings.appLock = before;
      else delete settings.appLock;
      return { ok: false, error: 'save' };
    }
    changed();
    return { ok: true };
  });

  ipcMain.handle('lock:remove', async (e, current) => {
    if (!fromWindow(e) || !hasPin()) return { ok: false };
    const answer = await check(current);
    if (!answer.ok) return wrong(answer);
    if (locked) return { ok: false }; // it came on meanwhile
    const before = settings.appLock;
    delete settings.appLock;
    if (!saveQuietly()) {
      settings.appLock = before;
      return { ok: false, error: 'save' };
    }
    setLockedAccounts([]); // nothing could open them any more
    changed();
    return { ok: true };
  });

  ipcMain.on('lock:now', (e) => { if (fromWindow(e)) lock(); });

  // ---------- from the sidebar ----------
  ipcMain.on('lock:accounts', (e, ids) => {
    if (!fromWindow(e) || !hasPin() || !Array.isArray(ids)) return;
    setLockedAccounts([...new Set([...lockedAccounts(), ...ids.filter(isAccount)])]);
  });
  ipcMain.handle('lock:open-account', async (e, id, pin) => {
    if (!fromWindow(e) || !isAccountLocked(id)) return { ok: false, waitMs: 0 };
    const answer = await check(pin);
    if (answer.ok) setLockedAccounts(lockedAccounts().filter((other) => other !== id));
    return answer;
  });

  // ---------- locking by itself ----------
  const lockIfSet = (key, standard) => () => { if ((settings[key] ?? standard) === true) lock(); };

  // Being in a call counts as using the app, though nobody touches the keyboard.
  // Frames and call windows can't be asked, so there it goes by the sound.
  async function inCall() {
    const pages = webContents.getAllWebContents().filter((c) => !c.isDestroyed() && accountPage(c));
    const answers = await Promise.all(pages.map((c) => {
      if (c.isCurrentlyAudible() && (c.getType() === 'window' || frameUsesMedia(c))) return true;
      return Promise.race([
        c.executeJavaScript('typeof window.__chatMgrInCall === "function" && Boolean(window.__chatMgrInCall())').catch(() => false),
        new Promise((resolve) => setTimeout(resolve, ANSWER_MS, false)),
      ]);
    }));
    return answers.includes(true);
  }

  async function checkIdle(idleMs = powerMonitor.getSystemIdleTime() * 1000) {
    if (locked || !hasPin()) return;
    const verdict = idleVerdict(settings.lockAfter, idleMs);
    if (verdict === 'lock' || (verdict === 'call' && !(await inCall()))) lock();
  }

  app.whenReady().then(() => {
    const away = lockIfSet('lockOnSleep', true);
    powerMonitor.on('lock-screen', away);
    powerMonitor.on('suspend', away);
    if (isMac) powerMonitor.on('user-did-resign-active', away); // another user signed in
    setInterval(checkIdle, IDLE_CHECK_MS);
  });

  return {
    isLocked,
    lockedAccounts,
    isAccountLocked,
    // Its data is gone, and so is what the lock was for.
    forgetAccount(id) { if (isAccountLocked(id)) setLockedAccounts(lockedAccounts().filter((other) => other !== id)); },
    hasPin,
    canTouchId,
    lock,
    checkIdle,
    // Another language: the lock screen is only shown again after locking, so it can simply load again.
    languageChanged() { if (screen && !locked && !screen.webContents.isDestroyed()) load(); },
    windowHidden: lockIfSet('lockOnHide', false),
    focusScreen,
    // Before the window is created. Whatever the settings say, an app that was
    // locked when it closed opens locked.
    start({ inBackground }) {
      const should = settings.locked === true || settings.lockAtStart !== false || (inBackground && settings.lockOnHide === true);
      if (should) lock();
    },
    // The window was created: show the lock screen in it, if locked. Resolves once it can be shown.
    attach(win) {
      win.on('focus', focusScreen);
      swap();
      return locked ? new Promise((resolve) => screen.webContents.once('did-finish-load', resolve)) : null;
    },
    // Resolves to true now or after unlocking, or to false when the PIN was
    // forgotten and every account removed: then there is nothing to go on with.
    whenUnlocked: () => (locked && !resetting ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve(!locked)),
  };
}

module.exports = { createAppLock };
