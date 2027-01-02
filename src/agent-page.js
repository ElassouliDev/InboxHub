// The AI page, opened from its button in the sidebar: what waits for you and
// your open tasks (here), the reports (agent-report-ui.js) and Ask AI
// (agent-ask-ui.js). The button shows while the agent is on for an account.
// Setting the agent up stays in Settings; answering stays in the Inbox.
const agentPage = document.getElementById('agent-page');
const agentBtn = document.getElementById('agent-btn');
const agentBadge = document.getElementById('agent-badge');
const agentToday = document.getElementById('agent-today');
const AGENT_TABS = ['today', 'reports', 'ask'];
let agentTab = 'today';

const isAgentPageOpen = () => !agentPage.hidden;
const agentIsOn = () => agentView.ready && accounts.some((a) => agentRules(a.id).mode !== 'off');
const agentHasSaved = () => agentView.tasks.length > 0 || agentView.reports.length > 0;

// Messages the agent didn't answer, one for each chat, until you answer or dismiss them.
const agentWaiting = () => inbox.all()
  .filter((e) => e.agent && ['handover', 'failed'].includes(e.agent.state) && !e.reply && reportShows(e.accountId))
  .sort((a, b) => b.at - a.at || b.key - a.key);

function openAgentPage() {
  if (isAgentPageOpen()) return;
  closeAddPage();
  Settings.close();
  closeInbox();
  agentPage.hidden = false;
  agentBtn.classList.add('on');
  agentBtn.setAttribute('aria-pressed', 'true');
  Object.values(views).forEach((wv) => wv.classList.remove('active'));
  renderTabs();
  showAgentTab('today');
  document.getElementById('agent-title').focus();
}

// Hides the page; whoever calls this shows something else.
function closeAgentPage() {
  if (!isAgentPageOpen()) return;
  agentPage.hidden = true;
  agentBtn.classList.remove('on');
  agentBtn.setAttribute('aria-pressed', 'false');
}

function showAgentTab(tab) {
  agentTab = tab;
  reportStatus.textContent = '';
  AGENT_TABS.forEach((t) => {
    document.getElementById(`agent-tab-${t}`).setAttribute('aria-pressed', String(t === tab));
    document.getElementById(`agent-${t}`).hidden = t !== tab;
  });
  renderAgentPage();
}

function renderAgentButton() {
  agentBtn.hidden = !agentIsOn();
  const n = agentIsOn() ? agentWaiting().filter((e) => !e.seen).length : 0;
  agentBadge.textContent = n > 99 ? '99+' : n ? String(n) : '';
  const label = n ? trn(n, 'AI agent, {n} chat waiting for you', 'AI agent, {n} chats waiting for you') : tr('AI agent');
  agentBtn.setAttribute('aria-label', label);
  agentBtn.title = label;
}

function renderAgentPage() {
  renderAgentButton();
  renderAsk(); // also forgets what was said about a locked account
  if (!isAgentPageOpen()) return;
  document.getElementById('agent-off').hidden = agentIsOn();
  if (agentTab === 'reports') renderReport();
  if (agentTab === 'today') renderToday();
}

// ---------- today ----------
function agentWaitingItem(entry) {
  const acc = accounts.find((a) => a.id === entry.accountId);
  const li = make('li', entry.seen ? '' : 'unseen');
  const name = make('h3', '', entry.title || acc.name);
  const text = make('p', 'agent-message', entry.body || tr('New message'));
  name.dir = text.dir = 'auto';
  const failed = entry.agent.state === 'failed';
  const actions = make('div', 'agent-actions');
  const button = (label, id, run) => actions.append(inboxButton('inbox-act', label, `today:${entry.key}:${id}`, run));
  if (entry.canReply) button(tr('Reply'), 'reply', () => agentReplyInInbox(entry));
  button(tr('Open chat'), 'open', () => inboxOpenEntry(entry));
  if (failed && agentView.ready) button(tr('Try again'), 'again', () => agentWrite(entry));
  button(tr('Dismiss'), 'dismiss', () => setAgentState(entry, null));
  const from = make('p', 'set-hint', `${acc.name} \u00b7 `);
  from.append(entry.earlier ? tr('Earlier') : inboxTime(entry.at, Date.now()));
  li.append(name, from, text, ...(entry.heard ? [agentHeard(entry)] : []), make('p', 'agent-says', failed ? agentFailed(entry.agent.code) : tr('The AI agent left this one for you.')), actions);
  return li;
}

// The Inbox may be showing only some of the messages.
function agentReplyInInbox(entry) {
  inboxSearch.value = '';
  inboxFrom.value = '';
  openInbox();
  inboxOpenReply(entry);
}

function agentTasks() {
  const groups = new Map();
  agentView.tasks.filter((t) => reportShows(t.accountId)).forEach((t) => {
    const key = `${t.accountId}\n${t.chat}`;
    if (!groups.has(key)) groups.set(key, { accountId: t.accountId, chat: t.chat, tasks: [] });
    groups.get(key).tasks.push(t);
  });
  const open = (g) => g.tasks.some((t) => !t.done);
  return [...groups.values()].sort((a, b) => open(b) - open(a));
}

function agentTaskGroup({ accountId, chat, tasks }) {
  const box = make('section', 'report-chat');
  const name = make('h3', '', chat);
  name.dir = 'auto';
  const list = make('ul', 'report-tasks');
  [...tasks].sort((a, b) => a.done - b.done || a.at - b.at).forEach((t) => {
    const li = make('li');
    const line = make('label', t.done ? 'done' : '');
    const check = make('input');
    check.type = 'checkbox';
    check.dataset.focusKey = `today:task:${t.id}`;
    check.checked = t.done;
    check.onchange = () => window.api.changeAgent('task-done', { id: t.id, done: check.checked });
    const text = make('span', '', t.text);
    text.dir = 'auto';
    line.append(check, text);
    li.append(line);
    list.append(li);
  });
  box.append(name, make('p', 'set-hint', reportAccount(accountId)), list);
  return box;
}

function renderToday() {
  const active = agentToday.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active && active.dataset.focusKey;
  const card = (title, ...inside) => {
    const box = make('section', 'agent-card');
    box.append(make('h2', '', title), ...inside);
    return box;
  };
  const waiting = agentWaiting();
  const list = make('ul', 'agent-waiting');
  list.append(...waiting.map(agentWaitingItem));
  const drafts = inbox.all().filter((e) => e.agent && e.agent.state === 'draft' && !e.reply && reportShows(e.accountId)).length;
  const groups = agentTasks();
  const open = groups.flatMap((g) => g.tasks).filter((t) => !t.done).length;

  const nodes = [card(tr('Waiting for you'), ...(waiting.length ? [list] : [make('p', 'set-hint', tr('No chat is waiting for you.'))]))];
  if (drafts) {
    nodes[0].append(make('p', 'agent-drafts', trn(drafts, '{n} suggested reply is in the Inbox.', '{n} suggested replies are in the Inbox.')),
      inboxButton('link-btn', tr('Open the Inbox'), 'today:inbox', openInbox));
  }
  const earlier = pastCard(card); // agent-past.js
  if (earlier) nodes.push(earlier);
  const tasks = card(open ? trn(open, '{n} open task', '{n} open tasks') : tr('Tasks'), ...groups.map(agentTaskGroup));
  if (!groups.length) tasks.append(make('p', 'set-hint', tr('Tasks are found when a report is made.')), inboxButton('link-btn', tr('Go to the reports'), 'today:reports', () => showAgentTab('reports')));
  if (groups.some((g) => g.tasks.some((t) => t.done))) tasks.append(inboxButton('link-btn', tr('Remove finished tasks'), 'today:clear', () => window.api.changeAgent('clear-done')));
  nodes.push(tasks);
  agentToday.replaceChildren(...nodes);
  if (active) (agentToday.querySelector(`[data-focus-key="${CSS.escape(focusKey || '')}"]`) || agentToday).focus({ preventScroll: true });
}

AGENT_TABS.forEach((t) => { document.getElementById(`agent-tab-${t}`).onclick = () => { showAgentTab(t); if (t === 'ask') askText.focus(); }; });
agentBtn.onclick = () => (isAgentPageOpen() ? leaveInbox() : openAgentPage());
document.getElementById('agent-close').onclick = leaveInbox; // back to the account, as from the Inbox
document.getElementById('agent-set-up').onclick = () => Settings.open('agent');
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || !isAgentPageOpen() || e.defaultPrevented || MenuUI.isOpen() || document.querySelector('dialog[open]')) return;
  leaveInbox();
});
setInterval(() => { if (isAgentPageOpen()) renderAgentPage(); }, 30 * 1000); // "5 min ago"
