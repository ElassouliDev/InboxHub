// Which screen requests come from getDisplayMedia (capture-guard.js).
const test = require('node:test');
const assert = require('node:assert');
const { createCaptureGuard } = require('../src/capture-guard');

const setUp = () => [createCaptureGuard({ holdMs: 80, aloneMs: 30 }), {}];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('an expected request is allowed, once', async () => {
  const [guard, page] = setUp();
  guard.announced(page, true);
  assert.equal(await guard.isDisplayMedia(page), true);
  assert.equal(await guard.isDisplayMedia(page), false);
});

test('the word from the preload may come a little later than the request', async () => {
  const [guard, page] = setUp();
  const answer = guard.isDisplayMedia(page);
  await wait(20);
  guard.announced(page, true);
  assert.equal(await answer, true);
});

test('not expected, on another page, failed at once, too long ago: refused', async () => {
  const [guard, page] = setUp();
  guard.announced({}, true);
  assert.equal(await guard.isDisplayMedia(page), false);
  const answer = guard.isDisplayMedia(page);
  guard.announced(page, true);
  guard.announced(page, false);
  assert.equal(await answer, false);
  guard.announced(page, true);
  await wait(200);
  assert.equal(await guard.isDisplayMedia(page), false);
  assert.equal(await guard.isDisplayMedia(null), false);
});

test('two requests at the same moment: both refused', async () => {
  const [guard, page] = setUp();
  guard.announced(page, true);
  assert.deepEqual(await Promise.all([guard.isDisplayMedia(page), guard.isDisplayMedia(page)]), [false, false]);
});
