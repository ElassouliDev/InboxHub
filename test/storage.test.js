// Accounts and settings survive damaged files (storage.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore, isAccountList, isObject, rebuildAccounts } = require('../src/storage');

const ANN = { id: 'acc-1', name: 'Ann', service: 'telegram' };
const BOB = { id: 'acc-2', name: 'Bob', service: 'slack' };
const fresh = () => [{ id: 'acc-new' }];

function setUp(t) {
  t.mock.method(console, 'error', () => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inboxhub-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'accounts.json');
  return {
    dir,
    file,
    backup: `${file}.bak`,
    store: createStore(file, isAccountList),
    read: (f) => JSON.parse(fs.readFileSync(f, 'utf8')),
    damaged: () => fs.readdirSync(dir).filter((n) => n.startsWith('accounts.json.damaged-')),
  };
}

test('nothing stored yet is a first run', (t) => {
  const { store, dir } = setUp(t);
  assert.deepEqual(store.load(fresh, () => assert.fail('not damaged')), fresh());
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('saves, loads and keeps a backup', (t) => {
  const { store, dir, backup, read } = setUp(t);
  store.save([ANN]);
  store.save([ANN, BOB]);
  assert.deepEqual(store.load(fresh), [ANN, BOB]);
  assert.deepEqual(read(backup), [ANN, BOB]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['accounts.json', 'accounts.json.bak']);
});

test('no accounts is a valid list', (t) => {
  const { store, damaged } = setUp(t);
  store.save([]);
  assert.deepEqual(store.load(fresh), []);
  assert.deepEqual(damaged(), []);
});

test('accounts from before backups get one on the first load', (t) => {
  const { store, file, backup, read } = setUp(t);
  fs.writeFileSync(file, JSON.stringify([ANN]));
  assert.deepEqual(store.load(fresh), [ANN]);
  assert.deepEqual(read(backup), [ANN]);
});

for (const [what, content] of [
  ['cut off', '[{"id":"acc-1","na'],
  ['empty', ''],
  ['zero-filled', '\0'.repeat(64)],
  ['null', 'null'],
  ['not a list', '{"id":"acc-1"}'],
  ['a list with something else in it', '[{"id":"acc-1"},null]'],
  ['a list with a missing id', '[{"name":"Ann"}]'],
]) {
  test(`a file that is ${what} comes back from the backup and is kept aside`, (t) => {
    const { store, dir, file, backup, read, damaged } = setUp(t);
    store.save([ANN, BOB]);
    fs.writeFileSync(file, content);
    assert.deepEqual(store.load(fresh), [ANN, BOB]);
    assert.deepEqual(read(file), [ANN, BOB]);
    assert.deepEqual(read(backup), [ANN, BOB]);
    assert.equal(damaged().length, 1);
    assert.equal(fs.readFileSync(path.join(dir, damaged()[0]), 'utf8'), content);
  });
}

test('a missing file comes back from the backup', (t) => {
  const { store, file, read } = setUp(t);
  store.save([ANN]);
  fs.rmSync(file);
  assert.deepEqual(store.load(fresh), [ANN]);
  assert.deepEqual(read(file), [ANN]);
});

test('damaged without a backup: starts over, with the damaged file kept', (t) => {
  const { store, dir, file, damaged } = setUp(t);
  fs.writeFileSync(file, '[{"id":');
  assert.deepEqual(store.load(() => assert.fail('not a first run'), fresh), fresh());
  store.save(fresh()); // what the window does right after
  assert.equal(damaged().length, 1);
  assert.equal(fs.readFileSync(path.join(dir, damaged()[0]), 'utf8'), '[{"id":');
});

test('a damaged backup is replaced once the file is good, and kept aside', (t) => {
  const { store, dir, backup, read } = setUp(t);
  store.save([ANN]);
  fs.writeFileSync(backup, 'oops');
  assert.deepEqual(store.load(fresh), [ANN]);
  assert.deepEqual(read(backup), [ANN]);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('accounts.json.bak.damaged-')));
});

test('refuses to save something it could not load again', (t) => {
  const { store } = setUp(t);
  store.save([ANN]);
  for (const bad of [undefined, null, {}, [{}], [{ id: 5 }], [{ id: '' }]]) assert.throws(() => store.save(bad));
  assert.deepEqual(store.load(fresh), [ANN]);
});

test('a save that fails half-way leaves the old file and backup', (t) => {
  const { store, file, backup, read } = setUp(t);
  store.save([ANN]);
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
  assert.throws(() => store.save([BOB]), /disk full/);
  assert.deepEqual(read(file), [ANN]);
  assert.deepEqual(read(backup), [ANN]);
});

test('never overwrites a damaged file it could not keep', (t) => {
  const { store, file } = setUp(t);
  fs.writeFileSync(file, 'half a fi');
  const full = () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
  t.mock.method(fs, 'copyFileSync', full);
  t.mock.method(fs, 'renameSync', full);
  assert.deepEqual(store.load(fresh), fresh());
  assert.throws(() => store.save(fresh()));
  assert.equal(fs.readFileSync(file, 'utf8'), 'half a fi');
});

test('waits for a file another program is holding', (t) => {
  const { store } = setUp(t);
  const rename = fs.renameSync;
  let busy = 2;
  t.mock.method(fs, 'renameSync', (...args) => {
    if (busy-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    return rename(...args);
  });
  store.save([ANN]);
  assert.deepEqual(store.load(fresh), [ANN]);
});

test('settings are kept the same way', (t) => {
  const { dir } = setUp(t);
  const file = path.join(dir, 'settings.json');
  const store = createStore(file, isObject);
  assert.deepEqual(store.load(() => ({})), {});
  store.save({ theme: 'dark' });
  fs.writeFileSync(file, '[]');
  assert.deepEqual(store.load(() => ({})), { theme: 'dark' });
});

test('rebuilds accounts from their session folders', (t) => {
  const { dir } = setUp(t);
  const parts = path.join(dir, 'Partitions');
  const folder = (name, { sites = [], cookies = '' }) => {
    fs.mkdirSync(path.join(parts, name), { recursive: true });
    for (const s of sites) fs.mkdirSync(path.join(parts, name, 'IndexedDB', `https_${s}_0.indexeddb.leveldb`), { recursive: true });
    if (cookies) fs.writeFileSync(path.join(parts, name, 'Cookies'), `SQLite format 3\0${cookies}`);
  };
  folder('acc-1', { sites: ['web.whatsapp.com'] });
  folder('acc-2', { sites: ['web.telegram.org'] });
  folder('acc-3', { sites: ['web.telegram.org'], cookies: '\x01.linkedin.comli\x01.linkedin.combc' });
  folder('acc-4', { sites: ['www.facebook.com', 'www.messenger.com'] });
  folder('acc-5', { cookies: '\x01.netflix.comid\x01.slack.comd' });
  folder('acc-6', { cookies: '\x01no sites' }); // a removed account
  folder('my%20acc', { sites: ['github.com'] });
  const accounts = rebuildAccounts(parts);
  assert.ok(isAccountList(accounts));
  assert.deepEqual(accounts.map((a) => [a.id, a.service, a.name]), [
    ['acc-1', 'whatsapp', 'WhatsApp'],
    ['acc-2', 'telegram', 'Telegram'],
    ['acc-3', 'telegram', 'Telegram 2'],
    ['acc-4', 'messenger', 'Messenger'],
    ['acc-5', 'slack', 'Slack'],
    ['my acc', 'github', 'GitHub'],
  ]);
  assert.deepEqual(rebuildAccounts(path.join(dir, 'nowhere')), []);
});
