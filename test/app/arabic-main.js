// Run by arabic.test.js: the real app in Arabic, with stand-in pages for the
// chat sites. It opens the main pages, dialogs, menus and windows, and writes
// down every text on them that has Latin letters where it shouldn't.
const { app, BrowserWindow, Menu, Tray, dialog, webContents } = require('electron');
const I18N = require('../../src/i18n');

const CHAT = '<!doctype html><title>(2) Chat</title><body><textarea id="box"></textarea><button onclick="this.title=1">Send</button>';
let loads = 0;
app.on('session-created', (ses) => ses.protocol.handle('https', () => {
  loads += 1;
  return new Response(CHAT, { headers: { 'content-type': 'text/html' } });
}));

const trays = [];
const { setContextMenu, setToolTip } = Tray.prototype;
Tray.prototype.setContextMenu = function keep(menu) { this.menu = menu; if (!trays.includes(this)) trays.push(this); return setContextMenu.call(this, menu); };
Tray.prototype.setToolTip = function keep(text) { this.tip = text; return setToolTip.call(this, text); };
const boxes = [];
dialog.showMessageBox = async (_win, options) => { boxes.push(options); return { response: options.cancelId ?? 0, checkboxChecked: false }; };

require('../../src/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await Promise.resolve(check()).catch(() => null);
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// What may be in Latin letters: names of products and services, keys, and addresses.
const LATIN = new RegExp([
  '\\S+@\\S+', 'https?:?/*\\S*', '[a-z.]+\\.example\\.com', '#[0-9a-fA-F]{6}',
  '(?:Ctrl|Cmd|Shift|Alt|Enter|Tab|Esc|Del|F\\d+)(?:[+/]\\S+)*', '[\\u2318\\u21e7]\\S+',
  'InboxHub', 'Yehia Elassouli', 'WhatsApp', 'Telegram(?: Desktop)?', 'JSON', '\\.zip', 'Teams', 'Microsoft', 'Slack', 'Messenger', 'Facebook', 'Instagram', 'LinkedIn', 'X \\(Twitter\\)',
  'Discord', 'Gmail', 'Google(?: Chat| Workspace)?', 'Outlook(?:\\.com)?', 'Pinterest', 'Upwork', 'Fiverr', 'Freelancer(?:\\.com)?', 'Mostaql', 'GitHub', 'GitLab', 'Behance',
  'Windows', 'Mac(?:OS)?', 'macOS', 'Dock', 'PIN', 'Touch ID', 'QR', 'English', 'Apple', 'Adobe', 'Bitbucket', 'Hotmail', 'Live',
].join('|'), 'g');
const WORD = /[A-Za-z]{2,}/;
const leftover = (text) => WORD.test(text.replace(LATIN, ''));

// Every text and tooltip that can be seen or is read out in a page.
const TEXTS = `(() => {
  const found = [];
  const shown = (el) => el.checkVisibility() || el.closest('svg');
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const { parentElement: el, data } = walk.currentNode;
    if (!/^(SCRIPT|STYLE|TITLE)$/.test(el.tagName) && shown(el)) found.push(data.trim());
  }
  for (const el of document.querySelectorAll('[title], [placeholder], [aria-label]')) {
    if (shown(el)) for (const name of ['title', 'placeholder', 'aria-label']) if (el.getAttribute(name)) found.push(el.getAttribute(name));
  }
  return [...new Set(found.filter(Boolean))];
})()`;

async function run() {
  await app.whenReady();
  const r = { latin: {}, arabic: {}, counts: {} };
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html')));
  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
  await until('the accounts', () => js(`return document.querySelectorAll('#tabs .tab').length === 3`));
  const pages = await until('the pages', async () => {
    const found = webContents.getAllWebContents().filter((c) => c.getType() === 'webview' && !c.isLoading());
    return found.length === 3 && found;
  });

  const look = async (name, contents = win.webContents) => {
    await sleep(150);
    const texts = await contents.executeJavaScript(TEXTS);
    r.counts[name] = texts.length;
    r.latin[name] = texts.filter(leftover);
    r.arabic[name] = texts.filter((t) => /[\u0600-\u06ff]/.test(t));
  };
  const menuTexts = (menu) => menu.items.filter((i) => i.visible).flatMap((i) => [i.label, ...(i.submenu ? menuTexts(i.submenu) : [])]).filter(Boolean);

  // ---------- in Arabic ----------
  r.start = await js(`return { lang: document.documentElement.lang, dir: document.documentElement.dir,
    sidebar: document.getElementById('sidebar').getBoundingClientRect().left > document.getElementById('views').getBoundingClientRect().left }`);
  await look('main');
  const rightClick = (sel) => js(`document.querySelector('${sel}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 900, clientY: 100 }))`);
  await rightClick('#tabs .tab');
  await look('account menu');
  // The submenu is on the left, where the arrow points, and the arrow keys follow.
  const key = (k) => js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true, cancelable: true }))`);
  await js(`document.querySelector('.menu [aria-haspopup]').focus()`);
  await key('ArrowLeft');
  await sleep(100);
  r.submenu = await js(`const m = [...document.querySelectorAll('.menu')]; return { open: m.length, left: m.length > 1 && m[1].getBoundingClientRect().left < m[0].getBoundingClientRect().left }`);
  await look('account submenu');
  await key('ArrowRight');
  await sleep(300);
  r.submenuClosed = await js(`return document.querySelector('.menu [aria-haspopup][aria-expanded="true"]') === null`);
  await js(`MenuUI.close()`);
  await rightClick('.group-head');
  await look('group menu');
  await js(`MenuUI.close()`);
  await js(`openAddPage()`);
  await look('add');
  await js(`chooseService('slack')`);
  await look('add slack');
  await js(`chooseWebsite(); addAddress.value = 'http://x y'; addAddress.dispatchEvent(new Event('input'))`);
  await look('add website');
  await js(`Settings.open(); window.api.setSetting('workHours', { all: { on: true, days: [1], from: '09:00', to: '17:00' }, groups: [] })`);
  await sleep(400);
  await look('settings');
  await js(`openInbox(); inboxAdd(accounts[0], { id: 1, load: 'x', title: '\u0633\u0627\u0631\u0629', body: '\u0645\u0631\u062d\u0628\u0627', at: Date.now(), canReply: true }); renderInbox()`);
  await look('inbox');
  await js(`openSwitcher()`);
  await look('switcher');
  await js(`document.getElementById('switcher').close(); openReplies()`);
  await look('saved replies');
  await js(`document.getElementById('replies').close(); showHelp()`);
  await look('help');
  await js(`helpDlg.close(); removeAccount('acc-1')`);
  await look('remove');
  await js(`dlg.close(); activate('acc-1'); sleepNow(accounts[0])`);
  await look('sleep');
  await js(`dlg.close('cancel')`);
  win.webContents.send('find', 'open');
  await look('find');
  win.webContents.send('share', { service: '', text: '\u0645\u0631\u062d\u0628\u0627', url: 'https://example.com', phone: '', chat: '', to: '', subject: '', link: '' });
  await look('share');
  await js(`document.getElementById('share-dlg').close(); openSitePermissions(accounts[0])`);
  await look('site permissions');
  await js(`document.querySelectorAll('dialog[open]').forEach((d) => d.close())`);
  r.menus = menuTexts(Menu.getApplicationMenu()).filter(leftover);
  r.menuCount = menuTexts(Menu.getApplicationMenu()).length;
  r.tray = [...menuTexts(trays[0].menu), trays[0].tip].filter(leftover);
  await js(`window.api.googleSignIn('acc-1')`);
  r.box = boxes.flatMap((b) => [b.message, b.detail, ...(b.buttons || [])]).filter(Boolean).filter((t) => leftover(t.replace(/google-chrome|chromium|[a-z-]*(?:Brave|Chrome|Edge)[a-z-]*/gi, '')));
  r.boxes = boxes.length;

  // The call popup and the lock screen.
  await js(`window.api.incomingCall({ accountId: 'acc-1', name: '\u0627\u0644\u0639\u0645\u0644', color: '#611F69', service: 'slack', title: '\u0633\u0627\u0631\u0629', body: '' })`);
  const call = await until('the call popup', () => webContents.getAllWebContents().find((c) => c.getURL().endsWith('/call.html') && !c.isLoading()));
  await sleep(200);
  await look('call', call);
  await js(`window.api.callEnded('acc-1'); await window.api.setPin(null, '1234'); window.api.lockNow()`);
  const lock = await until('the lock screen', () => webContents.getAllWebContents().find((c) => c.getURL().endsWith('/lock.html') && !c.isLoading()));
  await lock.executeJavaScript(`document.getElementById('forgot').click(); 0`);
  await look('lock', lock);
  // The Arabic word is taken; nothing is pressed.
  r.resetWord = await lock.executeJavaScript(`(() => { const c = document.getElementById('confirm'); const ready = (v) => { c.value = v; c.dispatchEvent(new Event('input')); return !document.getElementById('remove').disabled; };
    return [ready('\u0644\u0627'), ready('\u0625\u0632\u0627\u0644\u0629'), ready('remove'), ready('')]; })()`);
  await lock.executeJavaScript(`lock.unlock('1234'); 0`);
  await sleep(500);
  await js(`await window.api.removePin('1234')`);
  r.missing = [...I18N.missing, ...await js(`return [...I18N.missing]`)];

  // ---------- to English and back, in Settings ----------
  for (const page of pages) await page.executeJavaScript(`window.mark = 'here'; document.getElementById('box').value = 'half a message'; 0`);
  const loadsBefore = loads;
  const kept = async () => (await Promise.all(pages.map((p) => p.executeJavaScript(`window.mark + ':' + document.getElementById('box').value`)))).join() + (loads === loadsBefore ? '' : ' loaded again');
  await js(`Settings.open()`);
  await sleep(300);
  // A saved reply that isn't finished stays.
  await js(`[...document.querySelectorAll('#settings-saved-replies button, #settings-replies button')].at(-1).click(); document.querySelector('.reply-field textarea').value = 'draft'`);
  const choose = async (value) => {
    await js(`const c = document.getElementById('set-language-${value}'); c.focus(); c.click()`);
    await sleep(500);
  };
  await choose('en');
  r.english = await js(`return { lang: document.documentElement.lang, dir: document.documentElement.dir, focus: document.activeElement.id,
    draft: document.querySelector('.reply-field textarea')?.value, checked: document.querySelector('[name="set-language"]:checked').value }`);
  r.keptInEnglish = await kept();
  await js(`document.querySelector('.reply-field textarea').value = ''; activate('acc-2'); Settings.open()`);
  await look('english settings');
  await js(`openInbox()`);
  await look('english inbox');
  await js(`openAddPage()`);
  await look('english add');
  await js(`showHelp()`);
  await look('english help');
  await js(`helpDlg.close()`);
  r.englishMenus = menuTexts(Menu.getApplicationMenu());
  await js(`Settings.open()`);
  await sleep(300);
  await choose('system');
  r.system = await js(`return { lang: document.documentElement.lang, preferred: navigator.languages }`);
  r.preferred = app.getPreferredSystemLanguages();
  await choose('ar');
  await look('arabic again');
  r.again = await js(`return document.documentElement.dir`);
  r.keptAtTheEnd = await kept();
  return r;
}

run().then((r) => r, (err) => ({ error: String(err.stack) })).then((r) => {
  console.log('RESULT ' + JSON.stringify(r));
  app.exit(0);
});
