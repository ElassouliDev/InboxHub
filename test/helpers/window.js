// Talks to the running app over Chromium's debugging port: runs code in the
// window or in an account's page, and presses keys there as a keyboard would.
const { until } = require('./electron');

const ANSWER_MS = 20000;

async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Could not reach ${target.url}`));
  });
  let seq = 0;
  const waiting = new Map();
  socket.onmessage = (e) => {
    const { id, result, error } = JSON.parse(e.data);
    const answer = waiting.get(id);
    waiting.delete(id);
    if (answer) error ? answer.reject(new Error(error.message)) : answer.resolve(result);
  };
  socket.onclose = () => waiting.forEach(({ reject }) => reject(new Error(`${target.url} is gone`)));
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      // An answer that never comes says so here, instead of using up the whole test.
      const late = setTimeout(() => waiting.delete(id) && reject(new Error(`No answer from ${target.url} to ${method} ${JSON.stringify(params)}`)), ANSWER_MS);
      const settled = (fn) => (value) => { clearTimeout(late); fn(value); };
      waiting.set(id, { resolve: settled(resolve), reject: settled(reject) });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const run = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  // modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift
  const press = async (key, code, keyCode, modifiers = 0) => {
    const event = { key, code, modifiers, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
    // Not waited for: when the key opened an account, letting go of it reaches a
    // page that is still loading, and Chromium then never says that it arrived.
    call('Input.dispatchKeyEvent', { type: 'keyUp', ...event }).catch(() => {});
  };
  // Chromium drops keys pressed before a page was drawn for the first time. Only for a page that is on screen.
  const drawn = () => run('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  return { call, run, press, drawn, close: () => socket.close() };
}

// The app started by startElectron with --remote-debugging-port=0.
async function openWindow(app) {
  const port = await until('the app to start', () => (app.log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/) || [])[1])
    .catch((e) => { throw new Error(`${e.message}. It said: ${app.log || 'nothing'}`); });
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const win = await connect(await until('the window', async () => (await targets()).find((p) => p.type === 'page' && p.url.endsWith('/src/index.html'))));
  await until('the sidebar', () => win.run(`Boolean(document.querySelector('#tabs .tab.active'))`));
  // The page of the account on this site, once it is there: the list already
  // gives its address while the page itself is still empty.
  const page = async (host) => {
    const found = await connect(await until(host, async () => (await targets()).find((p) => p.type === 'webview' && URL.canParse(p.url) && new URL(p.url).host === host)));
    await until(`${host} to load`, () => found.run(`location.host === ${JSON.stringify(host)} && document.readyState === 'complete'`));
    return found;
  };
  return { ...win, page, targets };
}

module.exports = { openWindow };
