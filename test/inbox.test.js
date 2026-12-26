// The Inbox's list (inbox-book.js) and what the page script reports to it.
const test = require('node:test');
const assert = require('node:assert');
const { createBook, groupByChat, dayLabel, relativeTime, isSmallPng } = require('../src/inbox-book');
const { openPage } = require('./helpers/preload');

const LOAD = 'load00000001';
const NEXT = 'load00000002';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function book(options) {
  let time = new Date(2026, 5, 15, 12).getTime();
  const b = createBook({ now: () => time, ...options });
  return {
    ...b,
    later: (ms) => { time += ms; },
    msg: (accountId, title, body, more = {}, how) => b.add(accountId, { id: 1, load: LOAD, canReply: true, title, body, ...more }, how),
  };
}
const bodies = (list) => list.map((e) => e.body);

test('the same number after a reload is not the same notification', () => {
  const b = book();
  const old = b.msg('a', 'Ann', 'hi');
  b.pageGone('a');
  const next = b.msg('a', 'Bob', 'hello', { load: NEXT });
  assert.equal(old.live, false);
  assert.equal(old.canReply, false);
  assert.equal(next.live, true);
  assert.equal(b.find('a', { id: 1, load: LOAD }), old);
  assert.equal(b.find('a', { id: 1, load: NEXT }), next);
  assert.equal(b.find('a', { id: 1 }), null);
  assert.equal(b.find('other', { id: 1, load: LOAD }), null);
});

test('without a page load or a number an entry can only open its account', () => {
  const b = book();
  for (const more of [{ load: '' }, { load: '<b>' }, { load: undefined }, { id: 0 }, { id: '1' }, { id: -1 }]) {
    const e = b.msg('a', 'Ann', JSON.stringify(more), more);
    assert.equal(e.live || e.canReply, false, JSON.stringify(more));
  }
});

test('one tag for a whole chat keeps every message; a repeat is one entry', () => {
  const b = book();
  const first = b.msg('a', 'Ann', 'one', { tag: 'ann' });
  b.msg('a', 'Ann', 'two', { tag: 'ann', id: 2 });
  assert.equal(b.msg('a', 'Ann', 'one', { tag: 'ann', id: 3 }), first);
  assert.equal(first.id, 3); // the page's newest notification is the one to click
  assert.deepEqual(bodies(b.all()), ['one', 'two']);
  b.msg('b', 'Ann', 'one', { tag: 'ann' });
  b.later(61 * 1000);
  b.msg('a', 'Ann', 'one', { tag: 'ann' }); // said again
  assert.equal(b.all().length, 4);
  b.msg('a', 'Ann', 'ok');
  b.msg('a', 'Ann', 'ok'); // no tag: the browser shows both
  assert.equal(b.all().length, 6);
});

test('a repeat of a message already seen counts as new', () => {
  const b = book();
  b.markSeen([b.msg('a', 'Ann', 'ok', { tag: 'ann' })]);
  b.msg('a', 'Ann', 'ok', { tag: 'ann' });
  assert.equal(b.all().length, 2);
  assert.equal(b.unseenCount(), 1);
});

test('muted messages are listed but not counted', () => {
  const b = book();
  b.msg('a', 'Ann', 'hi', {}, { muted: true });
  assert.equal(b.all()[0].muted, true);
  assert.equal(b.unseenCount(), 0);
  assert.equal(b.select({ unseen: true }).length, 1);
});

test('the list is capped, and a noisy account only pushes out its own', () => {
  const b = book({ max: 10 });
  b.msg('quiet', 'Ann', 'keep me');
  for (let i = 0; i < 30; i++) b.msg('noisy', 'Bot', `m${i}`);
  assert.equal(b.all().length, 10);
  assert.equal(b.all()[0].body, 'keep me');
  assert.equal(b.all()[9].body, 'm29');
});

test('a flood is cut off, for that account only, and recovers', () => {
  const b = book();
  for (let i = 0; i < 200; i++) b.msg('noisy', 'Bot', `m${i}`);
  assert.equal(b.all().length, 60);
  assert.ok(b.msg('quiet', 'Ann', 'hi'));
  b.later(5000);
  assert.ok(b.msg('noisy', 'Bot', 'later'));
});

test('text from pages is cut and cleaned, odd values are refused', () => {
  const b = book();
  const e = b.msg('a', 'A\nnn\u0000', `line 1\r\nline 2${'x'.repeat(5000)}`);
  assert.equal(e.title, 'A nn');
  assert.ok(e.body.startsWith('line 1\nline 2'));
  assert.equal(e.body.length, 1001);
  assert.equal(b.add('a', null), null);
  assert.equal(b.add('a', { title: {}, body: ['x'] }), null);
  assert.equal(b.add('a', { title: ' ', body: '' }), null);
  assert.equal(b.add('', { title: 'x' }), null);
});

test('a time from the page is believed only when it is about now', () => {
  const b = book();
  const now = b.msg('a', 'Ann', '1').at;
  assert.equal(b.msg('a', 'Ann', '2', { at: now - 1000 }).at, now - 1000);
  for (const at of [now + 60000, now - 86400000, NaN, 'x']) assert.equal(b.msg('a', 'Ann', '3', { at }).at, now);
});

test('pictures: small PNGs only', () => {
  assert.equal(isSmallPng(PNG), true);
  const huge = Buffer.from(PNG.slice(22), 'base64');
  huge.writeUInt32BE(30000, 16);
  assert.equal(isSmallPng(`data:image/png;base64,${huge.toString('base64')}`), false);
  for (const v of ['', null, 'https://x.example/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(80)}`, `${PNG}"><script>`]) {
    assert.equal(isSmallPng(v), false, String(v));
  }
});

test('a page that goes away leaves its reply unsure', () => {
  const b = book();
  const e = b.msg('a', 'Ann', 'hi');
  const other = b.msg('b', 'Ann', 'hi');
  e.reply = { state: 'sending', text: 'yo', ref: 1 };
  other.reply = { state: 'sending', text: 'yo', ref: 2 };
  b.pageGone('a');
  assert.equal(e.reply.state, 'unsure');
  assert.equal(other.reply.state, 'sending');
  assert.equal(other.live, true);
});

test('filters, search and removing an account', () => {
  const b = book();
  b.markSeen([b.msg('a', 'Ann', 'lunch at noon')]);
  b.msg('a', 'Bob', 'LUNCH?');
  b.msg('b', 'سارة', 'مرحبا');
  const nameOf = (id) => ({ a: 'Work Slack', b: 'Home WhatsApp' })[id];
  assert.equal(b.select({ query: 'lunch' }).length, 2);
  assert.deepEqual(bodies(b.select({ query: 'ann noon' })), ['lunch at noon']);
  assert.deepEqual(bodies(b.select({ query: 'whatsapp', nameOf })), ['مرحبا']);
  assert.deepEqual(bodies(b.select({ query: 'سارة' })), ['مرحبا']);
  assert.equal(b.select({ unseen: true }).length, 2);
  assert.equal(b.select({ unseen: true, keep: new Set([1]) }).length, 3);
  assert.equal(b.select({ accounts: new Set(['b']) }).length, 1);
  b.removeAccount('a');
  assert.deepEqual(bodies(b.all()), ['مرحبا']);
});

test('chats: newest first, messages oldest first, accounts kept apart', () => {
  const b = book();
  b.msg('a', 'Ann', '1');
  b.later(1000);
  b.msg('a', 'Bob', '2');
  b.later(1000);
  b.msg('b', 'Ann', '3');
  b.later(1000);
  b.msg('a', 'Ann', '4');
  assert.deepEqual(groupByChat(b.all()).map((c) => [c.accountId, c.title, bodies(c.entries)]), [
    ['a', 'Ann', ['1', '4']], ['b', 'Ann', ['3']], ['a', 'Bob', ['2']],
  ]);
});

test('days and times', () => {
  const now = new Date(2026, 5, 15, 0, 30).getTime();
  const min = 60 * 1000;
  assert.equal(dayLabel(now, now), 'Today');
  assert.equal(dayLabel(now - 45 * min, now), 'Yesterday');
  assert.equal(relativeTime(now - 5000, now), 'Just now');
  assert.equal(relativeTime(now - 45 * min, now), '45 min ago');
  assert.match(relativeTime(now - 90 * min, now), /^Yesterday /);
  assert.equal(relativeTime(now + 5 * 60 * min, now + 10 * 60 * min), '5 h ago');
});

// ---------- the script in the page ----------
const tick = () => new Promise((r) => setTimeout(r, 5));

test('every message is reported once, calls never', async () => {
  const page = openPage('mail.google.com');
  new page.window.Notification('Ann', { body: 'Invoice', tag: 't' });
  await new page.window.ServiceWorkerRegistration().showNotification('Bob', { body: 'Hello' });
  new page.window.Notification('Incoming call', { body: 'Ann' });
  page.hostSays({ muted: true });
  new page.window.Notification('Cat', { body: 'Quiet' });
  await tick();
  assert.deepEqual(page.posted('inbox').map((m) => [m.title, m.body, m.muted, m.canReply, m.id > 0]), [
    ['Ann', 'Invoice', false, false, true], ['Bob', 'Hello', false, false, false], ['Cat', 'Quiet', true, false, true],
  ]);
  assert.deepEqual(page.shown.map((n) => n.title), ['Ann', 'Incoming call']); // shown as before
  assert.deepEqual(page.posted('notify').map((n) => n.title), ['Bob']); // a service worker's is shown by the app
  assert.deepEqual(page.types(), ['message', 'message', 'call']);
});

test('a notification the page closed can no longer be clicked', async () => {
  const page = openPage('web.whatsapp.com');
  let clicks = 0;
  const n = new page.window.Notification('Ann', { body: 'hi' });
  n.onclick = () => { clicks += 1; };
  await tick();
  const [{ id }] = page.posted('inbox');
  page.hostSays({ notifyClick: id });
  await tick();
  assert.equal(clicks, 1);
  n.close();
  page.hostSays({ notifyClick: id });
  await tick();
  assert.equal(clicks, 1);
  assert.deepEqual(page.posted('notify-close').map((m) => m.id), [id]);
  assert.deepEqual(page.posted('notify-gone').map((m) => m.id), [id]);
});
