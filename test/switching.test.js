// The quick switcher's search, the recently used list and the keys (account-switching.js).
const test = require('node:test');
const assert = require('node:assert');
const { findAccounts, cleanRecent, touchRecent, appKey } = require('../src/account-switching');

const ITEMS = [
  { id: 'work', name: 'Work phone', service: 'whatsapp WhatsApp', group: 'Office' },
  { id: 'jose', name: 'José', service: 'telegram Telegram', group: 'Family' },
  { id: 'ahmad', name: 'أحمد', service: 'whatsapp WhatsApp', group: 'العائلة' },
  { id: 'team', name: 'Network team', service: 'slack Slack', group: 'Office' },
  { id: 'mail', name: 'Mail', service: 'gmail Gmail' },
];
const find = (query, recent) => findAccounts(ITEMS, query, recent).map((a) => a.id);

test('nothing typed: the last used first, the rest in sidebar order', () => {
  assert.deepEqual(find(''), ['work', 'jose', 'ahmad', 'team', 'mail']);
  assert.deepEqual(find('  ', ['mail', 'jose']), ['mail', 'jose', 'work', 'ahmad', 'team']);
});

test('finds accounts by name, service and group', () => {
  assert.deepEqual(find('TELE'), ['jose']);
  assert.deepEqual(find('office'), ['work', 'team']);
  assert.deepEqual(find('office slack'), ['team']);
  assert.deepEqual(find('office gmail'), []);
  assert.deepEqual(find('.*('), []);
});

test('the start of a name beats a match inside it', () => {
  assert.deepEqual(find('work'), ['work', 'team']); // Work phone, then Network team
  assert.deepEqual(find('work', ['team']), ['work', 'team']);
  assert.deepEqual(find('whatsapp', ['ahmad']), ['ahmad', 'work']);
});

test('capitals, accents and Arabic spelling don’t matter', () => {
  assert.deepEqual(find('jose'), ['jose']);
  assert.deepEqual(find('JOSÉ'), ['jose']);
  for (const typed of ['احمد', 'أحمد', 'أَحْمَد', 'أحـمد', '\u200fاحم']) assert.deepEqual(find(typed), ['ahmad'], typed);
  assert.deepEqual(find('العائله'), ['ahmad']);
  const numbered = [{ id: 'a', name: 'عمل ٢', service: 'x' }];
  assert.equal(findAccounts(numbered, '2').length, 1);
});

test('the recent list only holds accounts that exist, each once', () => {
  assert.deepEqual(cleanRecent(['b', 'gone', 'b', 3, null, 'a'], ['a', 'b']), ['b', 'a']);
  for (const junk of [undefined, null, 'a', { 0: 'a' }]) assert.deepEqual(cleanRecent(junk, ['a']), []);
  assert.deepEqual(touchRecent(['a', 'b'], 'b'), ['b', 'a']);
});

test('keys the app takes from a page', () => {
  const key = (k, code, mods = '', isMac = false) =>
    appKey({ type: 'keyDown', key: k, code, control: mods.includes('c'), meta: mods.includes('m'), shift: mods.includes('s'), alt: mods.includes('a') }, isMac);
  assert.equal(key('p', 'KeyP', 'c'), 'switcher');
  assert.equal(key('P', 'KeyP', 'c'), 'switcher'); // Caps Lock
  assert.equal(key('ح', 'KeyP', 'c'), 'switcher'); // Arabic keyboard
  assert.equal(key('l', 'KeyP', 'c'), 'lock'); // Dvorak: that key is L there
  assert.equal(key('ل', 'KeyL', 'c'), 'lock');
  assert.equal(key('l', 'KeyL', 'cs'), null); // Slack and Teams use it
  assert.equal(key('p', 'KeyR', 'c'), 'switcher');
  assert.equal(key('p', 'KeyP', 'm', true), 'switcher');
  assert.equal(key('p', 'KeyP', 'c', true), null); // Mac: Ctrl+P moves up a line
  assert.equal(key(';', 'Semicolon', 'c'), 'replies');
  assert.equal(key('ك', 'Semicolon', 'c'), 'replies'); // Arabic keyboard
  assert.equal(key('m', 'Semicolon', 'm', true), null); // French: that key is M there
  assert.equal(key('Tab', 'Tab', 'c'), 'next');
  assert.equal(key('Tab', 'Tab', 'cs', true), 'previous');
  // Left to the page: its own Ctrl+K, plain keys, AltGr letters.
  assert.equal(key('k', 'KeyK', 'c'), null);
  assert.equal(key('p', 'KeyP'), null);
  assert.equal(key('Tab', 'Tab'), null);
  assert.equal(key('p', 'KeyP', 'ca'), null);
  assert.equal(appKey({ type: 'keyUp', key: 'Tab', control: true }, false), null);
});
