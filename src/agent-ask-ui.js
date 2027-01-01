// "Ask AI", opened from the Inbox: a chat with the AI service about your
// clients, your open tasks, or anything else. It only answers you: nothing
// here is sent to a client. Kept until InboxHub quits, and never saved.
// Loaded after agent-report-ui.js, whose reportChats() it uses.
const askDlg = document.getElementById('ask-dlg');
const askTalk = document.getElementById('ask-talk');
const askText = document.getElementById('ask-text');
const askSend = document.getElementById('ask-send');
const askAgain = document.getElementById('ask-again');
let askTurns = []; // { role: 'client' (you) | 'me' (the AI), text }
let askAbout = new Set(); // accounts whose messages the answers may be about
let askBusy = false;

function askBubble(cls, text) {
  const b = make('div', `agent-bubble ${cls}`, text);
  b.dir = 'auto';
  askTalk.append(b);
  askTalk.scrollTop = askTalk.scrollHeight;
  return b;
}

function askReset() {
  askTurns = [];
  askAbout = new Set();
  askTalk.replaceChildren();
}

function renderAsk() {
  document.getElementById('agent-ask-btn').hidden = !agentView.ready;
  askSend.disabled = askBusy || !agentView.ready;
  // What was said about an account goes out of sight when it is locked or removed.
  if ([...askAbout].some((id) => !reportShows(id))) askReset();
}

async function ask() {
  const question = askText.value.trim();
  if (!question || askBusy || !agentView.ready) return;
  const chats = reportChats().map((c) => ({ ...c, account: reportAccount(c.accountId) }));
  const tasks = agentView.tasks.filter((t) => reportShows(t.accountId));
  [...chats, ...tasks].forEach((c) => { if (c.accountId) askAbout.add(c.accountId); });
  const mine = askTurns;
  askText.value = '';
  askBusy = true;
  renderAsk();
  askBubble('client', question);
  const waiting = askBubble('agent', tr('The AI is writing\u2026'));
  const r = await window.api.askAgent({ chats, tasks: tasks.map((t) => t.id), turns: [...mine, { role: 'client', text: question }] }).catch(() => ({ error: 'service' }));
  waiting.remove();
  askBusy = false;
  renderAsk();
  if (mine !== askTurns) return; // started again, or an account was locked meanwhile
  if (r.error) {
    askBubble('note', r.error === 'refused' ? tr('The AI service didn\u2019t want to answer this.') : agentFailed(r.error));
    if (!askText.value) askText.value = question; // to try again
    return;
  }
  askTurns.push({ role: 'client', text: question }, { role: 'me', text: r.text });
  const answer = askBubble('agent', r.text);
  const copy = make('button', 'set-btn', tr('Copy'));
  copy.type = 'button';
  copy.onclick = () => {
    window.api.copyText(r.text);
    copy.textContent = tr('Copied.');
  };
  answer.append(copy);
  askTalk.scrollTop = askTalk.scrollHeight;
}

document.getElementById('agent-ask-btn').onclick = () => {
  renderAsk();
  askDlg.showModal();
  askText.focus();
};
askSend.onclick = ask;
askAgain.onclick = () => { askReset(); askText.focus(); };
askText.onkeydown = (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  ask();
};
document.getElementById('ask-close').onclick = () => askDlg.close();
askDlg.addEventListener('click', (e) => { if (e.target === askDlg) askDlg.close(); });
