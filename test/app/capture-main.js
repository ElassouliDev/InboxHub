// Run by capture.test.js: the real app with stand-in chat pages that try to
// record the screen, in the page, in frames and in windows they open.
const { app, BrowserWindow, dialog, session, webContents } = require('electron');

app.commandLine.appendSwitch('use-fake-device-for-media-stream'); // a microphone and camera for the test
dialog.showMessageBox = async () => ({ response: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
app.whenReady().then(() => session.fromPartition('persist:acc-1').protocol.handle('https', () => new Response('<!doctype html><title>Page</title><body>', { headers: { 'content-type': 'text/html' } })));
require('../../src/main.js');

// Presses Share in the picker whenever it opens.
let pickers = 0;
app.on('browser-window-created', (_e, w) => w.webContents.on('did-finish-load', async () => {
  if (!w.webContents.getURL().endsWith('screen-picker.html')) return;
  pickers++;
  await until('something to share', () => w.webContents.executeJavaScript(`Boolean(document.querySelector('.source'))`));
  w.webContents.executeJavaScript(`document.querySelector('.source').click(); setTimeout(() => document.getElementById('share').click()); 0`).catch(() => {});
}));

const END = `.then((s) => { const kinds = s.getTracks().map((t) => t.kind).sort().join('+'); s.getTracks().forEach((t) => t.stop()); return kinds; }, (e) => e.name)`;
const OLD = (kind) => `{ video: { mandatory: { chromeMediaSource: '${kind}' } } }`;
const WAYS = {
  desktop: `navigator.mediaDevices.getUserMedia(${OLD('desktop')})`,
  screen: `navigator.mediaDevices.getUserMedia(${OLD('screen')})`,
  tab: `navigator.mediaDevices.getUserMedia(${OLD('tab')})`,
  withSound: `navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop' } }, video: { mandatory: { chromeMediaSource: 'desktop' } } })`,
  callback: `new Promise((ok, no) => navigator.webkitGetUserMedia(${OLD('desktop')}, ok, no))`,
  hiddenKey: `navigator.mediaDevices.getUserMedia({ video: Object.defineProperty({}, 'mandatory', { value: { chromeMediaSource: 'desktop' } }) })`,
};
const GOOD = {
  display: `navigator.mediaDevices.getDisplayMedia({ video: true })`,
  both: `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: { width: { ideal: 640 } } })`,
  microphone: `new Promise((ok, no) => navigator.webkitGetUserMedia({ audio: true }, ok, no))`,
};
// The getUserMedia of an empty frame, which no preload has reached.
const EMPTY = `const f = document.createElement('iframe'); document.body.append(f); const own = f.contentWindow.MediaDevices.prototype.getUserMedia;`;
const EVASIONS = {
  inEmptyFrame: `(() => { ${EMPTY} return f.contentWindow.navigator.mediaDevices.getUserMedia(${OLD('desktop')})${END}; })()`,
  borrowed: `(() => { ${EMPTY} return own.call(navigator.mediaDevices, ${OLD('desktop')})${END}; })()`,
  // Together with a real call, before and after it, and several in a row: only the real one gets a picture.
  beforeReal: `(async () => { ${EMPTY} const md = navigator.mediaDevices; const r = own.call(md, ${OLD('desktop')})${END}; const d = md.getDisplayMedia({ video: true })${END}; return [await r, await d]; })()`,
  afterReal: `(async () => { ${EMPTY} const md = navigator.mediaDevices; const d = md.getDisplayMedia({ video: true })${END}; const r = own.call(md, ${OLD('desktop')})${END}; return [await r, await d]; })()`,
  many: `(async () => { ${EMPTY} const md = navigator.mediaDevices; const old = () => own.call(md, ${OLD('desktop')})${END}; const all = [old(), old(), md.getUserMedia({ audio: true })${END}, old()];
    const d = md.getDisplayMedia({ get video() { all.push(old()); return true; } })${END}; all.push(old()); return [...await Promise.all(all), await d]; })()`,
  withFalseCall: `(() => { ${EMPTY} const r = own.call(navigator.mediaDevices, ${OLD('desktop')})${END}; MediaDevices.prototype.getDisplayMedia.call({}).catch(() => {}); return r; })()`,
};

async function run() {
  const page = await until('the account', () => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && !c.isLoading()));
  await sleep(500);
  const tryAll = async (target, ways, end = END) => {
    const r = {};
    for (const [name, code] of Object.entries(ways)) r[name] = await target.executeJavaScript(code + end, true);
    return r;
  };
  const addFrame = async (contents, url) => {
    await contents.executeJavaScript(`new Promise((ok) => { const f = Object.assign(document.createElement('iframe'), { src: '${url}', allow: 'camera *; microphone *; display-capture *', onload: () => ok() }); document.body.append(f); })`);
    return contents.mainFrame.frames.at(-1);
  };
  const r = {};
  const both = async (name, target) => { r[name] = { old: await tryAll(target, WAYS), good: await tryAll(target, GOOD) }; };
  await both('page', page);
  r.evasions = await tryAll(page, EVASIONS, '');
  await both('frame', await addFrame(page, 'https://web.whatsapp.com/frame'));
  await both('otherSite', await addFrame(page, 'https://meet.example/frame'));
  page.executeJavaScript(`window.open('https://web.whatsapp.com/call', '', 'width=500,height=400'); 0`, true);
  const popup = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/call') && !w.webContents.isLoading()));
  await both('popup', popup.webContents);
  await both('popupFrame', await addFrame(popup.webContents, 'https://meet.example/frame'));
  // Preloads run in frames now; the one for the page itself must not act there.
  r.pageScriptInFrame = await page.mainFrame.frames.at(-1).executeJavaScript('Boolean(window.__chatMgr)');
  r.nodeInFrame = await page.mainFrame.frames.at(-1).executeJavaScript('typeof require + typeof process');
  r.pickers = pickers;
  return r;
}

app.whenReady().then(run).catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
