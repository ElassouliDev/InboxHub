// The AI agent in the real app: messages from before, and those that came while
// the internet was away. WhatsApp tells of neither.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('the AI agent finds unanswered and missed messages', { timeout: 150000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'agent-past-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  if (process.env.SHOT) console.log(JSON.stringify(r, null, 1));
  assert.equal(r.error, undefined);

  // Not the answered one, not the one never to answer, nor two of one name.
  assert.deepEqual(r.found, [
    ['Ann', 'Shop · Unread', 'And delivery?'],
    ['Family', 'Shop · Group · Unread', 'Dinner?'],
    ['Ben', 'Shop', 'Do you ship?'], // far down the list
  ]);
  assert.deepEqual([r.scroll, r.openedBySearch, r.writeOff], [150, 0, true]);

  assert.deepEqual(r.drafts.requests, [
    ['user: Hi', 'assistant: Hello Ann', 'user: How much is it?\nAnd delivery?'],
    ['user: Do you ship?'],
  ]);
  assert.deepEqual(r.drafts.ann.map((e) => [e.body, e.earlier, e.kind, e.state]), [['How much is it?', true, 'direct', null], ['And delivery?', true, 'direct', 'draft']]);
  assert.equal(r.drafts.ben.at(-1).text, 'Re: Do you ship?');
  assert.deepEqual(r.drafts.opened.length, 2); // only those chosen
  assert.deepEqual(r.sentByItself, []); // although the account is on Automatic
  assert.equal(r.unseen, 0);
  assert.deepEqual(r.sent, ['Ann: Re: How much is it? + And delivery?']);

  // Away for a moment: answered as chosen for the account.
  assert.deepEqual(r.short.sent, ['Done: Re: One more thing']);
  assert.deepEqual(r.short.asked, ['user: Thanks', 'assistant: Bye', 'user: One more thing']);
  assert.equal(r.short.opened.length, 1); // not the group, nor the one never to answer
  assert.equal(r.short.entry.earlier, false);

  // Away for three hours: only a draft.
  assert.deepEqual([r.long.entry.state, r.long.entry.earlier, r.long.entry.seen, r.long.sent], ['draft', true, false, 2]);

  assert.deepEqual([r.onAtFirst, r.off], [true, 0]);
  assert.deepEqual(r.logged, []);
});
