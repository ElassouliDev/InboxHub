// Pages record the screen only with getDisplayMedia and its picker, never with
// the older getUserMedia way; microphone and camera go on working.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('screen recording behind your back', { timeout: 90000, skip: process.platform !== 'linux' && 'needs a screen it may capture' }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify([{ id: 'acc-1', name: 'Work', color: '#25D366', service: 'whatsapp', mutedUntil: 0 }]));
  const electron = startElectron(t, [path.join(__dirname, 'capture-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);
  const no = 'NotAllowedError';
  for (const place of ['page', 'frame', 'otherSite', 'popup', 'popupFrame']) {
    assert.deepEqual(r[place].old, { desktop: no, screen: no, tab: no, withSound: no, callback: no, hiddenKey: no }, place);
    assert.deepEqual(r[place].good, { display: 'video', both: 'audio+video', microphone: 'audio' }, place);
  }
  assert.deepEqual(r.evasions, {
    inEmptyFrame: no, borrowed: no, withFalseCall: no,
    beforeReal: [no, 'video'], afterReal: [no, 'video'], many: [no, no, 'audio', no, no, no, 'video'],
  });
  assert.equal(r.pageScriptInFrame, false);
  assert.equal(r.nodeInFrame, 'undefinedundefined');
  assert.equal(r.pickers, 8); // one for each getDisplayMedia, none for the rest
});
