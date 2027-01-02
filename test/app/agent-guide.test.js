// "How to enable AI" opens by itself once after installing, and not again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('the steps to enable AI open once, and say what is done', { timeout: 60000 }, async (t) => {
  const dir = tempFolder(t);
  const start = async (...args) => {
    const electron = startElectron(t, [path.join(__dirname, 'agent-guide-main.js'), ...args], { dir, guide: true });
    await electron.exited;
    const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
    assert.ok(line, `No result. Output:\n${electron.log}`);
    return JSON.parse(line.slice('RESULT '.length));
  };
  const first = await start();
  assert.equal(first.error, undefined);
  assert.equal(first.title, 'How to enable AI');
  assert.equal(first.steps, 6);
  assert.deepEqual(first.done, []);
  assert.deepEqual(first.after, { open: false, settings: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'settings.json'), 'utf8')).agentGuideShown, true);

  const second = await start();
  assert.equal(second.title, '');
  assert.deepEqual(second.again, { title: 'How to enable AI', done: ['Describe your business'] });
  assert.match(second.arabic, /^كيف تفعّل الذكاء الاصطناعي/);
  assert.doesNotMatch(second.arabic, /Connect|Describe|Done/);
  assert.deepEqual([...first.logged, ...second.logged], []);
});
