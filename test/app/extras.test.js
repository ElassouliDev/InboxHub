// Accounts on other websites and saved replies, in the real app with stand-in
// sites (extras-main.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

const ACCOUNTS = [
  { id: 'site', name: 'Shop', color: '#607D8B', service: 'custom', url: 'https://www.example.co.uk/', mutedUntil: 0 },
  { id: 'chat', name: 'Phone', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
];

async function runPart(t, part) {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  process.env.EXTRAS = part;
  const electron = startElectron(t, [path.join(__dirname, 'extras-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.errors, []);
  return r;
}

test('a website asks before it may use anything', { timeout: 90000, skip: process.platform !== 'linux' && 'macOS and Windows have questions of their own' }, async (t) => {
  const r = await runPart(t, 'sites');
  assert.equal(r.tab, 'Shop · example.co.uk');
  assert.deepEqual(r.pretended, [0, 1, 0]);
  assert.deepEqual(r.allowed, ['Bank']);

  assert.deepEqual([r.before, r.after], ['default', 'granted']);
  assert.deepEqual(r.notify, ['granted', 'Let www.example.co.uk show notifications?']);
  assert.deepEqual(r.notifyAgain, ['granted']);
  assert.deepEqual(r.micBlocked, ['NotAllowedError', 'Let www.example.co.uk use your microphone?']);
  assert.deepEqual(r.micStill, ['NotAllowedError']);
  assert.deepEqual(r.micAllowed, ['ok', 'Let www.example.co.uk use your microphone?']);
  assert.deepEqual(r.micSilent, ['ok']);
  assert.deepEqual(r.both, ['NotAllowedError', 'Let www.example.co.uk use your camera?']);
  assert.deepEqual(r.bothAgain, ['NotAllowedError']); // "Not Now" holds for a while
  assert.deepEqual(r.clipboard, ['NotAllowedError', 'Let www.example.co.uk read what you copied (the clipboard)?']);
  assert.deepEqual(r.screen, ['NotAllowedError', 'Let www.example.co.uk share your screen?']);
  assert.deepEqual(r.location, ['refused']);
  assert.deepEqual(r.frame, [['NotAllowedError', 'denied']]);
  assert.deepEqual(r.saved, {
    site: { url: 'https://www.example.co.uk/', answers: { 'https://www.example.co.uk': { notifications: true, microphone: true, clipboard: false, screen: false } } },
  });
  assert.deepEqual(r.builtIn, [['ok', 'granted']]);

  assert.deepEqual(r.outside, ['https://elsewhere.co.uk/', 'www.example.co.uk']); // "co.uk" is nobody's site
  assert.deepEqual(r.otherOrigin, ['NotAllowedError', 'Let login.example.co.uk use your microphone?']);
  assert.deepEqual(r.dialog, [
    ['login.example.co.uk', 'ask', 'block', 'ask', 'ask', 'ask'],
    ['www.example.co.uk', 'allow', 'allow', 'ask', 'block', 'block'],
  ]);
  assert.equal(r.whileHidden, 0);
  assert.deepEqual(r.whenShown, ['ok', 1]);

  assert.equal(r.refused[0], true);
  assert.match(r.refused[1], /Only websites/);
  assert.equal(r.samePlace, 2);
  assert.deepEqual(r.moved, { site: { url: 'https://other.example/', answers: {} } });
  assert.deepEqual(r.movedAsks, ['denied', 'Let other.example show notifications?']);

  assert.deepEqual(r.cards, ['custom']);
  assert.deepEqual(r.prefilled, { address: 'shop.example', name: 'shop.example', ok: true, note: 'Opens https://shop.example/' });
  assert.equal(r.credentials.ok, false);
  assert.match(r.credentials.note, /password/);
  assert.equal(r.known.ok, true);
  assert.match(r.known.note, /already has WhatsApp/);
  assert.deepEqual(r.suggested, ['whatsapp', true, 'WhatsApp']);
  assert.equal(r.count, 3);
  assert.deepEqual(r.added, { name: 'shop.example', color: '#607D8B', service: 'custom', url: 'https://shop.example:8443/chat', mutedUntil: 0 });
  assert.deepEqual(r.left, ['site']);
});

test('saved replies go in the box and are never sent', { timeout: 90000, skip: process.platform === 'darwin' && 'keys sent this way use Ctrl' }, async (t) => {
  const r = await runPart(t, 'replies');
  const TEXT = 'Hello \u{1F44B}\n\u0634\u0643\u0631\u0627\u064b \u0644\u0643\n\nBye';
  assert.deepEqual(r.order, [['Rates', 'My rate is $60.'], ['Greeting', TEXT]]);
  assert.deepEqual(r.area, { text: `A${TEXT}Z`, sent: [], focused: true });
  assert.deepEqual(r.line, { text: TEXT.replace(/\n+/g, ' '), sent: [], focused: true });
  assert.deepEqual(r.rich, { text: TEXT, sent: [], focused: true });
  assert.deepEqual(r.editor.pasted, [TEXT]); // once, whole
  assert.deepEqual(r.editor.sent, []);
  assert.equal(r.secret.text, '');
  assert.equal(r.secret.copied, TEXT);
  assert.match(r.secret.toast, /^Copied/);
  assert.equal(r.frame, TEXT);
  assert.deepEqual(r.menu, ['Greeting', 'Rates', '', 'Edit Saved Replies…']);
  assert.equal(r.fromMenu, 'My rate is $60.');
  assert.equal(r.closed, true);
  assert.deepEqual(r.elsewhere, { chat: '', site: '', copied: TEXT });
  assert.deepEqual(r.popup, { popup: 'My rate is $60.', chat: '' });
  assert.deepEqual(r.closeWindow, { popup: true, main: true });
  assert.deepEqual(r.inbox, { value: TEXT.replace(/\n+/g, ' '), draft: TEXT.replace(/\n+/g, ' '), focused: 'INPUT', reply: null });
});
