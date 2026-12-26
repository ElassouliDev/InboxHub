// Run by chat-tools.test.js: the real app (src/main.js), with small stand-in
// pages for the chat sites and nothing that needs a person: menus and links are
// written down instead of opened, and the picker's buttons are pressed by script.
const { app, BrowserWindow, Menu, clipboard, dialog, session, shell, webContents } = require('electron');
const path = require('path');
const fs = require('fs');

const CHAT = `<!doctype html><title>Chat</title><body style="margin:0">
  <p id="text">hello there, hello again</p><p>one more hello</p>
  <div id="box" contenteditable="true" style="width:300px;height:30px"></div>
  <a id="link" href="https://elsewhere.example/page">link</a>
  <div id="own" style="width:80px;height:30px">own menu</div>
  <img id="photo" width="60" height="60" />
  <script>
    own.oncontextmenu = (e) => e.preventDefault();
    window.siteFind = 0;
    addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'f') { e.preventDefault(); siteFind++; } });
    const c = document.createElement('canvas'); c.width = c.height = 60; c.getContext('2d').fillRect(0, 0, 60, 60);
    c.toBlob((b) => { photo.src = URL.createObjectURL(b); });
  </script>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const errors = [];
process.on('uncaughtException', (err) => errors.push(String(err.stack)));
process.on('unhandledRejection', (err) => errors.push(String(err && err.stack)));
const menus = [];
const opened = [];
Menu.prototype.popup = function (options) { menus.push({ items: this.items, options }); };
shell.openExternal = async (url) => { opened.push(url); };
dialog.showMessageBox = async () => ({ response: 1 });

app.whenReady().then(() => {
  for (const id of ['acc-1', 'acc-2']) {
    session.fromPartition(`persist:${id}`).protocol.handle('https', () => new Response(CHAT, { headers: { 'content-type': 'text/html' } }));
  }
});
require('../../src/main.js');

async function run() {
  const result = {};
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  const page = (id) => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.session === session.fromPartition(`persist:${id}`) && !c.isLoading());
  const work = await until('the first account', () => page('acc-1'));
  await until('the second account', () => page('acc-2'));
  await sleep(500);
  win.focus();
  const inWindow = (code) => win.webContents.executeJavaScript(code, true);
  const inPage = (code, contents = work) => contents.executeJavaScript(code, true);
  const press = (contents, keyCode, ...modifiers) => {
    contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (!modifiers.length && keyCode.length === 1) contents.sendInputEvent({ type: 'char', keyCode });
    contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };

  // ---------- right-click ----------
  const rightClick = async (id) => {
    const at = await inPage(`(() => { const r = ${id}.getBoundingClientRect(); return { x: Math.round(r.x + 12), y: Math.round(r.y + 8) }; })()`);
    menus.length = 0;
    for (const type of ['mouseDown', 'mouseUp']) work.sendInputEvent({ type, button: 'right', clickCount: 1, ...at });
    await sleep(400);
    return menus[0] ? menus[0].items : [];
  };
  const labels = (items) => items.map((i) => (i.type === 'separator' ? '-' : i.label));
  const click = (items, label) => items.find((i) => i.label === label).click();
  result.menuText = labels(await rightClick('text'));
  result.menuOwn = labels(await rightClick('own'));
  const linkMenu = await rightClick('link');
  result.menuLink = labels(linkMenu);
  click(linkMenu, 'Open Link in Browser');
  click(linkMenu, 'Copy Link Address');
  await sleep(200);
  result.copiedLink = await clipboard.readText();
  const boxMenu = await rightClick('box');
  result.menuBox = labels(boxMenu);
  click(boxMenu, 'Paste as Plain Text');
  await sleep(300);
  result.pasted = await inPage('box.innerText.trim()');
  const photoMenu = await rightClick('photo');
  result.menuPhoto = labels(photoMenu);
  click(photoMenu, 'Copy Image');
  await sleep(300);
  result.copiedImage = await clipboard.has('image/png');
  const savedTo = path.join(app.getPath('userData'), 'saved.png');
  click(photoMenu, 'Save Image As…');
  work.session.once('will-download', (_e, item) => { // after the app's own listener
    result.saveName = path.basename(item.getSaveDialogOptions().defaultPath || '');
    item.setSavePath(savedTo);
  });
  result.saved = await until('the picture', () => fs.existsSync(savedTo) && fs.statSync(savedTo).size > 0);
  result.opened = opened.slice();

  // ---------- find in page ----------
  const bar = () => inWindow(`(() => { const b = document.querySelector('.find-bar'); return {
    shown: !b.hidden, text: b.querySelector('.find-text').value, count: b.querySelector('.find-count').textContent,
    typing: document.activeElement === b.querySelector('.find-text') }; })()`);
  await inPage('box.textContent = "abcd"; box.focus(); getSelection().collapse(box.firstChild, 2); 0');
  await inWindow('views[activeId].focus()');
  press(work, 'F', 'control');
  await sleep(300);
  result.findOpen = await bar();
  result.siteFind = await inPage('siteFind');
  await win.webContents.insertText('hello');
  await sleep(700);
  result.findFirst = await bar();
  press(work, 'F3');
  await sleep(400);
  result.findSecond = await bar();
  press(work, 'F3', 'shift');
  press(work, 'F3', 'shift');
  await sleep(400);
  result.findLast = await bar();
  await inWindow(`(() => { const i = document.querySelector('.find-text'); i.value = 'zebra'; i.dispatchEvent(new Event('input')); })()`);
  await sleep(700);
  result.findNone = await bar();
  await inWindow(`document.querySelector('.find-text').focus()`);
  press(win.webContents, 'Escape');
  await sleep(400);
  result.findClosed = await bar();
  result.focusBack = await inWindow('document.activeElement === views[activeId]');
  press(work, 'x');
  await sleep(200);
  result.caretKept = await inPage('box.innerText.trim()'); // typed where the caret was
  press(work, 'F', 'control');
  await sleep(300);
  await inWindow(`activate('acc-2')`);
  await sleep(300);
  result.findSwitched = await bar();
  await inWindow(`activate('acc-1')`);

  // ---------- screen sharing ----------
  const pickers = () => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('screen-picker.html') && w.isVisible());
  const picker = () => until('the picker', () => pickers()[0]);
  const gone = () => until('the picker to close', () => !pickers().length);
  // Runs in the picker once it lists something.
  const inPicker = async (code) => {
    const { webContents: contents } = await picker();
    await until('the list', () => contents.executeJavaScript(`document.querySelectorAll('.source').length`));
    return contents.executeJavaScript(code, true);
  };
  const ask = (contents = work) =>
    inPage(`navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => s.getTracks().map((t) => t.kind).join(), (e) => e.name)`, contents);

  let answer = ask();
  result.picker = await inPicker(`({ who: who.querySelector('b').textContent, site: site.hidden, share: share.disabled || document.getElementById('share').disabled,
    sources: [...document.querySelectorAll('.source .name')].map((n) => n.textContent), sound: !document.getElementById('sound').hidden })`);
  result.pickerParent = (await picker()).getParentWindow() === win;
  await inPicker(`setTimeout(() => document.getElementById('cancel').click()); 0`);
  result.cancelled = await answer;
  await gone();

  answer = ask();
  await inPicker(`document.querySelector('.source').click(); setTimeout(() => document.getElementById('share').click()); 0`);
  result.shared = await answer;
  await gone();

  // A call in a window of its own, and another account asking at the same time.
  await inPage(`window.open('https://web.whatsapp.com/call', '', 'width=500,height=400'); 0`);
  const call = await until('the call window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/call')));
  await sleep(500);
  const fromCall = ask(call.webContents);
  await picker();
  const fromOther = ask(page('acc-2'));
  await sleep(500);
  result.callParent = pickers().map((p) => p.getParentWindow() === call);
  call.destroy(); // hung up while choosing
  await fromCall.catch(() => {});
  result.otherParent = await until('the next picker', () => pickers()[0]?.getParentWindow() === win);
  result.otherWho = await inPicker('who.querySelector("b").textContent');
  (await picker()).close();
  result.other = await fromOther;

  // The account reloads while its picker is open.
  ask().catch(() => {});
  await picker();
  work.reload();
  await gone();
  result.errors = errors;
  return result;
}

app.whenReady().then(run).catch((err) => ({ error: String(err && err.stack), errors })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
