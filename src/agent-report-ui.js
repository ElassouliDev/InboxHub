// The client report, opened from the Inbox: the open tasks the agent found in
// your clients' chats, and after making a new report, what each chat is about.
// The tasks and one report for each day are kept by agent-main.js.
const reportDlg = document.getElementById('report-dlg');
const reportBody = document.getElementById('report-body');
const reportStatus = document.getElementById('report-status');
const reportMake = document.getElementById('report-make');
const reportDay = document.getElementById('report-day');
const reportDaily = document.getElementById('report-daily');
const reportDailyAt = document.getElementById('report-daily-at');
const REPORT_RETRY_MS = 15 * 60 * 1000;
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

// An earlier day's report, as it was then; '' is now.
const reportOfDay = () => agentView.reports.find((r) => r.day === reportDay.value);

// Tasks and summaries together, by chat: those with something to do first.
function reportGroups() {
  const past = reportOfDay();
  if (past) return past.chats.filter((c) => reportShows(c.accountId));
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
  const days = agentView.reports.filter((r) => r.chats.some((c) => reportShows(c.accountId))).map((r) => r.day).reverse();
  const shown = days.includes(reportDay.value) ? reportDay.value : '';
  const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString(I18N.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  reportDay.replaceChildren(new Option(tr('Now'), ''), ...days.map((day) => new Option(dayName(day), day)));
  reportDay.value = shown;
  document.getElementById('report-day-line').hidden = !days.length;
  reportDaily.checked = agentView.daily.on;
  reportDailyAt.disabled = !agentView.daily.on;
  if (document.activeElement !== reportDailyAt) reportDailyAt.value = agentView.daily.at;
  const past = Boolean(reportOfDay());
  const focused = reportBody.contains(document.activeElement) && document.activeElement.id;
  const groups = reportGroups();
  document.getElementById('report-copy').disabled = document.getElementById('report-save').disabled = !groups.length;
  const nodes = groups.map((group) => {
    const { accountId, chat, summary, tasks } = group;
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
      if (past) {
        const text = make('p', '', `${t.done ? '\u2713' : '\u2022'} ${t.text}`);
        text.dir = 'auto';
        li.append(text);
        list.append(li);
        return;
      }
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
    // One client's part, without the others: for when it goes to that client.
    const copy = make('button', 'link-btn', tr('Copy this chat\u2019s part'));
    copy.type = 'button';
    copy.onclick = () => copyReport([group]);
    box.append(copy);
    return box;
  });
  if (!nodes.length) nodes.push(make('p', 'set-hint', tr('No report yet.')));
  if (past) {
    const remove = make('button', 'link-btn', tr('Delete this day\u2019s report'));
    remove.type = 'button';
    remove.onclick = () => window.api.changeAgent('remove-report', reportDay.value);
    nodes.push(remove);
  } else if (agentView.tasks.some((t) => t.done)) {
    const clear = make('button', 'link-btn', tr('Remove finished tasks'));
    clear.type = 'button';
    clear.onclick = () => window.api.changeAgent('clear-done');
    nodes.push(clear);
  }
  reportBody.replaceChildren(...nodes);
  if (focused) (document.getElementById(focused) || reportBody).focus({ preventScroll: true });
}

async function askForReport(what) {
  reportBusy = true;
  renderReport();
  const r = await window.api.agentReport({ chats: reportChats(), language: I18N.language, ...what }).catch(() => ({ error: 'service' }));
  reportBusy = false;
  if (!r.error) lastReport = r;
  return r;
}

// ---------- every day by itself ----------
let reportTriedAt = 0;
async function dailyReport() {
  const { on, at, last } = agentView.daily;
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  if (!on || !agentView.ready || reportBusy || last === today || `${two(now.getHours())}:${two(now.getMinutes())}` < at) return;
  // After a failure, or with no messages yet, it waits a while.
  if (Date.now() - reportTriedAt < REPORT_RETRY_MS) return;
  reportTriedAt = Date.now();
  await askForReport({ daily: true });
  renderReport();
}
setInterval(dailyReport, 60 * 1000);

async function makeReport() {
  if (reportBusy) return;
  reportStatus.textContent = '';
  reportDay.value = '';
  const r = await askForReport({ imported: reportImported.checked && agentView.examples.length > 0 });
  if (r.error) {
    reportStatus.textContent = r.error === 'nothing' ? tr('No messages have arrived yet in the chats you chose for the AI agent.') : agentFailed(r.error);
  } else {
    const open = agentView.tasks.filter((t) => !t.done && reportShows(t.accountId)).length;
    reportStatus.textContent = [
      open ? trn(open, '{n} open task', '{n} open tasks') : tr('Nothing left to do.'),
      r.left ? trn(r.left, '{n} older chat didn\u2019t fit in this report.', '{n} older chats didn\u2019t fit in this report.') : '',
    ].filter(Boolean).join(' ');
  }
  renderReport();
}

const reportText = (groups) => groups.map(({ accountId, chat, summary, tasks }) => [
    `${chat} (${reportAccount(accountId)})`, summary, ...tasks.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`),
  ].filter(Boolean).join('\n')).join('\n\n');

function copyReport(groups) {
  window.api.copyText(reportText(groups));
  reportStatus.textContent = tr('Copied.');
}

document.getElementById('agent-report-btn').onclick = () => {
  reportStatus.textContent = '';
  reportDlg.showModal();
  renderReport();
};
reportMake.onclick = makeReport;
document.getElementById('report-copy').onclick = () => copyReport(reportGroups());
document.getElementById('report-save').onclick = async () => {
  const r = await window.api.saveAgentReport(reportText(reportGroups())).catch(() => ({ error: 'save' }));
  if (!r.canceled) reportStatus.textContent = r.error ? tr('It couldn\u2019t be saved.') : tr('Saved.');
};
reportDay.onchange = () => { reportStatus.textContent = ''; renderReport(); };
const saveDaily = () => {
  reportTriedAt = 0;
  window.api.changeAgent('daily', { on: reportDaily.checked, at: reportDailyAt.value || agentView.daily.at }).catch(renderReport);
};
reportDaily.onchange = saveDaily;
reportDailyAt.onchange = saveDaily;
document.getElementById('report-close').onclick = () => reportDlg.close();
reportDlg.addEventListener('click', (e) => { if (e.target === reportDlg) reportDlg.close(); });
