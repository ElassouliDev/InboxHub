// Run by settings.test.js in Electron: the real app, with stand-ins for the file
// dialogs. Steps run in the window and results are collected for the test.
const { app, dialog, Menu, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const FILE = path.join(process.env.CHAT_MANAGER_DATA, '..', 'backup.json');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: FILE });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [FILE] });

require('../../src/main');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = (name) => JSON.parse(fs.readFileSync(path.join(process.env.CHAT_MANAGER_DATA, name), 'utf8'));

// A menu item by the start of its label, anywhere in the menu bar.
function menuItem(label, menu = Menu.getApplicationMenu()) {
  for (const item of menu.items) {
    if (item.label.startsWith(label)) return item;
    const inside = item.submenu && menuItem(label, item.submenu);
    if (inside) return inside;
  }
  return null;
}

async function run() {
  await app.whenReady();
  const win = BrowserWindow.getAllWindows()[0];
  const js = (code) => win.webContents.executeJavaScript(code, true);
  while (!(await js(`document.querySelectorAll('#tabs .tab').length === 3`).catch(() => false))) await sleep(100);
  const r = {};
  const row = (label) => `[...document.querySelectorAll('#settings-page .set-row')].find((x) => x.querySelector('.set-label').textContent === '${label}').querySelector('input, select')`;
  const button = (label) => `[...document.querySelectorAll('#settings-page button')].find((b) => b.textContent.startsWith('${label}') && !b.disabled)`;
  const page = () => js(`({ settings: !document.getElementById('settings-page').hidden, add: !document.getElementById('add-page').hidden,
    view: document.querySelectorAll('#views webview.active').length })`);
  const click = async (code) => { await js(`${code}.click(); 0`); await sleep(400); };
  const press = async (label) => { menuItem(label).click(); await sleep(400); };

  // One page at a time, and back to the account.
  await press('Settings');
  r.opened = await page();
  // The menu shows one section at a time, and the pages of the AI agent's.
  const look = () => js(`({ shown: [...document.querySelectorAll('#settings-page h2')].filter((h) => h.getClientRects().length).map((h) => h.textContent),
    parts: [...document.querySelectorAll('#settings-agent h3')].filter((h) => h.getClientRects().length).map((h) => h.textContent),
    menu: [...document.querySelectorAll('#settings-menu button')].map((b) => b.textContent), current: document.querySelector('#settings-menu [aria-current]').textContent })`);
  r.menu = { first: await look() };
  await js(`document.getElementById('settings-menu-agent').click()`);
  r.menu.agent = await look();
  await js(`document.getElementById('settings-menu-agent-when').click()`);
  r.menu.when = await look();
  await js(`Settings.open('agent/voice')`);
  r.menu.voice = await look();
  await js(`document.getElementById('settings-menu-general').click()`);
  r.sections = await js(`[...document.querySelectorAll('#settings-page h2')].map((h) => h.textContent)`);
  await press('Add Account');
  r.addOpened = await page();
  await press('Settings');
  r.settingsAgain = await page();
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 0`);
  await sleep(200);
  r.closed = await page();

  // The Inbox and Settings replace each other too.
  const openPages = () => js(`[...document.querySelectorAll('#views > section')].filter((s) => !s.hidden).map((s) => s.id)`);
  await press('Settings');
  await press('Inbox');
  r.inboxOverSettings = await openPages();
  await press('Settings');
  r.settingsOverInbox = await openPages();

  // Page -> menu and sidebar, menu -> page.
  await press('Settings');
  await click(row('Mute all notifications'));
  r.muteFromPage = { menu: menuItem('Mute All').checked, bell: await js(`document.getElementById('mute-all').getAttribute('aria-pressed')`) };
  await press('Mute All');
  r.muteFromMenu = await js(`${row('Mute all notifications')}.checked`);
  await click(`document.querySelector('#settings-page input[value="light"]')`);
  r.themeFromPage = { menu: menuItem('Light').checked, saved: saved('settings.json').theme };
  await click(`document.getElementById('theme')`);
  r.themeFromSidebar = await js(`document.querySelector('#settings-page input[value="dark"]').checked`);
  // Nonsense from the window changes nothing.
  await js(`api.setSetting('skippedVersion', '9.9.9'); api.setSetting('theme', 'pink'); api.setSetting('workHours', { all: 1 }); 0`);
  await sleep(200);
  r.refused = saved('settings.json');

  // Work hours that don't include now: quiet, and out of the total.
  await js(`accounts.forEach((a) => setUnread(a.id, 'title', 2)); 0`);
  await sleep(300);
  r.titleBefore = win.getTitle();
  await click(row('Work hours'));
  const today = new Date().getDay();
  // Only the day after tomorrow, which is never now.
  await js(`saveWorkHours({ ...workHours, all: { on: true, days: [${(today + 2) % 7}], from: '09:00', to: '10:00' } }); 0`);
  await sleep(400);
  const state = () => js(`({ quiet: accounts.map(isQuiet), muted: document.querySelectorAll('#tabs .mute-mark').length, told: accounts.map((a) => toldQuiet[a.id]) })`);
  r.quiet = await state();
  r.titleQuiet = win.getTitle();
  r.menuNote = menuItem('Quiet until') && menuItem('Quiet until').label;
  r.tooltip = await js(`document.querySelector('#tabs .tab').title`);
  // A group of its own, always on.
  await js(`{ const s = ${row('Job')}; s.value = 'always'; s.dispatchEvent(new Event('change')); }`);
  await sleep(300);
  r.groupOn = await state();
  r.titleGroupOn = win.getTitle();
  // The hours follow the group's new name, and go when it is dissolved.
  await js(`renameGroup('Job'); document.getElementById('dlg-input').value = 'Office'; document.getElementById('dlg-ok').click(); 0`);
  await sleep(500);
  r.renamed = saved('settings.json').workHours.groups;
  r.renamedState = await state();

  // On until the next work period, from the menu; and back.
  await press('Turn On Until');
  r.turnedOn = await state();
  r.turnedOnNote = menuItem('2 of 3 accounts') && menuItem('2 of 3 accounts').label;
  await press('Follow Work Hours');
  r.followed = await state();

  // Backup and restore.
  await click(button('Export'));
  await sleep(300);
  r.backup = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  r.leftovers = fs.readdirSync(path.dirname(FILE)).filter((n) => n.startsWith('backup'));
  await js(`ungroup('Office')`);
  await sleep(300);
  r.ungrouped = saved('settings.json').workHours.groups;
  const from = { ...r.backup, accounts: [...r.backup.accounts, { name: 'New 1', service: 'gmail' }, { name: 'New 2', service: 'gmail', group: 'Fresh' }, { name: 'Later', service: 'futurechat' }] };
  from.settings.workHours.groups.push({ group: 'Fresh', on: false, days: [1], from: '08:00', to: '12:00' });
  from.settings.theme = 'light';
  fs.writeFileSync(FILE, JSON.stringify(from));
  await click(button('Restore from'));
  r.preview = await js(`document.querySelector('.backup-preview').innerText`);
  r.beforeRestore = saved('accounts.json').length;
  await js(`[...document.querySelectorAll('.backup-preview button')].find((b) => b.textContent === 'Restore').click(); 0`);
  await sleep(1000);
  r.restored = { accounts: saved('accounts.json'), settings: saved('settings.json'), views: await js(`document.querySelectorAll('#views webview').length`), page: await page() };
  r.restoredNote = await js(`document.querySelector('.backup-note').textContent`);
  fs.writeFileSync(FILE, '{"app":"InboxHub"');
  await click(button('Restore from'));
  r.damagedNote = await js(`document.querySelector('.backup-note').textContent`);
  return r;
}

run().catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
