// The right-click menu, spelling languages, find keys and screen-share picker:
// the parts that work without Electron.
const test = require('node:test');
const assert = require('node:assert');
const { chatMenuGroups, saveName, searchUrl } = require('../src/chat-menu-items');
const { pickLanguages } = require('../src/spelling');
const { findShortcut } = require('../src/find-keys');
const { canShareSound, chosenStreams, createTurns, describeSources, whoIsAsking } = require('../src/screen-share-rules');

const labels = (params) => chatMenuGroups(params).map((g) => g.map((i) => (i.enabled === false ? `(${i.label})` : i.label)));
const item = (params, id) => chatMenuGroups(params).flat().find((i) => i.id === id);

test('right-click: nothing useful, no menu', () => {
  assert.deepEqual(labels({ mediaType: 'none', editFlags: { canSelectAll: true } }), []);
  assert.deepEqual(labels({ linkURL: 'javascript:alert(1)' }), []);
  assert.deepEqual(labels({ mediaType: 'image', hasImageContents: false, srcURL: 'https://a.example/x.png' }), []);
  assert.deepEqual(labels({ mediaType: 'video', srcURL: 'blob:https://a.example/1', mediaFlags: { canSave: false } }), []);
});

test('right-click: a misspelled word in a message box', () => {
  const p = {
    isEditable: true, misspelledWord: 'helo', dictionarySuggestions: ['hello', 'help', 'held', 'hero', 'halo', 'hell'], selectionText: 'helo',
    editFlags: { canCut: true, canCopy: true, canPaste: false, canSelectAll: true, canEditRichly: true },
  };
  assert.deepEqual(labels(p), [
    ['hello', 'help', 'held', 'hero', 'halo'], ['Add to Dictionary'],
    ['Cut', 'Copy', '(Paste)', '(Paste as Plain Text)'], ['Select All'], ['Search Google for “helo”'],
  ]);
  assert.deepEqual(labels({ ...p, dictionarySuggestions: [] })[0], ['(No Spelling Suggestions)']);
  assert.equal(item({ ...p, editFlags: {} }, 'paste-plain'), undefined);
});

test('right-click: passwords are never offered for a search', () => {
  const p = { isEditable: true, formControlType: 'input-password', selectionText: 'secret', editFlags: { canCopy: true, canPaste: true } };
  assert.equal(item(p, 'search'), undefined);
});

test('right-click: links, pictures and selected text', () => {
  assert.deepEqual(labels({ linkURL: 'https://a.example/', mediaType: 'image', hasImageContents: true, srcURL: 'blob:https://a.example/1' }), [
    ['Open Link in Browser', 'Copy Link Address'], ['Copy Image', 'Save Image As…'],
  ]);
  assert.equal(item({ linkURL: 'mailto:ann%40a.example?subject=Hi' }, 'copy-text').value, 'ann@a.example');
  assert.deepEqual(labels({ mediaType: 'audio', srcURL: 'https://a.example/v.ogg', mediaFlags: { canSave: true } }), [['Save Audio As…']]);
  const p = { selectionText: '  Tom & Jerry\n and a very long line of text here', editFlags: { canCopy: true } };
  assert.deepEqual(labels(p), [['Copy'], ['Search Google for “Tom && Jerry and a very long li…”']]);
  assert.equal(searchUrl('Tom & Jerry\n سلام'), 'https://www.google.com/search?q=Tom%20%26%20Jerry%20%D8%B3%D9%84%D8%A7%D9%85');
  assert.doesNotThrow(() => searchUrl('\ud83d'));
});

test('names for saved pictures and recordings', () => {
  assert.equal(saveName({ url: 'blob:https://a/1', filename: 'f99bbe36-9e56.jpg', mime: 'image/jpeg' }), 'image.jpg');
  assert.equal(saveName({ url: 'blob:https://a/1', filename: 'f99bbe36', mime: 'audio/ogg; codecs=opus' }), 'audio.ogg');
  assert.equal(saveName({ url: 'blob:https://a/1', filename: 'x.bin', mime: '' }), 'file.bin');
  assert.equal(saveName({ url: 'https://a/cat.png', filename: 'cat.png', mime: 'image/png' }), 'cat.png');
  assert.equal(saveName({ url: 'https://a/photo?id=1', filename: 'photo', mime: 'image/webp' }), 'photo.webp');
});

test('spelling languages: the computer’s own, then English and Arabic', () => {
  const have = ['de', 'de-DE', 'en', 'en-GB', 'en-US', 'fr-FR', 'pt-BR', 'pt-PT'];
  assert.deepEqual(pickLanguages(['ar-EG', 'en-GB', 'fr-CA'], have), ['en-GB', 'fr-FR']);
  assert.deepEqual(pickLanguages(['ar-EG', 'de-AT'], [...have, 'ar']), ['ar', 'de', 'en-US']);
  assert.deepEqual(pickLanguages(['en-EG', 'pt_PT', 'xx'], have), ['en-US', 'pt-PT']);
  assert.deepEqual(pickLanguages([], []), []);
});

test('find shortcuts', () => {
  const key = (k, mods = '', code = '') => ({ type: 'keyDown', key: k, code, control: mods.includes('c'), shift: mods.includes('s'), alt: mods.includes('a'), meta: mods.includes('m') });
  const win = (...a) => findShortcut(key(...a), false);
  const mac = (...a) => findShortcut(key(...a), true);
  assert.equal(win('f', 'c', 'KeyF'), 'open');
  assert.equal(win('F', 'c', 'KeyF'), 'open'); // Caps Lock
  assert.equal(win('ب', 'c', 'KeyF'), 'open'); // Arabic keyboard
  assert.equal(win('u', 'c', 'KeyF'), ''); // Dvorak: that key is U
  assert.equal(win('F3'), 'next');
  assert.equal(win('F3', 's'), 'previous');
  assert.equal(mac('f', 'm', 'KeyF'), 'open');
  assert.equal(mac('g', 'm', 'KeyG'), 'next');
  assert.equal(mac('G', 'ms', 'KeyG'), 'previous');
  for (const other of [win('f'), win('f', 'cs'), win('f', 'ca'), win('g', 'c'), win('F3', 'c'), mac('f', 'c'), mac('F3'), findShortcut({ ...key('f', 'c'), type: 'keyUp' }, false)]) assert.equal(other, '');
});

test('screen sharing: what is listed', () => {
  const list = describeSources([
    { id: 'window:7:0', name: 'Notes' }, { id: 'screen:1:0', display_id: '11', name: 'x' }, { id: 'window:9:0', name: ' ' },
    { id: 'screen:2:0', display_id: '22', name: 'y' }, { id: 'window:5:0', name: 'The picker' },
  ], { primaryDisplay: 22, skip: 'window:5:1' });
  assert.deepEqual(list.map((s) => [s.id, s.kind, s.name]), [
    ['screen:1:0', 'screen', 'Screen 1'], ['screen:2:0', 'screen', 'Screen 2 (main)'],
    ['window:7:0', 'window', 'Notes'], ['window:9:0', 'window', 'Untitled window'],
  ]);
  assert.equal(describeSources([{ id: 'screen:1:0', name: 'x' }])[0].name, 'Entire screen');
});

test('screen sharing: sound only on Windows, with a screen, when ticked', () => {
  const offered = [{ id: 'screen:1:0', kind: 'screen', name: 'S' }, { id: 'window:2:0', kind: 'window', name: 'W' }];
  const screen = { id: 'screen:1:0', name: 'S' };
  assert.equal(canShareSound({ isWin: true, audioRequested: true }), true);
  assert.equal(canShareSound({ isWin: true, audioRequested: false }), false);
  assert.equal(canShareSound({ isWin: false, audioRequested: true }), false);
  assert.deepEqual(chosenStreams({ id: 'screen:1:0', sound: true }, offered, true), { video: screen, audio: 'loopback' });
  assert.deepEqual(chosenStreams({ id: 'screen:1:0', sound: false }, offered, true), { video: screen });
  assert.deepEqual(chosenStreams({ id: 'screen:1:0', sound: true }, offered, false), { video: screen });
  assert.deepEqual(chosenStreams({ id: 'window:2:0', sound: true }, offered, true), { video: { id: 'window:2:0', name: 'W' } });
  for (const bad of [null, undefined, 'screen:1:0', {}, { id: 'window:3:0' }]) assert.equal(chosenStreams(bad, offered, true), null);
});

test('screen sharing: who is asking', () => {
  const work = { name: 'Work', label: 'Slack' };
  assert.deepEqual(whoIsAsking(work, 'https://app.slack.com/', true), { name: 'Work · Slack', site: '' });
  assert.deepEqual(whoIsAsking(work, 'https://meet.example/', false), { name: 'Work · Slack', site: 'meet.example' });
  assert.deepEqual(whoIsAsking(undefined, 'https://meet.example/', false), { name: 'meet.example', site: '' });
  assert.deepEqual(whoIsAsking(undefined, '', false), { name: 'A page', site: '' });
});

test('screen sharing: one picker at a time', async (t) => {
  t.mock.method(console, 'error', () => {});
  const inTurn = createTurns();
  const open = [];
  const ask = (name) => () => new Promise((resolve, reject) => open.push({ name, resolve, reject }));
  const tick = () => new Promise(setImmediate);
  const a = inTurn(ask('a'));
  const b = inTurn(ask('b'));
  const c = inTurn(ask('c'));
  await tick();
  assert.deepEqual(open.map((o) => o.name), ['a']);
  open[0].resolve('A');
  assert.equal(await a, 'A');
  await tick();
  assert.deepEqual(open.map((o) => o.name), ['a', 'b']);
  open[1].reject(new Error('broken')); // doesn't block the next one
  assert.equal(await b, null);
  await tick();
  open[2].resolve('C');
  assert.equal(await c, 'C');
});
