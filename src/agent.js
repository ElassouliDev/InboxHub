// The AI agent in the window: writes answers to messages as they arrive in the
// Inbox, for the accounts and chats chosen in Settings (agent-settings.js).
// With "Draft" the answer waits in the Inbox for you to send it. With
// "Automatic" it is sent, by the same careful way as your own replies from the
// Inbox: only when the right chat is certainly open.
// Loaded before inbox.js, which calls agentMessage() and agentNote().
const AGENT_PAUSE_MS = 4000; // people write in several short messages: wait for the last one
const AGENT_RETRY_MS = 5000;
const AGENT_WAIT_MAX_MS = 10 * 60 * 1000;
const AGENT_PER_CHAT = 10; // automatic answers in one chat an hour: two robots must not talk for ever

let agentView = { ready: false, accounts: {}, lessons: [], examples: [], models: [], tasks: [], reports: [], daily: { on: false, at: '18:00', last: '' } };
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
  address: trKey('This address can\u2019t be used. It must start with https://, or with http://localhost for a service on this computer.'),
  'no-models': trKey('The AI service offers no models.'),
  report: trKey('The AI service\u2019s report couldn\u2019t be read. Try again, or choose another model.'),
};
const agentFailed = (code) => tr(AGENT_FAILED[code] || AGENT_FAILED.service);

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
    if (entry.agent === state) agentWrite(entry, mode === 'auto');
  }, AGENT_PAUSE_MS));
}

async function agentWrite(entry, auto = false) {
  const state = setAgentState(entry, { state: 'writing' });
  let r;
  try {
    r = await window.api.agentAnswer({ accountId: entry.accountId, kind: AGENT.MAIL.includes(agentService(entry.accountId)) ? 'mail' : entry.kind, turns: AGENT.turnsOf(agentChat(entry), entry) });
  } catch {
    r = { error: 'service' };
  }
  // Dismissed, cleared from the list, or overtaken by a newer message.
  if (entry.agent !== state || inbox.get(entry.key) !== entry) return;
  if (r.text) {
    const draft = setAgentState(entry, { state: 'draft', text: r.text });
    if (auto) agentSendWhenFree(entry, draft, Date.now() + AGENT_WAIT_MAX_MS);
  } else {
    setAgentState(entry, r.handOver ? { state: 'handover' } : { state: 'failed', code: r.error });
  }
}

// ---------- sending by itself ----------
// Somebody is dealing with this chat already: the answer stays a draft.
function agentTaken(entry) {
  const writing = inboxReplyTo && inbox.get(inboxReplyTo);
  return entry.seen || Boolean(entry.reply) || !entry.canReply || Boolean(writing && agentChatKey(writing) === agentChatKey(entry));
}
// Sending opens the chat in its account, which would pull the page away from under you.
const agentInUse = (accountId) => activeId === accountId && !isPageOpen() && document.hasFocus();

function agentSendWhenFree(entry, draft, until) {
  const key = agentChatKey(entry);
  const recent = (agentSentAt.get(key) || []).filter((at) => Date.now() - at < 60 * 60 * 1000);
  const still = entry.agent === draft && inbox.get(entry.key) === entry;
  if (!still || agentTaken(entry) || AGENT.decide(agentView.accounts[entry.accountId], entry).mode !== 'auto') return;
  if (recent.length >= AGENT_PER_CHAT || Date.now() > until) return;
  if (agentInUse(entry.accountId)) {
    setTimeout(() => agentSendWhenFree(entry, draft, until), AGENT_RETRY_MS);
    return;
  }
  agentSentAt.set(key, [...recent, Date.now()]);
  agentSend(entry, draft.text);
}

function agentSend(entry, text) {
  entry.agent = { state: 'sent' };
  inboxSend(entry, text);
}

// ---------- in the Inbox ----------
// What the agent did with a message, and what you can do about it.
function agentNote(entry, canReply) {
  const on = agentView.ready && agentRules(entry.accountId).mode !== 'off';
  const button = (label, name, run, cls = 'inbox-act') => inboxButton(cls, label, `${entry.key}:agent-${name}`, run);
  const write = (label) => button(label, 'write', () => agentWrite(entry));
  const canWrite = canReply || agentDraftsOnly(entry);
  const box = make('div', 'agent-note');
  const { state, text, code } = entry.agent || {};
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
    box.append(make('span', 'agent-says', tr('Suggested by the AI agent')), said, actions);
  } else if (state === 'handover') {
    box.append(make('span', 'agent-says', tr('The AI agent left this one for you.')), dismiss());
  } else if (state === 'skipped') {
    box.append(make('span', 'agent-says', tr('The AI agent didn\u2019t answer: InboxHub can\u2019t tell whether this is a group.')));
    if (on) box.append(button(tr('Always answer this chat'), 'always', () => agentAlways(entry)));
    box.append(dismiss());
  } else {
    box.append(make('span', 'agent-says', agentFailed(code)), ...(on && canWrite ? [write(tr('Try again'))] : []), dismiss());
  }
  return [box];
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
  Settings.refresh();
  renderInboxSoon();
  renderReport();
  renderAsk(); // agent-ask-ui.js
}
window.api.on('agent', setAgentView);
window.addEventListener('load', () => window.api.agent().then(setAgentView).catch((err) => console.error('The AI agent is off:', err.message)));
