// "How to enable AI": the steps to set the AI agent up, each ticked once it is
// done. Shown by itself once, the first time InboxHub opens after it was
// installed (main.js remembers that), and from Settings > AI agent at any time.
const guideDlg = document.createElement('dialog');
guideDlg.id = 'ai-guide';
guideDlg.setAttribute('aria-labelledby', 'ai-guide-title');
document.body.append(guideDlg);
guideDlg.addEventListener('click', (e) => { if (e.target === guideDlg) guideDlg.close(); });
guideDlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });

const KEY_PAGES = { // by service (agent-services.js)
  claude: 'https://platform.claude.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
  groq: 'https://console.groq.com/keys',
};

function openAgentGuide() {
  const { el } = Settings;
  const title = el('h3', '', tr('How to enable AI'));
  title.id = 'ai-guide-title';
  const steps = el('ol', 'guide-steps');
  const step = (done, name, text, ...more) => {
    const li = el('li', done ? 'done' : '');
    const head = el('h4', '', name);
    if (done) head.append(el('span', 'guide-done', tr('Done')));
    li.append(head, el('p', '', text), ...more);
    steps.append(li);
  };
  const pages = el('div', 'guide-links');
  pages.append(...Object.entries(KEY_PAGES).map(([id, url]) => {
    const b = el('button', 'link-btn', AI_SERVICES[id].label);
    b.type = 'button';
    b.onclick = () => window.api.openLink(url);
    return b;
  }));
  step(agentView.hasKey, tr('Get an API key'), tr('Sign in at an AI service and create a key there. The service charges you for what the agent uses. Get one from:'), pages);
  step(agentView.ready, tr('Connect the service'), tr('In Settings, under AI agent, choose the service, paste the key and press \u201cConnect\u201d.'));
  step(Boolean(agentView.info), tr('Describe your business'), tr('Write what you offer, your prices and your opening hours. The agent answers only from what you tell it.'));
  step(agentView.examples.length > 0, tr('Let it learn from past chats (optional)'), tr('Export a chat with a client from WhatsApp or Telegram and choose the file under \u201cLearn from past chats\u201d. The agent learns your style from your answers.'));
  step(agentIsOn(), tr('Turn it on for an account'), tr('Under \u201cAccounts\u201d, choose \u201cDraft\u201d to check each answer before you send it, or \u201cAutomatic\u201d to have it sent by itself.'));
  step(agentView.voice.on && agentView.voice.ready, tr('Voice messages (optional)'), tr('For WhatsApp. Turn them on under \u201cVoice messages\u201d. Your computer can write them down after one download, or a service such as OpenAI or Groq with its key. Claude can\u2019t listen to recordings.'));

  const actions = el('div', 'dlg-actions');
  const later = el('button', '', tr('Close'));
  later.type = 'button';
  later.onclick = () => guideDlg.close();
  const go = el('button', 'primary', tr('Set up the agent'));
  go.type = 'button';
  go.onclick = () => { guideDlg.close(); Settings.open('agent'); };
  actions.append(later, go);
  guideDlg.replaceChildren(title, el('p', '', tr('The AI agent answers your clients for you. It is off until you set it up.')), steps, actions);
  if (!guideDlg.open) guideDlg.showModal();
  go.focus({ preventScroll: true });
  guideDlg.scrollTop = 0;
}

// Behind the app lock nothing is shown, so it is asked again after unlocking.
async function offerAgentGuide() {
  if (document.querySelector('dialog[open]') || !await window.api.agentGuideDue()) return;
  setAgentView(await window.api.agent()); // what is done already
  openAgentGuide();
}
window.api.on('unlocked', offerAgentGuide);
