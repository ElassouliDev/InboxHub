// Voice messages written down on this computer, without a service: downloads a
// speech model (Whisper) when asked, and runs it in a page without a window,
// because that can decode a recording. The page gets everything from here, so
// no recording leaves the computer.
const { WebContentsView, session } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { VOICE_MODELS } = require('./agent-services');

const HOST = 'https://voice.invalid'; // never looked up: every request is answered below
const LIBRARY = path.join(__dirname, '..', 'node_modules', '@huggingface', 'transformers', 'dist');
const RUNTIME = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist');
const PARTS = {
  '/local-voice-page.js': path.join(__dirname, 'local-voice-page.js'),
  '/transformers.min.js': path.join(LIBRARY, 'transformers.min.js'),
  '/ort-wasm-simd-threaded.asyncify.mjs': path.join(RUNTIME, 'ort-wasm-simd-threaded.asyncify.mjs'),
  '/ort-wasm-simd-threaded.asyncify.wasm': path.join(RUNTIME, 'ort-wasm-simd-threaded.asyncify.wasm'),
};
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const PAGE = '<!doctype html><meta charset="utf-8"><script type="module" src="/local-voice-page.js"></script>';
const SAFE = {
  'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', // for more than one thread
  'content-security-policy': "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob:",
};
const IDLE = 3 * 60 * 1000; // then the page goes, with the memory it takes
const LONGEST = 10 * 60 * 1000;
const SPARE = 200 * 1024 * 1024; // bytes to leave free on the disk
const STALLED = 60 * 1000;

const failure = (code, detail = code) => Object.assign(new Error(detail), { code });

// folder: where the models are kept. changed(): something to show is different.
function createLocalVoice({ folder, changed = () => {}, source = 'https://huggingface.co' }) {
  const busy = new Map(); // model -> { got, stop: AbortController }
  const failed = new Map(); // model -> why
  const fileOf = (id, name) => path.join(folder, id, ...name.split('/'));
  const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return -1; } };
  const totalOf = (id) => VOICE_MODELS[id].files.reduce((sum, f) => sum + f.size, 0);
  // A file gets its real name only after it was checked.
  const isReady = (id) => Object.hasOwn(VOICE_MODELS, id) && VOICE_MODELS[id].files.every((f) => sizeOf(fileOf(id, f.name)) === f.size);
  const gotOf = (id) => VOICE_MODELS[id].files.reduce((sum, f) => sum + Math.max(0, sizeOf(fileOf(id, f.name)), sizeOf(`${fileOf(id, f.name)}.part`)), 0);

  const view = () => Object.keys(VOICE_MODELS).map((id) => {
    const state = busy.has(id) ? 'downloading' : isReady(id) ? 'ready' : '';
    return { id, size: totalOf(id), got: busy.has(id) ? busy.get(id).got : state ? totalOf(id) : gotOf(id), state, error: failed.get(id) || '' };
  });

  async function hashOf(file) {
    const hash = crypto.createHash('sha256');
    for await (const piece of fs.createReadStream(file)) hash.update(piece);
    return hash.digest('hex');
  }

  async function fetchFile(id, f, stop, came) {
    const file = fileOf(id, f.name);
    if (sizeOf(file) === f.size) return;
    const part = `${file}.part`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (sizeOf(part) > f.size) fs.rmSync(part);
    const have = Math.max(0, sizeOf(part));
    if (have < f.size) {
      const { repo, revision } = VOICE_MODELS[id];
      // Nothing for a minute: as good as gone.
      let timer;
      const quiet = new AbortController();
      const wait = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), STALLED); };
      wait();
      try {
        const res = await fetch(`${source}/${repo}/resolve/${revision}/${f.name}`, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: AbortSignal.any([stop, quiet.signal]) });
        if (!res.ok) throw failure('offline', `http-${res.status}`);
        const goesOn = have > 0 && res.status === 206;
        if (have && !goesOn) came(-have);
        const out = await fs.promises.open(part, goesOn ? 'a' : 'w');
        try {
          let size = goesOn ? have : 0;
          for await (const piece of res.body) {
            size += piece.length;
            if (size > f.size) throw failure('damaged');
            await out.write(piece);
            came(piece.length);
            wait();
          }
        } finally {
          await out.close();
        }
      } finally {
        clearTimeout(timer);
      }
    }
    if (sizeOf(part) !== f.size) throw failure('offline', 'cut-off'); // goes on from there next time
    if (await hashOf(part) !== f.sha256) {
      fs.rmSync(part);
      throw failure('damaged', `damaged: ${f.name}`);
    }
    fs.renameSync(part, file);
  }

  // Resolves to whether the model is there now. Stopped or cut off, it goes on from there next time.
  async function download(id) {
    if (!Object.hasOwn(VOICE_MODELS, id) || busy.has(id)) return false;
    const job = { got: gotOf(id), stop: new AbortController() };
    busy.set(id, job);
    failed.delete(id);
    changed();
    let told = Date.now();
    const came = (n) => {
      job.got += n;
      if (Date.now() - told < 500) return;
      told = Date.now();
      changed();
    };
    try {
      fs.mkdirSync(folder, { recursive: true });
      const { bavail, bsize } = await fs.promises.statfs(folder);
      if (bavail * bsize < totalOf(id) - job.got + SPARE) throw failure('space');
      for (const f of VOICE_MODELS[id].files) await fetchFile(id, f, job.stop.signal, came);
    } catch (err) {
      if (!job.stop.signal.aborted) {
        console.error('The speech model could not be downloaded:', err.message);
        failed.set(id, err.code === 'ENOSPC' ? 'space' : ['space', 'damaged'].includes(err.code) ? err.code : ['EACCES', 'EPERM', 'EROFS'].includes(err.code) ? 'save' : 'offline');
      }
    }
    busy.delete(id);
    if (job.remove) fs.rmSync(path.join(folder, id), { recursive: true, force: true });
    changed();
    return isReady(id);
  }
  const stop = (id) => busy.get(id)?.stop.abort();
  function remove(id) {
    if (!Object.hasOwn(VOICE_MODELS, id)) return;
    failed.delete(id);
    if (busy.has(id)) { busy.get(id).remove = true; stop(id); return; }
    closePage();
    fs.rmSync(path.join(folder, id), { recursive: true, force: true });
    changed();
  }

  // ---------- the page ----------
  let page = null; // { view, ready }
  let idle = null;
  let sound = null;
  let queue = Promise.resolve();

  function answer(request) {
    const { pathname } = new URL(request.url);
    const reply = (body, type) => new Response(body, { headers: { ...SAFE, 'content-type': type } });
    if (pathname === '/') return reply(PAGE, 'text/html');
    if (pathname === '/sound' && sound) return reply(sound, 'application/octet-stream');
    const [, models, id, ...rest] = pathname.split('/');
    const file = Object.hasOwn(PARTS, pathname) ? PARTS[pathname]
      : models === 'models' && Object.hasOwn(VOICE_MODELS, id) && VOICE_MODELS[id].files.some((f) => f.name === rest.join('/')) ? fileOf(id, rest.join('/')) : '';
    if (!file || sizeOf(file) < 0) return new Response('', { status: 404, headers: SAFE });
    const res = reply(ReadableStream.from(fs.createReadStream(file, { highWaterMark: 1024 * 1024 })), TYPES[path.extname(file)] || 'application/octet-stream');
    res.headers.set('content-length', String(sizeOf(file)));
    return res;
  }

  function openPage() {
    if (page && !page.view.webContents.isDestroyed()) return page;
    const ses = session.fromPartition('inboxhub-local-voice'); // kept in memory only
    if (!ses.protocol.isProtocolHandled('https')) {
      ses.protocol.handle('https', answer);
      ses.setPermissionRequestHandler((_wc, _what, done) => done(false));
      ses.setPermissionCheckHandler(() => false);
    }
    const shown = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const mine = { view: shown, ready: shown.webContents.loadURL(`${HOST}/`) };
    shown.webContents.on('render-process-gone', () => { if (page === mine) closePage(); mine.gone?.(failure('page-gone')); });
    shown.webContents.on('will-navigate', (e) => e.preventDefault());
    shown.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    page = mine;
    return mine;
  }
  function closePage() {
    clearTimeout(idle);
    const old = page;
    page = null;
    if (old && !old.view.webContents.isDestroyed()) old.view.webContents.close();
  }

  async function writeDown(id, bytes) {
    if (!isReady(id)) throw failure('no-model');
    clearTimeout(idle);
    const mine = openPage();
    let timer;
    sound = bytes;
    try {
      const { text } = await Promise.race([
        mine.ready.then(() => mine.view.webContents.executeJavaScript(`import('/local-voice-page.js').then(() => window.writeDown(${JSON.stringify({ sound: '/sound', model: id, dtype: VOICE_MODELS[id].dtype })}))`)),
        new Promise((_ok, no) => { mine.gone = no; timer = setTimeout(() => no(failure('too-long')), LONGEST); }),
      ]);
      return String(text || '');
    } catch (err) {
      closePage(); // it may still be at it
      throw err;
    } finally {
      sound = null;
      clearTimeout(timer);
      if (page) idle = setTimeout(closePage, IDLE);
    }
  }
  // One recording at a time.
  const hear = (id, bytes) => {
    const result = queue.then(() => writeDown(id, bytes));
    queue = result.catch(() => {});
    return result;
  };

  return { view, isReady, download, stop, remove, hear, close: closePage };
}

module.exports = { createLocalVoice };
