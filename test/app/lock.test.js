// The app lock in the real app: nothing shows or can be reached while locked,
// messages and calls still arrive without names, and only the PIN (or removing
// every account) opens it again, also after a restart.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

const ACCOUNTS = [
  { id: 'acc-1', name: 'Workplace', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
  { id: 'acc-2', name: 'Family', color: '#F5A623', service: 'gmail', mutedUntil: 0 },
];
const PRIVATE = /Workplace|Family|Ann|Bob|WhatsApp|Gmail|secret/i;
const text = (value) => JSON.stringify(value);

async function start(t, dir, step) {
  process.env.LOCK_STEP = step;
  const electron = startElectron(t, [path.join(__dirname, 'lock-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.errors, []);
  return r;
}

test('app lock', { timeout: 150000, skip: process.platform === 'darwin' && 'uses the menus of Windows and Linux' }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  const r = await start(t, dir, 'first');

  await t.test('setting and changing the PIN', () => {
    assert.deepEqual(r.before, { showing: 'app', lockItem: 'Set Up App Lock…' });
    assert.match(r.short, /at least 4/);
    assert.match(r.mismatch, /don’t match/);
    assert.match(r.set, /lock is on/);
    assert.match(r.changeWrong, /isn’t your current PIN/);
    assert.equal(r.removeWrong.ok, false);
    assert.match(r.changed, /was changed/);
    assert.deepEqual(r.storedKeys, ['salt', 'hash']);
    assert.equal(r.settingsView.hasPin, true);
    assert.doesNotMatch(text(r.settingsView), /salt|hash|appLock/);
  });

  await t.test('nothing shows while locked, and the pages go on', () => {
    assert.equal(r.trayHadNames, true);
    const { menus, tray, tip, ...rest } = r.locked;
    assert.deepEqual(rest, { showing: 'lock.html', title: 'InboxHub', popup: false, devtools: false, saved: true });
    assert.doesNotMatch(text([menus, tray, tip]), PRIVATE);
    assert.ok(!menus.some((l) => /Zoom|Actual|Developer|Reload|Find|Switch|Inbox|Share|Settings|Theme|Mute/.test(l)));
    assert.equal(r.oldNoteClosed, true);
    assert.equal(r.keepsRunning, true);
  });

  await t.test('no way around it: keys, old menus, messages from the window, another start', () => {
    const untouched = { active: 'acc-1', dialogs: 0, find: false, pages: 0, menu: false, accounts: ['Workplace', 'Family'] };
    assert.equal(r.typed, '');
    assert.equal(r.focusBack, true);
    assert.deepEqual(r.afterKeys, untouched);
    assert.deepEqual(r.refused, { files: true, opened: [], boxes: [], state: untouched, zoom: true, devtools: false, showing: 'lock.html' });
    assert.equal(r.savesMutes, 'saved');
    assert.deepEqual(r.shownAgain, { visible: true, showing: 'lock.html', popup: false });
    assert.equal(r.popupForced, false);
    assert.equal(r.latePopup, false);
  });

  await t.test('messages and calls arrive without names', () => {
    assert.equal(r.note.body, 'New message');
    assert.ok(!r.note.hasReply);
    assert.doesNotMatch(text({ ...r.note, icon: '' }), PRIVATE);
    assert.equal(r.secondNote, 'New message');
    assert.equal(r.inbox, true);
    assert.deepEqual(r.afterNoteClick, { showing: 'lock.html', clicked: [] });
    assert.match(r.callLocked, /Incoming call/);
    assert.doesNotMatch(r.callLocked, PRIVATE);
    assert.deepEqual(r.declined, ['decline']);
    assert.deepEqual(r.answeredWhileLocked, { pressed: ['decline'], showing: 'lock.html' });
  });

  await t.test('unlocking goes on where you were headed', () => {
    assert.equal(r.tooShort, null);
    assert.deepEqual(r.wrong, { message: 'That isn’t the right PIN.', showing: 'lock.html', tries: 1 });
    assert.equal(r.unlocked.showing, 'app');
    assert.equal(r.unlocked.title, r.titleOpen);
    assert.equal(r.unlocked.popup, true);
    assert.equal(r.unlocked.saved, undefined);
    assert.deepEqual(r.unlocked.pressed, ['decline', 'answer']);
    assert.equal(r.menuBack, true);
    assert.equal(r.lateShown, true);
    assert.deepEqual(r.wentToChat, { active: 'acc-2', clicked: ['Bob'] });
  });

  await t.test('locking by itself and with the keyboard', () => {
    assert.equal(r.lockedBySystem, 'lock.html');
    assert.deepEqual(r.idle, ['app', 'app', 'lock.html']);
    assert.equal(r.closedToTray, 'lock.html');
    assert.equal(r.shortcut, 'lock.html');
    assert.equal(r.boxClosed, 'cancelled');
  });

  await t.test('wrong tries cost time, even with the right PIN', () => {
    assert.match(r.wait.message, /Try again in \d+ seconds/);
    assert.equal(r.wait.tries, 5);
    assert.equal(r.wait.disabled, true);
    assert.equal(r.rightButWaiting.ok, false);
    assert.equal(r.stillLocked, 'lock.html');
  });

  const again = await start(t, dir, 'second');
  await t.test('still locked after a restart', () => {
    assert.equal(again.start.showing, 'lock.html');
    assert.equal(again.start.title, 'InboxHub');
    assert.doesNotMatch(text(again.start), PRIVATE);
    assert.equal(again.waitKept, true);
    assert.equal(again.note, 'New message');
  });
  await t.test('a forgotten PIN goes only with every account', () => {
    assert.equal(again.wrongWord.ok, false);
    assert.equal(again.accountsBefore, 2);
    assert.equal(again.replyBefore, true);
    assert.deepEqual(again.reset, { boxes: [], replies: 0, accounts: [], backup: [], pin: false, locked: false, webviews: 0, login: null });
  });
});

test('calls, notifications and message boxes of the pages', { timeout: 60000, skip: process.platform === 'darwin' && 'uses the menus of Windows and Linux' }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  const r = await start(t, dir, 'pages');
  // Bob rings too, stops; Ann's notification is replaced; Bob rings, Ann stops; Bob stops.
  assert.deepEqual(r.calls, ['Bob', 'Ann', 'Ann', 'Bob', null]);
  assert.deepEqual(r.onPage, ['Ann', 'Ann', null, 'Ann', null, null]);
  assert.deepEqual(r.worker, [['from the worker', false]]);
  assert.deepEqual(r.boxesClosed, [false, false]);
  assert.deepEqual(r.boxesLocked, [false, false, false]);
  assert.equal(r.boxesShown, 2); // only those from before
  const [mine, other] = r.buttons.dark ? [['#111b21', '#202c33'], '#f0f2f5'] : [['#f0f2f5', '#ffffff'], '#111b21'];
  assert.deepEqual(r.buttons.seen, [mine[0], other, mine[1]]); // the lock screen's, also in the other theme, then the title bar's
  assert.equal(r.beforeRemoval, 'Ann');
  assert.deepEqual(r.removed, { popup: null, note: 'About to go', closed: true });
});

test('locking one account', { timeout: 120000, skip: process.platform === 'darwin' && 'uses the menus of Windows and Linux' }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  const r = await start(t, dir, 'account');
  const closed = { form: true, page: false, marks: 1, active: 'acc-1' };

  assert.deepEqual(r.noPin, { settings: true, stored: false });
  assert.deepEqual(r.locked, { ...closed, popup: false, noteClosed: true, app: 'app', stored: ['acc-1'] });
  assert.deepEqual(r.kept, { typed: '', find: false, devtools: false });
  assert.match(r.note.title, /Workplace/);
  assert.equal(r.note.body, 'New message');
  assert.ok(!r.note.hasReply);
  assert.equal(r.inboxHides, true);
  assert.equal(r.inboxCount, '');
  assert.deepEqual(r.other, { form: false, page: true, marks: 1, active: 'acc-2' });
  assert.deepEqual(r.back, closed);
  assert.match(r.call, /Unlock “.*Workplace.*” to answer/);
  assert.doesNotMatch(r.call, /Ann/);
  assert.deepEqual(r.answeredWhileLocked, []);
  assert.deepEqual(r.wrong, { ...closed, message: 'That isn’t the right PIN.', tries: 1 });
  assert.equal(r.whileAppLocked, 'refused');
  assert.deepEqual(r.afterApp, { ...closed, popup: false });
  assert.deepEqual(r.unlocked, { form: false, page: true, marks: 0, active: 'acc-1', popup: true, pressed: ['answer'], stored: false });
  assert.deepEqual(r.both, { ...closed, marks: 2 });
  assert.deepEqual(r.pinRemoved, { form: false, page: true, marks: 0, active: 'acc-1' });
  assert.deepEqual(r.pinAgain, r.pinRemoved);

  const again = await start(t, dir, 'accountAgain');
  assert.deepEqual(again, { form: true, page: false, note: 'New message', removed: { stored: false, form: false }, errors: [] });
});
