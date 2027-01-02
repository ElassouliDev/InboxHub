// Run by agent-voice.test.js in Electron: the real app, with a stand-in for
// WhatsApp that keeps quiet about the chat on screen, as WhatsApp does, and
// stand-ins for the AI service and the one that writes down voice messages.
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DATA = process.env.CHAT_MANAGER_DATA;
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'accounts.json'), JSON.stringify([{ id: 'wa', name: 'Shop', color: '#25D366', service: 'whatsapp', mutedUntil: 0 }]));

const PAGE = `<!doctype html><title>Chat</title><div id="main"><header><span dir="auto"></span></header><div id="rows"></div>
  <footer><div contenteditable="true" style="width:300px;height:30px"></div><button aria-label="Send">Send</button></footer></div>
  <script>
    window.sent = []; window.opened = ''; window.played = 0; window.taken = 0; window.looking = false;
    document.hasFocus = () => looking; // whether you look at the page, whatever else is on this computer
    const chats = {}; let seq = 0;
    const silence = new Uint8Array(44 + 800); // a real sound, or its length stays unknown
    const wav = new DataView(silence.buffer);
    [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']].forEach(([at, text]) => [...text].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0))));
    [[4, 836], [16, 16], [24, 8000], [28, 8000], [40, 800]].forEach(([at, n]) => wav.setUint32(at, n, true));
    [[20, 1], [22, 1], [32, 1], [34, 8]].forEach(([at, n]) => wav.setUint16(at, n, true));
    silence.fill(128, 44);
    const box = document.querySelector('[contenteditable]');
    let part = null; // [from, to]: the page draws only the messages near the part you scrolled to
    const list = document.getElementById('rows');
    list.style.cssText = 'height:200px;overflow-y:auto';
    const draw = () => {
      document.querySelector('header span').textContent = opened;
      document.getElementById('rows').replaceChildren(...(chats[opened] || []).slice(...(part || [0])).map((m) => {
        const row = document.createElement('div');
        row.setAttribute('data-id', m.id.split('_')[2]); // as WhatsApp does: the rest is only in what React drew it from
        row['__reactFiber$test'] = { memoizedProps: {}, return: { memoizedProps: { msg: { type: m.length ? 'ptt' : 'chat', duration: 7, id: { id: m.id.split('_')[2], fromMe: m.id.startsWith('true'), toString: () => m.id } } } } };
        if (!m.length) {
          row.innerHTML = '<div data-pre-plain-text="[1:00] x: "><span class="selectable-text"></span></div><span>1:00 PM</span>';
          row.querySelector('.selectable-text').textContent = m.body;
          return row;
        }
        row.innerHTML = '<button><svg><title>ic-play-arrow-filled</title></svg></button><div></div><span>1:00 PM</span>';
        row.querySelector('div').textContent = m.length;
        if (m.stranger && !m.fetched) { // as from someone who isn't a contact: no length, and Download instead of Play
          row.querySelector('title').textContent = 'ic-download';
          row.querySelector('div').textContent = '';
          row.querySelector('button').onclick = () => { row.querySelector('button').remove(); if (m.stranger !== 'lost') setTimeout(() => { m.fetched = true; draw(); }, 500); };
          return row;
        }
        row.querySelector('button').onclick = () => {
          const player = new Audio();
          player.addEventListener('play', () => { played++; });
          player.src = URL.createObjectURL(new Blob([silence, '#' + m.sound], { type: 'audio/ogg; codecs=opus' }));
          // As WhatsApp's player: it waits until it knows how long the sound is.
          player.addEventListener('durationchange', () => player.play().catch((err) => { if (err.name === 'AbortError') taken++; }), { once: true });
          player.load();
        };
        return row;
      }));
      if (part) list.append(Object.assign(document.createElement('div'), { style: 'height:3000px' }));
      list.scrollTop = part ? 0 : list.scrollHeight;
    };
    window.scrolledTo = (...to) => { part = to.length ? to : null; draw(); };
    // Opening a chat makes it read: its notifications close, and the title's count goes down.
    const notes = {};
    const count = () => { const n = Object.values(notes).flat().length; document.title = (n ? '(' + n + ') ' : '') + 'Chat'; };
    window.open_ = (who) => { opened = who; draw(); const old = notes[who] || []; notes[who] = []; old.forEach((n) => n.close()); count(); };
    const add = (who, mine, more) => { const m = { id: mine + '_' + who.toLowerCase() + '@c.us_' + (++seq), ...more }; (chats[who] = chats[who] || []).push(m); if (who === opened) draw(); return m; };
    window.mine = (who, body) => add(who, true, { body });
    document.querySelector('button').onclick = () => { sent.push(opened + ': ' + box.innerText); add(opened, true, { body: box.innerText }); box.textContent = ''; };
    // quiet: an older message, nothing tells of it
    window.say = (who, body, { length = '', sound = '', quiet = false, stranger = '' } = {}) => {
      const m = add(who, false, { body, length, sound, stranger });
      if (quiet || (looking && who === opened)) return;
      const n = new Notification(who, { body: length ? '\\u{1F3A4} Voice message (' + length + ')' : body, tag: m.id });
      n.onclick = () => open_(who);
      (notes[who] = notes[who] || []).push(n); count();
    };
  </script>`;

let step = 'starting';
let state = async () => 'no window yet'; // what the Inbox shows, for a failure
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  step = what;
  for (let i = 0; i < 250; i++) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}: ${await state().catch((err) => err.message)}`);
}

const requests = [];
const service = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'test-model' }] }));
    const asked = JSON.parse(body);
    requests.push(asked);
    const last = asked.messages.at(-1).content;
    return res.end(JSON.stringify({ choices: [{ message: { content: last.includes('\u{1F3A4}') ? '[[HAND_OVER]]' : `Re: ${last.split('\n').join(' + ')}` }, finish_reason: 'stop' }] }));
  });
});
// Groq is answered here: nothing leaves this computer.
const recordings = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const { hostname } = new URL(url);
  if (hostname === 'api.groq.com') return groq(new Request(url, init));
  return hostname === '127.0.0.1' ? realFetch(url, init) : Promise.reject(new Error(`Not in a test: ${hostname}`));
};
async function groq(request) {
  if (request.headers.get('authorization') !== 'Bearer voice-key') return Response.json({}, { status: 401 });
  if (request.url.endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v3' }] });
  const form = await request.formData();
  const file = form.get('file');
  const sound = (await file.text()).split('#').pop();
  recordings.push({ url: request.url, model: form.get('model'), name: file.name, type: file.type, sound });
  if (sound === 'slow') await sleep(12500); // longer than it takes to notice that all was read
  return sound === 'noise' ? Response.json({ text: ' ' }) : Response.json({ text: `words of ${sound}` });
}

let page;
app.on('web-contents-created', (_e, contents) => { if (contents.getType() === 'webview') page = contents; });
app.whenReady().then(() => {
  session.fromPartition('persist:wa').protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }));
});
require('../../src/main.js');

async function run() {
  await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  const logged = [];
  win.webContents.on('console-message', (e) => { if (!e.message.startsWith('Electron Security Warning')) logged.push(e.message); });
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  state = async () => JSON.stringify({ inbox: await ui(`inbox.all().slice(-6).map((e) => [e.title, e.body, e.seen, e.open, e.agent, e.reply])`), page: await inPage('({ opened, looking, sent })'), logged });
  const inPage = (code) => page.executeJavaScript(code, true);
  const say = (...args) => inPage(`say(...${JSON.stringify(args)}); 0`);
  const sent = () => inPage('sent');
  const entry = (who) => ui(`(() => { const e = inbox.all().findLast((x) => x.title === '${who}'); return e ? { body: e.body, heard: e.heard, seen: e.seen, open: e.open, agent: e.agent, reply: e.reply && { state: e.reply.state, reason: e.reply.reason } } : null; })()`);
  await until('the page', () => page && inPage('Boolean(window.say)').catch(() => false));
  const r = {};

  await ui(`window.api.connectAgent({ service: 'other', address: 'http://127.0.0.1:${service.address().port}/v1', key: '' })`);
  await ui(`window.api.changeAgent('account', { id: 'wa', rules: { mode: 'auto' } })`);
  await until('the agent', () => ui(`agentView.ready && agentRules('wa').mode === 'auto'`));

  // Voice messages are left to you until you turn them on.
  await ui(`openInbox()`);
  await say('Zed', '', { length: '0:03', sound: 'zed' });
  await until('the hand-over', async () => (await entry('Zed'))?.agent?.state === 'handover');
  r.whenOff = { recordings: recordings.length, taken: await inPage('taken') };

  // In Settings, as a person would.
  await ui(`Settings.open('agent')`);
  const byId = (id) => `document.getElementById('${id}')`;
  await ui(`${byId('agent-voice-on')}.click()`);
  await until('the switch', () => ui(`agentView.voice.on && !${byId('agent-voice-service')}.closest('[hidden]')`));
  const connect = async (key) => {
    await ui(`(() => { const s = ${byId('agent-voice-service')}; s.value = 'groq'; s.dispatchEvent(new Event('change')); ${byId('agent-voice-key')}.value = '${key}'; [...s.closest('.agent-part').querySelectorAll('button')].find((b) => b.textContent === 'Connect').click(); })()`);
    return until('the service\u2019s answer', () => ui(`(() => { const t = ${byId('agent-voice-service')}.closest('.agent-part').querySelector('.agent-status').textContent; return /Connecting|Not connected/.test(t) ? '' : t; })()`));
  };
  r.wrongKey = await connect('wrong');
  r.rightKey = await connect('voice-key');
  r.saved = fs.readdirSync(DATA).filter((n) => /^agent\.json/.test(n) && fs.readFileSync(path.join(DATA, n), 'utf8').includes('voice-key'));

  // The right recording among several, taken without playing it.
  await ui(`openInbox()`);
  await say('Ann', '', { length: '0:05', sound: 'older', quiet: true });
  await say('Ann', '', { length: '0:05', sound: 'ann' });
  await say('Ann', '', { length: '0:05', sound: 'ann2' });
  await until('the answer to a voice message', async () => (await sent()).length);
  await until('its state', async () => (await entry('Ann')).reply?.state === 'sent');
  r.voice = { sent: await sent(), entry: await entry('Ann'), recordings: [...recordings], played: await inPage('played') };
  r.shown = await ui(`[...document.querySelectorAll('.agent-heard')].map((p) => p.textContent)`);
  await say('Nora', '', { length: '0:09', sound: 'noise' });
  await until('the one without words', async () => (await entry('Nora'))?.agent?.state === 'failed');
  r.noWords = (await entry('Nora')).agent.code;
  r.where = await ui(`[agentFailed('voice-get:no-message'), agentFailed('voice-get:<b>'), agentFailed('voice-off')]`);

  await inPage(`open_('Zed')`); // nothing else is unread
  await say('Sam', 'Are you there?');
  await say('Sam', '', { length: '0:08', sound: 'slow' });
  await until('the answer to one that took long to write down', async () => (await sent()).length === 2);
  r.slow = [(await sent())[1], (await entry('Sam')).seen];
  await inPage('sent.pop(); 0');
  await say('Uma', '', { length: '0:06', sound: 'uma', stranger: 'new' });
  await until('the answer to one that had to be downloaded', async () => (await sent()).length === 2);
  r.downloaded = (await sent())[1];
  await inPage('sent.pop(); 0');

  // The chat is open in front of you. Not answered until you turn that on.
  await ui(`document.hasFocus = () => true; activate('wa')`);
  await inPage(`window.__chatMgrIdle = () => 9000; looking = true; open_('Ann')`);
  await say('Ann', 'Are you there?');
  await sleep(2500);
  r.silent = (await entry('Ann')).body !== 'Are you there?';
  await ui(`${byId('agent-while-open')}.click()`);
  await until('that switch', () => ui('agentView.whileOpen'));
  await sleep(1500); // it starts from what is there
  await say('Ann', 'How much?');
  await until('the answer in the open chat', async () => (await sent()).length === 2);
  await until('its state', async () => (await entry('Ann')).reply?.state === 'sent');
  r.open = { sent: (await sent())[1], entry: await entry('Ann'), badge: await ui(`inbox.unseenCount()`) };
  await say('Ann', '', { length: '\u0660:\u0660\u0667', sound: 'open' });
  await until('the answer to a voice message there', async () => (await sent()).length === 3);
  r.openVoice = (await sent())[2];
  await say('Ann', '', { length: '0:07', sound: 'late', stranger: 'new' });
  await until('the answer to one there that had to be downloaded', async () => (await sent()).length === 4);
  r.openDownloaded = (await sent())[3];
  await inPage('sent.pop(); 0');

  // Scrolling through old messages brings no new ones.
  for (let i = 1; i <= 9; i++) await say('Old', `old ${i}`, { quiet: true });
  await inPage(`open_('Old'); scrolledTo(0, 3)`);
  await sleep(1300);
  await inPage(`scrolledTo(1, 6)`);
  await sleep(1300);
  await inPage(`scrolledTo()`);
  await sleep(1300);
  r.old = await entry('Old');
  await inPage(`open_('Ann')`);
  await sleep(1300);

  // You answer first, or have begun to.
  await say('Ann', 'And two?');
  await until('it to be heard of', async () => (await entry('Ann')).body === 'And two?');
  await inPage(`mine('Ann', 'I am here'); 0`);
  await until('the refusal', async () => (await entry('Ann')).reply?.state === 'failed');
  r.answered = (await entry('Ann')).reply.reason;
  await inPage(`document.querySelector('[contenteditable]').textContent = 'Let me'; 0`);
  await say('Ann', 'Three?');
  await until('the other refusal', async () => { const e = await entry('Ann'); return e.body === 'Three?' && e.reply?.state === 'failed'; });
  r.begun = [(await entry('Ann')).reply.reason, await inPage(`document.querySelector('[contenteditable]').textContent`)];
  await inPage(`document.querySelector('[contenteditable]').textContent = ''; 0`);

  // Another chat of the account waits until you have left the page alone for longer.
  await say('Ben', 'Hello');
  await until('its answer', async () => (await entry('Ben'))?.agent?.state === 'draft');
  await sleep(1500);
  r.waits = [(await sent()).length, await inPage('opened')];
  await inPage(`window.__chatMgrIdle = () => 61000; 0`);
  await until('the answer there', async () => (await sent()).length === 4);
  r.other = (await sent())[3];
  r.logged = logged;
  return r;
}

const tooLong = () => sleep(130000).then(() => { throw new Error(`Stuck after: ${step}`); });
app.whenReady().then(() => Promise.race([run(), tooLong()])).catch((err) => ({ error: `${err && err.stack}` })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
