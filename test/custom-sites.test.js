// Accounts on other websites: their addresses, what they may use, and what
// backups and a rebuilt list do with them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readAddress, builtInFor, serviceFor } = require('../src/custom-sites');
const { SERVICES } = require('../src/services');
const { kindsOf, askingOrigin, cleanSites, sitesOfAccounts, createSitePermissions } = require('../src/site-permissions');
const { makeBackup, readBackup, planRestore } = require('../src/backup');
const { rebuildAccounts } = require('../src/storage');

test('what people type becomes an https address', () => {
  for (const [typed, url] of [
    ['example.com', 'https://example.com/'], ['  Example.COM/Inbox?a=1#x ', 'https://example.com/Inbox?a=1#x'],
    ['http://example.com', 'https://example.com/'], ['https://chat.example.com/', 'https://chat.example.com/'],
    ['example.com:8443/x', 'https://example.com:8443/x'], ['//example.com', 'https://example.com/'], ['example.com.', 'https://example.com/'],
    ['https://192.168.1.5/chat', 'https://192.168.1.5/chat'], ['\u200fexample.com', 'https://example.com/'],
    ['\u0645\u062b\u0627\u0644.\u0625\u062e\u062a\u0628\u0627\u0631', 'https://xn--mgbh0fb.xn--kgbechtv/'],
  ]) assert.equal(readAddress(typed).url, url, typed);
});

test('addresses that can\u2019t be used are refused with a reason', () => {
  assert.deepEqual(readAddress(' '), { error: '' });
  for (const typed of [
    'wiki', 'localhost', 'localhost:3000', 'https://localhost/', 'http://example.com:8080', 'a..b', 'my site.com', 'https://', 'https://exa mple.com',
    'user:pass@example.com', 'https://user@example.com', 'me@example.com', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd',
    'ftp://example.com', 'about:blank', 'mailto:a@b.co', 'chrome://gpu', 'blob:https://example.com/1', `example.com/${'x'.repeat(3000)}`,
  ]) {
    const { url, error } = readAddress(typed);
    assert.equal(url, undefined, typed);
    assert.ok(error, typed);
  }
  for (const notText of [undefined, null, 5, {}, ['example.com']]) assert.equal(readAddress(notText).url, undefined);
});

test('an address of a built-in service is recognised', () => {
  for (const [host, key] of [
    ['web.whatsapp.com', 'whatsapp'], ['www.whatsapp.com', 'whatsapp'], ['www.facebook.com', 'facebook'], ['twitter.com', 'x'], ['team.slack.com', 'slack'],
    ['github.com', 'github'], ['outlook.live.com', 'outlook'], ['mostaql.com', 'mostaql'], ['example.com', ''], ['adobe.com', ''], ['netflix.com', ''], ['', ''],
  ]) assert.equal(builtInFor(host), key, host);
});

test('an account gives its service: built in, a website, or WhatsApp when unknown', () => {
  assert.equal(serviceFor({ service: 'slack', url: 'https://example.com/' }), SERVICES.slack);
  for (const service of ['futurechat', '__proto__', undefined]) assert.equal(serviceFor({ service }), SERVICES.whatsapp);
  const site = serviceFor({ service: 'custom', url: 'https://www.example.com:8443/a' });
  assert.deepEqual([site.custom, site.label, site.url, site.hosts], [true, 'example.com', 'https://www.example.com:8443/a', ['example.com', 'example.com:8443']]);
  for (const url of [undefined, 'javascript:alert(1)', 'http://localhost']) {
    const broken = serviceFor({ service: 'custom', url });
    assert.deepEqual([broken.url, broken.hosts], ['about:blank', []]);
  }
});

test('only the page itself, on the site, can ask', () => {
  const ask = (requesting, page, embedding) => askingOrigin({ requesting, page, embedding }, ['example.com']);
  assert.equal(ask('https://example.com/a', 'https://example.com/b'), 'https://example.com');
  assert.equal(ask('https://chat.example.com/', 'https://chat.example.com/'), 'https://chat.example.com');
  assert.equal(ask('https://example.com/', '', 'https://example.com/'), 'https://example.com'); // its service worker
  assert.equal(ask('https://ads.example/', 'https://example.com/'), ''); // a frame from elsewhere
  assert.equal(ask('https://other.example.com/', 'https://example.com/'), ''); // another origin of the site in a frame
  assert.equal(ask('https://example.com/', 'https://evil.example/'), ''); // the site in somebody else's page
  assert.equal(ask('https://example.com/', '', 'https://evil.example/'), '');
  assert.equal(ask('https://accounts.google.com/', 'https://accounts.google.com/'), '');
  assert.equal(ask('https://notexample.com/', 'https://notexample.com/'), '');
  assert.equal(ask('http://example.com/', 'http://example.com/'), '');
  assert.equal(ask('https://example.com/', ''), '');
  assert.deepEqual(kindsOf('media', { mediaTypes: ['video'] }), ['camera']);
  assert.deepEqual(kindsOf('media'), ['microphone', 'camera']);
  assert.deepEqual(kindsOf('fullscreen'), []);
  assert.equal(kindsOf('geolocation'), null);
});

const ORIGIN = 'https://example.com';
function setUp(answers = {}) {
  let sites = { a: { url: `${ORIGIN}/`, answers } };
  const asked = [];
  const state = { reply: 'allow', shown: true, sites: () => sites, set: (next) => { sites = next; } };
  const contents = { gone: false, isDestroyed: () => contents.gone, getURL: () => `${ORIGIN}/page` };
  const perms = createSitePermissions({
    read: () => sites,
    write: (next) => { sites = next; },
    ask: async ({ kinds }) => { asked.push(kinds.join()); return typeof state.reply === 'function' ? state.reply() : state.reply; },
    canAsk: () => state.shown,
  });
  const request = (...kinds) => perms.request({ id: 'a', origin: ORIGIN, kinds, contents });
  const check = (permission, mediaType) => perms.check({ id: 'a', origin: ORIGIN, permission, mediaType });
  return { perms, state, asked, contents, request, check };
}

test('an answer is asked once, remembered, and both handlers agree', async () => {
  const { perms, state, asked, request, check } = setUp();
  assert.equal(check('media', 'audio'), false);
  assert.equal(await request('microphone'), true);
  assert.equal(check('media', 'audio'), true);
  assert.equal(check('media', 'video'), false);
  assert.equal(await request('microphone'), true);
  state.reply = 'block';
  assert.equal(await request('microphone', 'camera'), false); // only the camera is still open
  assert.equal(await request('camera'), false);
  assert.equal(check('media', 'video'), false);
  assert.deepEqual(asked, ['microphone', 'camera']);
  assert.deepEqual(state.sites().a.answers, { [ORIGIN]: { microphone: true, camera: false } });
  perms.set('a', ORIGIN, 'camera', undefined);
  state.reply = 'allow';
  assert.equal(await request('camera'), true);
  assert.equal(await perms.request({ id: 'a', origin: 'https://sub.example.com', kinds: ['camera'], contents: { isDestroyed: () => false, getURL: () => 'https://sub.example.com/' } }), true);
  assert.equal(asked.length, 4); // another origin is asked for by itself
  assert.equal(perms.check({ id: 'gone', origin: ORIGIN, permission: 'fullscreen' }), false);
  assert.equal(check('geolocation'), false);
});

test('a question the app lock closed is asked again', async () => {
  const { state, asked, request } = setUp();
  state.reply = null;
  assert.equal(await request('microphone'), false);
  state.reply = 'allow';
  assert.equal(await request('microphone'), true);
  assert.equal(asked.length, 2);
});

test('"Not now" isn\u2019t remembered, but doesn\u2019t come back at once either', async () => {
  const { perms, state, asked, request } = setUp();
  state.reply = 'later';
  assert.deepEqual([await request('notifications'), await request('notifications')], [false, false]);
  assert.deepEqual([asked.length, state.sites().a.answers], [1, {}]);
  perms.set('a', ORIGIN, 'notifications', undefined); // "Ask", chosen in the menu
  state.reply = 'allow';
  assert.equal(await request('notifications'), true);
  assert.equal(perms.mayNotify('a'), true);
});

test('a page in the background waits; two questions never overlap', async () => {
  const { perms, state, asked, contents, request } = setUp();
  state.shown = false;
  const first = request('notifications');
  const again = request('notifications'); // the page loaded anew
  const mic = request('microphone');
  assert.equal(await first, false);
  assert.deepEqual(asked, []);
  let open = 0;
  state.reply = async () => {
    assert.equal(++open, 1);
    await new Promise((r) => setTimeout(r, 5));
    open--;
    return 'allow';
  };
  state.shown = true;
  perms.recheck();
  assert.deepEqual(await Promise.all([again, mic]), [true, true]);
  state.shown = false;
  const lost = request('camera');
  contents.gone = true;
  perms.recheck();
  assert.equal(await lost, false);
});

test('an answer given after the account moved to another site doesn\u2019t count', async () => {
  const { state, request } = setUp();
  state.reply = () => { state.set({ a: { url: 'https://other.example/', answers: {} } }); return 'allow'; };
  assert.equal(await request('camera'), false);
  assert.deepEqual(state.sites().a.answers, {});
});

test('answers follow the accounts and start over on another origin', () => {
  const answers = { [ORIGIN]: { camera: true } };
  const before = { a: { url: `${ORIGIN}/`, answers }, b: { url: 'https://b.example/', answers: {} } };
  const acc = (id, url) => ({ id, service: 'custom', url });
  assert.deepEqual(sitesOfAccounts(before, [acc('a', `${ORIGIN}/inbox`), { id: 'w', service: 'whatsapp' }]), { a: { url: `${ORIGIN}/inbox`, answers } });
  assert.deepEqual(sitesOfAccounts(before, [acc('a', 'https://www.example.com/')]).a.answers, {});
  assert.deepEqual(sitesOfAccounts(before, [acc('a', 'nonsense')]), {});
  assert.deepEqual(cleanSites({
    a: { url: ORIGIN, answers: { [ORIGIN]: { camera: true, geolocation: true, microphone: 'yes' }, 'http://example.com': { camera: true }, x: 1 } },
    b: { url: 'file:///x' }, c: 5,
  }), { a: { url: `${ORIGIN}/`, answers } });
  assert.deepEqual(cleanSites('x'), {});
});

test('a backup keeps the address, never the answers', () => {
  const accounts = [
    { id: 'x', name: 'Shop', service: 'custom', url: 'https://shop.example/', color: '#123456', mutedUntil: 0, answers: { [ORIGIN]: { camera: true } } },
    { id: 'y', name: 'Shop', service: 'custom', url: 'https://other.example/', color: '#123456', mutedUntil: 0 },
  ];
  const backup = makeBackup({ accounts, settings: { customSites: { x: { answers: 1 } } }, version: '1', now: 0 });
  assert.deepEqual(backup.accounts[0], { name: 'Shop', service: 'custom', url: 'https://shop.example/', color: '#123456', mutedUntil: 0 });
  assert.deepEqual(backup.settings, {});
  backup.accounts.push(
    { name: 'Typed', service: 'custom', url: 'example.com', permissions: { camera: true } }, { name: 'Bad', service: 'custom', url: 'javascript:alert(1)' },
    { name: 'None', service: 'custom' }, { name: 'Chat', service: 'slack', url: 'https://evil.example/' },
  );
  const read = readBackup(JSON.stringify(backup), 0);
  assert.deepEqual(read.accounts.map((a) => [a.name, a.url]), [['Shop', 'https://shop.example/'], ['Shop', 'https://other.example/'], ['Typed', 'https://example.com/'], ['Chat', undefined]]);
  assert.equal('permissions' in read.accounts[2], false);
  assert.deepEqual([read.unusable, read.unknown], [['Bad', 'None'], []]);
  const plan = planRestore(read, [accounts[0]]);
  assert.deepEqual([plan.same.length, plan.add.map((a) => a.url)], [1, ['https://other.example/', 'https://example.com/', undefined]]);
});

test('websites come back when the accounts file is lost', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inboxhub-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const id of ['acc-1', 'acc-2']) fs.mkdirSync(path.join(dir, id, 'IndexedDB', 'https_github.com_0.indexeddb.leveldb'), { recursive: true });
  const accounts = rebuildAccounts(dir, cleanSites({ 'acc-1': { url: 'https://www.example.com/chat' } }));
  assert.deepEqual(accounts.map((a) => [a.id, a.service, a.name, a.url]), [
    ['acc-1', 'custom', 'example.com', 'https://www.example.com/chat'], ['acc-2', 'github', 'GitHub', undefined],
  ]);
});
