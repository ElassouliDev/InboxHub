// The Inbox in the real app, from a page's notification to the reply it gets.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('the Inbox lists, opens and answers messages of every account', { timeout: 90000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'inbox-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  // Everything is listed; the muted account's message is not counted.
  assert.deepEqual(r.listed, ['<img src=x onerror=alert(1)>', 'first', 'from the bank', 'quiet one', 'second']);
  assert.equal(r.badge, '4');
  assert.equal(r.mutedShook, false);
  assert.equal(r.markup, 0);
  assert.equal(r.coversViews, 0);
  assert.deepEqual(r.replyButtons, ['<img src=x onerror=alert(1)>', 'first', 'quiet one', 'second']); // not the mail
  assert.deepEqual(r.searched, ['from the bank']);
  assert.equal(r.byService, 3);

  assert.equal(r.replyFocused, true);
  assert.deepEqual(r.whileSending, ['Sending…']);
  assert.deepEqual(r.afterSending, ['Sent']);
  assert.equal(r.focusStays, true); // typing in the chat doesn't take the keyboard away
  assert.deepEqual(r.sent, ['Ann: On my way']);
  assert.equal(r.badgeAfterReply, '2');
  assert.match(r.stuck, /^Not sent yet/);
  assert.equal(r.sentWhileStuck, 1);
  assert.match(r.draft, /^Not sent\. There’s already a draft/);
  assert.equal(r.draftKept, 'see you');
  assert.equal(r.draftBox, 'are you there');
  assert.match(r.desktopToast, /wasn’t sent: there’s already a draft.*Your reply is copied/);
  assert.equal(r.copied, 'from the desktop');
  assert.equal(r.draftBoxAfter, 'are you there');

  assert.equal(r.openedMail, 'Invoice');
  assert.equal(r.activeAccount, 'gm');
  assert.equal(r.inboxClosed, true);

  // Not at once: some sites blink the count in their title.
  assert.equal(r.seenAtOnce, false);
  assert.equal(r.seenLater, true);

  // After a reload nothing meant for the old chat reaches the new page.
  assert.match(r.afterReload, /^Not sent\. The account/);
  assert.equal(r.canStillReply, false);
  assert.equal(r.forced, 'gone');
  assert.equal(r.openedAfterReload, '');
  assert.deepEqual(r.sentAfterReload, []);
  assert.match(r.toast, /can’t jump straight to “Dan”/);

  assert.equal(r.leftOfRemoved, 0);
  assert.equal(r.empty, 'No messages yet');
  assert.equal(r.badgeAtEnd, '');
  assert.deepEqual(r.logged, []);
  assert.deepEqual(r.saved, []);
});
