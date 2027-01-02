// Messages the AI agent never heard of, in WhatsApp: those you left unanswered
// earlier ("Find unanswered messages" on the AI page), and those that came
// while the internet was away. WhatsApp shows no notification for either, so
// its page is asked for the chat list and for the chats to be answered
// (webview-preload.js). They then go to the Inbox like any other message.
const PAST_MOST = 20; // chats read at once: many answers in a row look like spam
const MISSED_AUTO_MS = 2 * 60 * 60 * 1000; // away for longer: the answers stay drafts
const MISSED_CHECK_MS = 10 * 1000;
const MISSED_CHECKS = 12;

const pastAccounts = () => accounts.filter((a) => a.service === 'whatsapp' && views[a.id] && agentView.ready && agentRules(a.id).mode !== 'off' && !isAccountLocked(a.id));
const pastNever = (accountId, name) => agentRules(accountId).never.some((n) => AGENT.plainName(n) === AGENT.plainName(name));

// Lists what the client wrote since your last message. Returns the newest entry, or null.
function pastAdd(accountId, r, earlier) {
  const messages = r.messages.map((m) => ({ ...m, text: m.text || tr('(a photo or a file)') }));
  const from = messages.findIndex((m) => m.id);
  if (from < 0) return null;
  let newest = null;
  messages.slice(from).forEach((m, i) => {
    const known = inbox.ofAccount(accountId).find((e) => e.tag && e.tag === m.tag);
    const entry = known || inbox.add(accountId, { title: r.chat, chat: r.chat, kind: r.kind, body: m.text, tag: m.tag, id: m.id, load: r.load, canReply: true });
    if (!entry) return;
    if (!known) entry.earlier = earlier;
    if (earlier) entry.seen = true; // you found it yourself: nothing to count
    if (!i && !known) entry.before = messages.slice(0, from).map((x) => ({ role: x.mine ? 'me' : 'client', text: x.text }));
    newest = entry;
  });
  renderInboxSoon();
  return newest;
}

// Waits until the account may be opened. False when it took too long or `stopped`.
async function pastFree(accountId, stopped) {
  const until = Date.now() + AGENT_WAIT_MAX_MS;
  while (!await agentMayOpen({ accountId })) {
    if (Date.now() > until || stopped()) return false;
    await new Promise((ok) => setTimeout(ok, AGENT_RETRY_MS));
  }
  return !stopped();
}
const pastRead = (accountId, name) => agentAskPage(accountId, 'chat-mgr:read-chat', { name });

// ---------- "Find unanswered messages" ----------
// state: '' | 'looking' | 'found' | 'reading'
let past = { state: '', found: [], chosen: new Set(), done: 0, failed: [], note: '' };
const pastKey = (c) => `${c.accountId}\n${c.name}`;

async function pastFind() {
  const mine = past = { state: 'looking', found: [], chosen: new Set(), done: 0, failed: [], note: '' };
  renderAgentPage();
  let silent = 0;
  const from = pastAccounts();
  for (const { id } of from) {
    const r = await pastFree(id, () => past !== mine) ? await agentAskPage(id, 'chat-mgr:chats', { all: true }) : { ok: false };
    if (past !== mine) return;
    if (!r.ok || !r.chats.length) silent += 1;
    else mine.found.push(...r.chats.filter((c) => !c.mine && !c.twice && !pastNever(id, c.name)).map((c) => ({ ...c, accountId: id })));
  }
  mine.found.sort((a, b) => Boolean(b.unread) - Boolean(a.unread));
  mine.state = mine.found.length ? 'found' : '';
  mine.note = silent ? tr('InboxHub couldn\u2019t read the chat list. Open the account, wait until your chats are there, and try again.')
    : mine.found.length ? '' : tr('Every chat in the list has an answer from you.');
  renderAgentPage();
}

async function pastWrite() {
  const mine = past;
  const chosen = mine.found.filter((c) => mine.chosen.has(pastKey(c)));
  Object.assign(mine, { state: 'reading', done: 0, failed: [], note: '', of: chosen.length });
  renderAgentPage();
  const stopped = () => past !== mine || mine.stop;
  let written = 0;
  for (const c of chosen) {
    const may = await pastFree(c.accountId, stopped);
    if (stopped()) break;
    const r = may && !isAccountLocked(c.accountId) ? await pastRead(c.accountId, c.name) : { ok: false, reason: 'busy' };
    const entry = r.ok && pastAdd(c.accountId, r, true);
    if (entry && !entry.reply) {
      await agentWrite(entry);
      written += 1;
    } else if (!entry) {
      mine.failed.push({ name: c.name, why: r.reason === 'answered' ? tr('You had already answered.') : r.reason === 'busy' ? tr('You were using the account.') : tr('The chat couldn\u2019t be opened.') });
    }
    mine.done += 1;
    renderAgentPage();
  }
  if (past !== mine) return;
  Object.assign(mine, { state: '', found: [], chosen: new Set(), stop: false, note: trn(written, '{n} chat was read. Its suggested reply is in the Inbox, unless it is listed above as waiting for you.', '{n} chats were read. Their suggested replies are in the Inbox, unless they are listed above as waiting for you.') });
  renderAgentPage();
}

// Its card on the AI page (agent-page.js), or null without an account it works for.
function pastCard(card) {
  if (!pastAccounts().length && !past.state) return null;
  const button = (label, id, run, cls = 'inbox-act') => inboxButton(cls, label, `today:past-${id}`, run);
  const box = card(tr('Earlier messages'));
  const { state } = past;
  const close = () => { past = { state: '', found: [], chosen: new Set(), done: 0, failed: [], note: '' }; renderAgentPage(); };
  const status = make('p', 'set-hint', state === 'looking' ? tr('Looking through the chat list\u2026')
    : state === 'reading' ? tr('Reading the chats: {n} of {of}', { n: past.done, of: past.of }) : past.note);
  status.setAttribute('role', 'status');
  if (state === 'found') {
    const list = make('ul', 'past-list');
    past.found.filter((c) => !isAccountLocked(c.accountId)).forEach((c) => {
      const li = make('li');
      const line = make('label');
      const check = make('input');
      check.type = 'checkbox';
      check.dataset.focusKey = `today:past:${pastKey(c)}`;
      check.checked = past.chosen.has(pastKey(c));
      check.disabled = !check.checked && past.chosen.size >= PAST_MOST;
      check.onchange = () => { past.chosen[check.checked ? 'add' : 'delete'](pastKey(c)); renderAgentPage(); };
      const text = make('span', 'past-text');
      const name = make('b', '', c.name);
      const said = make('span', 'past-said', c.preview);
      name.dir = said.dir = 'auto';
      const about = [(accounts.find((a) => a.id === c.accountId) || {}).name, c.group && tr('Group'), c.unread && tr('Unread')].filter(Boolean).join(' \u00b7 ');
      text.append(name, make('span', 'set-hint', about), said);
      line.append(check, text);
      li.append(line);
      list.append(li);
    });
    const actions = make('div', 'agent-actions');
    const go = button(trn(past.chosen.size, 'Write a draft for {n} chat', 'Write drafts for {n} chats'), 'write', pastWrite, 'inbox-act agent-send');
    go.disabled = !past.chosen.size;
    actions.append(go, button(tr('Close'), 'close', close));
    box.append(make('p', 'set-hint', tr('In these chats the client wrote last. Choose up to {n}. InboxHub opens them, so they count as read, and the agent writes a draft for each. Nothing is sent until you send it.', { n: PAST_MOST })), list, actions);
    return box;
  }
  if (!state) {
    box.append(make('p', 'set-hint', tr('Messages in WhatsApp that you haven\u2019t answered, also from before InboxHub started.')),
      button(tr('Find unanswered messages'), 'find', pastFind, 'link-btn'));
  }
  if (past.failed.length) {
    const failed = make('ul', 'past-failed');
    failed.append(...past.failed.map(({ name, why }) => {
      const li = make('li', 'set-hint', tr('{name}: {note}', { name, note: why }));
      li.dir = 'auto';
      return li;
    }));
    box.append(failed);
  }
  if (status.textContent) box.append(status);
  if (state) box.append(button(tr('Stop'), 'stop', () => { if (state === 'looking') close(); else past.stop = true; }));
  return box;
}

// ---------- what came while the internet was away ----------
const missedFrom = new Map(); // accountId -> { at, chats } when it went
let missedRun = 0;
const missedState = (c) => `${c.unread}\n${c.preview}`;
const quickLook = async (id) => { const r = await agentAskPage(id, 'chat-mgr:chats', { all: false }); return r.ok ? r.chats : []; };

window.addEventListener('offline', () => {
  missedRun += 1;
  if (!agentView.missed) return;
  const at = Date.now();
  pastAccounts().forEach(async ({ id }) => {
    if (missedFrom.has(id)) return; // it came back only for a moment: what it was before still counts
    const chats = await quickLook(id);
    if (chats.length && !missedFrom.has(id)) missedFrom.set(id, { at, chats });
  });
});
window.addEventListener('online', () => {
  const run = ++missedRun;
  pastAccounts().forEach(({ id }) => { if (missedFrom.has(id)) missedAnswer(id, () => run !== missedRun || !agentView.missed); });
});

async function missedAnswer(accountId, stopped) {
  const { at, chats: before } = missedFrom.get(accountId);
  const back = Date.now();
  // WhatsApp needs a while to fetch them all: until the list stays the same.
  let now = [];
  for (let i = 0, same = 0; i < MISSED_CHECKS && same < 2; i++) {
    await new Promise((ok) => setTimeout(ok, MISSED_CHECK_MS));
    if (stopped()) return;
    const next = await quickLook(accountId);
    same = next.length && JSON.stringify(next) === JSON.stringify(now) ? same + 1 : 0;
    now = next;
  }
  missedFrom.delete(accountId);
  const was = new Map(before.map((c) => [AGENT.plainName(c.name), missedState(c)]));
  const { kinds, always } = agentRules(accountId);
  const wanted = (c) => !c.group || kinds.includes('group') || always.some((n) => AGENT.plainName(n) === AGENT.plainName(c.name));
  const missed = now.filter((c) => c.unread && !c.mine && !c.twice && !pastNever(accountId, c.name) && wanted(c) && was.get(AGENT.plainName(c.name)) !== missedState(c)
    && !inbox.ofAccount(accountId).some((e) => e.at >= at && AGENT.plainName(e.chat) === AGENT.plainName(c.name))); // told of after all
  for (const c of missed.slice(0, PAST_MOST)) {
    if (!await pastFree(accountId, stopped) || isAccountLocked(accountId)) return;
    const r = await pastRead(accountId, c.name);
    const entry = r.ok && pastAdd(accountId, r, back - at > MISSED_AUTO_MS);
    if (!entry) continue;
    entry.seen = false; // new to you
    agentMessage(entry);
  }
  renderInboxSoon();
}
