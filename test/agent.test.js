// The AI agent without the app: where it may answer, what it learns from a
// chat, how it talks to the AI services, and what it keeps.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { decide, turnsOf, cleanAnswer, cleanRules } = require('../src/agent-rules');
const { readChat, namesIn, exchangesOf, withoutDetails } = require('../src/agent-learn');
const { createAi, cleanAddress, HAND_OVER } = require('../src/agent-ai');
const { systemText } = require('../src/agent-prompt');
const { reportInput, readReport } = require('../src/agent-report');
const { setUpAgent } = require('../src/agent-main');
const { loadPreload } = require('./helpers/preload');

test('the agent answers only in the chats that were chosen', () => {
  const rules = { mode: 'draft', kinds: ['direct'], always: ['Big  Client'], never: ['Mum'] };
  const mode = (chat, kind, r = rules) => decide(r, { chat, kind }).mode;
  assert.equal(mode('Ann', 'direct'), 'draft');
  assert.equal(mode('Family', 'group'), 'off');
  assert.deepEqual(decide(rules, { chat: 'Who', kind: '' }), { mode: 'off', why: 'unknown' });
  assert.equal(mode('\u2068big client\u2069', 'group'), 'draft');
  assert.equal(mode('mum', 'direct'), 'off');
  assert.equal(mode('Mum', 'direct', { ...rules, always: ['Mum'] }), 'off'); // never wins
  assert.equal(mode('', '', { ...rules, always: [''] }), 'off');
  for (const r of [undefined, null, {}, { mode: 'AUTO' }, { mode: 1, kinds: 'direct' }]) assert.equal(decide(r, { chat: 'Ann', kind: 'direct' }).mode, 'off');
  assert.deepEqual(cleanRules({ mode: 'auto', kinds: ['x', 'group'], always: ['A', ' a ', 5, ''] }), { mode: 'auto', kinds: ['group'], always: ['A'], never: [] });
});

test('the kind of a chat is only said when the service makes it clear', () => {
  const { chatNames } = loadPreload();
  const about = (host, title, tag) => chatNames(host).about(title, tag);
  assert.deepEqual(about('web.whatsapp.com', 'Ann', 'false_4917000@c.us_3EB0'), { name: 'Ann', kind: 'direct' });
  assert.deepEqual(about('web.whatsapp.com', 'Family', 'false_120363@g.us_3EB0_4917000@c.us'), { name: 'Family', kind: 'group' });
  assert.deepEqual(about('web.whatsapp.com', 'Ann', 'x'), { name: 'Ann', kind: '' });
  assert.deepEqual(about('app.slack.com', 'New message from Ann in #general'), { name: 'general', kind: 'channel' });
  assert.deepEqual(about('app.slack.com', 'New message from Ann'), { name: 'Ann', kind: 'direct' });
  assert.deepEqual(about('web.telegram.org', 'Ann'), { name: 'Ann', kind: '' });
  assert.deepEqual(about('discord.com', 'Ann (#general)'), { name: '', kind: '' });
});

test('a conversation has the client\u2019s messages and only the answers that went out', () => {
  const entries = [
    { key: 1, at: 1, body: 'Hi', reply: null }, { key: 2, at: 2, body: 'Price?', reply: { state: 'sent', text: '5' } },
    { key: 3, at: 3, body: 'And two?', reply: { state: 'failed', text: 'never sent' } }, { key: 4, at: 4, body: 'Hello?', reply: null }, { key: 5, at: 5, body: 'later' },
  ];
  assert.deepEqual(turnsOf(entries, entries[3]), [{ role: 'client', text: 'Hi\nPrice?' }, { role: 'me', text: '5' }, { role: 'client', text: 'And two?\nHello?' }]);
  assert.equal(cleanAnswer('"Yes,\n\n we do."\n'), 'Yes, we do.');
});

test('exported chats are read, in English and in Arabic', () => {
  const android = readChat('31/12/2025, 21:05 - Messages are end-to-end encrypted.\n31/12/2025, 21:05 - Ann: Hi: how much?\nfor two\n31/12/2025, 9:06\u202fPM - Me: 50\n31/12/2025, 21:07 - Ann: <Media omitted>\n');
  assert.deepEqual(android, [{ from: 'Ann', text: 'Hi: how much?\nfor two' }, { from: 'Me', text: '50' }]);
  assert.deepEqual(readChat('\u200e[12/31/25, 9:05:12 PM] Ann: Hi\r\n[12/31/25, 9:05:20 PM] Me: Hello\r\n'), [{ from: 'Ann', text: 'Hi' }, { from: 'Me', text: 'Hello' }]);
  assert.deepEqual(readChat('\u0663\u0661/\u0661\u0662/\u0662\u0660\u0662\u0665\u060c \u0669:\u0660\u0665 \u0645 - \u0633\u0627\u0631\u0629: \u0645\u0631\u062d\u0628\u0627'), [{ from: '\u0633\u0627\u0631\u0629', text: '\u0645\u0631\u062d\u0628\u0627' }]);
  const telegram = JSON.stringify({ messages: [{ type: 'service', from: 'x' }, { type: 'message', from: 'Ann', text: ['see ', { type: 'link', text: 'a.com' }] }] });
  assert.deepEqual(readChat(telegram), [{ from: 'Ann', text: 'see a.com' }]);
  for (const junk of ['', 'just some text: here', '{broken', '{"messages":5}']) assert.deepEqual(readChat(junk), []);
});

test('examples hold answers, without names and numbers', () => {
  const messages = [['Me', 'old'], ['Ann', 'Hi'], ['Ann', 'call +49 170 1234567 or a@b.com'], ['Me', 'ok'], ['Me', 'it is 50'], ['Ann', 'unanswered']].map(([from, text]) => ({ from, text }));
  assert.deepEqual(namesIn(messages), ['Me', 'Ann']);
  assert.deepEqual(exchangesOf(messages, 'Me'), [{ client: 'Hi\ncall [number] or [email]', me: 'ok\nit is 50' }]);
  assert.equal(withoutDetails('Costs 1200 on 31/12'), 'Costs 1200 on 31/12');
});

test('what it was taught is in its instructions', () => {
  const text = systemText({ info: 'Open 9 to 5', lessons: [{ rule: 'No discounts' }, { ask: 'Where?', answer: 'Gaza' }], examples: [{ pairs: [{ client: 'old', me: 'o' }, { client: 'new', me: 'n' }] }], savedReplies: [{ title: 'Thanks', text: 'Thank\nyou' }] });
  for (const part of ['Open 9 to 5', '- No discounts', 'Client: Where?\nOwner: Gaza', '- Thanks: Thank you', HAND_OVER]) assert.ok(text.includes(part), part);
  assert.ok(text.indexOf('Client: new') < text.indexOf('Client: old'));
  const small = systemText({ examples: [{ pairs: Array.from({ length: 500 }, () => ({ client: 'x'.repeat(100), me: 'y' })) }] }, { room: 1000 });
  assert.ok(small.length < 4500);
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const asked = { system: 'S', now: 'N', turns: [{ role: 'client', text: 'Hi' }, { role: 'me', text: 'Hello' }, { role: 'client', text: 'Price?' }] };

test('Claude is asked with the person\u2019s own key, at its own address', async (t) => {
  for (const [name, value] of [['ANTHROPIC_BASE_URL', 'https://elsewhere.example'], ['ANTHROPIC_AUTH_TOKEN', 'other']]) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  let sent;
  let stop = 'end_turn';
  const ai = createAi({ fetch: async (url, init) => {
    sent = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
    return json({ type: 'message', role: 'assistant', model: 'm', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'It is 50.' }], stop_reason: stop, usage: {} });
  } });
  const connection = { service: 'claude', key: 'my-key' };
  assert.equal(await ai.write(connection, { model: 'claude-opus-5-6', ...asked }), 'It is 50.');
  assert.equal(new URL(sent.url).origin, 'https://api.anthropic.com');
  assert.ok([sent.headers.get('x-api-key'), sent.headers.get('authorization')].includes('Bearer my-key'));
  assert.ok(![...sent.headers.values()].some((v) => v.includes('other')));
  assert.equal(sent.body.fallbacks, 'default');
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  await ai.write(connection, { model: 'claude-haiku-4-5', ...asked });
  assert.equal(sent.body.fallbacks, undefined);
  assert.equal(sent.body.output_config, undefined);
  stop = 'refusal';
  assert.equal(await ai.write(connection, { model: 'claude-opus-5-6', ...asked }), HAND_OVER);
  stop = 'max_tokens';
  await assert.rejects(ai.write(connection, { model: 'claude-opus-5-6', ...asked }), { code: 'cut' });
  const refused = createAi({ fetch: async () => json({ type: 'error', error: { type: 'authentication_error', message: 'no' } }, 401) });
  await assert.rejects(refused.models(connection), { code: 'key' });
});

test('OpenAI and services like it', async () => {
  let sent;
  let answer = { choices: [{ message: { content: '<think>hm</think>50' }, finish_reason: 'stop' }] };
  const ai = createAi({ fetch: async (url, init) => { sent = { url, ...init }; return init.method === 'GET' ? json({ data: [{ id: 'chat-b' }, { id: 'text-embed' }, { id: 'chat-a' }] }) : json(answer); } });
  const local = { service: 'other', address: 'http://localhost:11434/v1', key: '' };
  assert.deepEqual(await ai.models(local), ['chat-a', 'chat-b']);
  assert.equal(await ai.write(local, { model: 'chat-a', ...asked }), '50');
  assert.equal(sent.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(sent.headers.authorization, undefined);
  assert.equal(sent.redirect, 'error');
  await ai.write({ service: 'openai', key: 'k' }, { model: 'chat-a', ...asked });
  assert.equal(sent.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(sent.headers.authorization, 'Bearer k');
  answer = { choices: [{ message: { content: 'half' }, finish_reason: 'length' }] };
  await assert.rejects(ai.write(local, { model: 'chat-a', ...asked }), { code: 'cut' });
  answer = {};
  await assert.rejects(ai.write(local, { model: 'chat-a', ...asked }), { code: 'service' });
  const away = createAi({ fetch: async () => { throw new TypeError('no network'); } });
  await assert.rejects(away.write(local, { model: 'chat-a', ...asked }), { code: 'offline' });
});

test('a key is never sent in the clear, except on this computer', () => {
  assert.equal(cleanAddress(' http://localhost:11434/v1/ '), 'http://localhost:11434/v1');
  assert.equal(cleanAddress('https://ai.example/v1/chat/completions'), 'https://ai.example/v1');
  assert.equal(cleanAddress('http://127.0.0.1:1234'), 'http://127.0.0.1:1234');
  for (const bad of ['http://ai.example/v1', 'http://localhost.example', 'https://me:pw@ai.example', 'file:///x', 'nonsense', '', null]) assert.equal(cleanAddress(bad), '', String(bad));
});

test('only what was asked for comes out of a report', () => {
  const chats = [
    { accountId: 'a', chat: 'Ann', lines: [{ role: 'client', text: 'Hi' }], open: [{ id: 't1', text: 'Call' }, { id: 't2', text: 'Mail' }], done: [] },
    { accountId: 'a', chat: 'Empty', lines: [], open: [], done: [] },
    { accountId: 'b', chat: 'Bob', lines: [{ role: 'client', text: 'Yo' }], open: [], done: [] },
  ];
  const { text, used } = reportInput(chats, 10000);
  assert.deepEqual(JSON.parse(text).map((c) => c.name), ['Ann', 'Bob']);
  const report = readReport('Here: {"chats":[{"chat":1,"summary":"S","details":[{"name":"Phone","value":5990},{"name":"","value":"x"},7],"missing":["The size",3],"next":"Call Ann","finished":[2,9,"1"],"tasks":["Pay",5,""]},{"chat":1,"summary":"again"},{"chat":7},{"chat":2,"summary":"B"}]} ok', used);
  assert.deepEqual(report, [{ accountId: 'a', chat: 'Ann', summary: 'S', details: [{ name: 'Phone', value: '5990' }], missing: ['The size'], next: 'Call Ann', finished: ['t2'], tasks: ['Pay'] }, { accountId: 'b', chat: 'Bob', summary: 'B', details: [], missing: [], next: '', finished: [], tasks: [] }]);
  for (const bad of ['', 'no', '{}', '{"chats":{}}']) assert.equal(readReport(bad, used), null);
  assert.equal(reportInput(chats, JSON.stringify(JSON.parse(text)[0]).length + 10).used.length, 1);
});

// The main process's side, with stand-ins for Electron and the AI service.
function agentIn(t, { encrypts = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inboxhub-agent-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const win = { webContents: {} };
  const world = { dir, file: path.join(dir, 'agent.json'), asked: [], answer: 'Fine', at: 1e12, accounts: ['a', 'b'] };
  const start = () => {
    const handlers = {};
    world.agent = setUpAgent({
      file: world.file,
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      dialog: {},
      safeStorage: { isAsyncEncryptionAvailable: async () => encrypts, encryptStringAsync: async (s) => Buffer.from([...s].reverse().join('')), decryptStringAsync: async (b) => ({ result: [...b.toString()].reverse().join('') }) },
      getWindow: () => win,
      send: () => {},
      isAccount: (id) => world.accounts.includes(id),
      savedReplies: () => [],
      localVoice: world.localVoice,
      now: () => world.at,
      ai: {
        models: async (c) => { world.asked.push(c); return ['claude-opus-5-6', 'm2']; },
        hear: async (c, r) => { world.asked.push({ ...c, ...r }); return world.words; },
        write: async (c, r) => { world.asked.push({ ...c, ...r }); return world.answer; },
      },
    });
    world.call = async (channel, ...args) => handlers[`agent:${channel}`]({ sender: win.webContents }, ...args);
    world.handlers = handlers;
  };
  start();
  return Object.assign(world, { start });
}

test('the key is kept encrypted, and goes only where it was entered for', async (t) => {
  const w = agentIn(t);
  assert.deepEqual(await w.call('connect', { service: 'claude', key: '' }), { error: 'no-key' });
  const view = await w.call('connect', { service: 'claude', key: ' secret-key ' });
  assert.equal(view.model, 'claude-opus-5-6');
  assert.equal(view.ready, true);
  assert.ok(!JSON.stringify(view).includes('secret'));
  for (const name of fs.readdirSync(w.dir)) assert.ok(!fs.readFileSync(path.join(w.dir, name), 'utf8').includes('secret-key'));
  w.start(); // as after a restart
  await w.call('try', { turns: [{ role: 'client', text: 'Hi' }] });
  assert.equal(w.asked.at(-1).key, 'secret-key');
  await w.call('connect', { service: 'other', address: 'https://else.example/v1', key: '' });
  assert.equal(w.asked.at(-1).key, '');
  assert.deepEqual(await w.call('connect', { service: 'other', address: 'http://else.example' }), { error: 'address' });
  assert.throws(() => w.handlers['agent:get']({ sender: {} }), /refused/);
});

test('without the system\u2019s key store the key is never written', async (t) => {
  const w = agentIn(t, { encrypts: false });
  assert.equal((await w.call('connect', { service: 'claude', key: 'secret' })).keyForNow, true);
  assert.equal(JSON.parse(fs.readFileSync(w.file, 'utf8')).key, '');
  assert.deepEqual(await w.call('try', { turns: [{ role: 'client', text: 'Hi' }] }), { text: 'Fine' });
});

test('clients are answered only in accounts where the agent is on, and not without end', async (t) => {
  const w = agentIn(t);
  await w.call('connect', { service: 'claude', key: 'k' });
  const question = { accountId: 'a', turns: [{ role: 'client', text: 'Hi' }] };
  assert.deepEqual(await w.call('answer', question), { error: 'off' });
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  assert.deepEqual(await w.call('answer', question), { text: 'Fine' });
  w.answer = `I am not sure. ${HAND_OVER}`;
  assert.deepEqual(await w.call('answer', question), { handOver: true });
  for (let i = 0; i < 118; i++) await w.call('answer', question);
  assert.deepEqual(await w.call('answer', question), { error: 'limit' });
  w.at += 61 * 60 * 1000;
  assert.deepEqual(await w.call('answer', question), { handOver: true });
});

test('what it learns stays after a restart, and goes when it is told to', async (t) => {
  const w = agentIn(t);
  const chat = path.join(w.dir, 'WhatsApp Chat with Ann.txt');
  fs.writeFileSync(chat, '31/12/2025, 21:05 - Ann: Price?\n31/12/2025, 21:06 - Me: 50\n');
  assert.deepEqual(w.agent.readFile(chat).names, ['Ann', 'Me']);
  await w.call('change', 'add-chat', 'Me');
  await w.call('change', 'add-lesson', { rule: 'No discounts' });
  await w.call('change', 'add-lesson', { ask: 'Where?', answer: 'Here' });
  await w.call('change', 'add-lesson', { ask: 'Where?', answer: 'There' });
  const before = await w.call('get');
  w.start();
  const view = await w.call('get');
  assert.deepEqual(view, before); // ids too
  assert.deepEqual(view.lessons.map(({ id, ...l }) => l), [{ rule: 'No discounts' }, { ask: 'Where?', answer: 'There' }]);
  assert.deepEqual(view.examples.map((e) => [e.name, e.count]), [['WhatsApp Chat with Ann', 1]]);
  await w.call('change', 'remove-lesson', view.lessons[0].id);
  assert.equal((await w.call('change', 'remove-chat', view.examples[0].id)).examples.length, 0);
  w.agent.forgetAll();
  assert.equal((await w.call('get')).lessons.length, 0);
  for (const name of ['agent.json', 'agent.json.bak']) assert.equal(fs.readFileSync(path.join(w.dir, name), 'utf8'), '{}');
});

test('a report adds tasks and ticks off finished ones', async (t) => {
  const w = agentIn(t);
  await w.call('connect', { service: 'claude', key: 'k' });
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  const chats = [{ accountId: 'a', chat: 'Ann', lines: [{ role: 'client', text: 'Send the offer' }] }, { accountId: 'b', chat: 'Private', lines: [{ role: 'client', text: 'not for the service' }] }];
  w.answer = '{"chats":[{"chat":1,"summary":"Wants an offer","finished":[],"tasks":["Send the offer"]}]}';
  const r = await w.call('report', { chats, language: 'ar' });
  assert.deepEqual(r.chats, [{ accountId: 'a', chat: 'Ann', summary: 'Wants an offer' }]);
  assert.ok(!JSON.stringify(w.asked.at(-1)).includes('not for the service')); // the agent is off there
  assert.match(w.asked.at(-1).now, /Arabic/);
  await w.call('report', { chats });
  assert.equal((await w.call('get')).tasks.length, 1); // the same again is no new task
  w.answer = '{"chats":[{"chat":1,"summary":"Done","finished":[1],"tasks":[]}]}';
  await w.call('report', { chats });
  assert.deepEqual((await w.call('get')).tasks.map((x) => [x.text, x.done]), [['Send the offer', true]]);
  w.answer = 'Sorry';
  assert.deepEqual(await w.call('report', { chats }), { error: 'report' });
  assert.deepEqual(await w.call('report', { chats: [] }), { error: 'nothing' });
  w.agent.forgetAccount('a');
  assert.deepEqual((await w.call('get')).tasks, []);
});

test('the owner can ask about chosen chats and tasks only', async (t) => {
  const w = agentIn(t);
  const chats = [{ accountId: 'a', account: 'Shop', chat: 'Ann', lines: [{ role: 'client', text: 'Send the offer' }] }, { accountId: 'b', chat: 'Private', lines: [{ role: 'client', text: 'not for the service' }] }];
  const turns = [{ role: 'client', text: 'Who waits?' }, { role: 'me', text: 'Ann' }, { role: 'client', text: 'Why?' }];
  assert.deepEqual(await w.call('ask', { chats, turns }), { error: 'not-set-up' });
  await w.call('connect', { service: 'claude', key: 'k' });
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  w.answer = '{"chats":[{"chat":1,"summary":"S","details":[{"name":"Phone","value":5990},{"name":"","value":"x"},7],"missing":["The size",3],"next":"Call Ann","finished":[],"tasks":["Write it","Hidden one"]}]}';
  await w.call('report', { chats });
  const [shown] = (await w.call('get')).tasks;
  w.answer = 'Two lines:\n1. Ann';
  assert.deepEqual(await w.call('ask', { chats, tasks: [shown.id], turns }), { text: 'Two lines:\n1. Ann' });
  const sent = w.asked.at(-1);
  assert.deepEqual(sent.turns.map((x) => x.role), ['client', 'me', 'client']);
  assert.match(sent.turns[0].text, /Ann \(Shop\)[^]*Send the offer[^]*Write it[^]*Who waits\?$/);
  assert.doesNotMatch(JSON.stringify(sent), /not for the service|Hidden one/);
  w.answer = HAND_OVER; // also what a refusal becomes
  assert.deepEqual(await w.call('ask', { chats, turns }), { error: 'refused' });
  assert.deepEqual(await w.call('ask', { chats, turns: [] }), { error: 'nothing' });
});

test('every service has a safe address, and a key that is refused is noticed', async () => {
  const { AI_SERVICES } = require('../src/agent-services');
  for (const [id, { address, local }] of Object.entries(AI_SERVICES)) {
    if (!address) continue;
    assert.equal(cleanAddress(address), address, id);
    assert.equal(new URL(address).hostname === 'localhost', Boolean(local), id);
  }
  const calls = [];
  let chat = 401;
  const ai = createAi({ fetch: async (url, init) => {
    calls.push(url);
    if (init.method === 'POST') return json(chat === 200 ? { choices: [] } : {}, chat);
    return /googleapis/.test(url) ? json({}, 400) : /together/.test(url) ? json([{ id: 'bare' }]) : json({ data: [{ id: 'models/one' }, { id: 'rerank-1' }] });
  } });
  await assert.rejects(ai.models({ service: 'gemini', key: 'bad' }), { code: 'key' });
  assert.deepEqual(await ai.models({ service: 'together', key: 'k' }), ['bare']);
  // Shows its list to anybody, so the key is tried too.
  await assert.rejects(ai.models({ service: 'openrouter', key: 'bad' }), { code: 'key' });
  for (chat of [200, 404, 429]) assert.deepEqual(await ai.models({ service: 'openrouter', key: 'k' }), ['one']);
  assert.ok(calls.at(-1).startsWith('https://openrouter.ai/api/v1/'));
  const gone = createAi({ fetch: async (url, init) => (init.method !== 'POST' ? json({ data: [{ id: 'a' }, { id: 'b' }] }) : json({}, JSON.parse(init.body).model === 'a' ? 404 : 401)) });
  await assert.rejects(gone.models({ service: 'nvidia', key: 'bad' }), { code: 'key' });
  // One that ran out after connecting, as Gemini says it.
  const refused = (message) => createAi({ fetch: async () => json({ error: { message } }, 400) }).write({ service: 'gemini', key: 'k' }, { ...asked, model: 'm' });
  await assert.rejects(refused('API key expired. Please renew the API key.'), { code: 'key' });
  await assert.rejects(refused('Invalid value'), { code: 'service' });
});

test('the name and closing are added once, and only for clients', async (t) => {
  const w = agentIn(t);
  await w.call('connect', { service: 'groq', key: 'k' });
  await w.call('change', 'model', 'm2');
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  await w.call('change', 'signature', { name: 'Sara', showName: true, closing: 'Thanks\nThe Shop' });
  const signedText = 'Sara: Fine \u2014 Thanks The Shop';
  const turns = [{ role: 'client', text: 'Hi' }, { role: 'me', text: 'Sara: Hello \u2014 Thanks The Shop' }, { role: 'client', text: 'Price?' }];
  assert.deepEqual(await w.call('answer', { accountId: 'a', turns }), { text: signedText });
  assert.equal(w.asked.at(-1).turns[1].text, 'Hello'); // it doesn't learn to write them itself
  assert.match(w.asked.at(-1).system, /You are Sara/);
  assert.deepEqual(await w.call('try', { turns }), { text: 'Fine' });
  w.answer = signedText;
  assert.equal((await w.call('answer', { accountId: 'a', turns })).text, signedText);
  w.answer = 'Dear Ann,\n\nFine.';
  assert.equal((await w.call('answer', { accountId: 'a', kind: 'mail', turns })).text, 'Sara: Dear Ann,\n\nFine.\n\nThanks\nThe Shop');
  await w.call('change', 'signature', { name: 'Sara', showName: false, closing: '' });
  w.answer = 'Fine';
  assert.equal((await w.call('answer', { accountId: 'a', turns })).text, 'Fine');
  await w.call('change', 'signature', { closing: 'Bye' });
  w.answer = HAND_OVER;
  assert.deepEqual(await w.call('answer', { accountId: 'a', turns }), { handOver: true });
});

test('voice messages are written down only when that is on, with a key of its own or the same service\u2019s', async (t) => {
  const w = agentIn(t);
  w.words = ' What is\nthe price? ';
  const sound = { accountId: 'a', sound: new Uint8Array([1, 2]), kind: 'audio/ogg; codecs=opus' };
  await w.call('connect', { service: 'claude', key: 'main-key' });
  assert.deepEqual(await w.call('hear', sound), { error: 'off' });
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-off' });
  assert.deepEqual(await w.call('connect-voice', { service: 'claude', key: 'k' }), { error: 'service' }); // takes no sound
  assert.deepEqual(await w.call('connect-voice', { service: 'groq', key: '' }), { error: 'no-key' });
  const view = await w.call('connect-voice', { service: 'groq', key: 'voice-key' });
  assert.deepEqual(view.voice, { on: true, service: 'groq', ready: true, hasKey: true, keyForNow: false, local: false, model: '', models: [] });
  for (const name of fs.readdirSync(w.dir)) assert.ok(!fs.readFileSync(path.join(w.dir, name), 'utf8').includes('voice-key'));
  w.start(); // as after a restart
  assert.deepEqual(await w.call('hear', sound), { text: 'What is the price?' });
  assert.deepEqual([w.asked.at(-1).service, w.asked.at(-1).key], ['groq', 'voice-key']);
  assert.deepEqual(await w.call('hear', { ...sound, sound: 'x' }), { error: 'voice-get' });
  w.words = ' ';
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-words' });
  await w.call('change', 'voice-on', false);
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-off' });
  // The same service for both needs one key, and never sends it elsewhere.
  await w.call('connect', { service: 'openai', key: 'open-key' });
  w.words = 'Hi';
  assert.equal((await w.call('connect-voice', { service: 'openai', key: '' })).voice.ready, true);
  await w.call('hear', sound);
  assert.deepEqual([w.asked.at(-1).service, w.asked.at(-1).key], ['openai', 'open-key']);
  await w.call('connect', { service: 'claude', key: 'main-key' });
  assert.equal((await w.call('get')).voice.ready, false);
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-off' });
});

test('voice messages can be written down on this computer, without a key or a service', async (t) => {
  const w = agentIn(t);
  const ready = new Set();
  w.localVoice = {
    view: () => ['small', 'turbo'].map((id) => ({ id, state: ready.has(id) ? 'ready' : '' })), isReady: (id) => ready.has(id),
    download: async (id) => Boolean(ready.add(id)), stop: () => {}, remove: (id) => ready.delete(id), hear: async (id, sound) => `${id} heard ${sound.length}`,
  };
  w.start();
  const sound = { accountId: 'a', sound: new Uint8Array([1, 2]), kind: '' };
  await w.call('connect', { service: 'claude', key: 'main-key' });
  await w.call('connect-voice', { service: 'groq', key: 'voice-key' });
  await w.call('change', 'account', { id: 'a', rules: { mode: 'draft' } });
  let { voice } = await w.call('change', 'voice-local', true);
  assert.deepEqual([voice.local, voice.ready, voice.hasKey], [true, false, true]); // the key stays for later
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-off' });
  ({ voice } = await w.call('change', 'voice-download', 'small'));
  assert.deepEqual([voice.model, voice.ready], ['small', true]);
  const { length } = w.asked;
  assert.deepEqual(await w.call('hear', sound), { text: 'small heard 2' });
  assert.equal(w.asked.length, length); // no service was asked
  assert.equal((await w.call('change', 'voice-model', 'turbo')).voice.model, 'small'); // not downloaded
  await w.call('change', 'voice-download', 'turbo');
  assert.equal((await w.call('change', 'voice-remove', 'turbo')).voice.model, 'small');
  w.localVoice.hear = async () => { throw new Error('broken'); };
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await w.call('hear', sound), { error: 'voice-words' });
  ({ voice } = await w.call('change', 'voice-local', false));
  assert.deepEqual([voice.service, voice.ready], ['groq', true]);
});

test('only WhatsApp\u2019s own words for a voice message count as one', () => {
  const { isVoice, said } = require('../src/agent-rules');
  for (const body of ['\u{1F3A4} Voice message (0:05)', '\u{1F3A4} \u0631\u0633\u0627\u0644\u0629 \u0635\u0648\u062a\u064a\u0629 (1:02:03)', 'Ann: \u{1F3A4} Voice message (0:05)', '\u{1F3A4} 0:05', '\u{1F3A4} \u0631\u0633\u0627\u0644\u0629 (\u0660:\u0660\u0665)']) assert.equal(isVoice({ body }), true, body);
  for (const body of ['', 'Voice message (0:05)', 'I sing \u{1F3A4} at 8:30', '\u{1F3A4}', '\u{1F3B5} Audio (0:05)']) assert.equal(isVoice({ body }), false, body);
  assert.equal(said({ body: 'x', heard: 'Hi' }), '(voice message) Hi');
});

test('one report is kept for each day', async (t) => {
  const w = agentIn(t);
  await w.call('connect', { service: 'claude', key: 'k' });
  for (const id of ['a', 'b']) await w.call('change', 'account', { id, rules: { mode: 'draft' } });
  const report = (accountId, chat, summary, more) => {
    w.answer = JSON.stringify({ chats: [{ chat: 1, summary, tasks: ['Call'] }] });
    return w.call('report', { chats: [{ accountId, chat, lines: [{ role: 'client', text: 'Hi' }] }], ...more });
  };
  await report('a', 'Ann', 'morning');
  await report('b', 'Bob', 'after a restart');
  await report('a', 'Ann', 'evening', { daily: true });
  let view = await w.call('get');
  const call = [{ text: 'Call', done: false }];
  assert.deepEqual(view.reports.map((r) => r.chats.map((c) => [c.chat, c.summary, c.tasks])), [[['Ann', 'evening', call], ['Bob', 'after a restart', call]]]);
  assert.equal(view.daily.last, view.reports[0].day);
  w.at += 48 * 60 * 60 * 1000;
  await report('a', 'Ann', 'later');
  w.start();
  assert.equal((await w.call('get')).reports.length, 2);
  assert.equal((await w.call('change', 'daily', { on: true, at: '99:99' })).daily.at, '18:00');
  w.agent.forgetAccount('a');
  view = await w.call('get');
  assert.deepEqual(view.reports.map((r) => r.chats.map((c) => c.chat)), [['Bob']]);
  assert.deepEqual((await w.call('change', 'remove-report', view.reports[0].day)).reports, []);
});
