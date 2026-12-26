// Screen sharing in calls: asks which screen or window to share.
//
// The picker is shown while the page waits for the 'display-capture'
// permission, not from setDisplayMediaRequestHandler: refusing the permission
// gives the page a NotAllowedError, as in a browser. The handler can only fail
// the request (an AbortError, or an exception for anything but null), which
// call pages report as a fault. The handler then hands over what was picked.
//
// macOS 15 and newer have a picker of their own (useSystemPicker), so nothing
// is asked there.
const { app, BrowserWindow, desktopCapturer, nativeTheme, screen, shell, systemPreferences, webContents } = require('electron');
const path = require('path');
const { tr } = require('./i18n');
const { canShareSound, chosenStreams, createTurns, describeSources, whoIsAsking } = require('./screen-share-rules');

const SIZE = { width: 760, height: 580 };
const THUMBNAIL = { width: 320, height: 200 };
// Reading every window's picture can take a moment: the picker opens by then
// at the latest, saying it is still looking.
const SHOW_AFTER_MS = 1200;
const MAC_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

// account(session): { name, label } of the account a page belongs to.
// ownSite(session, origin): whether that is one of its service's own sites.
// bringUp(window): shows the window the picker belongs to.
// The rest is for the tests.
function createScreenShare({
  account,
  ownSite,
  bringUp,
  platform = process.platform,
  systemPicker = platform === 'darwin' && parseInt(process.getSystemVersion(), 10) >= 15,
  getSources = (options) => desktopCapturer.getSources(options),
  macAccess = () => systemPreferences.getMediaAccessStatus('screen'),
}) {
  const isMac = platform === 'darwin';
  const inTurn = createTurns();
  const picked = new WeakMap(); // page -> the streams it was allowed
  let quitting = false;
  app.on('before-quit', () => { quitting = true; });

  // The screens and windows, or why there are none to choose from.
  async function findSources() {
    let found = [];
    try {
      // On a Mac that hasn't been asked yet, this makes macOS ask.
      found = await getSources({ types: ['screen', 'window'], thumbnailSize: THUMBNAIL, fetchWindowIcons: true });
    } catch (err) {
      console.error('Could not list the screens and windows:', err);
    }
    // Without its permission macOS lists nothing, or pictures of the bare desktop.
    if (isMac && macAccess() !== 'granted') return { found: [], problem: 'mac-permission' };
    return { found, problem: found.length ? '' : 'nothing' };
  }

  // Tells when the page that asked is gone: closed, crashed, reloaded or moved on.
  function watchPage(contents) {
    const page = { gone: false, onGone: null };
    const gone = () => {
      page.gone = true;
      if (page.onGone) page.onGone();
    };
    const navigated = (details) => {
      if (details.isMainFrame && !details.isSameDocument) gone();
    };
    contents.on('destroyed', gone);
    contents.on('render-process-gone', gone);
    contents.on('did-start-navigation', navigated);
    page.stop = () => {
      if (contents.isDestroyed()) return;
      contents.off('destroyed', gone);
      contents.off('render-process-gone', gone);
      contents.off('did-start-navigation', navigated);
    };
    return page;
  }

  // Asks, after any picker that is already open. Resolves to the streams to
  // share, or null.
  function ask(contents, request) {
    const page = watchPage(contents);
    return inTurn(() => pick(contents, page, request)).finally(page.stop);
  }

  function pick(contents, page, { origin, audioRequested }) {
    if (quitting || page.gone) return null;
    const parent = BrowserWindow.fromWebContents(contents);
    if (!parent || parent.isDestroyed()) return null;
    bringUp(parent);

    return new Promise((resolve) => {
      const sound = canShareSound({ isWin: platform === 'win32', audioRequested });
      let offered = [];
      let done = false;
      let timer = null;

      const [w, h] = [SIZE.width, SIZE.height];
      const around = parent.getBounds();
      const { workArea } = screen.getDisplayMatching(around);
      const within = (at, start, room) => Math.round(Math.max(start, Math.min(at, start + room)));
      const picker = new BrowserWindow({
        parent,
        modal: true,
        show: false,
        x: within(around.x + (around.width - w) / 2, workArea.x, workArea.width - w),
        y: within(around.y + (around.height - h) / 2, workArea.y, workArea.height - h),
        width: Math.min(w, workArea.width),
        height: Math.min(h, workArea.height),
        minWidth: 420,
        minHeight: 360,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        title: tr('Share your screen'),
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#202c33' : '#ffffff',
        webPreferences: { preload: path.join(__dirname, 'screen-picker-preload.js'), contextIsolation: true, nodeIntegration: false },
      });
      if (!isMac) picker.removeMenu(); // or Ctrl+W there would hide the main window

      const finish = (streams) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!picker.isDestroyed()) picker.destroy();
        // Windows can bring another app forward when a modal window closes.
        if (!page.gone && !quitting && !parent.isDestroyed()) parent.focus();
        resolve(streams);
      };
      page.onGone = () => finish(null); // nobody left to share with
      picker.on('closed', () => finish(null));

      // Only this window's own messages arrive here.
      const { ipc } = picker.webContents;
      ipc.on('screen-picker:cancel', () => finish(null));
      ipc.on('screen-picker:settings', () => { if (isMac) shell.openExternal(MAC_SETTINGS); });
      ipc.on('screen-picker:share', (_e, choice) => {
        const streams = chosenStreams(choice, offered, sound);
        if (streams) finish(streams);
      });

      const show = () => {
        clearTimeout(timer);
        if (!done && !picker.isVisible()) picker.show();
      };
      const send = (state) => {
        if (!done) picker.webContents.send('screen-picker:show', state);
      };
      const who = whoIsAsking(account(contents.session), origin, ownSite(contents.session, origin));
      const sources = findSources();
      picker.loadFile(path.join(__dirname, 'screen-picker.html')).then(async () => {
        send({ who, loading: true });
        timer = setTimeout(show, SHOW_AFTER_MS);
        const { found, problem } = await sources;
        if (done) return;
        offered = describeSources(found, { primaryDisplay: screen.getPrimaryDisplay().id, skip: picker.getMediaSourceId() });
        const pictures = new Map(found.map((s) => [s.id, s]));
        const url = (image) => (image && !image.isEmpty() ? image.toDataURL() : '');
        send({
          who,
          sound,
          problem: problem || (offered.length ? '' : 'nothing'),
          sources: offered.map((s) => ({ ...s, picture: url(pictures.get(s.id).thumbnail), icon: url(pictures.get(s.id).appIcon) })),
        });
        show();
      }).catch((err) => {
        if (!done) console.error('Could not open the screen picker:', err);
        finish(null);
      });
    });
  }

  return {
    // The page's 'display-capture' permission request. Resolves to yes or no.
    async allow(contents, details = {}) {
      if (systemPicker) return true;
      if (!contents || contents.isDestroyed()) return false;
      picked.delete(contents);
      const streams = await ask(contents, {
        origin: details.securityOrigin || details.requestingUrl || '',
        audioRequested: (details.mediaTypes || []).includes('audio'),
      });
      if (!streams) return false;
      picked.set(contents, streams);
      return true;
    },

    // For setDisplayMediaRequestHandler, right after the permission was given.
    async give(request, callback) {
      let streams = null;
      try {
        const contents = request.frame && webContents.fromFrame(request.frame);
        if (contents) {
          streams = picked.get(contents) || null;
          picked.delete(contents);
          // A Mac that should have shown its own picker but didn't: show ours.
          if (!streams && systemPicker) {
            streams = await ask(contents, { origin: request.securityOrigin, audioRequested: request.audioRequested });
          }
        }
        callback(streams);
      } catch (err) {
        console.error('Screen sharing failed:', err);
      }
    },
  };
}

module.exports = { createScreenShare };
