// A reel stops when another account is opened; calls, voice messages and music
// don't, and the account's icon shows where sound is playing (src/media.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder, until } = require('../helpers/electron');
const { openWindow } = require('../helpers/window');

const ACCOUNTS = [
  { id: 'acc-1', name: 'Reels', color: '#E1306C', service: 'instagram', mutedUntil: 0 },
  { id: 'acc-2', name: 'Chat', color: '#2AABEE', service: 'telegram', mutedUntil: 0 },
];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('videos and sound', { timeout: 90000 }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ language: 'en' }));
  const win = await openWindow(startElectron(t, ['--remote-debugging-port=0', path.join(__dirname, 'media-main.js')], { dir }));
  await win.run(`activate('acc-1')`);
  const page = await win.page('www.instagram.com');
  const state = () => page.run('state()');
  const is = (what, wanted) => until(what, async () => { const s = await state(); return Object.keys(wanted).every((k) => s[k] === wanted[k]); }, 8000)
    .catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify(await state())}`); });
  const mark = `document.querySelector('[data-id="acc-1"] .sound-mark')`;

  await t.test('only a video with sound pauses when another account opens', async () => {
    await page.run(`Promise.all(['reel', 'silent', 'voice', 'call'].map((id) => { const p = $(id).play(); return id === 'call' ? 0 : p; })).then(() => 1)`);
    await is('everything to play', { reel: true, silent: true, voice: true, call: true });
    await win.run(`activate('acc-2')`);
    await is('the reel to pause', { reel: false, silent: true, voice: true, call: true });
  });

  await t.test('the page can\u2019t go on with it, or turn up a silent one', async () => {
    await page.run(`$('reel').play().catch(() => {}); $('silent').muted = false; 0`);
    await is('both to pause', { reel: false, silent: false, voice: true });
  });

  await t.test('back in the account it plays again', async () => {
    await win.run(`activate('acc-1')`);
    await wait(500);
    assert.equal((await state()).reel, false); // not by itself
    await page.run(`$('reel').play().then(() => 1)`);
    await wait(700);
    assert.equal((await state()).reel, true);
  });

  await t.test('Settings is another page too, and a closed window', async () => {
    await win.run(`Settings.open()`);
    await is('the reel to pause', { reel: false });
    await win.run(`activate('acc-1')`);
    await wait(500);
    await page.run(`$('reel').play().then(() => 1)`);
    await page.run(`fetch('/hide').then(() => 1)`);
    await is('the reel to pause', { reel: false, voice: true });
    await page.run(`fetch('/show').then(() => 1)`);
  });

  await t.test('the speaker shows and stops what still plays', async () => {
    await page.run(`loose.play().then(() => 1)`);
    await until('the speaker', () => win.run(`Boolean(${mark})`), 15000);
    await win.run(`activate('acc-2'); ${mark}.click()`);
    await is('all sound to stop', { voice: false, loose: false, call: true });
    await until('the speaker to go', () => win.run(`!${mark}`), 10000);
    assert.equal(await win.run('activeId'), 'acc-2'); // the click didn't open the account
  });

  await t.test('with the setting off, videos go on', async () => {
    await win.run(`api.setSetting('pauseVideos', false)`);
    await win.run(`activate('acc-1')`);
    await page.run(`$('reel').play().then(() => 1)`);
    await win.run(`activate('acc-2')`);
    await wait(1000);
    assert.equal((await state()).reel, true);
  });
});
