// Run by messages.test.js in Electron: a window with one chat account, set up
// as renderer.js does it, whose sites are small stand-in pages.
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

app.setPath('userData', process.env.CHAT_MANAGER_DATA);
const PRELOAD = pathToFileURL(path.join(__dirname, '..', '..', 'src', 'webview-preload.js')).href;

const CHAT = `<!doctype html><title>Chat</title>
  <div id="main"><footer><div contenteditable="true" style="width:300px;height:30px"></div></footer></div>
  <button aria-label="Send">Send</button>
  <script>
    window.sent = []; window.clicked = []; window.forgeries = [];
    const box = document.querySelector('[contenteditable]');
    document.querySelector('button').onclick = () => { sent.push(box.innerText); box.textContent = ''; };
    addEventListener('message', (e) => { if (e.origin === 'https://other.example') forgeries.push(e.data.from); });
  </script>`;
// Another site, posting everything it could to the page it sits in or came from.
const OTHER = `<!doctype html><script>
    const target = window.opener || parent;
    const from = window.opener ? 'popup' : 'frame';
    target.postMessage({ from, __chatMgrHost: { muted: true, notifyClick: 1, notifyReply: { id: 1, text: 'forged by ' + from } },
      __chatMgr: { type: 'call', id: 9, title: 'Forged', body: '' } }, '*');
  </script>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const ses = session.fromPartition('persist:acc-1');
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(true));
  ses.setPermissionCheckHandler(() => true);
  ses.protocol.handle('https', (req) => new Response(new URL(req.url).host === 'other.example' ? OTHER : CHAT, { headers: { 'content-type': 'text/html' } }));

  const win = new BrowserWindow({ width: 900, height: 700, webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false } });
  let chat;
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') chat = contents;
  });
  await win.loadURL('data:text/html,<body></body>');
  const inWindow = (code) => win.webContents.executeJavaScript(code);
  const inChat = (code) => chat.executeJavaScript(code, true);
  await inWindow(`new Promise((ready) => {
    window.told = [];
    const wv = document.createElement('webview');
    wv.setAttribute('partition', 'persist:acc-1');
    wv.setAttribute('preload', ${JSON.stringify(PRELOAD)});
    wv.setAttribute('allowpopups', '');
    wv.style.cssText = 'width:800px;height:600px';
    wv.src = 'https://web.whatsapp.com/';
    wv.addEventListener('ipc-message', (e) => told.push([e.channel, e.args[0]]));
    wv.addEventListener('did-finish-load', () => ready(), { once: true });
    document.body.appendChild(wv);
  })`);
  const told = () => inWindow('told');
  const types = async (from = 0) => (await told()).slice(from).map(([channel]) => channel);
  const result = {};

  await inChat(`const n = new Notification('Ann', { body: 'Where are you?' }); n.onclick = () => clicked.push(1); 0`);
  await sleep(500);
  await inChat(`document.body.appendChild(Object.assign(document.createElement('iframe'), { src: 'https://other.example/' })); 0`);
  await sleep(1000);
  await inChat(`window.open('https://other.example/'); 0`);
  await sleep(4000); // a reply takes about two and a half seconds
  result.forgeriesSeen = await inChat('forgeries');
  result.sentAfterForgery = await inChat('sent');
  result.toldAfterForgery = await types();

  await inWindow(`document.querySelector('webview').send('chat-mgr:notify-reply', { id: 1, text: 'On my way' })`);
  await sleep(4000);
  result.sentAfterReply = await inChat('sent');
  result.clicked = await inChat('clicked');
  result.replyResult = ((await told()).find(([channel]) => channel === 'notify-reply-result') || [])[1];

  await inWindow(`document.querySelector('webview').send('chat-mgr:muted', true)`);
  await sleep(500);
  const before = (await told()).length;
  await inChat(`new Notification('Ann', { body: 'Missed voice call' }); new Notification('Ann', { body: 'Incoming voice call' }); 0`);
  await sleep(500);
  result.toldWhileMuted = await types(before);
  return result;
}

app.whenReady().then(run).catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
