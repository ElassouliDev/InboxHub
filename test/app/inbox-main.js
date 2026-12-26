// Run by inbox.test.js in Electron: the real app, with small stand-in pages
// for the chat sites. Goes through the Inbox as a person would.
const { app, BrowserWindow, clipboard, session } = require('electron');
const fs = require('fs');
const path = require('path');

const ACCOUNTS = [
  { id: 'wa', name: 'Work', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
  { id: 'gm', name: 'Mail', color: '#EA4335', service: 'gmail', mutedUntil: 0 },
  { id: 'sl', name: 'Team', color: '#611F69', service: 'slack', mutedUntil: -1 },
];
const DATA = process.env.CHAT_MANAGER_DATA;
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'accounts.json'), JSON.stringify(ACCOUNTS));

const PAGE = `<!doctype html><title>Chat</title><div id="main"><header><span dir="auto"></span></header><footer><div contenteditable="true" style="width:300px;height:30px"></div></footer></div>
  <button aria-label="Send">Send</button>
  <script>
    window.sent = []; window.opened = '';
    const box = document.querySelector('[contenteditable]');
    document.querySelector('button').onclick = () => { if (window.stuck) return; sent.push(opened + ': ' + box.innerText); box.textContent = ''; };
    window.say = (who, body, opts) => {
      const n = new Notification(who, { body, ...opts });
      n.onclick = () => { opened = who; document.querySelector('header span').textContent = who; };
      return n;
    };
  </script>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const pages = {};
app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  const acc = ACCOUNTS.find((a) => session.fromPartition(`persist:${a.id}`) === contents.session);
  if (acc) pages[acc.id] = contents;
});
app.whenReady().then(() => {
  for (const { id } of ACCOUNTS) {
    session.fromPartition(`persist:${id}`).protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }));
  }
});
require('../../src/main.js');

async function run() {
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  const logged = [];
  win.webContents.on('console-message', (e) => logged.push(e.message));
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const inPage = (id, code) => pages[id].executeJavaScript(`${code}; 0`, true);
  const read = (id, code) => pages[id].executeJavaScript(code, true);
  const ready = (id) => until(`${id}'s page`, () => pages[id] && read(id, 'Boolean(window.say)').catch(() => false));
  for (const { id } of ACCOUNTS) await ready(id);
  await sleep(500);
  // Clicks a button of the message with this text, as shown in the Inbox.
  const press = (text, button) => ui(`(() => {
    const msg = [...document.querySelectorAll('.inbox-msg')].find((m) => m.querySelector('.inbox-text').textContent === ${JSON.stringify(text)});
    const b = msg && [...msg.querySelectorAll('button')].find((x) => ${button === 'open' ? `x.className === 'inbox-open'` : `x.textContent === ${JSON.stringify(button)}`});
    if (b) b.click();
    return Boolean(b);
  })()`);
  const type = (text) => ui(`(() => { const i = document.querySelector('.inbox-reply input'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); i.form.requestSubmit(); return document.activeElement === i; })()`);
  const shown = () => ui(`[...document.querySelectorAll('.inbox-text')].map((t) => t.textContent)`);
  const status = () => ui(`[...document.querySelectorAll('.inbox-how')].map((t) => t.textContent)`);
  const badge = () => ui(`document.getElementById('inbox-badge').textContent`);
  const toastText = () => ui(`document.getElementById('toast').textContent`);
  const openInbox = async () => { await ui('openInbox()'); await sleep(200); };
  const r = {};

  await inPage('wa', `say('Ann', 'first', { tag: 'ann' }); say('Ann', 'second', { tag: 'ann' }); say('Bob', '<img src=x onerror=alert(1)>')`);
  await inPage('gm', `say('Invoice', 'from the bank')`);
  await inPage('sl', `say('Cat', 'quiet one')`);
  await sleep(700);
  r.badge = await badge();
  r.mutedShook = await ui('Boolean(lastShake.sl)');
  await openInbox();
  r.listed = (await shown()).sort();
  r.markup = await ui(`document.querySelectorAll('.inbox-text *').length`);
  r.coversViews = await ui(`document.querySelectorAll('#views webview.active').length`);
  r.replyButtons = await ui(`[...document.querySelectorAll('.inbox-msg')].filter((m) => [...m.querySelectorAll('button')].some((b) => b.textContent === 'Reply')).map((m) => m.querySelector('.inbox-text').textContent).sort()`);
  await ui(`document.getElementById('inbox-unseen').click(); document.getElementById('inbox-search').value = 'BANK'; document.getElementById('inbox-search').dispatchEvent(new Event('input'))`);
  r.searched = await shown();
  await ui(`document.getElementById('inbox-search').value = ''; document.getElementById('inbox-from').value = 's:whatsapp'; document.getElementById('inbox-from').dispatchEvent(new Event('change'))`);
  r.byService = (await shown()).length;
  await ui(`document.getElementById('inbox-from').value = ''; document.getElementById('inbox-from').dispatchEvent(new Event('change')); document.getElementById('inbox-all').click()`);

  // Reply: "Sent" only after the page says so.
  await press('second', 'Reply');
  r.replyFocused = await type('On my way');
  await sleep(150);
  r.whileSending = await status();
  await until('the reply', async () => !(await status()).includes('Sending\u2026'));
  r.afterSending = await status();
  r.focusStays = await ui(`document.hasFocus() && document.activeElement.tagName !== 'WEBVIEW'`);
  r.sent = await read('wa', 'sent');
  r.badgeAfterReply = await badge();

  // The chat's own Send button does nothing: not sent, and the Inbox says so.
  await inPage('wa', 'window.stuck = true');
  await press('<img src=x onerror=alert(1)>', 'Reply');
  await type('are you there');
  await sleep(150);
  await until('the stuck reply', async () => !(await status()).includes('Sending\u2026'));
  r.stuck = (await status())[0]; // the newest chat's
  r.sentWhileStuck = await read('wa', 'sent.length');

  // That text is still in the box, so it is a draft now: nothing is added to
  // it, and the new reply stays in the Inbox.
  await inPage('wa', `say('Eve', 'draft test')`);
  await sleep(500);
  await press('draft test', 'Reply');
  await type('see you');
  await sleep(150);
  await until('the refused reply', async () => !(await status()).includes('Sending\u2026'));
  r.draft = (await status())[0];
  r.draftKept = await ui(`document.querySelector('.inbox-reply input').value`);
  r.draftBox = await read('wa', 'box.innerText.trim()');
  // The same from a desktop notification: the window says why and copies the text.
  const eve = await ui(`(({ id, load }) => ({ id, load }))(inbox.all().find((e) => e.body === 'draft test'))`);
  win.webContents.send('notify-reply', { accountId: 'wa', ...eve, text: 'from the desktop' });
  r.desktopToast = await until('the note', async () => ((await toastText()).includes('copied') ? toastText() : ''));
  r.copied = await clipboard.readText();
  r.draftBoxAfter = await read('wa', 'box.innerText.trim()');
  await openInbox();

  // Opening goes to the chat, for a mail site's real notification too.
  await press('from the bank', 'open');
  await sleep(300);
  r.openedMail = await read('gm', 'opened');
  r.activeAccount = await ui('activeId');
  r.inboxClosed = await ui('!isInboxOpen()');

  // Read in the account itself: its unread count goes back to nothing.
  await inPage('gm', `say('Newsletter', 'read elsewhere')`);
  await sleep(300);
  await ui(`quietUntil.gm = 0; setUnread('gm', 'title', 1); setUnread('gm', 'title', 0)`);
  const readAt = Date.now();
  r.seenAtOnce = await ui(`inbox.all().find((e) => e.body === 'read elsewhere').seen`);

  // The page reloads while a reply is being written, and its numbers start over.
  await openInbox();
  await inPage('wa', `say('Dan', 'old message')`);
  await sleep(500);
  await press('old message', 'Reply');
  await ui(`(() => { const i = document.querySelector('.inbox-reply input'); i.value = 'for Dan only'; i.dispatchEvent(new Event('input')); })()`);
  await ui(`views.wa.reload()`);
  await sleep(1000);
  await ready('wa');
  await inPage('wa', `for (let i = 1; i <= 8; i++) say('Stranger ' + i, 'new ' + i)`);
  await sleep(700);
  r.afterReload = (await status())[0];
  r.canStillReply = await press('old message', 'Reply');
  // Even if the window still thought it could: the page's side refuses.
  await ui(`(() => { const e = inbox.all().find((x) => x.body === 'old message'); e.live = e.canReply = true; e.reply = null; inboxDrafts.set(e.key, 'for Dan only'); inboxSend(e); })()`);
  await sleep(3000);
  r.forced = await ui(`inbox.all().find((x) => x.body === 'old message').reply.reason`);
  await press('old message', 'open');
  await sleep(500);
  r.openedAfterReload = await read('wa', 'opened');
  r.sentAfterReload = await read('wa', 'sent');
  r.toast = await toastText();

  await sleep(Math.max(0, readAt + 10500 - Date.now()));
  r.seenLater = await ui(`inbox.all().find((e) => e.body === 'read elsewhere').seen`);

  // Removing an account takes its messages along.
  await openInbox();
  r.menu = await ui(`document.getElementById('inbox-from').querySelectorAll('option').length`);
  ui(`removeAccount('sl')`);
  await sleep(200);
  await ui(`document.getElementById('dlg-ok').click()`);
  await sleep(700);
  r.leftOfRemoved = await ui(`inbox.all().filter((e) => e.accountId === 'sl').length`);

  await openInbox();
  ui(`document.getElementById('inbox-clear-all').click()`);
  await sleep(200);
  await ui(`document.getElementById('dlg-ok').click()`);
  await sleep(200);
  r.empty = await ui(`document.querySelector('.inbox-empty h2').textContent`);
  r.badgeAtEnd = await badge();

  // None of the text reached the console or a file the app itself writes.
  r.logged = logged.filter((m) => /old message|quiet one|for Dan/.test(m));
  r.saved = fs.readdirSync(DATA).filter((n) => /\.(json|bak|log)$/.test(n) && /old message|quiet one|for Dan/.test(fs.readFileSync(path.join(DATA, n), 'utf8')));
  return r;
}

app.whenReady().then(run).catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
