// The reports on the AI page: what each chat was about on a day, and its tasks
// as they were then. One for each day is kept by agent-main.js; the tasks you
// can tick off are under Today (agent-page.js).
const reportBody = document.getElementById('report-body');
const reportStatus = document.getElementById('report-status');
const reportMake = document.getElementById('report-make');
const reportDays = document.getElementById('report-days');
const reportDaily = document.getElementById('report-daily');
const reportDailyAt = document.getElementById('report-daily-at');
const REPORT_RETRY_MS = 15 * 60 * 1000;
const reportImported = document.getElementById('report-imported');
let reportDay = ''; // the day shown; '' is the latest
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
    chat.lines.push(...(e.before || []), { role: 'client', text: AGENT.said(e) });
    if (e.reply && e.reply.state === 'sent') chat.lines.push({ role: 'me', text: e.reply.text });
  });
  return [...chats.values()].reverse();
}

// Without what is about locked or removed accounts. The newest first,
// and in each the chats with something to do.
const reportOpen = (c) => c.tasks.some((t) => !t.done);
const reportsShown = () => agentView.reports.map((r) => ({ ...r, chats: r.chats.filter((c) => reportShows(c.accountId)).sort((a, b) => reportOpen(b) - reportOpen(a)) })).filter((r) => r.chats.length).reverse();
const reportShown = () => { const all = reportsShown(); return all.find((r) => r.day === reportDay) || all[0]; };
const reportAccount = (accountId) => (accountId ? accounts.find((a) => a.id === accountId).name : tr('Imported chat'));

const reportDayName = (day, options) => new Date(`${day}T12:00`).toLocaleDateString(I18N.locale, options);

function renderReport() {
  reportMake.textContent = reportBusy ? tr('Reading the chats\u2026') : tr('Make a new report');
  reportMake.disabled = reportBusy || !agentView.ready;
  document.getElementById('report-imported-line').hidden = !agentView.examples.length;
  reportDaily.checked = agentView.daily.on;
  reportDailyAt.disabled = !agentView.daily.on;
  if (document.activeElement !== reportDailyAt) reportDailyAt.value = agentView.daily.at;

  const page = document.getElementById('agent-reports');
  const active = page.contains(document.activeElement) ? document.activeElement : null;
  const report = reportShown();
  reportDays.hidden = !report;
  reportDays.replaceChildren(...reportsShown().map(({ day, chats }) => {
    const b = inboxButton('report-day', '', `day:${day}`, () => { reportDay = day; reportStatus.textContent = ''; renderReport(); reportBody.scrollTop = 0; });
    b.setAttribute('aria-pressed', String(day === report.day));
    b.append(make('b', '', reportDayName(day, { weekday: 'short', day: 'numeric', month: 'short' })), make('span', '', trn(chats.length, '{n} chat', '{n} chats')));
    return b;
  }));
  if (!report) {
    reportBody.replaceChildren(make('p', 'set-hint', tr('No report yet.')));
  } else {
    const button = (label, id, run) => inboxButton('link-btn', label, `report:${id}`, run);
    const tools = make('div', 'report-bar');
    tools.append(
      button(tr('Copy report'), 'copy', () => copyReport(report.chats)),
      button(tr('Save as a file\u2026'), 'save', saveReport),
      button(tr('Delete this day\u2019s report'), 'remove', () => window.api.changeAgent('remove-report', report.day)),
    );
    reportBody.replaceChildren(make('h2', '', reportDayName(report.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })), tools, ...report.chats.map((group, i) => {
      const { accountId, chat, summary, details, missing, next, tasks } = group;
      const box = make('section', 'report-chat');
      const name = make('h3', '', chat);
      const text = make('p', '', summary);
      const list = make('ul', 'report-tasks');
      name.dir = text.dir = 'auto';
      list.append(...tasks.map((t) => {
        const li = make('li', t.done ? 'done' : '', `${t.done ? '\u2713' : '\u2022'} ${t.text}`);
        li.dir = 'auto';
        return li;
      }));
      const more = [];
      if (details.length) {
        const facts = make('dl', 'report-details');
        facts.append(...details.flatMap((d) => [make('dt', '', d.name), make('dd', '', d.value)]));
        facts.querySelectorAll('dt, dd').forEach((x) => { x.dir = 'auto'; });
        more.push(make('h4', '', tr('What the client sent')), facts);
      }
      const line = (cls, label, words) => {
        const p = make('p', cls);
        const said = make('span', '', words);
        said.dir = 'auto';
        p.append(make('b', '', label), ' ', said);
        more.push(p);
      };
      if (missing.length) line('report-missing', tr('Still missing:'), missing.join(tr(', ')));
      if (next) line('report-next', tr('Next step:'), next);
      box.append(name, make('p', 'set-hint', reportAccount(accountId)), text, ...more, tasks.length ? list : make('p', 'set-hint', tr('Nothing left to do.')),
        // One client's part, without the others: for when it goes to that client.
        button(tr('Copy this chat\u2019s part'), `copy-${i}`, () => copyReport([group])));
      return box;
    }));
  }
  if (active && !active.isConnected) (page.querySelector(`[data-focus-key="${CSS.escape(active.dataset.focusKey || '')}"]`) || reportBody).focus({ preventScroll: true });
}

async function askForReport(what) {
  reportBusy = true;
  renderAgentPage();
  const r = await window.api.agentReport({ chats: reportChats(), language: I18N.language, ...what }).catch(() => ({ error: 'service' }));
  reportBusy = false;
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
  renderAgentPage();
}
setInterval(dailyReport, 60 * 1000);

async function makeReport() {
  if (reportBusy) return;
  reportStatus.textContent = '';
  const r = await askForReport({ imported: reportImported.checked && agentView.examples.length > 0 });
  if (r.error) {
    reportStatus.textContent = r.error === 'nothing' ? tr('No messages have arrived yet in the chats you chose for the AI agent.') : agentFailed(r.error);
  } else {
    reportDay = '';
    const open = agentView.tasks.filter((t) => !t.done && reportShows(t.accountId)).length;
    reportStatus.textContent = [
      open ? trn(open, '{n} open task', '{n} open tasks') : tr('Nothing left to do.'),
      r.left ? trn(r.left, '{n} older chat didn\u2019t fit in this report.', '{n} older chats didn\u2019t fit in this report.') : '',
    ].filter(Boolean).join(' ');
  }
  renderReport();
}

const reportText = (groups) => groups.map(({ accountId, chat, summary, details, missing, next, tasks }) => [
    `${chat} (${reportAccount(accountId)})`, summary, ...details.map((d) => tr('{name}: {note}', { name: d.name, note: d.value })),
    missing.length ? `${tr('Still missing:')} ${missing.join(tr(', '))}` : '', next ? `${tr('Next step:')} ${next}` : '', ...tasks.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.text}`),
  ].filter(Boolean).join('\n')).join('\n\n');

function copyReport(groups) {
  window.api.copyText(reportText(groups));
  reportStatus.textContent = tr('Copied.');
}

async function saveReport() {
  const r = await window.api.saveAgentReport(reportText(reportShown().chats)).catch(() => ({ error: 'save' }));
  if (!r.canceled) reportStatus.textContent = r.error ? tr('It couldn\u2019t be saved.') : tr('Saved.');
}

reportMake.onclick = makeReport;
const saveDaily = () => {
  reportTriedAt = 0;
  window.api.changeAgent('daily', { on: reportDaily.checked, at: reportDailyAt.value || agentView.daily.at }).catch(renderReport);
};
reportDaily.onchange = saveDaily;
reportDailyAt.onchange = saveDaily;
