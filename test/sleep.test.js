// What keeps an account awake (sleep-check.js), with stand-ins for Electron's pages.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const vm = require('vm');
const { createSleepCheck, isUpload, PAGE_CHECK } = require('../src/sleep-check');

function setUp({ answers = [{}], ...page } = {}) {
  const ses = new EventEmitter();
  const requests = {};
  ses.webRequest = Object.fromEntries(['onSendHeaders', 'onCompleted', 'onErrorOccurred'].map((name) => [name, (_filter, fn) => { requests[name] = fn; }]));
  const frames = answers.map((a) => ({ executeJavaScript: () => (typeof a === 'function' ? a() : Promise.resolve(a)) }));
  const contents = (type, extra) => Object.assign(new EventEmitter(), {
    session: ses, getType: () => type, isDestroyed: () => false, isCurrentlyAudible: () => false, isBeingCaptured: () => false,
    isLoadingMainFrame: () => false, mainFrame: Object.assign(frames[0], { framesInSubtree: frames }), ...extra,
  });
  const all = [contents('webview', page)];
  const state = { ringing: false, signingIn: false };
  const check = createSleepCheck({ allContents: () => all, isRinging: () => state.ringing, isSigningIn: () => state.signingIn, answerMs: 50 });
  check.watch(ses);
  return { ses, requests, all, state, check, contents, busy: () => check.busyWith(ses) };
}

test('an idle page may sleep', async () => {
  assert.deepEqual(await setUp().busy(), []);
});

test('calls, sound, windows and sign-ins keep it awake', async () => {
  assert.deepEqual(await setUp({ answers: [{ call: true }] }).busy(), ['call']);
  assert.deepEqual(await setUp({ isCurrentlyAudible: () => true }).busy(), ['audio']);
  assert.deepEqual(await setUp({ isLoadingMainFrame: () => true }).busy(), ['loading']);
  const { all, state, contents, busy } = setUp();
  all.push({ ...contents('window'), session: {} }); // another account's window
  assert.deepEqual(await busy(), []);
  all.push(contents('window'));
  state.ringing = state.signingIn = true;
  assert.deepEqual(await busy(), ['ringing', 'window', 'sign-in']);
});

test('text in any frame counts; a frame that is gone doesn’t', async () => {
  assert.deepEqual(await setUp({ answers: [{}, { text: true }] }).busy(), ['text']);
  assert.deepEqual(await setUp({ answers: [{}, () => Promise.reject(new Error('gone'))] }).busy(), []);
});

test('a page that doesn’t answer, or isn’t there yet, stays awake', async () => {
  assert.deepEqual(await setUp({ answers: [() => new Promise(() => {})] }).busy(), ['unknown']);
  const { all, busy } = setUp();
  all.length = 0;
  assert.deepEqual(await busy(), ['loading']);
});

test('a frame that asked for the microphone counts until the page loads again', async () => {
  const { all, check, busy } = setUp();
  check.frameAsksForMedia(all[0]);
  assert.deepEqual(await busy(), ['call']);
  all[0].emit('did-navigate');
  assert.deepEqual(await busy(), []);
});

test('downloads and uploads in progress', async () => {
  const { ses, requests, busy } = setUp();
  const item = new EventEmitter();
  ses.emit('will-download', {}, item);
  assert.deepEqual(await busy(), ['transfer']);
  item.emit('done');
  assert.deepEqual(await busy(), []);
  const upload = { id: 7, method: 'POST', requestHeaders: { 'content-type': 'multipart/form-data; boundary=x' } };
  requests.onSendHeaders(upload);
  assert.deepEqual(await busy(), ['transfer']);
  requests.onErrorOccurred(upload);
  assert.deepEqual(await busy(), []);
  assert.equal(isUpload({ method: 'POST', requestHeaders: { 'Content-Type': 'application/json' } }), false);
  assert.equal(isUpload({ method: 'GET', requestHeaders: { 'Content-Type': 'image/png' } }), false);
  assert.equal(isUpload({ method: 'PUT' }), false);
});

test('unsent text: what counts and what doesn’t', () => {
  const box = (extra) => ({
    tagName: 'TEXTAREA', type: 'textarea', value: '', defaultValue: '', innerText: '', isContentEditable: true, visibility: 'visible',
    getClientRects: () => [1], getAttribute: () => null, closest: () => null, ...extra,
  });
  const textIn = (fields, editors = []) => vm.runInNewContext(PAGE_CHECK, {
    window: {},
    document: { querySelectorAll: (sel) => (sel.includes('textarea') ? fields : editors) },
    getComputedStyle: (el) => el,
  }).text;
  assert.equal(textIn([box({ value: 'hello' })]), true);
  assert.equal(textIn([], [box({ innerText: 'مرحبا' })]), true);
  assert.equal(textIn([box()], [box({ innerText: '\n\ufeff\u200b' })]), false);
  assert.equal(textIn([box({ value: 'x', defaultValue: 'x' })]), false);
  assert.equal(textIn([box({ value: 'x', getClientRects: () => [] })]), false);
  assert.equal(textIn([box({ value: 'x', visibility: 'hidden' })]), false);
  assert.equal(textIn([box({ tagName: 'INPUT', type: 'search', value: 'x' })]), false);
  assert.equal(textIn([box({ tagName: 'INPUT', type: 'checkbox', value: 'on' })]), false);
});
