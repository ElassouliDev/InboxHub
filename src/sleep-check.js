// "Sleep when not used": before an account's page is unloaded, find out whether
// it is in the middle of something. Runs in the main process, which can see
// every frame of the page, its popup windows and its transfers. When in doubt
// the answer is "busy": staying awake costs memory, unloading costs a call.
const ANSWER_MS = 3000;
// A request that never ends must not keep an account awake for ever.
const TRANSFER_MAX_MS = 60 * 60 * 1000;

// Runs in each frame: text somebody typed and hasn't sent. Search boxes and
// boxes that aren't on screen (hidden sign-in helpers) don't count.
function hasUnsentText() {
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  // Empty editors hold line breaks and invisible characters.
  const some = (text) => /[^\s\u200b-\u200f\u2060\ufeff]/.test(text || '');
  const search = (el) => el.type === 'search' || el.getAttribute('role') === 'searchbox' || Boolean(el.closest('[role="search"]'));
  for (const el of document.querySelectorAll('textarea, input')) {
    if (el.tagName === 'INPUT' && !/^(text|email|tel|url|number|password)$/.test(el.type)) continue;
    if (!el.readOnly && !el.disabled && !search(el) && some(el.value) && el.value !== el.defaultValue && shown(el)) return true;
  }
  for (const el of document.querySelectorAll('[contenteditable]')) {
    if (el.isContentEditable && !search(el) && shown(el) && some(el.innerText)) return true;
  }
  return false;
}
// inCall comes from webview-preload.js, in the page itself but not its frames.
const PAGE_CHECK = `(() => {
  const call = window.__chatMgrInCall;
  return { call: typeof call === 'function' && Boolean(call()), text: (${hasUnsentText})() };
})()`;

// Chats and mail send files as form data or raw bytes; their ordinary requests
// (JSON, small forms) go on all the time and don't count.
const FILE_TYPES = /^(multipart\/form-data|application\/(octet-stream|offset\+octet-stream|zip|pdf)|image\/|video\/|audio\/)/i;
// The kinds of request a file can go out with; pictures, scripts and styles aren't looked at.
const UPLOAD_REQUESTS = { urls: ['<all_urls>'], types: ['xhr', 'subFrame'] };
function isUpload({ method, requestHeaders }) {
  if (!/^(POST|PUT|PATCH)$/.test(method)) return false;
  const type = Object.entries(requestHeaders || {}).find(([name]) => name.toLowerCase() === 'content-type');
  return Boolean(type) && FILE_TYPES.test(String(type[1]));
}

const answerIn = (ms, promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, null))]);

// allContents: every page in the app. isRinging / isSigningIn: (session) -> boolean.
function createSleepCheck({ allContents, isRinging, isSigningIn, answerMs = ANSWER_MS }) {
  const transfers = new WeakMap(); // session -> Map of a download or upload -> when it started
  const frameMedia = new WeakSet(); // pages where a frame inside asked for the microphone or camera

  function watch(ses) {
    if (transfers.has(ses)) return;
    const active = new Map();
    transfers.set(ses, active);
    ses.on('will-download', (_e, item) => {
      active.set(item, Infinity);
      item.once('done', () => active.delete(item));
    });
    ses.webRequest.onSendHeaders(UPLOAD_REQUESTS, (details) => { if (isUpload(details)) active.set(details.id, Date.now() + TRANSFER_MAX_MS); });
    ses.webRequest.onCompleted(UPLOAD_REQUESTS, (details) => active.delete(details.id));
    ses.webRequest.onErrorOccurred(UPLOAD_REQUESTS, (details) => active.delete(details.id));
  }

  // Some calls run in a frame from another site (Google Chat's use Meet). When
  // that call ends can't be seen from here, so the account stays awake until
  // its page is loaded again.
  function frameAsksForMedia(contents) {
    if (frameMedia.has(contents)) return;
    frameMedia.add(contents);
    contents.once('did-navigate', () => frameMedia.delete(contents));
  }

  // What the account is busy with, the most important first: ringing, call,
  // audio, window, transfer, sign-in, text, loading, unknown. [] = may sleep.
  async function busyWith(ses) {
    const mine = allContents().filter((c) => !c.isDestroyed() && c.session === ses);
    const page = mine.find((c) => c.getType() === 'webview');
    const found = new Set();
    if (isRinging(ses)) found.add('ringing');
    if (mine.some((c) => c.getType() === 'window')) found.add('window');
    if (isSigningIn(ses)) found.add('sign-in');
    if ([...(transfers.get(ses) || new Map()).values()].some((until) => until > Date.now())) found.add('transfer');
    if (!page) return [...found, 'loading'];
    if (page.isCurrentlyAudible()) found.add('audio');
    if (frameMedia.has(page) || page.isBeingCaptured()) found.add('call');
    if (page.isLoadingMainFrame()) found.add('loading');
    await Promise.all(page.mainFrame.framesInSubtree.map(async (frame) => {
      // A frame can go away while it is being asked; the page itself must answer.
      const answer = await answerIn(answerMs, frame.executeJavaScript(PAGE_CHECK).catch(() => null));
      if (!answer) {
        if (frame === page.mainFrame) found.add('unknown');
        return;
      }
      if (answer.call) found.add('call');
      if (answer.text) found.add('text');
    }));
    const order = ['ringing', 'call', 'audio', 'window', 'transfer', 'sign-in', 'text', 'loading', 'unknown'];
    return order.filter((reason) => found.has(reason));
  }

  return { watch, frameAsksForMedia, frameUsesMedia: (contents) => frameMedia.has(contents), busyWith };
}

module.exports = { createSleepCheck, isUpload, PAGE_CHECK };
