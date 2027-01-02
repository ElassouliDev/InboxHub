// Run by agent.test.js in Electron: the real app, with a small stand-in page
// for the chat sites and a stand-in AI service on this computer.
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ACCOUNTS = [
  { id: 'wa', name: 'Shop', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
  { id: 'tg', name: 'Support', color: '#2AABEE', service: 'whatsapp', mutedUntil: 0 },
  { id: 'gm', name: 'Mail', color: '#EA4335', service: 'gmail', mutedUntil: 0 },
];
const DATA = process.env.CHAT_MANAGER_DATA;
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'accounts.json'), JSON.stringify(ACCOUNTS));

const PAGE = `<!doctype html><title>Chat</title><div id="main"><header><span dir="auto"></span></header><footer><div contenteditable="true" style="width:300px;height:30px"></div></footer></div>
  <button aria-label="Send">Send</button>
  <script>
    window.sent = []; window.opened = '';
    const box = document.querySelector('[contenteditable]');
    document.querySelector('button').onclick = () => { sent.push(opened + ': ' + box.innerText); box.textContent = ''; };
    window.say = (who, body, kind) => {
      const n = new Notification(who, { body, tag: kind === 'group' ? 'false_1@g.us_' + body : kind === 'direct' ? 'false_1@c.us_' + body : '' });
      n.onclick = () => { opened = who; document.querySelector('header span').textContent = who; };
    };
  </script>`;

let step = 'starting';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  step = what;
  if (process.env.AGENT_SHOTS) console.log(Math.round(performance.now() / 1000), what);
  for (let i = 0; i < 150; i++) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// Answers with what it was asked last, so the test sees what reached it.
const requests = [];
const service = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const reply = (v) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); };
    if (req.url === '/v1/models') return reply({ data: [{ id: 'test-model' }] });
    const asked = JSON.parse(body);
    requests.push(asked);
    const last = asked.messages.at(-1).content;
    const content = asked.messages[0].content.startsWith('You write a short report')
      ? JSON.stringify({ chats: JSON.parse(last).map((c) => ({ chat: c.chat, summary: `About ${c.name}`, ...(c.name === 'Ann' ? { details: [{ name: 'Budget', value: '<i>500</i>' }], missing: ['The logo'], next: 'Send the offer' } : {}), finished: [], tasks: c.name === 'Ann' ? ['Send <b>Ann</b> the offer'] : [] })) })
      : last.endsWith('Who waits?') ? 'Ann waits.\nBob too.'
      : last.includes('angry') ? '[[HAND_OVER]]' : `Re: ${last.split('\n').join(' + ')}`;
    return reply({ choices: [{ message: { content }, finish_reason: 'stop' }] });
  });
});

const pages = {};
app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  const acc = ACCOUNTS.find((a) => session.fromPartition(`persist:${a.id}`) === contents.session);
  if (acc) pages[acc.id] = contents;
});
app.whenReady().then(() => {
  for (const { id } of ACCOUNTS) {
    session.fromPartition(`persist:${id}`).protocol.handle('https', () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }));
  }
});
require('../../src/main.js');

async function run() {
  await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  const logged = [];
  win.webContents.on('console-message', (e) => logged.push(e.message));
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const say = (id, ...args) => pages[id].executeJavaScript(`say(...${JSON.stringify(args)}); 0`, true);
  const sent = (id) => pages[id].executeJavaScript('sent', true);
  for (const { id } of ACCOUNTS) await until(`${id}'s page`, () => pages[id] && pages[id].executeJavaScript('Boolean(window.say)').catch(() => false));
  await sleep(500);
  const note = (text) => ui(`(() => { const m = [...document.querySelectorAll('.inbox-msg')].find((x) => x.querySelector('.inbox-text').textContent === ${JSON.stringify(text)}); const n = m && m.querySelector('.agent-note'); return n ? n.innerText : ''; })()`);
  const press = (text, label) => ui(`(() => { const m = [...document.querySelectorAll('.inbox-msg')].find((x) => x.querySelector('.inbox-text').textContent === ${JSON.stringify(text)}); const b = [...m.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)}); b.click(); return true; })()`);
  const section = `document.getElementById('settings-agent')`;
  const click = (label) => ui(`[...${section}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const r = {};
  // AGENT_SHOTS=<folder>: pictures to look at. Not in a normal run: a covered window may never give one.
  const shot = async (name) => {
    if (!process.env.AGENT_SHOTS) return;
    win.moveTop();
    await Promise.race([ui(`new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(0))))`), sleep(1000)]); // what was just changed is drawn
    await sleep(300);
    const picture = await Promise.race([win.webContents.capturePage(), sleep(4000)]);
    if (picture) fs.writeFileSync(path.join(process.env.AGENT_SHOTS, `${name}.png`), picture.toPNG());
  };

  // Off until it is set up.
  await say('wa', 'Zoe', 'before', 'direct');
  await ui(`Settings.open('agent')`);
  await sleep(300);
  r.accountsListed = await ui(`${section}.querySelectorAll('.agent-account').length`);

  // Connect.
  // Typing finds a service in the list.
  const type = (text, key = '') => ui(`(() => { const i = document.querySelector('#agent-service input'); i.focus(); i.value = '${text}'; i.dispatchEvent(new Event('input')); if ('${key}') i.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true })); })()`);
  const listed = () => ui(`[...document.querySelectorAll('#agent-service [role="option"]')].map((o) => o.textContent)`);
  await type('gem');
  r.searched = await listed();
  await type('');
  r.services = (await listed()).length;
  await shot('services');
  await type('another', 'Enter');
  r.picked = await ui(`document.getElementById('agent-service').value`);
  await ui(`(() => { ${section}.querySelector('input[type="text"]').value = 'http://127.0.0.1:${service.address().port}/v1'; })()`);
  await click('Connect');
  r.connected = await until('the connection', () => ui('agentView.ready && agentView.model'));

  // The teaching chat.
  const talk = (text) => ui(`${section}.querySelector('.agent-talk ~ .reply-field textarea').value = ${JSON.stringify(text)}`);
  await talk('How much?');
  await click('Ask as a client');
  r.tried = await until('the answer', () => ui(`(${section}.querySelector('.agent-bubble.agent .set-btn') && ${section}.querySelector('.agent-bubble.agent').firstChild.data) || ''`));
  await click('Correct it');
  await ui(`${section}.querySelector('.agent-bubble textarea').value = 'It is 50'`);
  await click('Remember this answer');
  await until('the lesson', () => ui('agentView.lessons.length === 1'));
  await talk('Never give discounts');
  await click('Save as a rule');
  await until('the rule', () => ui('agentView.lessons.length === 2'));

  // Choose the accounts as a person would.
  const choose = (id, mode) => ui(`(() => { const s = document.getElementById('agent-mode-${id}'); s.value = '${mode}'; s.dispatchEvent(new Event('change')); })()`);
  await choose('wa', 'draft');
  await until('draft', () => ui(`agentRules('wa').mode === 'draft'`));
  await choose('tg', 'auto');
  await sleep(300);
  r.askedFirst = await ui(`agentRules('tg').mode + document.getElementById('dlg').open`);
  await ui(`document.getElementById('dlg-ok').click()`);
  await until('automatic', () => ui(`agentRules('tg').mode === 'auto'`));
  await shot('settings');

  // Draft: two quick messages get one answer, which waits.
  await ui('openInbox()');
  await say('wa', 'Ann', 'Hello', 'direct');
  await say('wa', 'Ann', 'Price?', 'direct');
  await say('wa', 'Family', 'dinner', 'group');
  await say('wa', 'Who', 'hm', '');
  await say('wa', 'Bob', 'I am angry', 'direct');
  await until('the draft', async () => (await note('Price?')).includes('Re:'));
  await until('the hand-over', async () => (await note('I am angry')).includes('left this one'));
  r.draft = await note('Price?');
  r.group = await note('dinner');
  r.unknown = await note('hm');
  r.sentBefore = await sent('wa');
  r.lessonsSent = ['Never give discounts', 'Owner: It is 50'].every((x) => requests.at(-1).messages[0].content.includes(x));
  await sleep(300);
  await shot('inbox');
  await press('Price?', 'Send');
  await until('the draft to go', async () => (await sent('wa')).length);
  r.sentAfter = await sent('wa');

  // The answer that went out is part of the conversation; a name can be added.
  await say('wa', 'Ann', 'Thanks', 'direct');
  await until('the next draft', async () => (await note('Thanks')).includes('Re:'));
  r.turns = requests.at(-1).messages.slice(1).map((m) => `${m.role}: ${m.content}`);
  await press('hm', 'Always answer this chat');
  await until('the listed chat', async () => (await note('hm')).includes('Re:'));
  r.always = await ui(`agentRules('wa').always`);

  // Automatic: sent by itself, not in an account that is being used.
  await say('tg', 'Cat', 'Open?', 'direct');
  await until('the automatic answer', async () => (await sent('tg')).length);
  r.auto = await sent('tg');
  await until('its note', async () => (await note('Open?')).includes('Written by'));
  await say('tg', 'Dan', 'Seen', 'direct');
  await until('the one being written', async () => (await note('Seen')).includes('writing'));
  await ui(`inbox.markSeen(inbox.all())`);
  await until('the answer to it', async () => (await note('Seen')).includes('Re:'));
  await sleep(1500);
  r.leftToMe = (await sent('tg')).length;

  // Mail: nothing is written until you ask, and then only to copy.
  const mail = ACCOUNTS.find((a) => a.service === 'gmail').id;
  await ui(`window.api.changeAgent('account', { id: '${mail}', rules: { mode: 'draft' } })`);
  await say(mail, 'Eve', 'Offer', '');
  r.mail = await until('the mail', () => note('Offer'));
  await press('Offer', 'Suggest a reply');
  r.mailDraft = await until('the mail\'s draft', async () => { const n = await note('Offer'); return n.includes('Re:') && n; });
  await shot('mail');

  // Its page: what was left for you, and a way to answer it.
  const page = (id) => ui(`document.getElementById('${id}').innerText`);
  const pressIn = (id, label) => ui(`[...document.querySelectorAll('#${id} button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  await say('wa', 'Bob', 'So angry', 'direct');
  await until('the button to count it', () => ui(`document.getElementById('agent-badge').textContent === '1'`));
  await ui(`document.getElementById('agent-btn').click()`);
  r.pages = await ui(`[isAgentPageOpen(), isInboxOpen(), isPageOpen(), document.querySelectorAll('webview.active').length]`);
  r.today = await page('agent-today');
  await shot('today');
  await pressIn('agent-today', 'Reply');
  r.replying = await ui(`[isAgentPageOpen(), isInboxOpen(), inbox.get(inboxReplyTo).body]`);
  await ui(`document.getElementById('agent-btn').click()`);

  // A report.
  await pressIn('agent-today', 'Go to the reports');
  await ui(`document.getElementById('report-make').click()`);
  await until('the report', () => ui(`!document.getElementById('report-make').disabled && document.querySelectorAll('#report-body .report-tasks li').length`));
  r.report = await page('report-body');
  r.reportMarkup = await ui(`document.querySelectorAll('#report-body .report-chat b').length`);
  const material = requests.at(-1).messages.at(-1).content;
  r.reportReads = { ann: material.includes('Re: Hello + Price?'), group: material.includes('dinner') };
  r.days = await ui(`document.querySelectorAll('.report-day').length`);
  await shot('report');
  await ui(`document.getElementById('agent-tab-today').click()`);
  await ui(`document.querySelector('#agent-today .report-tasks input').click()`);
  await until('the tick', () => ui('agentView.tasks.some((t) => t.done)'));
  r.tasks = await page('agent-today');
  await shot('tasks');

  // Ask AI, sent with Enter.
  r.sentBeforeAsking = (await sent('wa')).length + (await sent('tg')).length;
  await ui(`document.getElementById('agent-tab-ask').click(); document.getElementById('ask-text').value = 'Who waits?'; document.getElementById('ask-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  await until('the AI in its chat', () => ui(`document.querySelector('#ask-talk .agent .set-btn') !== null`));
  r.ask = await ui(`[...document.querySelectorAll('#ask-talk .agent-bubble')].map((b) => b.firstChild.textContent)`);
  const askedOf = requests.at(-1).messages.at(-1).content;
  r.askReads = { ann: askedOf.includes('Re: Hello + Price?'), group: askedOf.includes('dinner') };
  r.sentByAsking = (await sent('wa')).length + (await sent('tg')).length;
  await shot('ask');

  // A locked account is not on it; the page closes with Escape, and its button goes with the agent.
  await ui(`document.getElementById('agent-tab-today').click(); lockedAccounts = new Set(['wa']); renderAgentPage()`);
  r.locked = [await page('agent-today'), await ui(`document.getElementById('ask-talk').childElementCount + document.getElementById('agent-badge').textContent`)];
  await ui(`lockedAccounts = new Set(); renderAgentPage(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  r.closed = await ui(`[isPageOpen(), document.querySelectorAll('webview.active').length]`);
  const before = await ui(`JSON.stringify(agentView.accounts)`);
  for (const id of Object.keys(JSON.parse(before))) await ui(`window.api.changeAgent('account', { id: '${id}', rules: { mode: 'off' } })`);
  await until('the button to go', () => ui(`document.getElementById('agent-btn').hidden`));
  await ui(`Settings.open('agent')`);
  await sleep(200);
  await click('Open the agent\u2019s page');
  r.whenOff = await ui(`[isAgentPageOpen(), !document.getElementById('agent-off').hidden]`);
  for (const [id, rules] of Object.entries(JSON.parse(before))) await ui(`window.api.changeAgent('account', ${JSON.stringify({ id, rules })})`);
  await until('the button again', () => ui(`!document.getElementById('agent-btn').hidden`));

  // Arabic, where it stands.
  await ui(`Settings.open('agent')`);
  await ui(`window.api.setSetting('language', 'ar')`);
  await until('Arabic', () => ui(`document.documentElement.dir === 'rtl' && ${section}.querySelector('h2').textContent !== 'AI agent'`));
  await sleep(300);
  await shot('arabic');
  await ui(`openAgentPage()`);
  r.arabic = await page('agent-page');
  await shot('arabic-today');
  await ui(`document.getElementById('agent-tab-reports').click()`);
  await shot('arabic-reports');

  r.logged = logged;
  r.saved = fs.readdirSync(DATA).filter((n) => /\.(json|bak)$/.test(n) && /angry|dinner/.test(fs.readFileSync(path.join(DATA, n), 'utf8')));
  return r;
}

// Something that never answers ends the test at once, and says where.
const tooLong = () => sleep(75000).then(() => { throw new Error(`Stuck after: ${step}`); });
app.whenReady().then(() => Promise.race([run(), tooLong()])).catch((err) => ({ error: String(err && err.stack) })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
