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
  assert.deepEqual(r.toldAfterForgery, ['message', 'notify']);

  // The same reply from InboxHub is typed, sent and reported back.
  assert.deepEqual(r.sentAfterReply, ['On my way']);
  assert.deepEqual(r.replyResult, { id: 1, ok: true, reason: '' });
  assert.deepEqual(r.clicked, [1]);

  // Mute reaches the page: the message is dropped, the call still comes through.
  assert.deepEqual(r.toldWhileMuted, ['call']);
});
