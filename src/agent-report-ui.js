// The client report, opened from the Inbox: the open tasks the agent found in
// your clients' chats, and after making a new report, what each chat is about.
// The summaries are kept until InboxHub quits; the tasks by agent-main.js.
const reportDlg = document.getElementById('report-dlg');
const reportBody = document.getElementById('report-body');
const reportStatus = document.getElementById('report-status');
const reportMake = document.getElementById('report-make');
const reportImported = document.getElementById('report-imported');
let lastReport = null; // { at, chats: [{ accountId, chat, summary }], left }
let reportBusy = false;

const reportShows = (accountId) => !accountId || (accounts.some((a) => a.id === accountId) && !isAccountLocked(accountId));

// Only the chats the agent may answer: no other one is sent to the AI service. The newest first.
function reportChats() {
  const chats = new Map();
  inbox.all().filter((e) => e.body && reportShows(e.accountId) && AGENT.decide(agentView.accounts[e.accountId], e).mode !== 'off').sort((a, b) => a.at - b.at || a.key - b.key).forEach((e) => {
    const key = agentChatKey(e);
    const chat = chats.get(key) || { accountId: e.accountId, chat: e.chat, lines: [] };
    chats.delete(key); // and back in, as the newest
    chats.set(key, chat);
    chat.lines.push({ role: 'client', text: e.body });
    if (e.reply && e.reply.state === 'sent') chat.lines.push({ role: 'me', text: e.reply.text });
  });
  return [...chats.values()].reverse();
}

// Tasks and summaries together, by chat: those with something to do first.
function reportGroups() {
  const groups = new Map();
  const group = ({ accountId, chat }) => {
    const key = `${accountId}\n${chat}`;
    if (!groups.has(key)) groups.set(key, { accountId, chat, summary: '', tasks: [] });
    return groups.get(key);
  };
  agentView.tasks.filter((t) => reportShows(t.accountId)).forEach((t) => group(t).tasks.push(t));
  (lastReport ? lastReport.chats : []).filter((c) => reportShows(c.accountId)).forEach((c) => { group(c).summary = c.summary; });
  const open = (g) => g.tasks.filter((t) => !t.done).length;
  return [...groups.values()].sort((a, b) => Boolean(open(b)) - Boolean(open(a)));
}
const reportAccount = (accountId) => (accountId ? accounts.find((a) => a.id === accountId).name : tr('Imported chat'));

function renderReport() {
  document.getElementById('agent-report-btn').hidden = !agentView.ready && !agentView.tasks.length;
  if (!reportDlg.open) return;
  reportMake.textContent = reportBusy ? tr('Reading the chats\u2026') : tr('Make a new report');
  reportMake.disabled = reportBusy || !agentView.ready;
  document.getElementById('report-imported-line').hidden = !agentView.examples.length;
  const focused = reportBody.contains(document.activeElement) && document.activeElement.id;
  const groups = reportGroups();
  document.getElementById('report-copy').disabled = !groups.length;
  const nodes = groups.map(({ accountId, chat, summary, tasks }) => {
    const box = make('section', 'report-chat');
    const name = make('h4', '', chat);
    name.dir = 'auto';
    box.append(name, make('p', 'set-hint', reportAccount(accountId)));
    if (summary) {
      const text = make('p', '', summary);
      text.dir = 'auto';
      box.append(text);
    }
    const list = make('ul', 'report-tasks');
    [...tasks].sort((a, b) => a.done - b.done || a.at - b.at).forEach((t) => {
      const li = make('li');
      const line = make('label', t.done ? 'done' : '');
      const check = make('input');
      check.type = 'checkbox';
      check.id = `task-${t.id}`;
      check.checked = t.done;
      check.onchange = () => window.api.changeAgent('task-done', { id: t.id, done: check.checked });
      const text = make('span', '', t.text);
      text.dir = 'auto';
      line.append(check, text);
      li.append(line);
      list.append(li);
    });
    if (tasks.length) box.append(list);
    else if (summary) box.append(make('p', 'set-hint', tr('Nothing left to do.')));
    return box;
  });
  if (!nodes.length) nodes.push(make('p', 'set-hint', tr('No report yet.')));
  if (agentView.tasks.some((t) => t.done)) {
    const clear = make('button', 'link-btn', tr('Remove finished tasks'));
    clear.type = 'button';
    clear.onclick = () => window.api.changeAgent('clear-done');
    nodes.push(clear);
  }
  reportBody.replaceChildren(...nodes);
  if (focused) (document.getElementById(focused) || reportBody).focus({ preventScroll: true });
}

async function makeReport() {
  if (reportBusy) return;
  reportBusy = true;
  reportStatus.textContent = '';
  renderReport();
  const r = await window.api.agentReport({ chats: reportChats(), imported: reportImported.checked && agentView.examples.length > 0, language: I18N.language }).catch(() => ({ error: 'service' }));
  reportBusy = false;
  if (r.error) {
    reportStatus.textContent = r.error === 'nothing' ? tr('No messages have arrived yet in the chats you chose for the AI agent.') : agentFailed(r.error);
  } else {
    lastReport = r;
    const open = agentView.tasks.filter((t) => !t.done && reportShows(t.accountId)).length;
    reportStatus.textContent = [
      open ? trn(open, '{n} open task', '{n} open tasks') : tr('Nothing left to do.'),
      r.left ? trn(r.left, '{n} older chat didn\u2019t fit in this report.', '{n} older chats didn\u2019t fit in this report.') : '',
    ].filter(Boolean).join(' ');
  }
  renderReport();
}

function copyReport() {
  const text = reportGroups().map(({ accountId, chat, summary, tasks }) => [
    `${chat} (${reportAccount(accountId)})`, summary, ...tasks.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`),
  ].filter(Boolean).join('\n')).join('\n\n');
  window.api.copyText(text);
  reportStatus.textContent = tr('Copied.');
}

document.getElementById('agent-report-btn').onclick = () => {
  reportStatus.textContent = '';
  reportDlg.showModal();
  renderReport();
};
reportMake.onclick = makeReport;
document.getElementById('report-copy').onclick = copyReport;
document.getElementById('report-close').onclick = () => reportDlg.close();
reportDlg.addEventListener('click', (e) => { if (e.target === reportDlg) reportDlg.close(); });
