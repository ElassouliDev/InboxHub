// The AI agent in the window: writes answers to messages as they arrive in the
// Inbox, for the accounts and chats chosen in Settings (agent-settings.js).
// With "Draft" the answer waits in the Inbox for you to send it. With
// "Automatic" it is sent, by the same careful way as your own replies from the
// Inbox: only when the right chat is certainly open.
// Loaded before inbox.js, which calls agentMessage() and agentNote().
const AGENT_PAUSE_MS = 4000; // people write in several short messages: wait for the last one
const AGENT_RETRY_MS = 5000;
const AGENT_WAIT_MAX_MS = 10 * 60 * 1000;
const AGENT_IDLE_MS = 5000; // you don't touch the page: the chat on screen may be answered
const AGENT_AWAY_MS = 60 * 1000; // and after this long another chat may be opened
const AGENT_VOICES = 5; // voice messages listened to for one answer
const AGENT_PAGE_WAIT_MS = 60 * 1000;
const AGENT_PER_CHAT = 10; // automatic answers in one chat an hour: two robots must not talk for ever

let agentView = { ready: false, accounts: {}, lessons: [], examples: [], models: [], tasks: [], reports: [], voice: { on: false, service: '', ready: false, local: false, model: '', models: [] }, whileOpen: false, missed: true, daily: { on: false, at: '18:00', last: '' } };
const agentTimers = new Map(); // chat -> timer
const agentSentAt = new Map(); // chat -> times of automatic answers

const agentRules = (accountId) => AGENT.cleanRules(agentView.accounts[accountId]);
const agentService = (accountId) => (accounts.find((a) => a.id === accountId) || {}).service;
const agentDraftsOnly = (entry) => AGENT.DRAFT_ONLY.includes(agentService(entry.accountId)); // InboxHub can't send there
const agentChatKey = (entry) => `${entry.accountId}\n${AGENT.plainName(entry.chat)}`;
const agentChat = (entry) => inbox.ofAccount(entry.accountId).filter((e) => agentChatKey(e) === agentChatKey(entry));

const AGENT_FAILED = {
  key: trKey('The AI service didn\u2019t accept the key. It may be wrong or expired: check it in Settings, under AI agent.'),
  'no-key': trKey('Enter your key for the AI service.'),
  credit: trKey('Your account at the AI service has no credit left.'),
  model: trKey('The AI service doesn\u2019t have this model. Choose another one.'),
  busy: trKey('The AI service is busy or your limit there is reached. Try again later.'),
  offline: trKey('InboxHub couldn\u2019t reach the AI service.'),
  service: trKey('The AI service didn\u2019t answer as expected.'),
  cut: trKey('The AI service didn\u2019t finish its answer.'),
  limit: trKey('The agent has answered very many messages this hour, so it is taking a break.'),
  'not-set-up': trKey('Connect an AI service and choose a model first.'),
  nothing: trKey('There is nothing to work with yet.'),
  'voice-key': trKey('The service for voice messages didn\u2019t accept the key. Check it in Settings, under AI agent.'),
  'voice-get': trKey('The agent couldn\u2019t get this voice message from the chat. Listen to it yourself.'),
  'voice-words': trKey('The agent couldn\u2019t make out this voice message. Listen to it yourself.'),
  'voice-off': trKey('Set up voice messages in Settings, under AI agent.'),
  'voice-busy': trKey('You were using this account, so the agent couldn\u2019t open the chat to get the voice message.'),
  address: trKey('This address can\u2019t be used. It must start with https://, or with http://localhost for a service on this computer.'),
  'no-models': trKey('The AI service offers no models.'),
  report: trKey('The AI service\u2019s report couldn\u2019t be read. Try again, or choose another model.'),
};
// 'voice-get:no-message': where it stopped, for whoever looks into it.
function agentFailed(code) {
  const [what, where] = String(code).split(':');
  return tr(AGENT_FAILED[what] || AGENT_FAILED.service) + (/^[a-z-]{1,40}$/.test(where || '') ? ` (${where})` : '');
}

function setAgentState(entry, state) {
  entry.agent = state;
  renderInboxSoon();
  return state;
}

// ---------- a message arrived ----------
function agentMessage(entry) {
  if (!agentView.ready || !(entry.canReply || agentDraftsOnly(entry)) || entry.agent || entry.reply) return;
  const { mode, why } = AGENT.decide(agentView.accounts[entry.accountId], entry);
  if (mode === 'off') {
    if (why === 'unknown' && entry.canReply) entry.agent = { state: 'skipped' };
    return;
  }
  // The new answer will cover the earlier messages too.
  agentChat(entry).forEach((e) => { if (e !== entry && e.agent && e.agent.state !== 'sent') e.agent = null; });
  const key = agentChatKey(entry);
  clearTimeout(agentTimers.get(key));
  const state = setAgentState(entry, { state: 'writing' });
  agentTimers.set(key, setTimeout(() => {
    agentTimers.delete(key);
    if (entry.agent === state) agentWrite(entry, mode === 'auto' && !entry.earlier);
  }, AGENT_PAUSE_MS));
}

async function agentWrite(entry, auto = false) {
  const state = setAgentState(entry, { state: 'writing' });
  const gone = () => entry.agent !== state || inbox.get(entry.key) !== entry;
  let r;
  try {
    const error = await agentListen(entry, gone);
    r = gone() ? {} : error ? { error } : await window.api.agentAnswer({ accountId: entry.accountId, kind: AGENT.MAIL.includes(agentService(entry.accountId)) ? 'mail' : entry.kind, turns: AGENT.turnsOf(agentChat(entry), entry) });
  } catch {
    r = { error: 'service' };
  }
  // Dismissed, cleared from the list, or overtaken by a newer message.
  if (gone()) return;
  if (r.text) {
    const draft = setAgentState(entry, { state: 'draft', text: r.text });
    if (auto) agentSendWhenFree(entry, draft, Date.now() + AGENT_WAIT_MAX_MS);
  } else {
    setAgentState(entry, r.handOver ? { state: 'handover' } : { state: 'failed', code: r.error });
  }
}

// ---------- voice messages ----------
const agentAsked = new Map(); // ref -> { accountId, done }
let agentAskedSeq = 0;

// Writes down the voice messages that wait for an answer, each only once.
// Returns what went wrong, or nothing.
async function agentListen(entry, gone) {
  const { on, ready } = agentView.voice;
  if (!on || agentService(entry.accountId) !== 'whatsapp') return ''; // it is left to you (agent-prompt.js)
  const before = agentChat(entry).filter((e) => e.at < entry.at || (e.at === entry.at && e.key <= entry.key));
  const waiting = before.slice(before.findLastIndex((e) => e.reply && e.reply.state === 'sent') + 1);
  const voices = waiting.filter((e) => AGENT.isVoice(e) && !e.heard && (e.live || e === entry)).slice(-AGENT_VOICES);
  if (voices.length && !ready) return 'voice-off';
  const until = Date.now() + AGENT_WAIT_MAX_MS;
  for (const e of voices) {
    while (!await agentMayOpen(entry)) {
      if (Date.now() > until) return 'voice-busy';
      await new Promise((ok) => setTimeout(ok, AGENT_RETRY_MS));
      if (gone()) return '';
    }
    agentChat(entry).forEach((x) => { if (!x.seen) x.agentOpened = true; });
    const recording = await agentRecording(e);
    if (gone()) return '';
    if (!recording.ok) return recording.reason === 'busy' ? 'voice-busy' : `voice-get:${recording.reason || 'no-answer'}`;
    const r = await window.api.agentHear({ accountId: e.accountId, sound: recording.sound, kind: recording.kind });
    if (r.error) return r.error;
    e.heard = r.text;
    renderInboxSoon();
    if (gone()) return '';
  }
  return '';
}

// The page opens the chat and hands over the sound, without playing it.
const agentRecording = (entry) => (entry.live ? agentAskPage(entry.accountId, 'chat-mgr:notify-voice', { id: entry.id, load: entry.load }) : Promise.resolve({ ok: false, reason: 'gone' }));

// Asks an account's page for something (webview-preload.js): { ok, reason, ... }.
function agentAskPage(accountId, channel, what) {
  return new Promise((resolve) => {
    const ref = ++agentAskedSeq;
    const done = (r) => { clearTimeout(timer); agentAsked.delete(ref); resolve(r); };
    const timer = setTimeout(() => done({ ok: false }), AGENT_PAGE_WAIT_MS);
    agentAsked.set(ref, { accountId, done });
    try {
      lastUsed[accountId] = Date.now(); // don't fall asleep meanwhile
      views[accountId].send(channel, { ...what, ref });
    } catch {
      done({ ok: false, reason: 'gone' });
    }
  });
}
function agentPageAnswered(accountId, r) {
  const waiting = agentAsked.get(r.ref);
  if (waiting && waiting.accountId === accountId) waiting.done(r);
}

function agentHeard(entry) {
  const words = make('p', 'agent-heard', tr('Voice message: \u201c{text}\u201d', { text: entry.heard }));
  words.dir = 'auto';
  return words;
}

// ---------- the chat on screen ----------
// WhatsApp shows no notification for a message in the chat you are looking at,
// so its page has to watch for one. Only for accounts answered by themselves.
function agentWatch(acc) {
  const on = Boolean(agentView.ready && agentView.whileOpen && acc.service === 'whatsapp' && agentRules(acc.id).mode === 'auto');
  try { views[acc.id]?.send('chat-mgr:watch', on); } catch {} // not loaded yet: it is told when it is
}

// ---------- sending by itself ----------
// Somebody is dealing with this chat already: the answer stays a draft.
function agentTaken(entry) {
  const writing = inboxReplyTo && inbox.get(inboxReplyTo);
  return (entry.seen && !entry.open && !entry.agentOpened) || Boolean(entry.reply) || !entry.canReply || Boolean(writing && agentChatKey(writing) === agentChatKey(entry));
}
// Sending opens the chat in its account, which would pull the page away from under you.
const agentInUse = (accountId) => activeId === accountId && !isPageOpen() && document.hasFocus();
// With "answer while open" it may once you leave the page alone for a moment.
async function agentMayOpen(entry) {
  if (!agentInUse(entry.accountId)) return true;
  if (!agentView.whileOpen) return false;
  const idle = await views[entry.accountId].executeJavaScript('window.__chatMgrIdle ? window.__chatMgrIdle() : 0').catch(() => 0);
  return idle >= (entry.open ? AGENT_IDLE_MS : AGENT_AWAY_MS);
}

async function agentSendWhenFree(entry, draft, until) {
  const key = agentChatKey(entry);
  const free = await agentMayOpen(entry);
  const recent = (agentSentAt.get(key) || []).filter((at) => Date.now() - at < 60 * 60 * 1000);
  const still = entry.agent === draft && inbox.get(entry.key) === entry;
  const goes = still && !agentTaken(entry) && AGENT.decide(agentView.accounts[entry.accountId], entry).mode === 'auto' && recent.length < AGENT_PER_CHAT && Date.now() <= until;
  if (draft.waits !== (goes && !free)) {
    draft.waits = goes && !free;
    renderInboxSoon();
  }
  if (!goes) return;
  if (!free) {
    setTimeout(() => agentSendWhenFree(entry, draft, until), AGENT_RETRY_MS);
    return;
  }
  agentSentAt.set(key, [...recent, Date.now()]);
  agentSend(entry, draft.text, true);
}

function agentSend(entry, text, byItself = false) {
  entry.agent = { state: 'sent' };
  inboxSend(entry, text, byItself);
}

// ---------- in the Inbox ----------
// What the agent did with a message, and what you can do about it.
function agentNote(entry, canReply) {
  const on = agentView.ready && agentRules(entry.accountId).mode !== 'off';
  const button = (label, name, run, cls = 'inbox-act') => inboxButton(cls, label, `${entry.key}:agent-${name}`, run);
  const write = (label) => button(label, 'write', () => agentWrite(entry));
  const canWrite = canReply || agentDraftsOnly(entry);
  const box = make('div', 'agent-note');
  const { state, text, code, waits } = entry.agent || {};
  if (!state) {
    const { mode, why } = AGENT.decide(agentRules(entry.accountId), entry);
    // Not every mail gets an answer, so there you can ask for one without choosing them all.
    const chosen = on && (mode !== 'off' || (agentDraftsOnly(entry) && why === 'unknown'));
    if (!chosen || !canWrite || entry.reply || agentChat(entry).at(-1) !== entry) return [];
    box.append(write(tr('Suggest a reply')));
    return [box];
  }
  const dismiss = () => button(tr('Dismiss'), 'dismiss', () => setAgentState(entry, null));
  if (state === 'sent') {
    box.append(make('span', 'agent-says', tr('Written by the AI agent')));
  } else if (state === 'writing') {
    box.append(make('span', 'agent-says', tr('The AI agent is writing\u2026')), dismiss());
  } else if (state === 'draft') {
    const said = make('p', 'agent-draft', text);
    said.dir = 'auto';
    const actions = make('div', 'agent-actions');
    if (canReply) {
      actions.append(
        button(tr('Send'), 'send', () => agentSend(entry, text), 'inbox-act agent-send'),
        button(tr('Edit'), 'edit', () => {
          inboxDrafts.set(entry.key, text);
          entry.agent = null;
          inboxOpenReply(entry);
        }),
        write(tr('Write again')),
      );
    } else {
      actions.append(button(tr('Copy text'), 'copy', () => window.api.copyText(text)), ...(on && canWrite ? [write(tr('Write again'))] : []));
    }
    actions.append(dismiss());
    box.append(make('span', 'agent-says', waits ? tr('This goes out by itself once you leave this account alone for a minute.') : tr('Suggested by the AI agent')), said, actions);
  } else if (state === 'handover') {
    box.append(make('span', 'agent-says', tr('The AI agent left this one for you.')), dismiss());
  } else if (state === 'skipped') {
    box.append(make('span', 'agent-says', tr('The AI agent didn\u2019t answer: InboxHub can\u2019t tell whether this is a group.')));
    if (on) box.append(button(tr('Always answer this chat'), 'always', () => agentAlways(entry)));
    box.append(dismiss());
  } else {
    box.append(make('span', 'agent-says', agentFailed(code)), ...(on && canWrite ? [button(tr('Try again'), 'write', () => agentRetry(entry))] : []), dismiss());
  }
  return [box];
}

// Asked for again after it failed: it goes out by itself if it would have before.
function agentRetry(entry) {
  const auto = AGENT.decide(agentView.accounts[entry.accountId], entry).mode === 'auto' && !entry.earlier;
  if (auto && entry.seen) entry.agentOpened = true; // you leave it to the agent, though you have seen it
  agentWrite(entry, auto);
}

async function agentAlways(entry) {
  const rules = agentRules(entry.accountId);
  await window.api.changeAgent('account', { id: entry.accountId, rules: { ...rules, always: [...rules.always, entry.chat] } });
  agentChat(entry).forEach((e) => { if (e.agent && e.agent.state === 'skipped') e.agent = null; });
  if (entry.canReply) agentWrite(entry); // this one you asked for, so you see it before it goes
  else renderInboxSoon();
}

function setAgentView(next) {
  agentView = next;
  accounts.forEach(agentWatch);
  Settings.refresh();
  renderInboxSoon();
  renderAgentPage(); // agent-page.js
}
window.api.on('agent', setAgentView);
// How far the download of a speech model is.
window.api.on('agent-voice', (models) => {
  agentView.voice.models = models;
  Settings.refresh();
});
window.addEventListener('load', () => window.api.agent().then(setAgentView).catch((err) => console.error('The AI agent is off:', err.message)));
