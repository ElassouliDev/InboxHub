// Videos and sound in the accounts' pages. Every page keeps running in the
// background, so that messages and calls arrive, and never learns that another
// account came on screen: a reel would go on playing. So the app pauses it.
//
// Only videos with sound are paused by themselves. Voice messages and music
// (audio) go on, as people listen to them while they do something else; the
// account's icon shows a speaker then, which stops it. Calls are never touched:
// their sound and pictures come from a stream (srcObject), not from a file.
const AUDIBLE_MS = 3000; // message beeps are shorter, also with the 2 s Chromium adds

// Runs in each frame of a page. what: 'away', 'back', or 'stop' (everything
// that plays, because the person asked). Returns how many it paused.
function control(what) {
  const isCall = (el) => Boolean(el.srcObject && el.srcObject.getTracks); // a player may put its file there too
  const isLoud = (el) => el.tagName === 'VIDEO' && !el.muted && el.volume > 0;
  let state = window.__chatMgrMedia;
  if (!state) {
    state = { away: false };
    Object.defineProperty(window, '__chatMgrMedia', { value: state });
    // A page may start the next video by itself, or the same one again.
    const again = (e) => {
      const el = e.target;
      if (state.away && el instanceof HTMLMediaElement && !el.paused && !isCall(el) && isLoud(el)) el.pause();
    };
    addEventListener('play', again, true);
    addEventListener('volumechange', again, true); // started without sound, then turned up
  }
  if (what !== 'stop') state.away = what === 'away';
  if (what === 'back') return 0;
  // Players that aren't in the page itself are known to webview-preload.js.
  const played = typeof window.__chatMgrPlayed === 'function' ? window.__chatMgrPlayed() : [];
  const playing = [...new Set([...document.querySelectorAll('video, audio'), ...played])]
    .filter((el) => !el.paused && !isCall(el) && (what === 'stop' || isLoud(el)));
  playing.forEach((el) => el.pause());
  return playing.length;
}

// pages(): [{ id, contents }], every account's page. shown(): the id of the
// account on screen, or null. enabled(): the setting. changed(ids): the accounts
// with sound now.
function createMedia({ pages, shown, enabled, changed, audibleMs = AUDIBLE_MS }) {
  const told = new WeakMap(); // page -> 'away' or 'back'
  const audible = new Map(); // page -> its timer, or true once it counts

  const tell = async (contents, what) => {
    if (contents.isDestroyed()) return 0;
    const counts = await Promise.all(contents.mainFrame.framesInSubtree.map((frame) =>
      frame.executeJavaScript(`(${control})(${JSON.stringify(what)})`).catch(() => 0))); // the frame went away
    return counts.reduce((sum, n) => sum + (Number(n) || 0), 0);
  };
  const wanted = (id) => (enabled() && id !== shown() ? 'away' : 'back');

  // Another account came on screen, or none is any more.
  function update() {
    for (const { id, contents } of pages()) {
      const what = wanted(id);
      if ((told.get(contents) || 'back') === what) continue;
      told.set(contents, what);
      tell(contents, what);
    }
  }

  const report = () => changed(pages().filter(({ contents }) => audible.get(contents) === true).map(({ id }) => id));

  function watch(contents) {
    // A page or frame that loads while the account is away starts out as such.
    contents.on('did-frame-finish-load', () => {
      const page = pages().find((p) => p.contents === contents);
      if (page && wanted(page.id) === 'away') {
        told.set(contents, 'away');
        tell(contents, 'away');
      }
    });
    const silent = () => {
      const was = audible.get(contents);
      if (was !== true) clearTimeout(was);
      audible.delete(contents);
      if (was === true) report();
    };
    contents.on('audio-state-changed', ({ audible: on }) => {
      if (!on) return silent();
      if (!audible.has(contents)) audible.set(contents, setTimeout(() => { audible.set(contents, true); report(); }, audibleMs));
    });
    contents.once('destroyed', silent);
  }

  return {
    update,
    watch,
    // Stops what an account plays. false: nothing could be stopped, such as a call.
    async stop(id) {
      const page = pages().find((p) => p.id === id);
      return Boolean(page) && (await tell(page.contents, 'stop')) > 0;
    },
  };
}

module.exports = { createMedia, control };
