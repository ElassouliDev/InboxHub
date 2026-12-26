// The right-click menu, find in page and the screen-share picker, in the real
// app with stand-in chat pages.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('right-click menu, find in page and screen sharing', { timeout: 90000, skip: process.platform !== 'linux' && 'needs a screen it may capture' }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify([
    { id: 'acc-1', name: 'Work', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
    { id: 'acc-2', name: 'Family', color: '#2AABEE', service: 'telegram', mutedUntil: 0 },
  ]));
  const electron = startElectron(t, [path.join(__dirname, 'chat-tools-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  assert.deepEqual(r.menuText, []);
  assert.deepEqual(r.menuOwn, []); // the page has its own menu there
  assert.deepEqual(r.menuLink.slice(0, 2), ['Open Link in Browser', 'Copy Link Address']);
  assert.deepEqual(r.opened, ['https://elsewhere.example/page']);
  assert.equal(r.copiedLink, 'https://elsewhere.example/page');
  assert.deepEqual(r.menuBox, ['Cut', 'Copy', 'Paste', 'Paste as Plain Text', '-', 'Select All']);
  assert.equal(r.pasted, 'https://elsewhere.example/page');
  assert.deepEqual(r.menuPhoto, ['Copy Image', 'Save Image As…']);
  assert.equal(r.copiedImage, true);
  assert.equal(r.saveName, 'image.png');
  assert.equal(r.saved, true);

  assert.deepEqual(r.findOpen, { shown: true, text: '', count: '', typing: true });
  assert.equal(r.siteFind, 0); // the site's own Ctrl+F stays out of it
  assert.equal(r.findFirst.count, '1 of 3');
  assert.equal(r.findSecond.count, '2 of 3');
  assert.equal(r.findLast.count, '3 of 3');
  assert.equal(r.findNone.count, 'No results');
  assert.equal(r.findClosed.shown, false);
  assert.equal(r.focusBack, true);
  assert.equal(r.caretKept, 'abxcd');
  assert.deepEqual([r.findSwitched.shown, r.findSwitched.text], [false, '']);

  assert.deepEqual(r.picker, { who: 'Work · WhatsApp', site: true, share: true, sources: ['Entire screen'], sound: false });
  assert.equal(r.pickerParent, true);
  assert.equal(r.cancelled, 'NotAllowedError');
  assert.equal(r.shared, 'video');
  assert.deepEqual(r.callParent, [true]); // one picker, on the call's window
  assert.equal(r.otherParent, true);
  assert.equal(r.otherWho, 'Family · Telegram');
  assert.equal(r.other, 'NotAllowedError');
  assert.deepEqual(r.errors, []);
});
