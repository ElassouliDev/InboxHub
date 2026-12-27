// Backup files: what goes in, and what is let back out (backup.js).
const test = require('node:test');
const assert = require('node:assert');
const { makeBackup, readBackup, planRestore, withNewIds, mergeWorkHours, MAX_BYTES } = require('../src/backup');
const { cleanSetting, BACKUP_SETTINGS } = require('../src/app-settings');

const NOW = Date.UTC(2026, 0, 5, 12);
const OFFICE = { on: true, days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' };
const ACCOUNTS = [
  { id: 'acc-secret-1', name: 'Work', service: 'slack', color: '#5B5FC7', group: 'Job', mutedUntil: NOW + 1000, hoursOnSince: 5, token: 'secret' },
  { id: 'acc-secret-2', name: 'Family', service: 'telegram', color: '#2AABEE', mutedUntil: -1 },
  { id: 'acc-secret-3', name: 'Old', service: 'whatsapp', color: 'red', mutedUntil: 5 },
];
const SETTINGS = {
  theme: 'dark', muteAll: true, shakeOnMessage: false, pauseVideos: false, autoUpdateCheck: true, autoInstallUpdates: false,
  workHours: { all: OFFICE, groups: [{ group: 'Job', ...OFFICE }], onSince: 99 },
  language: 'ar',
  savedReplies: [{ title: 'Hi', text: 'Hello,\nthanks for writing.' }],
  openAtLogin: true, skippedVersion: '9.9.9', trayHintShown: true, micCheckedOnce: true, browserSignInNoAsk: true,
};
const make = () => makeBackup({ accounts: ACCOUNTS, settings: SETTINGS, version: '1.2.3', now: NOW });
const file = (patch = {}) => JSON.stringify({ ...make(), ...patch });
const read = (text) => readBackup(text, NOW);

test('a backup has the accounts and settings, and nothing that identifies a sign-in', () => {
  const backup = make();
  assert.deepEqual(backup.accounts, [
    { name: 'Work', service: 'slack', color: '#5B5FC7', group: 'Job', mutedUntil: NOW + 1000 },
    { name: 'Family', service: 'telegram', color: '#2AABEE', mutedUntil: -1 },
    { name: 'Old', service: 'whatsapp', color: '#25D366', mutedUntil: 0 },
  ]);
  assert.deepEqual(Object.keys(backup.settings).sort(), [...BACKUP_SETTINGS].sort());
  assert.equal('onSince' in backup.settings.workHours, false);
  assert.doesNotMatch(JSON.stringify(backup), /secret|skippedVersion|trayHintShown|micCheckedOnce|openAtLogin|browserSignInNoAsk/);
});

test('what was saved comes back', () => {
  const backup = read(file());
  assert.deepEqual(backup.accounts, make().accounts);
  assert.deepEqual(backup.unknown, []);
  assert.equal(backup.settings.theme, 'dark');
  assert.deepEqual(backup.settings.workHours, { all: OFFICE, groups: [{ group: 'Job', ...OFFICE }] });
  assert.equal(read('\ufeff' + file()).accounts.length, 3);
});

test('files that aren\u2019t a usable backup are refused whole', () => {
  const good = make().accounts[0];
  const refused = [
    ['', /isn\u2019t an InboxHub backup/], ['{"app":"Inb', /damaged/], ['[]', /isn\u2019t/], ['null', /isn\u2019t/], ['{"accounts":[]}', /isn\u2019t/],
    [file({ app: 'Other' }), /isn\u2019t/], [file({ format: '1' }), /isn\u2019t/], [file({ format: 0 }), /isn\u2019t/], [file({ format: 2 }), /newer version/],
    [file({ accounts: {} }), /damaged/], [file({ settings: [] }), /damaged/], [file({ accounts: [good, null] }), /damaged/],
    [file({ accounts: [good, { ...good, name: 5 }] }), /damaged/], [file({ accounts: [{ name: 'x' }] }), /damaged/],
    [file({ accounts: Array(201).fill(good) }), /more than 200/], [' '.repeat(MAX_BYTES + 1), /too big/],
  ];
  for (const [text, message] of refused) assert.throws(() => read(text), { message }, text.slice(0, 80));
});

test('services this version doesn\u2019t know are skipped and named', () => {
  const accounts = [{ name: 'New', service: 'futurechat' }, { name: 'Trick', service: '__proto__' }, { name: 'Trick', service: 'constructor' }, { name: 'Ann', service: 'slack' }];
  const backup = read(file({ accounts }));
  assert.deepEqual(backup.accounts.map((a) => a.name), ['Ann']);
  assert.deepEqual(backup.unknown.map((a) => a.service), ['futurechat', '__proto__', 'constructor']);
});

test('only known fields and settings get in, with sane values', () => {
  const backup = read(`{"app":"InboxHub","format":1,
    "accounts":[{"id":"acc-1","name":"  A\\n\\u0000B  ","service":"slack","color":"url(x)","group":7,"mutedUntil":"x","__proto__":{"bad":1},"partition":"p"},
      {"name":" ","service":"gmail","group":"${'g'.repeat(500)}"}],
    "settings":{"theme":"pink","muteAll":"yes","shakeOnMessage":false,"workHours":{"all":5},"skippedVersion":"1.0.0","openAtLogin":true,"__proto__":{"muteAll":true}}}`);
  assert.deepEqual(backup.accounts[0], { name: 'A B', service: 'slack', color: require('../src/services').SERVICES.slack.color, mutedUntil: 0 });
  assert.equal(backup.accounts[1].name, 'Gmail');
  assert.equal(backup.accounts[1].group.length, 200);
  assert.deepEqual(backup.settings, { shakeOnMessage: false });
  assert.equal({}.bad, undefined);
});

test('accounts already there are skipped, as many as there are', () => {
  const two = [{ name: 'WhatsApp', service: 'whatsapp' }, { name: 'WhatsApp', service: 'whatsapp' }, { name: 'WhatsApp', service: 'telegram' }];
  const added = (current) => planRestore({ accounts: two, unknown: [], settings: {} }, current).add.length;
  assert.equal(added([]), 3);
  assert.equal(added([{ id: '1', name: 'WhatsApp', service: 'whatsapp' }]), 2);
  assert.equal(added([{ id: '1', name: 'whatsapp', service: 'whatsapp' }]), 3); // another name
  assert.equal(added(two), 0);
});

test('a website\u2019s address goes in without its personal part', () => {
  const site = { id: '1', name: 'Desk', service: 'custom', url: 'https://desk.example/inbox?token=SECRET#me', color: '#607D8B' };
  const text = JSON.stringify(makeBackup({ accounts: [site], settings: SETTINGS, version: '1', now: NOW }));
  assert.doesNotMatch(text, /SECRET|#me/);
  const backup = read(text);
  assert.equal(backup.accounts[0].url, 'https://desk.example/inbox');
  assert.equal(planRestore(backup, [site]).add.length, 0); // still the same account
  assert.equal(planRestore(backup, [{ ...site, url: 'https://desk.example/other' }]).add.length, 1);
});

test('restored accounts get ids of their own', () => {
  const many = withNewIds(Array.from({ length: 200 }, () => ({ id: 'acc-1', name: 'x', service: 'slack' })).map(({ id, ...a }) => a), [{ id: 'acc-1' }]);
  assert.equal(new Set(many.map((a) => a.id)).size, 200);
  many.forEach((a) => assert.match(a.id, /^acc-[0-9a-f-]{36}$/));
});

test('restored work hours keep those of other groups', () => {
  const mine = { all: { ...OFFICE, on: false }, groups: [{ group: 'Job', ...OFFICE, on: false }, { group: 'Home', ...OFFICE }], onSince: 5 };
  const merged = mergeWorkHours(mine, { all: OFFICE, groups: [{ group: 'Job', ...OFFICE }] });
  assert.deepEqual(merged, { all: OFFICE, groups: [{ group: 'Job', ...OFFICE }, { group: 'Home', ...OFFICE }], onSince: 0 });
});

test('unknown settings and wrong values are turned down', () => {
  assert.equal(cleanSetting('theme', 'dark'), 'dark');
  assert.equal(cleanSetting('muteAll', false), false);
  for (const [key, value] of [['theme', 'x'], ['muteAll', 1], ['skippedVersion', '1'], ['toString', 'x'], ['__proto__', {}], [null, 1], ['workHours', null]]) {
    assert.equal(cleanSetting(key, value), undefined, String(key));
  }
});
