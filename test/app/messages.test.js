// Messages between InboxHub and a chat page, in a real webview: the app's own
// get through both ways, and those of a frame or popup from another site don't.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('only InboxHub can make a chat page reply', { timeout: 90000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'messages-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  // The forged messages did arrive, so ignoring them is what stopped them.
  assert.deepEqual(r.forgeriesSeen, ['frame', 'popup']);
  assert.deepEqual(r.sentAfterForgery, []);
  assert.deepEqual(r.toldAfterForgery, ['message', 'inbox', 'notify']);

  // The same reply from InboxHub is typed, sent and reported back.
  assert.deepEqual(r.sentAfterReply, ['On my way']);
  assert.equal(r.replyResult.ok, true);
  assert.equal(r.replyResult.ref, 7);
  assert.deepEqual(r.clicked, [1]);

  // Mute reaches the page: the message only goes to the Inbox, the call still comes through.
  assert.deepEqual(r.toldWhileMuted, ['call', 'inbox']);
  assert.equal(r.mutedEntry.muted, true);
  assert.equal(r.mutedEntry.body, 'Missed voice call');

  // Two replies at once each go to their own chat.
  assert.deepEqual(r.sentTogether, ['Ann: for Ann', 'Bob: for Bob']);

  // After a reload the first notification is number 1 again, but in another
  // chat: a click or reply meant for the old one does nothing.
  assert.equal(r.oldNote.id, r.newNote.id);
  assert.notEqual(r.oldNote.load, r.newNote.load);
  assert.deepEqual(r.afterReload.clicked, []);
  assert.deepEqual(r.afterReload.sent, []);
  assert.deepEqual(r.afterReload.typed, '');
  assert.deepEqual(r.afterReload.told, [['notify-gone', ''], ['notify-reply-result', 'gone'], ['notify-reply-result', 'gone']]);

  // A notification nobody listens to can't open its chat, so nothing is typed.
  assert.deepEqual(r.deaf, { ok: false, reason: 'gone' });
  assert.deepEqual(r.sentAtEnd, []);
});
