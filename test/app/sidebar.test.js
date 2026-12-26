// More accounts than fit in the sidebar: nothing is cut off, and those out of
// sight can be found. Stand-in sites, as in switcher.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder, until } = require('../helpers/electron');
const { openWindow } = require('../helpers/window');

const account = (n, more) => ({ id: `acc-${n}`, name: `Account ${n}`, color: '#2AABEE', service: 'telegram', mutedUntil: 0, sleep: true, ...more });
const MANY = Array.from({ length: 16 }, (_, i) => account(i + 1, i > 11 ? { group: 'Mail', service: 'gmail' } : {}));

const LAYOUT = `(() => {
  const bar = document.getElementById('sidebar').getBoundingClientRect();
  const list = document.getElementById('tabs');
  const box = list.getBoundingClientRect();
  const icons = [...list.querySelectorAll('.tab')].map((t) => t.getBoundingClientRect());
  const seen = (id) => { const r = list.querySelector('[data-id="' + id + '"]').getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom; };
  const arrow = (id) => { const a = document.getElementById(id); return a.hidden ? 'none' : a.classList.contains('news') ? 'news' : 'more'; };
  return {
    offCentre: Math.max(...icons.map((r) => Math.abs((r.left + r.right) / 2 - (box.left + box.right) / 2))),
    scrollbar: list.offsetWidth - list.clientWidth,
    inside: document.getElementById('settings').getBoundingClientRect().bottom <= bar.bottom,
    size: icons[0].width, compact: document.getElementById('sidebar').classList.contains('compact'),
    up: arrow('tabs-up'), down: arrow('tabs-down'), first: seen(accounts[0].id), last: seen(accounts.at(-1).id), top: list.scrollTop,
  };
})()`;

async function open(t, accounts, settings) {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(accounts));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify(settings));
  const win = await openWindow(startElectron(t, ['--remote-debugging-port=0', path.join(__dirname, 'switcher-main.js')], { dir }));
  await until('the accounts', () => win.run(`document.querySelectorAll('#tabs .tab').length === ${accounts.length}`));
  const becomes = async (what, check) => {
    let now;
    try {
      return await until(what, async () => { now = await win.run(LAYOUT); return check(now) && now; });
    } catch (err) {
      err.message += ` ${JSON.stringify(now)}`;
      throw err;
    }
  };
  return { win, becomes };
}

for (const language of ['en', 'ar']) {
  test(`many accounts (${language})`, { timeout: 60000 }, async (t) => {
    const { win, becomes } = await open(t, MANY, { language });
    const start = await becomes('the list at its start', (s) => s.first && s.down !== 'none');
    assert.deepEqual([start.offCentre < 1, start.scrollbar, start.inside, start.compact, start.up, start.down], [true, 0, true, true, 'none', 'more']);

    // Something new in an account out of sight: the arrow says so and leads there.
    await win.run(`setUnread('acc-16', 'badge', 3)`);
    await becomes('the arrow to change', (s) => s.down === 'news');
    await win.run(`document.getElementById('tabs-down').click()`);
    const end = await becomes('the unread account', (s) => s.last && s.up === 'more');
    assert.equal(end.first, false);

    // A new message elsewhere draws the list again, without moving it.
    const { top } = await becomes('the scrolling to end', () => true);
    await new Promise((r) => setTimeout(r, 500));
    const rest = await win.run(LAYOUT);
    await win.run(`setUnread('acc-2', 'badge', 1)`);
    const after = await becomes('the arrow upwards to change', (s) => s.up === 'news');
    assert.equal(after.top, rest.top);
    assert.ok(top > 0);

    // The open account is always in sight.
    await win.run(`activate('acc-1')`);
    await becomes('the first account', (s) => s.first);
    await win.run(`activate('acc-16')`);
    await becomes('the last account', (s) => s.last);
  });
}

test('a few accounts look as before', { timeout: 60000 }, async (t) => {
  const { becomes } = await open(t, MANY.slice(0, 3), { language: 'en' });
  const s = await becomes('the list', (now) => now.first && now.last);
  assert.deepEqual([s.size, s.compact, s.up, s.down, s.offCentre < 1], [48, false, 'none', 'none', true]);
});
