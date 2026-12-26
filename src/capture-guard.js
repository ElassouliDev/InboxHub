// Lets a page record the screen only through getDisplayMedia, where the person
// chooses what to share (screen-share.js, or macOS's own picker), and not
// through the older getUserMedia({ video: { mandatory: { chromeMediaSource } } }),
// where the page chooses. No service needs the old way any more.
//
// Electron asks for the same 'display-capture' permission for both, with the
// same details. capture-guard-preload.js refuses the old way in the page, but a
// page can take getUserMedia from an empty frame, which no preload has reached.
// So every request is held for a moment, and refused unless the preload says
// that the request to expect now is getDisplayMedia's.
const path = require('path');

const HOLD_MS = 300;
// Another frame can have a request of its own at the same moment. It can't be
// told apart, so then none is allowed.
const ALONE_MS = 100;

function createCaptureGuard({ holdMs = HOLD_MS, aloneMs = ALONE_MS } = {}) {
  const pages = new WeakMap(); // page -> { expected: until when, held: [answers], timer }
  const pageOf = (contents) => {
    if (!pages.has(contents)) pages.set(contents, { expected: 0, held: [], timer: null });
    return pages.get(contents);
  };

  function decide(page) {
    clearTimeout(page.timer);
    const { held } = page;
    if (!held.length) return;
    const yes = held.length === 1 && Date.now() < page.expected;
    page.held = [];
    page.expected = 0;
    held.forEach((answer) => answer(yes));
  }
  function decideIn(page, ms) {
    clearTimeout(page.timer);
    page.timer = setTimeout(decide, ms, page);
  }

  return {
    // For the webPreferences of an account's page: preloads also run in its
    // frames. (They stay sandboxed, without Node, and in a world of their own.)
    framePreferences: { nodeIntegrationInSubFrames: true },

    watch(ses) {
      if (ses.getPreloadScripts().some((s) => s.id === 'capture-guard')) return;
      ses.registerPreloadScript({ id: 'capture-guard', type: 'frame', filePath: path.join(__dirname, 'capture-guard-preload.js') });
    },

    // From the preload: the next request is getDisplayMedia's (true), or that call has failed (false).
    announced(contents, expected) {
      const page = pageOf(contents);
      page.expected = expected === true ? Date.now() + holdMs + aloneMs : 0;
      if (page.expected) decideIn(page, page.held.length ? aloneMs : holdMs + aloneMs);
    },

    // Whether this screen request comes from getDisplayMedia.
    isDisplayMedia(contents) {
      if (!contents) return Promise.resolve(false);
      return new Promise((answer) => {
        const page = pageOf(contents);
        page.held.push(answer);
        decideIn(page, Date.now() < page.expected ? aloneMs : holdMs);
      });
    },
  };
}

module.exports = { createCaptureGuard };
