// Run by lock.test.js: the real app (src/main.js) with a PIN, stand-in pages for
// the chat sites, and stand-ins for notifications, links and message boxes, which
// are written down. LOCK_STEP says which of the test's starts this is.
const Module = require('module');
const electron = require('electron');
const { app, BrowserWindow, Menu, Tray, dialog, session, shell, webContents } = electron;
const fs = require('fs');
const path = require('path');

const notes = [];
class FakeNotification extends require('events') {
  static isSupported() { return true; }
  constructor(options) { super(); this.options = options; this.closed = false; notes.push(this); }
  show() {}
  close() { this.closed = true; }
}
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? Object.create(electron, { Notification: { value: FakeNotification } }) : load(name, ...rest));

const CHAT = `<!doctype html><title>Chat</title><body><input id="box" autofocus><script>
  window.clicked = []; window.pressed = []; window.beat = 0; setInterval(() => beat++, 50);
  const note = (title, body) => { const n = new Notification(title, { body }); n.onclick = () => clicked.push(title); return n; };
</script><button aria-label="Answer" onclick="pressed.push('answer')">Answer</button><button aria-label="Decline" onclick="pressed.push('decline')">Decline</button>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const errors = [];
process.on('uncaughtException', (err) => errors.push(String(err.stack)));
process.on('unhandledRejection', (err) => errors.push(String(err && err.stack)));
const opened = [];
shell.openExternal = async (url) => { opened.push(url); };
// The check for an unused computer runs every 15 seconds; here it is called by hand.
let checkIdle = null;
const every = global.setInterval;
global.setInterval = (fn, ms, ...rest) => {
  if (ms === 15000) checkIdle = fn;
  return every(fn, ms, ...rest);
};
let idleSeconds = 0;
const boxes = [];
dialog.showMessageBox = (...args) => new Promise((resolve) => {
  const options = args.at(-1);
  boxes.push(options.message);
  options.signal.addEventListener('abort', () => resolve({ response: options.cancelId }));
});
const buttons = []; // the colours behind the window buttons
const { setTitleBarOverlay } = BrowserWindow.prototype;
BrowserWindow.prototype.setTitleBarOverlay = function (options) { buttons.push(options.color); return setTitleBarOverlay.call(this, options); };
let trayMenu = null;
let trayTip = '';
Tray.prototype.setContextMenu = (menu) => { trayMenu = menu; };
Tray.prototype.setToolTip = (text) => { trayTip = text; };

const IDS = ['acc-1', 'acc-2'];
app.whenReady().then(() => IDS.forEach((id) => {
  session.fromPartition(`persist:${id}`).protocol.handle('https', () => new Response(CHAT, { headers: { 'content-type': 'text/html' } }));
}));
require('../../src/main.js');

const saved = (name) => JSON.parse(fs.readFileSync(path.join(process.env.CHAT_MANAGER_DATA, name), 'utf8'));
const labels = (menu) => menu.items.flatMap((i) => [i.label, ...(i.submenu ? labels(i.submenu) : [])]).filter(Boolean);
const items = (menu) => menu.items.flatMap((i) => (i.submenu ? items(i.submenu) : [i])).filter((i) => i.type !== 'separator');
const lockScreen = () => webContents.getAllWebContents().find((c) => c.getURL().endsWith('/lock.html') && !c.isLoading());
const mainWindow = () => BrowserWindow.getAllWindows().find((w) => /index\.html$|about:blank/.test(w.webContents.getURL()));
// The page in front of the person: the window's own, or the lock screen.
const showing = (win) => win.contentView.webContents?.getURL().split('/').pop() || 'app';
const page = (id) => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.session === session.fromPartition(`persist:${id}`) && !c.isLoading());
const type = async (pin) => {
  const c = lockScreen();
  await c.executeJavaScript(`document.getElementById('pin').value = ${JSON.stringify(pin)}; document.getElementById('unlock').requestSubmit(); 0`, true);
  await sleep(900);
};
const message = () => lockScreen().executeJavaScript(`document.getElementById('message').textContent`);

const STEPS = {
  async first() {
    const r = {};
    const win = await until('the window', mainWindow);
    const inWindow = (code) => win.webContents.executeJavaScript(code, true);
    const work = await until('the first account', () => page('acc-1'));
    await until('the second account', () => page('acc-2'));
    const inPage = (code, c = work) => c.executeJavaScript(code, true);
    await sleep(500);
    r.before = { showing: showing(win), lockItem: labels(Menu.getApplicationMenu()).find((l) => /lock/i.test(l)) };

    // Setting the PIN on the Settings page.
    Menu.getApplicationMenu().items[0].submenu.items.find((i) => /Set Up App Lock/.test(i.label)).click();
    await sleep(500);
    const submit = (...values) => inWindow(`(() => { const f = document.querySelector('.pin-form'); [...f.querySelectorAll('input')].forEach((el, i) => { el.value = ${JSON.stringify(values)}[i]; }); f.requestSubmit(); })()`);
    const button = (label) => inWindow(`[...document.querySelectorAll('#settings-privacy button')].find((b) => !b.hidden && b.textContent.startsWith('${label}')).click()`);
    const note = () => inWindow(`document.querySelector('.pin-note').textContent`);
    await button('Set a PIN');
    await submit('123', '123');
    r.short = await note();
    await submit('1234', '1235');
    r.mismatch = await note();
    await submit('1234', '1234');
    await sleep(500);
    r.set = await note();
    await button('Change PIN');
    // Checking a PIN takes a while on a busy computer.
    await submit('9999', '5678', '5678');
    r.changeWrong = await until('the answer', async () => /current PIN/.test(await note()) && note());
    r.removeWrong = await inWindow(`api.removePin('0000')`);
    await submit('1234', '2468', '2468');
    r.changed = await until('the change', async () => /was changed/.test(await note()) && note());
    r.settingsView = await inWindow('api.getSettings()');
    r.storedKeys = Object.keys(saved('settings.json').appLock);
    await inWindow(`api.setSetting('lockAtStart', false); Settings.leave()`);
    await sleep(300);

    // Things that are open when the lock comes on.
    await inPage(`note('Ann', 'Secret text'); 0`);
    await inPage(`window.open('https://web.whatsapp.com/pop', '', 'width=300,height=300'); 0`);
    const popup = await until('the popup', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/pop')));
    await inWindow(`setUnread('acc-1', 'title', 3)`);
    await sleep(500);
    r.titleOpen = win.getTitle();
    r.noteOpen = notes.at(-1).options.title;
    const oldMenu = Menu.getApplicationMenu();
    const oldTray = trayMenu;
    r.trayHadNames = labels(oldTray).some((l) => l.includes('Workplace'));
    win.webContents.openDevTools({ mode: 'detach' });
    await until('the developer tools', () => win.webContents.isDevToolsOpened());

    oldMenu.items[0].submenu.items.find((i) => /^Lock/.test(i.label)).click();
    await until('the lock screen', lockScreen);
    await sleep(700);
    const state = async () => ({
      showing: showing(win), title: win.getTitle(), popup: popup.isVisible(), devtools: win.webContents.isDevToolsOpened(),
      menus: labels(Menu.getApplicationMenu()), tray: labels(trayMenu), tip: trayTip, saved: saved('settings.json').locked,
    });
    r.locked = await state();
    r.oldNoteClosed = notes[0].closed;
    const beat = await inPage('beat');
    await sleep(500);
    r.keepsRunning = (await inPage('beat')) > beat;

    // The keyboard: a page takes the focus and keys are pressed.
    await inWindow(`document.querySelector('webview.active').focus()`);
    work.focus();
    await sleep(200);
    for (const c of [win.webContents, work]) for (const [keyCode, modifiers] of [['x', []], ['P', ['control']], ['F', ['control']], ['Tab', ['control']], ['I', ['control', 'shift']], ['F10', []]]) {
      c.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'x') c.sendInputEvent({ type: 'char', keyCode });
      c.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    }
    await sleep(400);
    const windowState = () => inWindow(`({ active: activeId, dialogs: document.querySelectorAll('dialog[open]').length, find: document.querySelector('.find:not([hidden]), #find:not([hidden])') !== null,
      pages: [...document.querySelectorAll('#views > section')].filter((s) => !s.hidden).length, menu: MenuUI.isOpen(), accounts: accounts.map((a) => a.name) })`);
    r.typed = await inPage(`document.getElementById('box').value`);
    r.focusBack = lockScreen().isFocused() || !win.isFocused();
    r.afterKeys = await windowState();

    // Every item of the menus from before, and every function the window has.
    const files = () => JSON.stringify([saved('accounts.json'), saved('settings.json')]);
    const filesBefore = files();
    const zoom = work.getZoomLevel();
    for (const item of [...items(oldMenu), ...items(oldTray)]) {
      if (item.role || /Quit|Close Window|Maximize/.test(item.label)) continue; // roles: see devtools below
      item.click(item, win, {});
    }
    win.webContents.openDevTools({ mode: 'detach' }); // as the "Toggle Developer Tools" item does
    await inWindow(`Promise.allSettled([
      ...accounts.flatMap((a) => [api.wipe(a.id), api.googleSignIn(a.id)]),
      api.save([]), api.save(accounts.map((a) => ({ ...a, name: 'Changed' }))),
      api.exportBackup(), api.chooseBackup(), api.restoreBackup({ settings: true }), api.setPin('2468', '0000'), api.removePin('2468'),
      ...['setTheme', 'checkUpdates', 'startUpdate', 'restartToUpdate', 'skipUpdate', 'updateNotes', 'shareApp', 'micSilent', 'sleepExplained'].map((f) => api[f]('dark')),
      api.setMuteAll(true), api.copyText('stolen'), api.openLink('https://elsewhere.example/'), api.setSetting('lockOnSleep', false), api.setSetting('muteAll', true),
      api.renameWorkHoursGroup('a', 'b'), api.runMenuItem('File/Add Account'),
    ].map((p) => Promise.resolve(p))).then((all) => all.map((x) => x.status))`);
    await sleep(700);
    r.refused = { files: files() === filesBefore, opened, boxes: [...boxes], state: await windowState(), zoom: work.getZoomLevel() === zoom, devtools: win.webContents.isDevToolsOpened(), showing: showing(win) };
    r.savesMutes = await inWindow(`api.save(accounts.map((a) => ({ ...a, mutedUntil: 0 }))).then(() => 'saved', () => 'refused')`);

    // Another start, the Dock and the tray bring up the lock screen.
    win.hide();
    app.emit('second-instance');
    app.emit('activate');
    trayMenu.items[0].click();
    await sleep(300);
    r.shownAgain = { visible: win.isVisible(), showing: showing(win), popup: popup.isVisible() };
    popup.show();
    await sleep(200);
    r.popupForced = popup.isVisible();
    await inPage(`window.open('https://web.whatsapp.com/late', '', 'width=300,height=300'); 0`);
    const late = await until('the late popup', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/late')));
    await sleep(300);
    r.latePopup = late.isVisible();

    // Messages: one from a chat with Reply, one from a page that shows its own.
    const from = notes.length;
    await inPage(`note('Ann', 'More secrets'); 0`);
    await until('its notification', () => notes.length > from);
    r.note = notes.at(-1).options;
    r.inbox = await inWindow(`inbox.all().some((e) => e.body === 'More secrets')`);
    notes.at(-1).emit('reply', { reply: 'sent while locked' });
    notes.at(-1).emit('click');
    await sleep(300);
    r.afterNoteClick = { showing: showing(win), clicked: await inPage('clicked') };

    // A call.
    await inPage(`window.ring = new Notification('Ann', { body: 'Incoming video call' }); 0`);
    const callWin = await until('the call popup', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/call.html') && w.isVisible()));
    await sleep(500);
    const callText = () => callWin.webContents.executeJavaScript(`document.body.innerText + '|' + document.title`);
    r.callLocked = await callText();
    const press = (id) => callWin.webContents.executeJavaScript(`document.getElementById('${id}').click()`).catch(() => {});
    await press('decline');
    await sleep(600);
    r.declined = await inPage('pressed');
    await inPage(`window.ring = new Notification('Ann', { body: 'Incoming video call' }); 0`);
    await sleep(500);
    await press('answer');
    await sleep(600);
    r.answeredWhileLocked = { pressed: await inPage('pressed'), showing: showing(win) };

    // Unlocking.
    await type('12');
    r.tooShort = saved('settings.json').lockTries || null;
    await type('1234');
    r.wrong = { message: await message(), showing: showing(win), tries: saved('settings.json').lockTries.count };
    await type('٢٤٦٨');
    await sleep(700);
    r.unlocked = { ...(await state()), pressed: await inPage('pressed'), active: (await windowState()).active };
    delete r.unlocked.menus;
    r.menuBack = labels(Menu.getApplicationMenu()).some((l) => l.includes('Workplace'));
    r.lateShown = late.isVisible();
    popup.destroy();
    late.destroy();

    // A page of a service without Reply, and a click that waits for the PIN.
    electron.powerMonitor.emit('lock-screen');
    await sleep(500);
    r.lockedBySystem = showing(win);
    await inPage(`note('Bob', 'Hidden'); 0`, page('acc-2'));
    await sleep(400);
    r.secondNote = notes.at(-1).options.body;
    notes.at(-1).emit('click');
    await type('2468');
    await sleep(500);
    r.wentToChat = { active: (await windowState()).active, clicked: await inPage('clicked', page('acc-2')) };

    // Nobody uses the computer: it locks, but not during a call.
    electron.powerMonitor.getSystemIdleTime = () => idleSeconds;
    await inWindow(`api.setSetting('lockAfter', '5')`);
    await sleep(200);
    const idle = async (seconds, call) => {
      idleSeconds = seconds;
      await inPage(`window.__chatMgrInCall = () => ${call}; 0`);
      await checkIdle();
      return showing(win);
    };
    r.idle = [await idle(200, false), await idle(400, true), await idle(400, false)];
    idleSeconds = 0;
    await sleep(500);
    await type('2468');
    // Closed to the tray.
    await inWindow(`api.setSetting('lockOnHide', true)`);
    await sleep(200);
    win.close();
    await sleep(500);
    r.closedToTray = showing(win);
    app.emit('activate');
    await type('2468');
    await inWindow(`api.setSetting('lockOnHide', false); api.setSetting('savedReplies', [{ title: 'Rates', text: 'PRIVATE-REPLY' }]); activate('acc-1')`);
    await sleep(300);

    // A message box that is open is closed; one that comes meanwhile waits.
    const answer = inWindow(`api.googleSignIn('acc-1')`);
    await sleep(300);
    win.webContents.focus();
    page('acc-1').sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: ['control'] });
    await sleep(500);
    r.shortcut = showing(win);
    r.boxClosed = await Promise.race([answer, sleep(1000).then(() => 'open')]);

    // Wrong tries, up to the wait.
    for (let i = 0; i < 5; i++) await type(`000${i}`);
    r.wait = { message: await message(), tries: saved('settings.json').lockTries.count, disabled: await lockScreen().executeJavaScript(`document.getElementById('pin').disabled`) };
    r.rightButWaiting = await lockScreen().executeJavaScript(`lock.unlock('2468')`);
    r.stillLocked = showing(win);
    return r;
  },

  // Calls, notifications and message boxes of the pages (unlocked, then locked).
  async pages() {
    const r = {};
    const win = await until('the window', mainWindow);
    const inWindow = (code) => win.webContents.executeJavaScript(code, true);
    const work = await until('the first account', () => page('acc-1'));
    const mail = await until('the second account', () => page('acc-2'));
    const inPage = (code, c = work) => c.executeJavaScript(code, true);
    await until('the sidebar', () => inWindow(`Boolean(document.querySelector('#tabs .tab.active'))`));
    await sleep(500);

    // Two accounts ring; and one call whose notification is shown again.
    const ring = (name, who, c) => inPage(`window.${name} = note('${who}', 'Incoming voice call'); 0`, c);
    const hangUp = (name, c) => inPage(`${name}.close(); 0`, c);
    const popup = async () => {
      await sleep(300);
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('/call.html'));
      return w && w.isVisible() ? (await w.webContents.executeJavaScript('document.body.innerText')).match(/Ann|Bob/)[0] : null;
    };
    await ring('ann', 'Ann');
    await until('the call popup', popup);
    await ring('bob', 'Bob', mail);
    r.calls = [await popup()];
    await hangUp('bob', mail);
    r.calls.push(await popup());
    await ring('again', 'Ann');
    await hangUp('ann');
    r.calls.push(await popup());
    await ring('bob', 'Bob', mail);
    await hangUp('again');
    r.calls.push(await popup());
    await hangUp('bob', mail);
    r.calls.push(await popup());

    // Answered or declined on the page itself. The service never closes this notification.
    const workerRings = () => inPage(`ServiceWorkerRegistration.prototype.showNotification.call({}, 'Ann', { body: 'Incoming video call' }); 0`);
    const clickOn = async (selector) => {
      const { x, y } = await inPage(`(() => { const b = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
      for (const kind of ['mouseDown', 'mouseUp']) work.sendInputEvent({ type: kind, x, y, button: 'left', clickCount: 1 });
      await sleep(300);
    };
    r.onPage = [];
    await workerRings();
    r.onPage.push(await popup());
    await clickOn('#box'); // anything else leaves it
    r.onPage.push(await popup());
    await clickOn('[aria-label="Decline"]');
    r.onPage.push(await popup());
    await workerRings();
    r.onPage.push(await popup());
    await clickOn('[aria-label="Answer"]');
    r.onPage.push(await popup());
    await workerRings(); // the same call, shown again
    r.onPage.push(await popup());

    // A service worker's notification, asked for by the page.
    let from = notes.length;
    await inPage(`ServiceWorkerRegistration.prototype.showNotification.call({}, 'Ann', { body: 'from the worker' }); 0`);
    await sleep(500);
    r.worker = notes.slice(from).map((n) => [n.options.body, n.options.hasReply]);

    // Message boxes that are open when the lock comes on: in a page, a frame and a window.
    await inWindow(`api.setPin('', '2468')`);
    await inPage(`window.open('https://web.whatsapp.com/pop', '', 'width=300,height=300'); 0`);
    const chatWindow = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/pop') && !w.webContents.isLoading()));
    await inPage(`new Promise((done) => { const f = document.createElement('iframe'); f.src = 'https://elsewhere.example/'; f.onload = () => done(0); document.body.append(f); })`, mail);
    const asking = (...frames) => frames.map((f) => f.executeJavaScript(`confirm('Secret')`, true));
    const inFrame = mail.mainFrame.frames[0];
    const inWindowOfItsOwn = chatWindow.webContents.mainFrame; // while it asks, the page that opened it stands still too
    const open = asking(inFrame, inWindowOfItsOwn);
    await until('the boxes', () => boxes.length === 2);
    buttons.length = 0;
    const unlocked = win.isDestroyed() ? '' : electron.nativeTheme.shouldUseDarkColors;
    await inWindow('api.lockNow()');
    r.boxesClosed = await Promise.race([Promise.all(open), sleep(3000).then(() => 'still open')]);
    r.boxesLocked = await Promise.race([Promise.all(asking(work.mainFrame, inFrame, inWindowOfItsOwn)), sleep(3000).then(() => 'waiting')]);
    // An empty frame, which no script of ours runs in.
    await inPage(`document.body.append(document.createElement('iframe')); frames[0].alert('Secret'); 0`);
    r.boxesShown = boxes.length;
    electron.nativeTheme.themeSource = unlocked ? 'light' : 'dark';
    await sleep(300);
    electron.nativeTheme.themeSource = unlocked ? 'dark' : 'light';
    await sleep(300);
    await until('the lock screen', lockScreen);
    await type('2468');
    r.buttons = { dark: unlocked, seen: [...new Set(buttons)] };

    // An account that is removed takes its call and its notifications along.
    await inPage(`note('Ann', 'About to go'); 0`);
    await sleep(400);
    const last = notes.at(-1);
    await ring('ann', 'Ann');
    r.beforeRemoval = await popup();
    inWindow(`removeAccount('acc-1')`).catch(() => {});
    await sleep(200);
    await inWindow(`document.getElementById('dlg-ok').click()`);
    await until('it to go', () => saved('accounts.json').length === 1);
    r.removed = { popup: await popup(), note: last.options.body, closed: last.closed };
    return r;
  },

  // One account locked by itself, while the others stay open.
  async account() {
    const r = {};
    const win = await until('the window', mainWindow);
    const inWindow = (code) => win.webContents.executeJavaScript(code, true);
    const work = await until('the first account', () => page('acc-1'));
    const mail = await until('the second account', () => page('acc-2'));
    const inPage = (code, c = work) => c.executeJavaScript(code, true);
    await until('the sidebar', () => inWindow(`Boolean(document.querySelector('#tabs .tab.active'))`));
    await sleep(500);
    const state = () => inWindow(`({ form: !accountLock.hidden, page: document.querySelector('webview.active') !== null, marks: document.querySelectorAll('.lock-mark').length, active: activeId })`);
    const menu = async (id, ...path) => {
      await inWindow(`document.querySelector('.tab[data-id="${id}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 90 }))`);
      for (const label of path) {
        await sleep(250);
        await inWindow(`[...document.querySelectorAll('.menu-item')].find((i) => i.querySelector('.menu-label').textContent.startsWith(${JSON.stringify(label)})).click()`);
      }
      await sleep(500);
    };
    const pin = async (value) => {
      await inWindow(`accountLockPin.value = '${value}'; accountLock.requestSubmit()`);
      await sleep(900);
    };

    // Without a PIN there is nothing to lock with.
    await menu('acc-1', 'Lock', 'This account');
    r.noPin = { settings: await inWindow('Settings.isOpen()'), stored: 'lockedAccounts' in saved('settings.json') };
    await inWindow(`Settings.leave(); api.setPin('', '2468')`);
    await sleep(500);

    await inPage(`note('Ann', 'Before'); 0`);
    await inPage(`window.open('https://web.whatsapp.com/pop', '', 'width=300,height=300'); 0`);
    const popup = await until('the popup', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/pop')));
    await sleep(500);
    await menu('acc-1', 'Lock', 'This account');
    r.locked = { ...(await state()), popup: popup.isVisible(), noteClosed: notes[0].closed, app: showing(win), stored: saved('settings.json').lockedAccounts };
    if (process.env.LOCK_SHOT) {
      // The form, the menu and Arabic, for a person to look at.
      const shot = async (name) => { await sleep(400); fs.writeFileSync(path.join(process.env.LOCK_SHOT, name), (await win.webContents.capturePage()).toPNG()); };
      await shot('locked.png');
      await inWindow(`api.setSetting('language', 'ar')`);
      await sleep(400);
      await menu('acc-2', 'قفل');
      await shot('menu-ar.png');
      await inWindow(`MenuUI.close(); api.setSetting('language', 'en')`);
      await sleep(400);
    }

    // Keys, the find bar, the menus and the developer tools don't reach the page.
    work.focus();
    await sleep(200);
    work.sendInputEvent({ type: 'keyDown', keyCode: 'x' });
    work.sendInputEvent({ type: 'char', keyCode: 'x' });
    items(Menu.getApplicationMenu()).find((i) => /^Find in Page/.test(i.label)).click();
    win.webContents.openDevTools({ mode: 'detach' });
    work.openDevTools({ mode: 'detach' });
    await sleep(1000);
    r.kept = { typed: await inPage(`document.getElementById('box').value`), find: await inWindow(`!document.querySelector('.find-bar').hidden`),
      devtools: win.webContents.isDevToolsOpened() || work.isDevToolsOpened() };

    // Its messages say only which account, the other's are as always.
    await inPage(`note('Ann', 'Secret'); 0`);
    await sleep(500);
    r.note = notes.at(-1).options;
    notes.at(-1).emit('reply', { reply: 'sent while locked' });
    r.inboxHides = await inWindow(`inbox.all().some((e) => e.body === 'Secret') && !inboxShown().some((e) => e.accountId === 'acc-1')`);
    r.inboxCount = await inWindow('inboxBadge.textContent');
    await inWindow(`activate('acc-2')`);
    r.other = await state();
    await inWindow(`activate('acc-1')`);
    r.back = await state();

    // A call, answered once the account is unlocked.
    await inPage(`window.ring = new Notification('Ann', { body: 'Incoming video call' }); 0`);
    const callWin = await until('the call popup', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/call.html') && w.isVisible()));
    await sleep(500);
    r.call = await callWin.webContents.executeJavaScript(`document.body.innerText + '|' + document.title`);
    await callWin.webContents.executeJavaScript(`document.getElementById('answer').click()`).catch(() => {});
    await sleep(600);
    r.answeredWhileLocked = await inPage('pressed');

    await pin('1234');
    r.wrong = { ...(await state()), message: await inWindow('accountLockMessage.textContent'), tries: saved('settings.json').lockTries.count };
    await inWindow(`api.lockNow()`);
    await until('the lock screen', lockScreen);
    r.whileAppLocked = await inWindow(`api.unlockAccount('acc-1', '2468').then(() => 'opened', () => 'refused')`);
    await type('2468');
    r.afterApp = { ...(await state()), popup: popup.isVisible() };
    await pin('2468');
    r.unlocked = { ...(await state()), popup: popup.isVisible(), pressed: await inPage('pressed'), stored: 'lockedAccounts' in saved('settings.json') };

    // Every account, and removing the PIN opens them.
    await inWindow(`lockAccounts(accounts)`);
    await sleep(400);
    r.both = await state();
    await inWindow(`api.removePin('2468')`);
    await sleep(600);
    r.pinRemoved = await state();
    await inWindow(`api.setPin('', '2468')`);
    await sleep(400);
    r.pinAgain = await state();
    // For the next start.
    await inWindow(`api.setSetting('lockAtStart', false); lockAccounts([accounts[0]])`);
    await sleep(400);
    mail.focus();
    return r;
  },

  async accountAgain() {
    const win = await until('the window', mainWindow);
    const inWindow = (code) => win.webContents.executeJavaScript(code, true);
    await until('the sidebar', () => inWindow(`Boolean(document.querySelector('#tabs .tab.active'))`));
    await until('the page', () => page('acc-1'));
    await sleep(500);
    const r = await inWindow(`({ form: !accountLock.hidden, page: document.querySelector('webview.active') !== null })`);
    await page('acc-1').executeJavaScript(`note('Ann', 'Secret'); 0`);
    await sleep(500);
    r.note = notes.at(-1).options.body;
    inWindow(`removeAccount('acc-1')`).catch(() => {});
    await sleep(200);
    await inWindow(`document.getElementById('dlg-ok').click()`);
    await until('it to go', () => saved('accounts.json').length === 1);
    await sleep(300);
    r.removed = { stored: 'lockedAccounts' in saved('settings.json'), form: await inWindow('!accountLock.hidden') };
    return r;
  },

  // Locked when it was closed, though "Lock when InboxHub starts" is off.
  async second() {
    const r = {};
    const win = await until('the window', () => mainWindow());
    await until('the lock screen', lockScreen);
    await until('it to be shown', () => win.isVisible());
    await until('the accounts', () => page('acc-1') && page('acc-2'));
    r.start = { showing: showing(win), title: win.getTitle(), menus: labels(Menu.getApplicationMenu()), tray: labels(trayMenu) };
    r.waitKept = (await lockScreen().executeJavaScript(`lock.unlock('2468')`)).waitMs > 0;
    await sleep(500);
    await page('acc-1').executeJavaScript(`note('Ann', 'After a restart'); localStorage.setItem('login', 'yes'); 0`);
    await sleep(500);
    r.note = notes.at(-1).options.body;
    r.wrongWord = await lockScreen().executeJavaScript(`lock.reset('yes')`);
    r.accountsBefore = saved('accounts.json').length;
    const replyKept = () => ['settings.json', 'settings.json.bak'].filter((f) => JSON.stringify(saved(f)).includes('PRIVATE-REPLY')).length;
    r.replyBefore = replyKept() > 0;
    // A Google sign-in that waits for the PIN with a question.
    await page('acc-2').executeJavaScript(`location.href = 'https://accounts.google.com/v3/signin/rejected'; 0`);
    await sleep(1000);
    // Forgot the PIN.
    await lockScreen().executeJavaScript(`document.getElementById('forgot').click(); document.getElementById('confirm').value = 'remove';
      document.getElementById('confirm').dispatchEvent(new Event('input')); document.getElementById('reset').requestSubmit(); 0`);
    await until('the reset', () => showing(win) === 'app', 15000);
    await until('the start screen', () => win.webContents.executeJavaScript(`typeof accounts !== 'undefined' && !document.getElementById('add-page').hidden`).catch(() => false));
    r.reset = { replies: replyKept(), accounts: saved('accounts.json'), backup: saved('accounts.json.bak'), pin: 'appLock' in saved('settings.json'), locked: 'locked' in saved('settings.json'),
      webviews: webContents.getAllWebContents().filter((c) => c.getType() === 'webview').length };
    await sleep(500);
    r.reset.boxes = [...boxes];
    const probe = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:acc-1' } });
    await probe.loadURL('https://web.whatsapp.com/');
    r.reset.login = await probe.webContents.executeJavaScript(`localStorage.getItem('login')`);
    return r;
  },
};

app.whenReady().then(STEPS[process.env.LOCK_STEP]).then((r) => ({ ...r, errors }), (err) => ({ error: String(err && err.stack), errors })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
