// Run by replies.test.js in Electron: replies to notifications of stand-in
// chat pages that switch chats slowly, not at all, or at the wrong moment.
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

app.setPath('userData', process.env.CHAT_MANAGER_DATA);
const PRELOAD = pathToFileURL(path.join(__dirname, '..', '..', 'src', 'webview-preload.js')).href;

const WHATSAPP = `<!doctype html><title>WhatsApp</title>
  <div id="pane-side"><div role="listitem"><span title="Ann">Ann</span></div><div role="listitem"><span title="Zed">Zed</span></div></div>
  <div id="main"><header><span dir="auto">Zed</span><span dir="auto">online</span></header><footer></footer></div>
  <script>const HEADER = '#main header span', FOOT = '#main footer', BOX = '<div contenteditable="true" style="width:300px;height:30px"></div><button aria-label="Send">Send</button>';</script>`;
const SLACK = `<!doctype html><title>Ann (DM) - Other - Slack</title>
  <div class="p-view_header"><span data-qa="channel_name">Ann</span></div><div id="foot"></div>
  <script>const HEADER = '[data-qa="channel_name"]', FOOT = '#foot', BOX = '<div data-qa="message_input"><div contenteditable="true" style="width:300px;height:30px"></div></div><button data-qa="texty_send_button">Send</button>';</script>`;
const DISCORD = `<!doctype html><title>Discord | @Zed</title>
  <section aria-label="Channel header"><h1>Zed</h1></section><div id="foot"></div>
  <script>const HEADER = 'h1', FOOT = '#foot', BOX = '<div contenteditable="true" role="textbox" data-slate-editor="true" style="width:300px;height:30px"><span data-slate-placeholder="true" contenteditable="false">Message</span></div>';
  addEventListener('input', () => document.querySelector('[data-slate-placeholder]')?.remove()); // the site hides its hint once you type</script>`;
// open() shows a chat with a fresh message box, as the sites do.
const COMMON = `<script>
    window.sent = []; window.drafts = {}; window.chatName = 'Zed';
    const boxEl = () => document.querySelector('[contenteditable="true"]');
    window.send = () => { sent.push(chatName + ': ' + boxEl().innerText.trim()); boxEl().textContent = ''; };
    window.open_ = (name, html) => {
      chatName = name;
      document.querySelector(HEADER).innerHTML = html || name;
      document.querySelector(FOOT).innerHTML = BOX;
      if (drafts[name]) boxEl().textContent = drafts[name];
      const b = document.querySelector('button'); if (b) b.onclick = send;
      boxEl().onkeydown = (e) => { if (e.key === 'Enter') send(); };
    };
    // An editor like WhatsApp's: it takes back what the browser did, and shows it itself a moment later.
    window.ownEditor = (then) => {
      const b = boxEl();
      let shown = '';
      b.addEventListener('input', () => {
        const next = b.textContent;
        b.textContent = shown;
        setTimeout(() => { b.textContent = shown = next; if (next && then) then(); }, 20);
      });
    };
    open_('Zed');
  </script>`;

// host, the notification's title, what clicking it does, and anything to prepare first.
const CASES = {
  slow: ['web.whatsapp.com', 'Ann', `setTimeout(() => open_('Ann'), 2500)`],
  never: ['web.whatsapp.com', 'Ann', ``],
  headerOnly: ['web.whatsapp.com', 'Ann', `document.querySelector(FOOT).innerHTML = ''; document.querySelector(HEADER).textContent = 'Ann'`],
  draft: ['web.whatsapp.com', 'Ann', `open_('Ann')`, `drafts.Ann = 'half a thought'`],
  emojiDraft: ['web.whatsapp.com', 'Ann', `open_('Ann'); boxEl().innerHTML = '<img alt="🌸">'`],
  arabic: ['web.whatsapp.com', 'سارة 🌸', `open_('سارة', '\\u2068سارة <img alt="🌸">\\u2069')`],
  otherEmoji: ['web.whatsapp.com', 'سارة 🌸', `open_('سارة', 'سارة <img alt="💼">')`],
  sameName: ['web.whatsapp.com', 'Ann', `open_('Ann')`, `document.querySelector('[title=Zed]').title = 'Ann'; document.querySelector('[title=Ann]:last-child').textContent = 'Ann'; document.querySelectorAll('[role=listitem] span').forEach((s) => { s.textContent = 'Ann'; })`],
  switchesWhileTyping: ['web.whatsapp.com', 'Ann', `open_('Ann'); boxEl().oninput = () => { chatName = 'Zed'; document.querySelector(HEADER).textContent = 'Zed'; }`],
  boxReplacedWhileTyping: ['web.whatsapp.com', 'Ann', `open_('Ann'); boxEl().oninput = () => setTimeout(() => open_('Ann'))`],
  lateDraft: ['web.whatsapp.com', 'Ann', `open_('Ann'); const b = boxEl(); b.addEventListener('input', () => b.append(' and a draft'), { once: true })`],
  twoBoxes: ['web.whatsapp.com', 'Ann', `open_('Ann'); document.querySelector(FOOT).insertAdjacentHTML('beforeend', BOX)`],
  enter: ['web.whatsapp.com', 'Ann', `open_('Ann'); document.querySelector('button').remove()`],
  ownEditor: ['web.whatsapp.com', 'Ann', `open_('Ann'); ownEditor()`],
  ownEditorSwitches: ['web.whatsapp.com', 'Ann', `open_('Ann'); ownEditor(() => { chatName = 'Zed'; document.querySelector(HEADER).textContent = 'Zed'; })`],
  otherLanguage: ['web.whatsapp.com', 'Ann', `open_('Ann'); boxEl().onkeydown = null; const b = document.querySelector('button'); b.ariaLabel = 'إرسال'; b.innerHTML = '<svg width="20" height="20"><title>ic-send-filled</title></svg>'`],
  otherWorkspace: ['app.slack.com', '[Acme] from Ann', ``],
  workspace: ['app.slack.com', '[Acme] from Ann', `setTimeout(() => { document.title = 'Ann (DM) - Acme - Slack'; open_('Ann'); }, 2000)`],
  channel: ['discord.com', 'Ann (#general, My Server)', `document.title = 'Discord | #general | My Server'; open_('general')`],
  otherServer: ['discord.com', 'Ann (#general, My Server)', `document.title = 'Discord | #general | Other'; open_('general')`],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const ses = session.fromPartition('persist:acc-1');
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(true));
  ses.setPermissionCheckHandler(() => true);
  const pages = { 'web.whatsapp.com': WHATSAPP, 'app.slack.com': SLACK, 'discord.com': DISCORD };
  ses.protocol.handle('https', (req) => new Response(pages[new URL(req.url).host] + COMMON, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  const win = new BrowserWindow({ width: 1200, height: 900, webPreferences: { webviewTag: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  await win.loadURL('data:text/html,<body></body>');
  const inWindow = (code) => win.webContents.executeJavaScript(code);

  const one = async (name, [host, title, onclick, before = '']) => {
    const wv = `document.getElementById(${JSON.stringify(name)})`;
    const inChat = (code) => inWindow(`${wv}.executeJavaScript(${JSON.stringify(code)})`);
    await inWindow(`new Promise((ready) => {
      const wv = document.createElement('webview');
      wv.id = ${JSON.stringify(name)};
      wv.setAttribute('partition', 'persist:acc-1');
      wv.setAttribute('preload', ${JSON.stringify(PRELOAD)});
      wv.style.cssText = 'display:inline-flex;width:280px;height:160px';
      wv.src = 'https://${host}/';
      wv.told = [];
      wv.addEventListener('ipc-message', (e) => wv.told.push([e.channel, e.args[0]]));
      wv.addEventListener('did-finish-load', () => ready(), { once: true });
      document.body.appendChild(wv);
    })`);
    await inChat(`${before}; new Notification(${JSON.stringify(title)}, { body: 'hi' }).onclick = () => { ${onclick} }; 0`);
    const said = async (channel) => {
      for (let i = 0; i < 150; i++) {
        const found = (await inWindow(`${wv}.told`)).find(([c]) => c === channel);
        if (found) return found[1];
        await sleep(100);
      }
      return { reason: 'no answer' };
    };
    const { id, load } = await said('notify');
    await inWindow(`${wv}.send('chat-mgr:notify-reply', ${JSON.stringify({ id, load, text: 'On my way 👍', ref: 1 })})`);
    const { ok, reason } = await said('notify-reply-result');
    return [name, { result: ok ? 'sent' : reason, sent: await inChat('sent'), box: await inChat(`boxEl() ? boxEl().innerText.trim() : ''`) }];
  };
  return Object.fromEntries(await Promise.all(Object.entries(CASES).map(([name, c]) => one(name, c))));
}

app.whenReady().then(run).catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
