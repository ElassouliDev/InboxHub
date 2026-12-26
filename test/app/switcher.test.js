// Switching accounts by keyboard and putting them to sleep, in the real app
// with stand-in sites (switcher-main.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder, until } = require('../helpers/electron');
const { openWindow } = require('../helpers/window');

const ACCOUNTS = [
  { id: 'acc-1', name: 'Team', color: '#611F69', service: 'slack', mutedUntil: 0 },
  { id: 'acc-2', name: 'Mail', color: '#F5A623', service: 'gmail', mutedUntil: 0 },
  { id: 'acc-3', name: 'أحمد', color: '#25D366', service: 'whatsapp', mutedUntil: 0, sleep: true, asleepUnread: 5 },
];
const CTRL = 2;
const SHIFT = 8;
// Ctrl, or Cmd on a Mac. Keys pressed over the debugging port don't reach the
// Mac's own menu bar, so what only works through the menu is left out there.
const IS_MAC = process.platform === 'darwin';
const MOD = IS_MAC ? 4 : CTRL;

function dataFolder(t, settings) {
  const dir = tempFolder(t);
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify(ACCOUNTS));
  if (settings) fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify(settings));
  return { dir, read: (name) => JSON.parse(fs.readFileSync(path.join(data, name), 'utf8')) };
}

async function openApp(t, dir) {
  const app = startElectron(t, ['--remote-debugging-port=0', path.join(__dirname, 'switcher-main.js')], { dir });
  const win = await openWindow(app);
  const state = () => win.run(`({ active: activeId, awake: Object.keys(views).sort(), open: switcherDlg.open })`);
  const becomes = (what, check) => until(what, async () => check(await state()));
  return { app, win, state, becomes };
}

test('keys switch accounts from inside a page, and Slack keeps its Ctrl+K', { timeout: 60000 }, async (t) => {
  const { win, state, becomes } = await openApp(t, dataFolder(t).dir);
  const slack = await win.page('app.slack.com');
  await until('the page to load', () => slack.run(`document.readyState === 'complete' && Boolean(window.keys)`));
  await slack.run(`document.querySelector('textarea').focus()`);

  await slack.press('k', 'KeyK', 75, MOD);
  await until('Slack to get Ctrl+K', () => slack.run(`keys.includes('k')`));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await state()).open, false);

  await slack.press('p', 'KeyP', 80, MOD);
  await becomes('the switcher', (s) => s.open);
  assert.deepEqual(await slack.run('keys'), ['k']); // the page never saw Ctrl+P
  await win.press('Escape', 'Escape', 27);
  await becomes('the switcher to close', (s) => !s.open);

  // A page without its own Ctrl+K leaves it to InboxHub.
  await slack.press('Tab', 'Tab', 9, CTRL);
  await becomes('the next account', (s) => s.active === 'acc-2');
  const mail = await win.page('mail.google.com');
  if (IS_MAC) await mail.press('p', 'KeyP', 80, MOD);
  else await mail.press('k', 'KeyK', 75, MOD);
  await becomes('the switcher', (s) => s.open);
  await win.run(`switcherInput.value = 'احمد'; switcherInput.dispatchEvent(new Event('input')); 0`);
  assert.deepEqual(await win.run(`[...switcherList.children].map((r) => r.getAttribute('aria-label'))`), ['أحمد, WhatsApp, 5 unread, asleep']);
  await win.press('Enter', 'Enter', 13);
  await becomes('the sleeping account to wake', (s) => !s.open && s.active === 'acc-3' && s.awake.includes('acc-3'));

  const chat = await win.page('web.whatsapp.com');
  await until('its notice to go', () => win.run(`!document.querySelector('.waking')`));
  await chat.press('Tab', 'Tab', 9, CTRL | SHIFT);
  await becomes('the account before', (s) => s.active === 'acc-2');
});

test('the last open account opens again; a removed one is forgotten', { timeout: 90000 }, async (t) => {
  const { dir, read } = dataFolder(t, { recentAccounts: ['gone', 7, 'acc-3', 'acc-1'], theme: 'dark' });
  const first = await openApp(t, dir);
  assert.deepEqual(await first.state(), { active: 'acc-3', awake: ['acc-1', 'acc-2', 'acc-3'], open: false });
  await first.win.run(`activate('acc-1'); activate('acc-2'); 0`);
  await first.app.stop();
  assert.deepEqual(read('settings.json').recentAccounts, ['acc-2', 'acc-1', 'acc-3']);
  assert.equal(read('settings.json').theme, 'dark');

  const again = await openApp(t, dir);
  assert.deepEqual(await again.state(), { active: 'acc-2', awake: ['acc-1', 'acc-2'], open: false }); // acc-3 starts asleep
  await again.win.run(`removeAccount('acc-2'); document.getElementById('dlg-ok').click()`);
  await again.becomes('the account to go', (s) => s.active === 'acc-1');
  await until('the change to be saved', () => !read('settings.json').recentAccounts.includes('acc-2'));
});

test('an account sleeps when idle, and wakes for a share', { timeout: 90000 }, async (t) => {
  const { dir, read } = dataFolder(t, { recentAccounts: ['acc-3'] });
  const { win, state, becomes } = await openApp(t, dir);
  const chat = await win.page('web.whatsapp.com');
  await until('the count', () => win.run(`unread['acc-3'] === 3`));
  const later = 'sleepIdleAccounts(Date.now() + SLEEP_AFTER_MS + 1000)';

  await win.run(later);
  assert.ok((await state()).awake.includes('acc-3'), 'the open account never sleeps');
  await win.run(`activate('acc-1'); sleepIdleAccounts()`);
  assert.ok((await state()).awake.includes('acc-3'), 'not before the time is up');
  await chat.run(`document.querySelector('textarea').value = 'half a message'; 0`);
  await win.run(later);
  assert.ok((await state()).awake.includes('acc-3'), 'not with unsent text');
  await chat.run(`document.querySelector('textarea').value = ''; 0`);
  await win.run(later);
  assert.deepEqual((await state()).awake, ['acc-1', 'acc-2']); // acc-2 doesn't have the option on
  await until('its page to be gone', async () => !(await win.targets()).some((p) => p.url.includes('web.whatsapp.com')));
  assert.equal(await win.run(`document.querySelector('.tab.asleep .badge').textContent`), '3');
  await until('the count to be saved', () => read('accounts.json')[2].asleepUnread === 3);

  await win.run(`shareWith(accounts[2], { text: 'Hello there', url: '', phone: '', chat: '', to: '', subject: '', link: '' }); 0`);
  await becomes('it to wake', (s) => s.active === 'acc-3' && s.awake.includes('acc-3'));
  const awake = await until('the message', async () => (await win.targets()).find((p) => p.url.includes('web.whatsapp.com')));
  assert.equal(awake.url, 'https://web.whatsapp.com/send?text=Hello%20there');
  assert.equal(await win.run(`'asleepUnread' in accounts[2]`), false);
});

test('notifications and calls of a sleeping account', { timeout: 60000 }, async (t) => {
  const { win, state, becomes } = await openApp(t, dataFolder(t).dir);
  const slack = await win.page('app.slack.com');
  const tell = (channel, data) => slack.run(`fetch('/tell-window?' + new URLSearchParams(${JSON.stringify({ channel, data: JSON.stringify(data) })})).then(() => 0)`);
  const isUp = (s) => s.active === 'acc-3' && s.awake.includes('acc-3');
  const backToSleep = async () => {
    await win.run(`activate('acc-1'); unloadView('acc-3'); 0`);
    assert.deepEqual(await state(), { active: 'acc-1', awake: ['acc-1', 'acc-2'], open: false });
  };

  await tell('notify-click', { accountId: 'acc-3', id: 1 });
  await becomes('the account to wake', isUp);
  await backToSleep();

  // Its page no longer knows which chat the reply was for, so it is never sent by guesswork.
  await tell('notify-reply', { accountId: 'acc-3', id: 1, text: 'On my way' });
  await becomes('the account to wake', isUp);
  assert.match(await win.run(`document.getElementById('toast').textContent`), /wasn’t sent/);
  await backToSleep();

  await tell('call-action', { accountId: 'acc-3', action: 'decline' });
  await tell('mute-all', true);
  await new Promise((r) => setTimeout(r, 300));
  await backToSleep();
  await tell('call-action', { accountId: 'acc-3', action: 'answer' });
  await becomes('the account to wake', isUp);
});

test('Ctrl+Tab wakes only the account you stop at', { timeout: 60000 }, async (t) => {
  const { win, state, becomes } = await openApp(t, dataFolder(t).dir);
  await win.run(`activate('acc-2'); 0`);
  await win.run('switchBy(1); switchBy(1); 0'); // past the sleeping one, round to the first
  await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual(await state(), { active: 'acc-1', awake: ['acc-1', 'acc-2'], open: false });
  assert.equal(await win.run(`document.querySelectorAll('.waking').length`), 0);
  // The keyboard is in the window itself while an account is waking.
  await win.run('switchBy(-1); 0');
  if (IS_MAC) await win.run('switchBy(-1); 0');
  else await win.press('Tab', 'Tab', 9, CTRL | SHIFT);
  await becomes('the account before', (s) => s.active === 'acc-2');
  assert.deepEqual((await state()).awake, ['acc-1', 'acc-2']);
});
