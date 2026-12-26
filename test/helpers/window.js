// Talks to the running app over Chromium's debugging port: runs code in the
// window or in an account's page, and presses keys there as a keyboard would.
const { until } = require('./electron');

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
      waiting.set(++seq, { resolve, reject });
      socket.send(JSON.stringify({ id: seq, method, params }));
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
    await call('Input.dispatchKeyEvent', { type: 'keyUp', ...event }).catch(() => {});
  };
  return { call, run, press, close: () => socket.close() };
}

// The app started by startElectron with --remote-debugging-port=0.
async function openWindow(app) {
  const port = await until('the app to start', () => (app.log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/) || [])[1]);
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const win = await connect(await until('the window', async () => (await targets()).find((p) => p.type === 'page' && p.url.endsWith('/src/index.html'))));
  await until('the sidebar', () => win.run(`Boolean(document.querySelector('#tabs .tab.active'))`));
  // The page of the account on this site.
  const page = async (host) => connect(await until(host, async () => (await targets()).find((p) => p.type === 'webview' && new URL(p.url).host === host)));
  return { ...win, page, targets };
}

module.exports = { openWindow };
