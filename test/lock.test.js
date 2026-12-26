// The rules of the app lock (lock-rules.js) and what a locked page does with
// its notifications (webview-preload.js).
const test = require('node:test');
const assert = require('node:assert');
const rules = require('../src/lock-rules');
const { cleanSetting, BACKUP_SETTINGS } = require('../src/app-settings');
const { confirmsReset } = require('../src/i18n');
const { makeBackup } = require('../src/backup');
const { openPage } = require('./helpers/preload');

const MIN = 60 * 1000;

test('a PIN is the same however it is typed', () => {
  assert.equal(rules.cleanPin('123'), '');
  assert.equal(rules.cleanPin('👍👍👍'), '');
  assert.equal(rules.cleanPin(1234), '');
  assert.equal(rules.cleanPin('x'.repeat(201)), '');
  assert.equal(rules.cleanPin('١٢٣٤'), '1234');
  assert.equal(rules.cleanPin('۱۲۳۴'), '1234');
  assert.equal(rules.cleanPin('cafe\u0301'), 'café');
});

test('only a salted hash is kept, and only the right PIN fits', async () => {
  const [a, b] = await Promise.all([rules.hashPin('1234'), rules.hashPin('1234')]);
  assert.notEqual(a.hash, b.hash);
  assert.ok(!JSON.stringify(a).includes('1234'));
  assert.equal(await rules.pinFits('1234', a), true);
  assert.equal(await rules.pinFits('1235', a), false);
  for (const broken of [undefined, true, {}, { salt: a.salt }, { salt: '', hash: '' }]) assert.equal(await rules.pinFits('1234', broken), false);
});

test('wrong tries: longer and longer waits', () => {
  assert.deepEqual([0, 1, 4, 5, 6, 10, 50].map((n) => rules.waitAfter(n) / 1000), [0, 0, 0, 30, 60, 3600, 3600]);
  const five = { count: 5, at: 1000 };
  assert.equal(rules.waitLeft(five, 1000), 30000);
  assert.equal(rules.waitLeft(five, 31000), 0);
  assert.equal(rules.waitLeft(five, -1e12), 30000); // the clock was set back
  assert.equal(rules.waitLeft(undefined, 0), 0);
  assert.deepEqual(rules.addTry('nonsense', 7), { count: 1, at: 7 });
});

test('while locked, every message from the window is refused unless it is listed', () => {
  const handlers = {};
  const ipc = { on: (c, fn) => { handlers[c] = fn; }, handle: (c, fn) => { handlers[c] = fn; } };
  let locked = false;
  rules.guardMessages(ipc, () => locked);
  let calls = 0;
  ipc.on('something:new', () => { calls++; });
  ipc.handle('something:else', () => ++calls);
  ipc.handle('badge:set', () => 'listed');
  handlers['something:new']();
  assert.equal(handlers['something:else'](), 2);
  locked = true;
  handlers['something:new']();
  assert.throws(() => handlers['something:else'](), /locked/);
  assert.equal(calls, 2);
  assert.equal(handlers['badge:set'](), 'listed');
  for (const c of ['settings:set', 'theme:set', 'mute-all:set', 'accounts:wipe', 'backup:export', 'backup:restore', 'lock:set', 'lock:remove', 'menu:run', 'link:open', 'clipboard:write']) {
    assert.ok(!rules.WHILE_LOCKED.has(c), c);
  }
  for (const c of ['switch-to', 'open-settings', 'show-inbox', 'share', 'find', 'switcher', 'notify-click', 'notify-reply']) assert.ok(!rules.TO_WINDOW_WHILE_LOCKED.has(c), c);
});

test('while locked, the account list changes only by itself', () => {
  const list = [{ id: 'a', name: 'A', mutedUntil: 500 }, { id: 'b', name: 'B', group: '' }];
  const ok = (after) => rules.onlyAutomaticChanges(list, after);
  assert.equal(ok([{ mutedUntil: 0, name: 'A', id: 'a' }, { id: 'b', name: 'B', asleepUnread: 2 }]), true);
  assert.equal(ok([{ ...list[0], mutedUntil: -1 }, list[1]]), false);
  assert.equal(ok([{ ...list[0], name: 'X' }, list[1]]), false);
  assert.equal(ok([list[0]]), false);
  assert.equal(ok([list[0], list[0]]), false);
  assert.equal(ok([list[0], null]), false);
  assert.equal(ok('nonsense'), false);
});

test('an unused computer: locks after the time, later during a call', () => {
  assert.equal(rules.idleVerdict('off', 1e9), 'no');
  assert.equal(rules.idleVerdict(undefined, 1e9), 'no');
  assert.equal(rules.idleVerdict('5', 4 * MIN), 'no');
  assert.equal(rules.idleVerdict('5', 5 * MIN), 'call');
  assert.equal(rules.idleVerdict('5', 186 * MIN), 'lock');
});

test('the reset needs the word', () => {
  assert.equal(confirmsReset(' remove '), true);
  for (const word of ['إزالة', ' ازالة', 'إِزالة', 'ازاله']) assert.equal(confirmsReset(word), true, word);
  for (const no of ['', 'yes', 'حذف', undefined, true]) assert.equal(confirmsReset(no), false);
});

test('nothing about the lock goes into a backup', () => {
  assert.ok(!BACKUP_SETTINGS.some((k) => /lock/i.test(k)));
  assert.equal(cleanSetting('appLock', { salt: 'x' }), undefined);
  assert.equal(cleanSetting('lockAfter', '7'), undefined);
  const file = makeBackup({ accounts: [], settings: { appLock: { hash: 'h' }, locked: true, lockAfter: '5', theme: 'dark' }, version: '1', now: 0 });
  assert.deepEqual(file.settings, { theme: 'dark' });
});

test('a locked page shows no notification of its own, and closes those it had', () => {
  const page = openPage('mail.google.com');
  let closed = 0;
  let told = 0;
  page.window.Notification.prototype.__proto__.close = () => { closed++; }; // the browser's own
  const n = new page.window.Notification('Ann', { body: 'Before' });
  n.addEventListener('close', () => { told++; });
  assert.equal(page.shown.length, 1);
  page.hostSays({ locked: true });
  assert.equal(told, 0);
  const call = new page.window.Notification('Ann', { body: 'Incoming video call' });
  new page.window.Notification('Ann', { body: 'While locked' });
  assert.equal(page.shown.length, 1);
  assert.equal(page.posted('call').length, 1);
  call.close();
  assert.equal(page.posted('call-ended').length, 1);
  page.hostSays({ locked: false });
  new page.window.Notification('Ann', { body: 'After' });
  assert.equal(page.shown.length, 2);
});
