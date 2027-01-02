// Run by agent-past.test.js in Electron: the real app, with a stand-in for
// WhatsApp whose chat list draws only the rows in view, as WhatsApp's does, and
// which never tells of the messages in it; and a stand-in for the AI service.
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DATA = process.env.CHAT_MANAGER_DATA;
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'accounts.json'), JSON.stringify([{ id: 'wa', name: 'Shop', color: '#25D366', service: 'whatsapp', mutedUntil: 0 }]));

const PAGE = `<!doctype html><title>Chat</title>
  <div id="pane-side" style="height:300px;width:300px;overflow-y:auto"><div id="all" style="position:relative"></div></div>
  <div id="main"><header><span dir="auto"></span></header><div id="rows" style="height:200px;overflow-y:auto"></div>
  <footer><div contenteditable="true" style="width:300px;height:30px"></div><button aria-label="Send">Send</button></footer></div>
  <script>
    window.sent = []; window.openings = [];
    let opened = null; let seq = 0;
    const chats = []; // { name, id, group, unread, messages }
    const side = document.getElementById('pane-side');
    const box = document.querySelector('[contenteditable]');
    const span = (text, title) => { const s = document.createElement('span'); s.textContent = text; if (title !== undefined) s.title = title; return s; };
    const drawList = () => {
      const all = document.getElementById('all');
      all.style.height = chats.length * 72 + 'px';
      const from = Math.floor(side.scrollTop / 72);
      all.replaceChildren(...chats.slice(from, from + 6).map((c, i) => {
        const row = document.createElement('div');
        row.setAttribute('role', 'row');
        row.style.cssText = 'position:absolute;height:72px;width:280px;top:' + (from + i) * 72 + 'px';
        const last = c.messages[c.messages.length - 1];
        const said = span('', last.body);
        if (last.mine) { const icon = document.createElement('i'); icon.innerHTML = '<svg><title>wds-ic-read</title></svg>'; said.append(icon); }
        if (c.group && !last.mine) said.append(span('Someone'), span(':\\u00a0'));
        said.append(span(last.body));
        row.append(span(c.name, c.name), span('1:00 PM'), said);
        if (c.unread) { const n = span(String(c.unread)); n.setAttribute('aria-label', c.unread + ' unread messages'); row.append(n); }
        row.onclick = () => openChat(c);
        return row;
      }));
    };
    side.onscroll = drawList;
    const draw = () => {
      drawList();
      if (!opened) return;
      document.querySelector('header span').textContent = opened.name;
      document.getElementById('rows').replaceChildren(...opened.messages.map((m) => {
        const row = document.createElement('div');
        row.setAttribute('data-id', m.id.split('_')[2]); // as WhatsApp does: the rest is only in what React drew it from
        row['__reactFiber$test'] = { memoizedProps: {}, return: { memoizedProps: { values: { id: { id: m.id.split('_')[2], fromMe: m.id.startsWith('true'), toString: () => m.id } } } } };
        if (m.length) {
          row.innerHTML = '<button><svg><title>ic-play-arrow-filled</title></svg></button><div></div>';
          row.querySelector('div').textContent = m.length;
        } else {
          row.innerHTML = '<div data-pre-plain-text="[1:00] x: "><span class="selectable-text"></span></div>';
          row.querySelector('.selectable-text').textContent = m.body;
        }
        return row;
      }));
    };
    const openChat = (c) => { openings.push(c.id); setTimeout(() => { opened = c; c.unread = 0; draw(); }, 300); };
    const message = (c, mine, body, length) => ({ id: mine + '_' + c.id + '_' + (++seq), mine, body, length });
    // said: 'me: ...' is yours, anything else the client's
    window.chat = (name, said, { unread = 0, group = false } = {}) => {
      const c = { name, group, unread, id: (chats.length + 100) + (group ? '@g.us' : '@c.us') };
      c.messages = said.map((t) => message(c, t.startsWith('me: '), t.replace('me: ', '')));
      chats.push(c);
    };
    // A message no notification tells of; its chat goes to the top, as in WhatsApp.
    window.quietly = (name, body) => {
      const c = chats.find((x) => x.name === name);
      c.messages.push(message(c, false, body)); c.unread += 1;
      chats.splice(chats.indexOf(c), 1); chats.unshift(c);
      draw();
    };
    window.ready = draw;
    window.openNow = () => opened && opened.name;
    window.scrolled = () => side.scrollTop;
    window.scrollSide = (to) => { side.scrollTop = to; };
    document.querySelector('button').onclick = () => { sent.push(opened.name + ': ' + box.innerText); opened.messages.push(message(opened, true, box.innerText)); box.textContent = ''; draw(); };
  </script>`;

let step = 'starting';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  step = what;
  for (let i = 0; i < 250; i++) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const requests = [];
const service = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'test-model' }] }));
    const asked = JSON.parse(body);
    requests.push(asked.messages.filter((m) => m.role !== 'system').map((m) => `${m.role}: ${m.content}`));
    return res.end(JSON.stringify({ choices: [{ message: { content: `Re: ${asked.messages.at(-1).content.split('\n').join(' + ')}` }, finish_reason: 'stop' }] }));
  });
});
// Nothing leaves this computer.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (new URL(url).hostname === '127.0.0.1' ? realFetch(url, init) : Promise.reject(new Error(`Not in a test: ${url}`)));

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
  win.webContents.on('console-message', (e) => logged.push(e.message));
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const inPage = (code) => page.executeJavaScript(code, true);
  const entries = (who) => ui(`inbox.all().filter((x) => x.title === '${who}').sort((a, b) => a.key - b.key).map((e) => ({ body: e.body, seen: e.seen, earlier: e.earlier, kind: e.kind, state: e.agent && e.agent.state, text: e.agent && e.agent.text, reply: e.reply && e.reply.state }))`);
  const last = async (who) => (await entries(who)).at(-1) || {};
  const card = `[...document.querySelectorAll('#agent-page .agent-card')].find((c) => c.querySelector('h2').textContent === 'Earlier messages')`;
  const press = (label) => ui(`[...${card}.querySelectorAll('button')].find((b) => b.textContent === '${label}').click()`);
  await until('the page', () => page && inPage('Boolean(window.ready)').catch(() => false));
  const r = {};

  await inPage(`
    chat('Ann', ['Hi', 'me: Hello Ann', 'How much is it?', 'And delivery?'], { unread: 2 });
    chat('Done', ['Thanks', 'me: Bye']);
    chat('Sam', ['One']); chat('Sam', ['Two']);
    chat('Family', ['Dinner?'], { unread: 1, group: true });
    for (let i = 1; i <= 14; i++) chat('Filler ' + i, ['me: ok']);
    chat('Private', ['Secret']);
    chat('Ben', ['Do you ship?']);
    ready(); scrollSide(150); 0`);
  await ui(`window.api.connectAgent({ service: 'other', address: 'http://127.0.0.1:${service.address().port}/v1', key: '' })`);
  await ui(`window.api.changeAgent('account', { id: 'wa', rules: { mode: 'auto', never: ['Private'] } })`);
  await until('the agent', () => ui(`agentView.ready && agentRules('wa').mode === 'auto'`));

  // ---------- "Find unanswered messages" ----------
  await ui(`document.getElementById('agent-btn').click()`);
  await until('the card', () => ui(`Boolean(${card})`));
  await press('Find unanswered messages');
  await until('the list', () => ui(`Boolean(${card}.querySelector('.past-list'))`));
  r.found = await ui(`[...${card}.querySelectorAll('.past-list li')].map((li) => [...li.querySelector('.past-text').children].map((x) => x.textContent))`);
  r.scroll = await inPage('Math.round(scrolled())');
  r.openedBySearch = await inPage('openings.length');
  r.writeOff = await ui(`${card}.querySelector('.agent-send').disabled`);
  await ui(`[...${card}.querySelectorAll('.past-list li')].filter((li) => /^(Ann|Ben)/.test(li.textContent)).length`);
  for (const who of ['Ann', 'Ben']) await ui(`[...${card}.querySelectorAll('.past-list li')].find((li) => li.querySelector('b').textContent === '${who}').querySelector('input').click()`);
  if (process.env.SHOT) { await sleep(300); fs.writeFileSync(process.env.SHOT, (await win.webContents.capturePage()).toPNG()); }
  await press('Write drafts for 2 chats');
  await until('the end', () => ui(`/were read/.test(${card}.textContent)`));
  r.drafts = { ann: await entries('Ann'), ben: await entries('Ben'), requests: [...requests], opened: await inPage('openings') };
  await sleep(6000); // longer than an automatic answer takes
  r.sentByItself = await inPage('sent');
  r.unseen = await ui('inbox.unseenCount()');

  // Sending a draft opens its chat again.
  await ui(`(() => { const e = inbox.all().findLast((x) => x.title === 'Ann'); agentSend(e, e.agent.text); })()`);
  await until('the answer', async () => (await last('Ann')).reply === 'sent');
  r.sent = await inPage('sent');

  // ---------- the internet goes and comes back ----------
  // The waits between two looks, shorter.
  await ui(`(() => { const wait = window.setTimeout; window.setTimeout = (run, ms, ...a) => wait(run, ms === MISSED_CHECK_MS ? 300 : ms, ...a); })()`);
  const away = async (hours, meanwhile) => {
    await inPage('scrollSide(0)'); await sleep(200);
    await ui(`(() => { const now = Date.now; Date.now = () => now() - ${hours} * 3600000; window.dispatchEvent(new Event('offline')); Date.now = now; })()`);
    await until('the look before', () => ui(`missedFrom.has('wa')`));
    await inPage(meanwhile);
    await ui(`window.dispatchEvent(new Event('online'))`);
    await until('the look after', () => ui(`!missedFrom.has('wa')`));
  };
  await inPage('openings.length = 0');
  await away(0, `quietly('Done', 'One more thing'); quietly('Family', 'Hello?'); quietly('Private', 'Psst'); 0`);
  await until('the automatic answer', async () => (await last('Done')).reply === 'sent');
  r.short = { entry: await last('Done'), sent: (await inPage('sent')).slice(1), opened: (await inPage('openings')).filter((id, i, all) => all.indexOf(id) === i), asked: requests.at(-1) };

  await away(3, `quietly('Filler 1', 'Late question'); 0`);
  await until('the draft', async () => (await last('Filler 1')).state === 'draft');
  await sleep(6000);
  r.long = { entry: await last('Filler 1'), sent: (await inPage('sent')).length };

  // Turned off in Settings.
  await ui(`Settings.open('agent')`);
  r.onAtFirst = await ui(`document.getElementById('agent-missed').checked`);
  await ui(`document.getElementById('agent-missed').click()`);
  await until('the switch', () => ui('agentView.missed === false'));
  await ui(`window.dispatchEvent(new Event('offline'))`);
  await sleep(1000);
  r.off = await ui(`missedFrom.size`);
  r.logged = logged;
  return r;
}

const tooLong = () => sleep(100000).then(() => { throw new Error(`Stuck after: ${step}`); });
app.whenReady().then(() => Promise.race([run(), tooLong()])).catch((err) => ({ error: `${step}: ${err && err.stack}` })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
