// The AI agent in the real app, from setting it up to the answers and the report.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('the AI agent drafts, sends and reports as it was told to', { timeout: 120000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'agent-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  assert.equal(r.accountsListed, 2); // not the mail
  assert.equal(r.connected, 'test-model');
  assert.equal(r.tried, 'Re: How much?');
  assert.equal(r.askedFirst, 'offtrue'); // automatic only after a yes
  assert.equal(r.lessonsSent, true);

  assert.match(r.draft, /Suggested by the AI agent\s+Re: Hello \+ Price\?/);
  assert.equal(r.group, ''); // groups weren't chosen
  assert.match(r.unknown, /can’t tell whether this is a group/);
  assert.deepEqual(r.sentBefore, []);
  assert.deepEqual(r.sentAfter, ['Ann: Re: Hello + Price?']);
  assert.deepEqual(r.turns, ['user: Hello\nPrice?', 'assistant: Re: Hello + Price?', 'user: Thanks']);
  assert.deepEqual(r.always, ['Who']);

  assert.deepEqual(r.auto, ['Cat: Re: Open?']);
  assert.equal(r.leftToMe, 1); // seen meanwhile: it stays a draft

  assert.match(r.report, /Ann\s+Shop\s+About Ann\s+Send <b>Ann<\/b> the offer/);
  assert.equal(r.reportMarkup, 0);
  assert.deepEqual(r.reportReads, { ann: true, group: false });
  assert.deepEqual(r.ask, ['Who waits?', 'Ann waits.\nBob too.']);
  assert.deepEqual(r.askReads, { ann: true, group: false });
  assert.equal(r.sentByAsking, r.sentBeforeAsking); // it only answers the owner
  assert.deepEqual(r.logged, []);
  assert.deepEqual(r.saved, []);
});
