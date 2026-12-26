// Run by extras.test.js: the real app with stand-in sites, whose questions and
// links are written down instead of shown. EXTRAS says which part to run.
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, session, shell, webContents } = require('electron');
const fs = require('fs');
const path = require('path');

const PAGE = (host) => `<!doctype html><title>${host === 'www.example.co.uk' ? '(4) ' : ''}${host}</title><body style="margin:0">
  <textarea id="area" style="display:block"></textarea><input id="line"><input id="secret" type="password">
  <div id="rich" contenteditable style="min-height:30px"></div>
  <div id="editor" contenteditable style="min-height:30px"></div>
  <script>
    // As chats do: Enter sends. The editor takes a paste itself.
    window.sent = []; window.pasted = [];
    addEventListener('keydown', (e) => { if (e.key === 'Enter') sent.push(e.target.id); }, true);
    addEventListener('beforeinput', (e) => { if (e.inputType === 'insertParagraph') sent.push('paragraph'); }, true);
    editor.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain');
      pasted.push(text);
      setTimeout(() => { editor.replaceChildren(...text.split('\\n').map((t) => Object.assign(document.createElement('p'), { textContent: t }))); }, 60);
    });
  </script>`;

app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.on('session-created', (ses) => {
  ses.protocol.handle('https', (req) => new Response(PAGE(new URL(req.url).host), { headers: { 'content-type': 'text/html' } }));
});
const opened = [];
const asked = [];
let menu = null;
let answer = 0; // the button pressed: 0 Allow, 1 Block, 2 Not Now
shell.openExternal = async (url) => { opened.push(url); };
dialog.showMessageBox = async (_w, options) => { asked.push(options.message); if (/screen/.test(options.message)) await sleep(1200); return { response: answer }; };
Menu.prototype.popup = function () { menu = this; };
require('../../src/main.js');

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
const saved = (name) => JSON.parse(fs.readFileSync(path.join(process.env.CHAT_MANAGER_DATA, name), 'utf8'));
let win;
const js = (code) => win.webContents.executeJavaScript(code, true);
const page = (id) => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.session === session.fromPartition(`persist:${id}`));
const ready = (id, host) => until(`${id} on ${host}`, async () => {
  const c = page(id);
  return c && !c.isLoading() && new URL(c.getURL()).host === host && (await c.executeJavaScript('Boolean(window.sent)').catch(() => false)) && c;
});
// Runs something and tells which questions it led to.
async function asking(button, run) {
  answer = button;
  asked.length = 0;
  const result = await run();
  return [result, ...asked];
}
const NOTIFY = 'Notification.requestPermission()';
const media = (what) => `navigator.mediaDevices.getUserMedia(${JSON.stringify(what)}).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => e.name)`;

async function sites() {
  const r = {};
  const site = await ready('site', 'www.example.co.uk');
  const run = (code, contents = site) => contents.executeJavaScript(code, true);
  await until('the count', () => js(`unread.site === 4`));
  r.tab = await js(`document.querySelector('.tab[data-id=site]').title.split('  ')[0]`);

  // ---------- pretending, before anything is allowed ----------
  const pretend = `for (const type of ['notify', 'notify-reply-result', 'inbox', 'call', 'message']) postMessage({ __chatMgr: { type, id: 1, title: 'Bank', body: 'Pay now' } }, '*'); 0`;
  await run(pretend);
  await sleep(300);
  r.pretended = [await js('inbox.all().length'), BrowserWindow.getAllWindows().length, toApp.length];

  // ---------- questions ----------
  r.before = await run('Notification.permission');
  r.notify = await asking(0, () => run(NOTIFY));
  r.after = await run('Notification.permission');
  r.notifyAgain = await asking(1, () => run(NOTIFY));
  r.micBlocked = await asking(1, () => run(media({ audio: true })));
  r.micStill = await asking(0, () => run(media({ audio: true })));
  const MIC = `api.setSitePermission('site', 'https://www.example.co.uk', 'microphone'`;
  await js(`${MIC}, 'ask')`);
  r.micAllowed = await asking(0, () => run(media({ audio: true })));
  r.micSilent = await asking(0, () => run(media({ audio: true })));
  r.both = await asking(2, () => run(media({ audio: true, video: true })));
  r.bothAgain = await asking(0, () => run(media({ audio: true, video: true })));
  r.clipboard = await asking(1, () => run(`navigator.clipboard.readText().then(() => 'ok', (e) => e.name)`));
  r.screen = await asking(1, () => run(`navigator.mediaDevices.getDisplayMedia({ video: true }).then(() => 'ok', (e) => e.name)`));
  r.location = await asking(0, () => run(`new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r('refused')))`));
  await js(`api.setSitePermission('site', 'https://elsewhere.example', 'camera', 'allow'); api.setSitePermission('chat', 'https://web.whatsapp.com', 'camera', 'allow')`);

  // A frame from elsewhere, even when the page lets it.
  await run(`new Promise((done) => { const f = document.createElement('iframe'); f.allow = 'microphone *; camera *; clipboard-read *'; f.src = 'https://ads.example/'; f.onload = () => done(0); document.body.append(f); })`);
  const frame = site.mainFrame.frames[0];
  r.frame = await asking(0, async () => [await frame.executeJavaScript(media({ audio: true }), true), await frame.executeJavaScript(NOTIFY, true)]);
  r.saved = saved('settings.json').customSites;

  await run(pretend);
  await until('the Inbox', () => js('inbox.all().length === 1'));
  r.allowed = toApp;

  // ---------- links ----------
  await run(`location.href = 'https://elsewhere.co.uk/'; 0`);
  await sleep(300);
  r.outside = [...opened, new URL(site.getURL()).host];
  await run(`location.href = 'https://login.example.co.uk/'; 0`);
  await ready('site', 'login.example.co.uk');
  r.otherOrigin = await asking(1, () => run(media({ audio: true }))); // same site, another origin: its own question

  // ---------- the dialog and a page in the background ----------
  await js(`openSitePermissions(accounts[0])`);
  r.dialog = await js(`[...siteDlg.querySelectorAll('.site-origin')].map((o) => [o.querySelector('h4').textContent, ...[...o.querySelectorAll('select')].map((s) => s.value)])`);
  await js(`siteDlg.close(); activate('chat'); 0`);
  await sleep(300);
  asked.length = 0;
  answer = 0;
  const waits = run(media({ video: true }));
  await sleep(300);
  r.whileHidden = asked.length;
  await js(`activate('site'); 0`);
  r.whenShown = [await waits, asked.length];
  const chat = await ready('chat', 'web.whatsapp.com');
  r.builtIn = await asking(1, async () => [await run(media({ audio: true, video: true }), chat), await run(NOTIFY, chat)]);

  // ---------- another address ----------
  const move = (to) => js(`changeAddress(accounts[0]); document.getElementById('dlg-input').value = ${JSON.stringify(to)}; document.getElementById('dlg-ok').click()`);
  await move('javascript:alert(1)');
  await sleep(200);
  r.refused = [await js(`document.getElementById('dlg').open`), await js(`document.getElementById('dlg-text').textContent`)];
  await js(`document.getElementById('dlg-input').value = 'www.example.co.uk/inbox'; document.getElementById('dlg-ok').click()`);
  await until('the new path', () => site.getURL() === 'https://www.example.co.uk/inbox');
  r.samePlace = Object.keys(saved('settings.json').customSites.site.answers).length;
  await move('other.example');
  await ready('site', 'other.example');
  r.moved = saved('settings.json').customSites;
  r.movedAsks = await asking(1, () => run(NOTIFY));

  // ---------- adding one ----------
  await js(`openAddPage(); addSearch.value = 'shop.example'; renderServiceCards(); 0`);
  r.cards = await js(`[...document.querySelectorAll('.svc-card')].map((c) => c.dataset.service)`);
  await js(`document.querySelector('.svc-card').click(); 0`);
  const form = () => js(`({ address: addAddress.value, name: addName.value, ok: !addOk.disabled, note: document.getElementById('add-site-note').textContent })`);
  const type = (text) => js(`addAddress.value = ${JSON.stringify(text)}; addAddress.dispatchEvent(new Event('input')); 0`);
  r.prefilled = await form();
  await type('user:pass@shop.example');
  r.credentials = await form();
  await type('web.whatsapp.com');
  r.known = await form();
  await js(`document.querySelector('.site-suggest').click(); 0`);
  r.suggested = await js(`[addService, addAddressField.hidden, addName.value]`);
  await js(`document.querySelector('.svc-card').click(); 0`);
  await type('shop.example:8443/chat');
  await js(`addOk.click(); addOk.click(); setTimeout(() => addOk.click(), 60); 0`); // a double click adds one
  await until('the new account', () => js('accounts.length === 3 && !isPageOpen()'));
  await sleep(300);
  r.count = saved('accounts.json').length;
  const added = saved('accounts.json')[2];
  r.added = { ...added, id: undefined };
  const shop = await ready(added.id, 'shop.example:8443');
  await run(`location.href = 'https://shop.example:8443/next'; 0`, shop);
  await until('its own link', () => shop.getURL().endsWith('/next'));
  await js(`removeAccount(${JSON.stringify(added.id)}); document.getElementById('dlg-ok').click(); 0`);
  await until('it to go', () => js('accounts.length === 2'));
  await sleep(200);
  r.left = Object.keys(saved('settings.json').customSites);
  return r;
}

const TEXT = 'Hello \u{1F44B}\n\u0634\u0643\u0631\u0627\u064b \u0644\u0643\n\nBye';
async function replies() {
  const r = {};
  let chat = await ready('chat', 'web.whatsapp.com');
  const run = (code) => chat.executeJavaScript(code, true);
  const press = (contents, keyCode, ...modifiers) => ['keyDown', 'keyUp'].forEach((type) => contents.sendInputEvent({ type, keyCode, modifiers }));
  win.focus();

  // ---------- Settings ----------
  await js(`manageReplies()`);
  await js(`document.querySelector('#settings-replies .set-actions button').click(); 0`);
  await js(`(() => { const f = document.querySelector('.reply-form'); f.querySelector('input').value = 'Greeting'; const t = f.querySelector('textarea');
    t.value = ${JSON.stringify(TEXT)}; t.dispatchEvent(new Event('input')); f.requestSubmit(); })(); 0`);
  await sleep(200);
  await js(`api.setSetting('savedReplies', [...savedReplies, { title: 'Rates', text: 'My rate is $50.' }]); 0`);
  await until('both', () => js(`document.querySelectorAll('.reply-row').length === 2`));
  // Edited while the settings are sent again: still the same one.
  await js(`document.querySelectorAll('.reply-row')[1].querySelector('[data-do=edit]').click(); api.setSetting('shakeOnMessage', false); 0`);
  await sleep(200);
  await js(`document.querySelector('.reply-form textarea').value = 'My rate is $60.'; document.querySelector('.reply-form').requestSubmit(); 0`);
  await sleep(200);
  await js(`document.querySelectorAll('.reply-row')[1].querySelector('[data-do=up]').click(); 0`);
  await sleep(200);
  r.order = saved('settings.json').savedReplies.map((x) => [x.title, x.text]);
  await js(`document.querySelector('.reply-row [data-do=down]').click(); activate('chat'); 0`);
  await sleep(300);

  // ---------- the shortcut, in each kind of box ----------
  const insert = async (id, before = '') => {
    await js('views.chat.focus()');
    await run(`sent.length = 0; ${id}.focus(); ${before}; 0`);
    press(chat, ';', 'control');
    await until('the list', () => js('repliesDlg.open'));
    await js(`repliesInput.value = 'greet'; repliesInput.dispatchEvent(new Event('input')); 0`);
    press(win.webContents, 'Enter');
    await until('it to close', () => js('!repliesDlg.open'));
    await sleep(400);
    return run(`({ text: ${id}.value ?? ${id}.innerText, sent, focused: document.activeElement === ${id} })`);
  };
  r.area = await insert('area', `area.value = 'AZ'; area.setSelectionRange(1, 1)`);
  r.line = await insert('line');
  r.rich = await insert('rich');
  r.editor = { ...(await insert('editor')), pasted: await run('pasted') };
  clipboard.writeText('before');
  r.secret = { ...(await insert('secret')), copied: await clipboard.readText(), toast: await js(`document.getElementById('toast').textContent`) };

  // ---------- a box inside a frame ----------
  await run(`new Promise((done) => { const f = document.createElement('iframe'); f.id = 'inner'; f.src = 'https://web.whatsapp.com/frame'; f.onload = () => done(0); document.body.append(f); })`);
  const frame = chat.mainFrame.frames[0];
  await run('inner.focus()');
  await frame.executeJavaScript('area.focus()', true);
  await sleep(200);
  press(chat, ';', 'control');
  await until('the list', () => js('repliesDlg.open'));
  press(win.webContents, 'Enter');
  r.frame = await until('the frame', () => frame.executeJavaScript('area.value'));

  // ---------- right-click ----------
  await run(`inner.remove(); area.value = ''; area.focus(); 0`);
  const at = await run(`(() => { const b = area.getBoundingClientRect(); return { x: Math.round(b.x + 20), y: Math.round(b.y + 10) }; })()`);
  for (const type of ['mouseDown', 'mouseUp']) chat.sendInputEvent({ type, button: 'right', clickCount: 1, ...at });
  const item = await until('the menu', () => menu && menu.items.find((i) => i.label === 'Insert Saved Reply'));
  r.menu = item.submenu.items.map((i) => i.label);
  item.submenu.items[1].click();
  r.fromMenu = await until('the text', () => run('area.value'));

  // ---------- another account comes on screen while the list is open ----------
  const site = await ready('site', 'www.example.co.uk');
  await run(`area.value = ''; area.focus(); 0`);
  await site.executeJavaScript(`area.focus(); 0`, true);
  press(chat, ';', 'control');
  await until('the list', () => js('repliesDlg.open'));
  await js(`activate('site'); 0`);
  r.closed = await js('!repliesDlg.open');
  clipboard.writeText('before');
  await js(`pickReply(0); 0`); // chosen at that very moment
  await sleep(500);
  r.elsewhere = { chat: await run('area.value'), site: await site.executeJavaScript('area.value'), copied: await clipboard.readText() };
  await js(`activate('chat'); 0`);

  // ---------- a chat in a window of its own ----------
  await run(`window.open('https://web.whatsapp.com/pop', 'p', 'width=400,height=300'); 0`);
  const popup = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/pop') && !w.webContents.isLoading()));
  const inPopup = (code) => popup.webContents.executeJavaScript(code, true);
  const { getFocusedWindow } = BrowserWindow;
  BrowserWindow.getFocusedWindow = () => popup; // there is no window manager here
  const click = (label) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu.items).find((i) => i.label === label).click();
  await inPopup(`area.focus(); 0`);
  click('Insert Saved Reply\u2026');
  await until('the list', () => js('repliesDlg.open'));
  BrowserWindow.getFocusedWindow = () => win;
  click('Insert Saved Reply\u2026'); // again: the next one
  await sleep(500);
  press(win.webContents, 'Enter');
  await sleep(800);
  r.popup = { popup: await inPopup('area.value'), chat: await run('area.value') };
  BrowserWindow.getFocusedWindow = () => popup;
  click('Close Window');
  await sleep(300);
  r.closeWindow = { popup: popup.isDestroyed(), main: win.isVisible() };
  BrowserWindow.getFocusedWindow = getFocusedWindow;

  // ---------- the Inbox ----------
  await js(`inboxAdd(accounts[1], { id: 1, load: 'abcdefgh12', title: 'Sam', body: 'Hi?', tag: '', at: Date.now(), canReply: true }); openInbox(); 0`);
  await js(`inboxOpenReply(inbox.all()[0]); 0`);
  await js(`document.querySelector('.reply-pick').click(); 0`);
  await until('the list', () => js('repliesDlg.open'));
  press(win.webContents, 'Enter');
  await sleep(300);
  r.inbox = await js(`({ value: document.querySelector('.inbox-reply input').value, draft: [...inboxDrafts.values()][0], focused: document.activeElement.tagName, reply: inbox.all()[0].reply || null })`);
  return r;
}

const errors = [];
process.on('unhandledRejection', (err) => errors.push(String(err && err.stack)));
const toApp = []; // the notifications the window asked for
app.whenReady().then(async () => {
  ipcMain.on('notify:show', (_e, info) => toApp.push(info.title));
  win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  await until('the accounts', () => js(`document.querySelectorAll('.tab.active').length`).catch(() => 0));
  const r = await (process.env.EXTRAS === 'sites' ? sites() : replies());
  return { ...r, errors };
}).catch((err) => ({ error: `${err && err.stack} ${errors}`, errors })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
