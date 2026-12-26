// The real app in Arabic: nothing is left in English, and the language changes
// while the accounts stay as they are.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

const ACCOUNTS = [
  { id: 'acc-1', name: '\u0627\u0644\u0639\u0645\u0644', color: '#611F69', service: 'slack', mutedUntil: 0, group: '\u0645\u0643\u062a\u0628' },
  { id: 'acc-2', name: '\u0627\u0644\u0639\u0627\u0626\u0644\u0629', color: '#2AABEE', service: 'telegram', mutedUntil: 0 },
  { id: 'acc-3', name: '\u0647\u0627\u062a\u0641', color: '#25D366', service: 'whatsapp', mutedUntil: -1 },
];

test('Arabic', { timeout: 90000 }, async (t) => {
  const dir = tempFolder(t);
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify(ACCOUNTS));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'ar' }));
  process.env.LANGUAGE = 'ar'; // the computer's language, on Linux
  const electron = startElectron(t, [path.join(__dirname, 'arabic-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);
  const inArabic = Object.keys(r.counts).filter((name) => !name.startsWith('english'));

  await t.test('it starts in Arabic, right to left', () => {
    assert.deepEqual(r.start, { lang: 'ar', dir: 'rtl', sidebar: true });
    assert.deepEqual(r.submenu, { open: 2, left: true });
    assert.equal(r.submenuClosed, true);
  });

  await t.test('no page, menu or window has a text left in English', () => {
    for (const name of inArabic) {
      assert.ok(r.arabic[name].length > 1, `${name} did not open`);
      assert.deepEqual(r.latin[name], [], name);
    }
    assert.ok(r.menuCount > 40);
    assert.deepEqual(r.menus, []);
    assert.deepEqual(r.tray, []);
    assert.ok(r.boxes > 0);
    assert.deepEqual(r.box, []);
    assert.deepEqual(r.missing, []);
  });

  await t.test('all accounts can be removed with the Arabic word or the English one', () => {
    assert.deepEqual(r.resetWord, [false, true, true, false]);
  });

  await t.test('the language changes at once, and the accounts stay as they are', () => {
    assert.deepEqual(r.english, { lang: 'en', dir: 'ltr', focus: 'set-language-en', draft: 'draft', checked: 'en' });
    const names = new Set(ACCOUNTS.flatMap((a) => [a.name, a.group]).filter(Boolean));
    for (const name of Object.keys(r.counts).filter((n) => n.startsWith('english'))) {
      assert.ok(r.counts[name] > 20, name);
      // Names people chose, and the language's own name.
      const left = r.arabic[name].filter((text) => text.length > 2 && !/^\u0627\u0644\u0639\u0631\u0628\u064a\u0629$|\u0633\u0627\u0631\u0629|\u0645\u0631\u062d\u0628\u0627|\u0645\u0633\u062a\u0642\u0644/.test(text) && ![...names].some((n) => text.includes(n)));
      assert.deepEqual(left, [], name);
    }
    assert.ok(r.englishMenus.includes('Add Account'));
    if (process.platform === 'linux') assert.equal(r.system.lang, 'ar', JSON.stringify(r.preferred));
    assert.equal(r.again, 'rtl');
    const same = ACCOUNTS.map(() => 'here:half a message').join();
    assert.equal(r.keptInEnglish, same);
    assert.equal(r.keptAtTheEnd, same);
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).language, 'ar');
  });
});
