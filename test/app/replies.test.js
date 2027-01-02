// A reply is only typed and sent in the chat it is for, and never on top of a draft.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

const TEXT = 'On my way 👍';
const EXPECTED = {
  slow: { result: 'sent', sent: [`Ann: ${TEXT}`], box: '' },
  never: { result: 'no-chat', sent: [], box: '' },
  headerOnly: { result: 'no-box', sent: [], box: '' },
  draft: { result: 'draft', sent: [], box: 'half a thought' },
  emojiDraft: { result: 'draft', sent: [], box: '' },
  arabic: { result: 'sent', sent: [`سارة: ${TEXT}`], box: '' },
  otherEmoji: { result: 'no-chat', sent: [], box: '' },
  sameName: { result: 'same-name', sent: [], box: '' },
  switchesWhileTyping: { result: 'no-chat', sent: [], box: '' }, // taken out again
  boxReplacedWhileTyping: { result: 'left-typed', sent: [], box: '' },
  lateDraft: { result: 'mixed', sent: [], box: `${TEXT} and a draft` },
  twoBoxes: { result: 'no-box', sent: [], box: '' },
  enter: { result: 'sent', sent: [`Ann: ${TEXT}`], box: '' },
  ownEditor: { result: 'sent', sent: [`Ann: ${TEXT}`], box: '' },
  ownEditorSwitches: { result: 'no-chat', sent: [], box: '' }, // taken out again
  otherLanguage: { result: 'sent', sent: [`Ann: ${TEXT}`], box: '' },
  otherWorkspace: { result: 'no-chat', sent: [], box: '' },
  workspace: { result: 'sent', sent: [`Ann: ${TEXT}`], box: '' },
  channel: { result: 'sent', sent: [`general: ${TEXT}`], box: '' },
  otherServer: { result: 'no-chat', sent: [], box: 'Message' }, // only the box's own hint
};

test('replies only go to the chat they are for', { timeout: 90000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'replies-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);
  for (const [name, expected] of Object.entries(EXPECTED)) assert.deepEqual(r[name], expected, name);
});
