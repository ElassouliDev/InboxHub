// The AI agent's side in the main process: keeps its settings and what it
// learned in agent.json, and asks the AI service. The window decides which
// messages it answers (agent.js) and sends the answers.
//
// The key is encrypted with the system's own key store and never goes to the
// window. None of this is in a backup.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tr } = require('./i18n');
const { createStore, isObject } = require('./storage');
const { createAi, cleanAddress, HAND_OVER, CLAUDE_MODEL } = require('./agent-ai');
const { systemText, nowText } = require('./agent-prompt');
const { readChat, namesIn, exchangesOf, recentOf, MAX_FILE } = require('./agent-learn');
const REPORT = require('./agent-report');
const { askSystem, askMaterial } = require('./agent-ask');
const { AI_SERVICES, isAiService, VOICE_MODELS } = require('./agent-services');
const { MAX_INFO, MAX_LESSONS, MAX_AGENT_NAME, MAX_CLOSING, cleanText, cleanRules, cleanTurns, cleanAnswer, cleanMail, cleanLesson, signed, unsigned } = require('./agent-rules');

const MAX_EXAMPLES = 20;
const HOUR = 60 * 60 * 1000;
const MAX_SOUND = 10 * 1024 * 1024; // bytes, over an hour of a voice message
const MAX_PER_HOUR = 120; // requests: a flood of messages can't run up a bill

const newId = () => crypto.randomUUID();
const list = (v, clean, max) => (Array.isArray(v) ? v.map(clean).filter(Boolean).slice(0, max) : []);

function setUpAgent({ file, ipcMain, dialog, safeStorage, getWindow, send, isAccount, savedReplies, localVoice = null, ai = createAi(), now = Date.now }) {
  const store = createStore(file, isObject);
  let data = clean(store.load(() => ({})));
  let sessionKey = ''; // when the system can't encrypt it, the key is kept until InboxHub quits
  let sessionVoiceKey = '';
  let chosen = null; // a chat file that was read, until the person says who they are in it
  let asked = []; // when requests were made

  function clean(v) {
    const withId = (x, id) => ({ ...x, id: typeof id === 'string' ? id : newId() });
    const isPair = (p) => isObject(p) && typeof p.client === 'string' && typeof p.me === 'string';
    const isLine = (l) => isObject(l) && typeof l.text === 'string';
    return {
      service: isAiService(v.service) ? v.service : '',
      address: v.service === 'other' ? cleanAddress(v.address) : '',
      key: typeof v.key === 'string' ? v.key : '',
      model: cleanText(v.model, 200),
      models: list(v.models, (m) => cleanText(m, 200), 500),
      info: cleanText(v.info, MAX_INFO),
      name: cleanText(v.name, MAX_AGENT_NAME).replace(/\s+/g, ' '),
      showName: v.showName === true,
      closing: cleanText(v.closing, MAX_CLOSING),
      accounts: Object.fromEntries(Object.entries(isObject(v.accounts) ? v.accounts : {}).map(([id, rules]) => [id, cleanRules(rules)])),
      // Which service writes voice messages down. Without a key of its own it uses
      // the one above, if that is for the same service. local: this computer does
      // it (local-voice.js), with the speech model `model`.
      voice: {
        on: isObject(v.voice) && v.voice.on === true,
        service: isObject(v.voice) && isAiService(v.voice.service) && AI_SERVICES[v.voice.service].voice ? v.voice.service : '',
        key: isObject(v.voice) && typeof v.voice.key === 'string' ? v.voice.key : '',
        local: isObject(v.voice) && v.voice.local === true,
        model: isObject(v.voice) && typeof v.voice.model === 'string' && Object.hasOwn(VOICE_MODELS, v.voice.model) ? v.voice.model : '',
      },
      whileOpen: v.whileOpen === true,
      missed: v.missed !== false, // answers what came while the internet was away
      lessons: list(v.lessons, (l) => cleanLesson(l) && withId(cleanLesson(l), l.id), MAX_LESSONS),
      examples: list(v.examples, (e) => isObject(e) && Array.isArray(e.pairs)
        && withId({ name: cleanText(e.name, 200), pairs: e.pairs.filter(isPair), recent: list(e.recent, (l) => isLine(l) && l, 100) }, e.id), MAX_EXAMPLES),
      tasks: list(v.tasks, REPORT.cleanTask, Infinity),
      reports: list(v.reports, REPORT.cleanReport, Infinity),
      daily: { on: Boolean(v.daily && v.daily.on === true), at: v.daily && REPORT.isTime(v.daily.at) ? v.daily.at : '18:00', last: v.daily && typeof v.daily.last === 'string' ? v.daily.last.slice(0, 10) : '' },
    };
  }

  const sharesKey = () => !data.voice.key && !sessionVoiceKey && data.voice.service === data.service;
  const serviceReady = () => Boolean(data.voice.service && (data.voice.key || sessionVoiceKey || (sharesKey() && (data.key || sessionKey))));
  const modelReady = () => Boolean(localVoice && data.voice.model && localVoice.isReady(data.voice.model));
  const voiceReady = () => (data.voice.local ? modelReady() : serviceReady());
  const view = () => ({
    service: data.service,
    address: data.address,
    hasKey: Boolean(data.key || sessionKey),
    keyForNow: Boolean(sessionKey && !data.key),
    model: data.model,
    models: data.models,
    ready: Boolean(data.service && data.model),
    info: data.info,
    name: data.name,
    showName: data.showName,
    closing: data.closing,
    accounts: data.accounts,
    voice: { on: data.voice.on, service: data.voice.service, ready: voiceReady(), hasKey: serviceReady(), keyForNow: Boolean(sessionVoiceKey), local: data.voice.local, model: data.voice.model, models: localVoice ? localVoice.view() : [] },
    whileOpen: data.whileOpen,
    missed: data.missed,
    lessons: data.lessons,
    examples: data.examples.map(({ id, name, pairs }) => ({ id, name, count: pairs.length })),
    tasks: data.tasks,
    reports: data.reports,
    daily: data.daily,
  });

  // Saved first: what couldn't be saved isn't shown as if it were.
  function change(next) {
    const wanted = clean({ ...data, ...next });
    store.save(wanted);
    data = wanted;
    send('agent', view());
    return view();
  }

  async function decrypt(kept) {
    try {
      return (await safeStorage.decryptStringAsync(Buffer.from(kept, 'base64'))).result;
    } catch {
      return ''; // another computer's file, or the system forgot its key
    }
  }
  // '' when it can't be: then it is kept until InboxHub quits.
  async function encrypt(key) {
    try {
      if (key && await safeStorage.isAsyncEncryptionAvailable()) return (await safeStorage.encryptStringAsync(key)).toString('base64');
    } catch (err) {
      console.error('The key could not be encrypted:', err.name);
    }
    return '';
  }
  const readKey = async () => (sessionKey || !data.key ? sessionKey : decrypt(data.key));

  async function connect({ service, address, key }) {
    if (!isAiService(service)) return { error: 'service' };
    const where = service === 'other' ? cleanAddress(address) : '';
    if (service === 'other' && !where) return { error: 'address' };
    // A saved key only ever goes to the service it was entered for.
    const typed = typeof key === 'string' ? key.trim() : '';
    const same = service === data.service && where === data.address;
    const use = typed || (same ? await readKey() : '');
    if (!use && !AI_SERVICES[service].local) return { error: 'no-key' };
    if (/[^\x21-\x7e]/.test(use)) return { error: 'key' };
    let models;
    try {
      models = await ai.models({ service, address: where, key: use });
    } catch (err) {
      return { error: err.code || 'service' };
    }
    if (!models.length) return { error: 'no-models' };
    const kept = await encrypt(use);
    sessionKey = kept ? '' : use;
    const model = same && models.includes(data.model) ? data.model : service === 'claude' && models.includes(CLAUDE_MODEL) ? CLAUDE_MODEL : models.length === 1 ? models[0] : '';
    return change({ service, address: where, key: kept, models, model });
  }

  // ---------- voice messages ----------
  async function connectVoice({ service, key }) {
    if (!isAiService(service) || !AI_SERVICES[service].voice) return { error: 'service' };
    const typed = typeof key === 'string' ? key.trim() : '';
    if (/[^\x21-\x7e]/.test(typed)) return { error: 'key' };
    const same = service === data.voice.service;
    if (!typed && !(same && serviceReady()) && !(service === data.service && (data.key || sessionKey))) return { error: 'no-key' };
    if (!typed) return change({ voice: { ...data.voice, ...(same ? {} : { key: '' }), on: true, local: false, service } });
    try {
      await ai.models({ service, address: '', key: typed });
    } catch (err) {
      return { error: err.code || 'service' };
    }
    const kept = await encrypt(typed);
    sessionVoiceKey = kept ? '' : typed;
    return change({ voice: { ...data.voice, on: true, local: false, service, key: kept } });
  }

  // A model you downloaded is the one to use. Settings hears how far it is by itself.
  async function downloadVoice(id) {
    if (!localVoice || !await localVoice.download(id)) return view();
    return change({ voice: { ...data.voice, model: id } });
  }

  // The words of a client's voice message: { text } or { error }.
  async function hear({ accountId, sound, kind }) {
    if (!isAccount(accountId) || (data.accounts[accountId] || {}).mode === 'off' || !data.accounts[accountId]) return { error: 'off' };
    if (!data.voice.on || !voiceReady()) return { error: 'voice-off' };
    if (!(sound instanceof Uint8Array) || !sound.length || sound.length > MAX_SOUND) return { error: 'voice-get' };
    if (data.voice.local) {
      try {
        const text = cleanText(await localVoice.hear(data.voice.model, sound), 1900).replace(/\s+/g, ' ');
        return text ? { text } : { error: 'voice-words' };
      } catch (err) {
        console.error('A voice message could not be read on this computer:', err.message);
        return { error: 'voice-words' };
      }
    }
    if (!mayAsk()) return { error: 'limit' };
    const key = sharesKey() ? await readKey() : sessionVoiceKey || await decrypt(data.voice.key);
    if (!key) return { error: 'voice-key' };
    asked.push(now());
    try {
      const text = cleanText(await ai.hear({ service: data.voice.service, address: '', key }, { sound, kind }), 1900).replace(/\s+/g, ' ');
      return text ? { text } : { error: 'voice-words' };
    } catch (err) {
      if (!err.code) console.error('A voice message could not be read:', err.name);
      return { error: ['busy', 'offline', 'credit'].includes(err.code) ? err.code : err.code === 'key' ? 'voice-key' : 'voice-words' };
    }
  }

  function mayAsk() {
    asked = asked.filter((at) => now() - at < HOUR);
    return asked.length < MAX_PER_HOUR;
  }

  // { text } or { error }.
  async function askService({ system, now: today, turns }) {
    if (!data.service || !data.model) return { error: 'not-set-up' };
    if (!mayAsk()) return { error: 'limit' };
    const key = await readKey();
    if (!key && !AI_SERVICES[data.service].local) return { error: 'no-key' };
    asked.push(now());
    try {
      return { text: await ai.write({ service: data.service, address: data.address, key }, { model: data.model, system, now: today, turns }) };
    } catch (err) {
      if (!err.code) console.error('The AI agent failed:', err.name); // never the text of a message
      return { error: err.code || 'service' };
    }
  }

  // sign: with the agent's name and closing, as the owner wants them.
  async function write({ kind, turns }, { sign = false } = {}) {
    const conversation = cleanTurns(turns).map((t) => (t.role === 'me' ? { ...t, text: unsigned(t.text, data) || t.text } : t));
    if (!conversation.length) return { error: 'nothing' };
    const { text, error } = await askService({
      system: systemText({ ...data, savedReplies: savedReplies() }, { room: room(6000, 24000, 24000) }),
      now: nowText({ kind, now: new Date(now()) }),
      turns: conversation,
    });
    if (error) return { error };
    if (text.includes(HAND_OVER)) return { handOver: true };
    const mail = kind === 'mail';
    const plain = mail ? cleanMail(text) : cleanAnswer(text);
    const answer = sign ? signed(plain, data, { mail }) : plain;
    return answer ? { text: answer } : { error: 'cut' };
  }
  // Characters that fit: models on this computer are often small, and only the
  // big services are sure to have a lot of room.
  const room = (small, middle, large) => (AI_SERVICES[data.service]?.local ? small : ['claude', 'openai', 'gemini'].includes(data.service) ? large : middle);

  // ---------- the client report ----------
  const chatsToRead = (chats) => (Array.isArray(chats) ? chats : [])
    .filter((c) => isObject(c) && isAccount(c.accountId) && Array.isArray(c.lines) && ['draft', 'auto'].includes((data.accounts[c.accountId] || {}).mode))
    .map((c) => ({ accountId: c.accountId, account: c.account, chat: cleanText(c.chat, 200), lines: c.lines.filter((l) => isObject(l)) }));

  async function report({ chats, imported, language, daily }) {
    const tasksOf = (accountId, chat) => data.tasks.filter((t) => t.accountId === accountId && t.chat === chat);
    const wanted = [
      ...chatsToRead(chats),
      ...(imported === true ? data.examples.map((e) => ({ accountId: '', chat: e.name, lines: e.recent })) : []),
    ].map((c) => ({
      ...c,
      open: tasksOf(c.accountId, c.chat).filter((t) => !t.done),
      done: tasksOf(c.accountId, c.chat).filter((t) => t.done).slice(-15).map((t) => t.text),
    }));
    const { text: input, used } = REPORT.reportInput(wanted, room(12000, 80000, 200000));
    if (!used.length) return { error: 'nothing' };
    const { text, error } = await askService({
      system: REPORT.RULES,
      now: `${nowText({ now: new Date(now()) })} Write the summaries and tasks in ${language === 'ar' ? 'Arabic' : 'English'}.`,
      turns: [{ role: 'client', text: input }],
    });
    if (error) return { error };
    const found = REPORT.readReport(text, used);
    if (!found) return { error: 'report' };
    // The list may have changed while the service was writing: go by what is there now.
    const finished = new Set(found.flatMap((c) => c.finished));
    const added = found.flatMap((c) => c.tasks.filter((t) => !tasksOf(c.accountId, c.chat).some((old) => old.text === t))
      .map((t) => ({ id: newId(), accountId: c.accountId, chat: c.chat, text: t, at: now(), done: false })))
      .filter((t) => !t.accountId || isAccount(t.accountId)); // removed meanwhile
    const tasks = REPORT.keepTasks([...data.tasks.map((t) => (finished.has(t.id) ? { ...t, done: true } : t)), ...added]);
    const today = found.filter((c) => !c.accountId || isAccount(c.accountId)).map(({ finished: _finished, tasks: _tasks, ...c }) => ({
      ...c, tasks: tasks.filter((t) => t.accountId === c.accountId && t.chat === c.chat && (!t.done || finished.has(t.id))),
    }));
    change({ tasks, reports: REPORT.keepReport(data.reports, { at: now(), chats: today }), ...(daily === true ? { daily: { ...data.daily, last: REPORT.dayOf(now()) } } : {}) });
    return { at: now(), chats: found.map(({ accountId, chat, summary }) => ({ accountId, chat, summary })), left: wanted.length - used.length };
  }

  // ---------- the owner's own chat with the AI ----------
  // tasks: ids of those the window may show now.
  async function askAi({ chats, tasks, turns }) {
    const conversation = cleanTurns(turns);
    if (!conversation.length) return { error: 'nothing' };
    const ids = new Set(Array.isArray(tasks) ? tasks : []);
    const material = askMaterial(chatsToRead(chats), data.tasks.filter((t) => ids.has(t.id)), room(12000, 80000, 200000));
    const [first, ...rest] = conversation;
    const { text, error } = await askService({
      system: askSystem(data),
      now: nowText({ now: new Date(now()) }),
      turns: [{ ...first, text: material + first.text }, ...rest],
    });
    if (error) return { error };
    if (text.includes(HAND_OVER)) return { error: 'refused' };
    const answer = cleanText(text, 20000);
    return answer ? { text: answer } : { error: 'cut' };
  }

  // To give a report to somebody.
  async function saveReport(text) {
    const { canceled, filePath } = await dialog.showSaveDialog(getWindow(), {
      defaultPath: `${tr('Client report')} ${REPORT.dayOf(now())}.txt`,
      filters: [{ name: tr('Text file'), extensions: ['txt'] }],
    });
    if (canceled || !filePath) return { canceled: true };
    try {
      fs.writeFileSync(filePath, `\ufeff${cleanText(text, 1e6)}\n`); // the mark helps Notepad and Excel read Arabic
      return { saved: true };
    } catch {
      return { error: 'save' };
    }
  }

  async function chooseChat() {
    const { canceled, filePaths } = await dialog.showOpenDialog(getWindow(), {
      properties: ['openFile'],
      filters: [{ name: tr('Exported chats'), extensions: ['txt', 'json'] }],
    });
    if (canceled || !filePaths.length) return { canceled: true };
    return readFile(filePaths[0]);
  }
  function readFile(from) {
    chosen = null;
    let messages = [];
    try {
      if (fs.statSync(from).size > MAX_FILE) return { error: 'big' };
      messages = readChat(fs.readFileSync(from, 'utf8'));
    } catch {
      return { error: 'unreadable' };
    }
    const names = namesIn(messages);
    if (names.length < 2) return { error: 'no-chat' };
    chosen = { name: path.basename(from).replace(/\.(txt|json)$/i, ''), messages, names };
    return { name: chosen.name, names, count: messages.length };
  }

  const CHANGES = {
    model: (v) => (data.models.includes(v) ? change({ model: v }) : view()),
    info: (v) => change({ info: v }),
    signature: ({ name, showName, closing }) => change({ name, showName, closing }),
    'voice-on': (on) => change({ voice: { ...data.voice, on: on === true } }),
    'voice-local': (on) => change({ voice: { ...data.voice, local: on === true } }),
    'voice-model': (id) => (localVoice && localVoice.isReady(id) ? change({ voice: { ...data.voice, model: id } }) : view()),
    'voice-download': downloadVoice,
    'voice-stop': (id) => { localVoice?.stop(id); return view(); },
    'voice-remove': (id) => {
      localVoice?.remove(id);
      const other = localVoice?.view().find((m) => m.state === 'ready');
      return change(data.voice.model === id ? { voice: { ...data.voice, model: other ? other.id : '' } } : {});
    },
    missed: (on) => change({ missed: on === true }),
    'while-open': (on) => change({ whileOpen: on === true }),
    account: ({ id, rules }) => (isAccount(id) ? change({ accounts: { ...data.accounts, [id]: rules } }) : view()),
    'add-lesson': (v) => {
      const lesson = cleanLesson(v);
      if (!lesson) return view();
      if (data.lessons.length >= MAX_LESSONS) return { error: 'full' };
      // A corrected answer to the same question takes the old one's place.
      return change({ lessons: [...data.lessons.filter((l) => !lesson.ask || l.ask !== lesson.ask), { id: newId(), ...lesson }] });
    },
    'remove-lesson': (id) => change({ lessons: data.lessons.filter((l) => l.id !== id) }),
    'add-chat': (me) => {
      if (!chosen || !chosen.names.includes(me)) return { error: 'unreadable' };
      if (data.examples.length >= MAX_EXAMPLES) return { error: 'full' };
      const pairs = exchangesOf(chosen.messages, me);
      if (!pairs.length) return { error: 'no-answers' };
      const { name } = chosen;
      const recent = recentOf(chosen.messages, me);
      chosen = null;
      return change({ examples: [...data.examples, { id: newId(), name, pairs, recent }] });
    },
    'remove-chat': (id) => change({ examples: data.examples.filter((e) => e.id !== id) }),
    'task-done': ({ id, done }) => change({ tasks: data.tasks.map((t) => (t.id === id ? { ...t, done: done === true } : t)) }),
    daily: ({ on, at }) => change({ daily: { ...data.daily, on, at } }),
    'remove-report': (day) => change({ reports: data.reports.filter((r) => r.day !== day) }),
    'clear-done': () => change({ tasks: data.tasks.filter((t) => !t.done) }),
    disconnect: () => {
      sessionKey = sessionVoiceKey = '';
      return change({ service: '', address: '', key: '', model: '', models: [], voice: { ...data.voice, on: data.voice.on && data.voice.local, service: '', key: '' } });
    },
  };

  // Only the app's own window; the chat sites have no business here.
  const handle = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
    const win = getWindow();
    if (!win || e.sender !== win.webContents) throw new Error(`${channel} refused`);
    return fn(...args);
  });
  handle('agent:get', view);
  handle('agent:connect', (v) => connect(v || {}));
  handle('agent:connect-voice', (v) => connectVoice(v || {}));
  handle('agent:hear', (v) => hear(v || {}));
  handle('agent:change', (what, value) => (Object.hasOwn(CHANGES, what) ? CHANGES[what](value) : view()));
  handle('agent:choose-chat', chooseChat);
  handle('agent:report', (v) => report(v || {}));
  handle('agent:save-report', saveReport);
  handle('agent:ask', (v) => askAi(v || {}));
  handle('agent:try', (v) => write(v || {}));
  // For a client. The account's rules are looked at here too.
  handle('agent:answer', (v) => {
    const { accountId } = v || {};
    return isAccount(accountId) && Object.hasOwn(data.accounts, accountId) && data.accounts[accountId].mode !== 'off' ? write(v, { sign: true }) : { error: 'off' };
  });

  return {
    forgetAccount: (id) => {
      const { [id]: gone, ...accounts } = data.accounts;
      const tasks = data.tasks.filter((t) => t.accountId !== id);
      const reports = data.reports.map((r) => ({ ...r, chats: r.chats.filter((c) => c.accountId !== id) })).filter((r) => r.chats.length);
      if (gone || tasks.length < data.tasks.length || JSON.stringify(reports) !== JSON.stringify(data.reports)) change({ accounts, tasks, reports });
    },
    // With "Forgot the PIN": everything goes, also the key.
    forgetAll: () => {
      sessionKey = sessionVoiceKey = '';
      store.save({});
      data = clean({});
    },
    readFile, // for the tests: without the window to choose a file
  };
}

module.exports = { setUpAgent };
