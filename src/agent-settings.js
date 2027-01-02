// Settings > AI agent: the AI service, which accounts and chats the agent
// answers, and teaching it. What is chosen here is kept by agent-main.js.
Settings.addSection({
  id: 'agent',
  title: trKey('AI agent'),
  order: 45,
  pages: [
    ['service', trKey('AI service')],
    ['accounts', trKey('Accounts')],
    ['when', trKey('When it answers')],
    ['voice', trKey('Voice messages')],
    ['business', trKey('Your business')],
    ['learn', trKey('Teach the agent')],
  ],
  build(body) {
    const { el, action, onRefresh } = Settings;
    const change = (what, value) => window.api.changeAgent(what, value);
    const status = () => {
      const line = el('p', 'set-hint agent-status');
      line.setAttribute('role', 'status');
      return line;
    };
    const field = (label, control) => {
      const wrap = el('label', 'reply-field');
      wrap.append(el('span', '', label), control);
      return wrap;
    };
    const picker = (options) => {
      const select = el('select');
      select.append(...options.map(([value, text]) => new Option(text, value)));
      return select;
    };
    const part = (page, title, hint) => {
      const box = el('div', 'agent-part');
      box.dataset.page = page;
      box.append(el('h3', '', title));
      if (hint) box.append(el('p', 'set-hint', hint));
      body.append(box);
      return box;
    };
    const confirmed = async (title, text, okLabel) => Boolean(await ask({ title, text, okLabel, danger: true }));
    // Draws a list again only when it changed, so the keyboard stays where it is.
    const whenChanged = (value, draw) => {
      let before;
      onRefresh(() => {
        const now = JSON.stringify(value());
        if (now === before) return;
        before = now;
        draw();
      });
    };

    const intro = el('div');
    intro.dataset.page = 'service';
    body.append(intro);
    intro.append(el('p', 'set-intro', tr('The agent writes answers to your clients in WhatsApp, Telegram, Messenger, Slack, Teams and Discord, and drafts for mail and LinkedIn. You choose the accounts and chats, and whether it sends the answers or leaves them in the Inbox for you to send.')));

    const guideRow = el('div', 'set-actions');
    guideRow.append(action(tr('How to enable AI'), openAgentGuide));
    intro.append(guideRow);

    // The way to what is saved, also when the button in the sidebar is gone.
    const toPage = action(tr('Open the agent\u2019s page'), openAgentPage);
    const toPageRow = el('div', 'set-actions');
    toPageRow.append(toPage);
    intro.append(toPageRow);
    onRefresh(() => { toPageRow.hidden = !agentIsOn() && !agentHasSaved(); });

    // ---------- the AI service ----------
    const service = part('service', tr('AI service'), tr('You need your own key from the service, which charges you for what the agent uses. The messages it answers, and what you teach it, are sent to that service.'));
    const which = searchPicker({ label: tr('Service'), none: tr('Nothing found. Choose \u201cAnother service\u201d to enter its address.') });
    which.id = 'agent-service';
    which.setOptions(Object.entries(AI_SERVICES).map(([id, s]) => [id, id === 'other' ? tr('Another service (enter its address)') : s.local ? tr('{name} (on this computer)', { name: s.label }) : s.label]));
    which.value = 'claude';
    const address = el('input');
    address.type = 'text';
    address.dir = 'ltr';
    address.placeholder = 'http://localhost:11434/v1';
    const key = el('input');
    key.type = 'password';
    key.dir = 'ltr';
    key.autocomplete = 'off';
    const addressField = field(tr('Address (for services that work like OpenAI, such as Ollama)'), address);
    const connected = status();
    const model = searchPicker({ label: tr('Model'), none: tr('No model found.') });
    model.id = 'agent-model';
    const modelField = field(tr('Model'), model);
    const showService = () => {
      addressField.hidden = which.value !== 'other';
      key.placeholder = agentView.hasKey && which.value === agentView.service ? tr('Saved. Type a new key to change it.') : AI_SERVICES[which.value].local ? tr('Leave empty if it needs none') : '';
    };
    which.onchange = showService;
    const connect = action(tr('Connect'), async () => {
      connect.disabled = true;
      connected.textContent = tr('Connecting\u2026');
      const r = await window.api.connectAgent({ service: which.value, address: address.value, key: key.value }).catch(() => ({ error: 'service' }));
      connect.disabled = false;
      if (r.error) {
        connected.textContent = agentFailed(r.error);
        return;
      }
      key.value = '';
      setAgentView(r);
      connected.textContent = !r.model ? tr('Connected. Now choose a model.')
        : r.keyForNow ? tr('Connected. This computer can\u2019t store the key safely, so you need to enter it again after a restart.') : tr('Connected.');
    }, 'primary');
    const disconnect = action(tr('Disconnect'), async () => {
      if (!await confirmed(tr('Disconnect the AI service?'), tr('The key is deleted from this computer and the agent stops. What you taught it stays.'), tr('Disconnect'))) return;
      connected.textContent = '';
      await change('disconnect');
    });
    model.onchange = () => change('model', model.value);
    const connectRow = el('div', 'set-actions');
    connectRow.append(connect, disconnect);
    service.append(field(tr('Service'), which), addressField, field(tr('Key'), key), connectRow, connected, modelField);
    whenChanged(() => [agentView.service, agentView.address, agentView.hasKey, agentView.model, agentView.models], () => {
      if (agentView.service) which.value = agentView.service;
      address.value = agentView.address || '';
      address.dataset.saved = address.value;
      model.setOptions(agentView.models.map((m) => [m, m]));
      model.input.placeholder = tr('Choose a model');
      model.value = agentView.model || '';
      modelField.hidden = disconnect.hidden = !agentView.service;
      showService();
    });

    // ---------- accounts and chats ----------
    const where = part('accounts', tr('Accounts'), tr('\u201cDraft\u201d puts an answer in the Inbox for you to check and send. \u201cAutomatic\u201d sends it without asking.'));
    const accountList = el('div');
    where.append(accountList);
    const KIND_LABELS = { direct: tr('Direct chats'), group: tr('Groups'), channel: tr('Channels'), unknown: tr('Chats that InboxHub can\u2019t tell apart') };
    const opened = new Set(); // the accounts whose lists of names are open

    function accountRules(acc) {
      const rules = agentRules(acc.id);
      const save = (next) => change('account', { id: acc.id, rules: { ...agentRules(acc.id), ...next } });
      const box = el('div', 'agent-account');
      const draftsOnly = AGENT.DRAFT_ONLY.includes(acc.service);
      const mode = picker([['off', tr('Off')], ['draft', tr('Draft')], ...(draftsOnly ? [] : [['auto', tr('Automatic')]])]);
      mode.id = `agent-mode-${acc.id}`;
      mode.value = rules.mode;
      mode.onchange = async () => {
        const wanted = mode.value;
        if (wanted === 'auto' && !await confirmed(tr('Let the agent answer by itself in \u201c{name}\u201d?', { name: acc.name }),
          tr('It sends answers to your clients without showing them to you first, and it can make mistakes. WhatsApp and other services may also limit or block accounts that send automatic messages. Try \u201cDraft\u201d first.'), tr('Send automatically'))) {
          mode.value = agentRules(acc.id).mode;
          return;
        }
        save({ mode: wanted });
      };
      box.append(Settings.row({ label: acc.name, hint: serviceName(acc), control: mode }));
      if (rules.mode === 'off') return box;

      const kinds = AGENT.KINDS_OF[acc.service];
      const choices = el('div', 'agent-kinds');
      kinds.forEach((kind) => {
        const line = el('label');
        const check = el('input');
        check.type = 'checkbox';
        check.id = `agent-${kind}-${acc.id}`;
        check.checked = rules.kinds.includes(kind);
        check.onchange = () => {
          const now = agentRules(acc.id).kinds.filter((k) => k !== kind);
          save({ kinds: check.checked ? [...now, kind] : now });
        };
        line.append(check, el('span', '', draftsOnly ? tr('Write a draft for every message') : kinds.length === 1 ? tr('All chats, also groups') : KIND_LABELS[kind]));
        choices.append(line);
      });
      box.append(choices);
      if (draftsOnly) box.append(el('p', 'set-hint', tr('InboxHub can\u2019t send in {service}, so the agent writes drafts for you to copy. It sees only what the notification shows. Without the tick, use \u201cSuggest a reply\u201d in the Inbox.', { service: serviceName(acc) })));
      else if (kinds.length === 1) box.append(el('p', 'set-hint', tr('{service} doesn\u2019t tell InboxHub which chats are groups, so choose all chats or list the ones to answer.', { service: serviceName(acc) })));

      const more = el('details');
      more.open = opened.has(acc.id);
      more.ontoggle = () => (more.open ? opened.add(acc.id) : opened.delete(acc.id));
      more.append(el('summary', '', tr('Chats by name')));
      const names = (label, which) => {
        const area = el('textarea');
        area.rows = 3;
        area.dir = 'auto';
        area.id = `agent-${which}-${acc.id}`;
        area.value = area.dataset.saved = rules[which].join('\n');
        area.onchange = () => save({ [which]: area.value.split('\n') });
        return field(label, area);
      };
      more.append(
        names(tr('Always answer these chats (one name on each line, as in the chat list)'), 'always'),
        names(tr('Never answer these chats'), 'never'),
      );
      box.append(more);
      return box;
    }
    whenChanged(() => [agentView.accounts, accounts.map((a) => [a.id, a.name, a.service])], () => {
      const focused = accountList.contains(document.activeElement) && document.activeElement.id;
      const usable = accounts.filter((a) => Object.hasOwn(AGENT.KINDS_OF, a.service));
      accountList.replaceChildren(...(usable.length ? usable.map(accountRules) : [el('p', 'set-hint', tr('You have no account of these services yet.'))]));
      if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    });

    const tick = (id, text, what) => {
      const check = el('input');
      check.type = 'checkbox';
      check.id = id;
      check.onchange = () => change(what, check.checked);
      const line = el('label');
      line.append(check, el('span', '', text));
      const row = el('div', 'agent-kinds');
      row.append(line);
      return { check, row };
    };

    // ---------- while you look at the chat ----------
    const open = part('when', tr('While the chat is open'), tr('For WhatsApp accounts set to \u201cAutomatic\u201d. Without this the agent stays silent in an account while you use it.'));
    const whileOpen = tick('agent-while-open', tr('Also answer in the chat that is open in front of me'), 'while-open');
    open.append(whileOpen.row, el('p', 'set-hint', tr('It answers once you haven\u2019t touched the page for a few seconds, and not if you have answered or begun to write. For a new message in another chat of the account, it waits a minute and then opens that chat.')));
    onRefresh(() => { whileOpen.check.checked = Boolean(agentView.whileOpen); });

    // ---------- after the internet was away ----------
    const away = part('when', tr('When the internet was away'), tr('For WhatsApp, which doesn\u2019t tell InboxHub about messages that came in the meantime.'));
    const missed = tick('agent-missed', tr('Look for missed messages when it is back'), 'missed');
    away.append(missed.row, el('p', 'set-hint', tr('InboxHub compares the chat list with how it was before, opens the chats with something new, so they count as read, and the agent answers as you chose for the account. After more than two hours away it only writes drafts.')));
    onRefresh(() => { missed.check.checked = Boolean(agentView.missed); });

    // ---------- voice messages ----------
    const voice = part('voice', tr('Voice messages'), tr('For WhatsApp. What the client says is written down, and the agent answers in writing.'));
    const voiceOn = tick('agent-voice-on', tr('Answer voice messages too'), 'voice-on');
    const voiceSetup = el('div');
    // On this computer, or by a service.
    const voiceWho = el('fieldset', 'agent-where');
    voiceWho.append(el('legend', '', tr('Who writes them down')));
    const ways = [
      [true, tr('This computer'), tr('Free, and the recording stays here. You download a speech model once. A dialect may be understood less well, and it takes a while on a slow computer.')],
      [false, tr('A service, such as Groq or OpenAI'), tr('Fast and accurate. The recording is sent to that service, which charges you for it.')],
    ].map(([local, label, hint]) => {
      const line = el('label');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'agent-voice-where';
      radio.id = `agent-voice-${local ? 'here' : 'service-way'}`;
      radio.onchange = () => change('voice-local', local);
      const words = el('span');
      words.append(el('b', '', label), el('span', 'set-hint', hint));
      line.append(radio, words);
      voiceWho.append(line);
      return { local, radio };
    });
    const voiceModels = el('ul', 'agent-list voice-models');
    const voiceCloud = el('div');
    const voiceWhich = picker(Object.entries(AI_SERVICES).filter(([, s]) => s.voice).map(([id, s]) => [id, s.label]));
    voiceWhich.id = 'agent-voice-service';
    const voiceKey = el('input');
    voiceKey.type = 'password';
    voiceKey.dir = 'ltr';
    voiceKey.autocomplete = 'off';
    voiceKey.id = 'agent-voice-key';
    const voiceStatus = status();
    const showVoiceKey = () => {
      voiceKey.placeholder = agentView.voice.hasKey && voiceWhich.value === agentView.voice.service ? tr('Saved. Type a new key to change it.')
        : agentView.hasKey && voiceWhich.value === agentView.service ? tr('Leave empty to use the key from above') : '';
    };
    voiceWhich.onchange = showVoiceKey;
    const voiceConnect = action(tr('Connect'), async () => {
      voiceConnect.disabled = true;
      voiceStatus.textContent = tr('Connecting\u2026');
      const r = await window.api.connectAgentVoice({ service: voiceWhich.value, key: voiceKey.value }).catch(() => ({ error: 'service' }));
      voiceConnect.disabled = false;
      if (r.error) { voiceStatus.textContent = agentFailed(r.error); return; }
      voiceKey.value = '';
      setAgentView(r);
      voiceStatus.textContent = r.voice.keyForNow ? tr('Connected. This computer can\u2019t store the key safely, so you need to enter it again after a restart.') : tr('Connected.');
    }, 'primary');
    const voiceRow = el('div', 'set-actions');
    voiceRow.append(voiceConnect, voiceStatus);
    voiceCloud.append(field(tr('Service'), voiceWhich), field(tr('Key'), voiceKey), voiceRow);
    voiceSetup.append(voiceWho, voiceModels, voiceCloud, el('p', 'set-hint', tr('To get the recording, InboxHub opens the chat, so the client sees your usual read marks, also when the agent only writes drafts.')));
    voice.append(voiceOn.row, voiceSetup);
    const VOICE_NAMES = { small: tr('Smaller and faster'), turbo: tr('More accurate, but much slower') };
    const DOWNLOAD_FAILED = {
      offline: tr('The download stopped. Check your internet and press \u201cResume\u201d: it goes on from there.'),
      damaged: tr('The file arrived damaged. Try again.'),
      space: tr('There isn\u2019t enough room on the disk.'),
      save: tr('It couldn\u2019t be saved.'),
    };
    const megabytes = (n) => Math.round(n / 1e6).toLocaleString(I18N.locale);
    function voiceModel({ id, size, got, state, error }) {
      const li = el('li');
      const words = el('div', 'set-text');
      const name = el('label', 'set-label', VOICE_NAMES[id]);
      const buttons = el('div', 'voice-buttons');
      const button = (what, label, run, cls = '') => { const b = action(label, run, cls); b.id = `agent-voice-${what}-${id}`; buttons.append(b); };
      const note = el('p', 'set-hint', state === 'ready' ? tr('Downloaded, {n} MB', { n: megabytes(size) })
        : state === 'downloading' ? tr('{n} of {of} MB', { n: megabytes(got), of: megabytes(size) })
          : got ? tr('{n} of {of} MB downloaded', { n: megabytes(got), of: megabytes(size) }) : tr('{n} MB to download', { n: megabytes(size) }));
      words.append(name, note);
      if (state === 'ready') {
        const radio = el('input');
        radio.type = 'radio';
        radio.name = 'agent-voice-model';
        radio.id = name.htmlFor = `agent-voice-model-${id}`;
        radio.checked = agentView.voice.model === id;
        radio.onchange = () => change('voice-model', id);
        li.append(radio);
        button('remove', tr('Delete'), () => change('voice-remove', id));
      } else if (state === 'downloading') {
        const bar = el('progress');
        bar.max = size;
        bar.value = got;
        bar.setAttribute('aria-label', VOICE_NAMES[id]);
        words.append(bar);
        button('stop', tr('Pause'), () => change('voice-stop', id));
      } else {
        button('download', got ? tr('Resume') : tr('Download'), () => change('voice-download', id), 'primary');
        if (got) button('remove', tr('Delete'), () => change('voice-remove', id));
      }
      if (error) words.append(el('p', 'voice-error', DOWNLOAD_FAILED[error]));
      li.append(words, buttons);
      return li;
    }
    whenChanged(() => [agentView.voice.models, agentView.voice.model], () => {
      const focused = voiceModels.contains(document.activeElement) && document.activeElement.id;
      voiceModels.replaceChildren(...agentView.voice.models.map(voiceModel));
      // The button pressed is gone: on to the one in its place.
      if (focused) (document.getElementById(focused) || [...voiceModels.querySelectorAll('button')].find((b) => b.id.endsWith(focused.split('-').at(-1))))?.focus({ preventScroll: true });
    });
    whenChanged(() => [{ ...agentView.voice, models: 0 }, agentView.service, agentView.hasKey], () => {
      ways.forEach(({ local, radio }) => { radio.checked = agentView.voice.local === local; });
      voiceModels.hidden = !agentView.voice.local;
      voiceCloud.hidden = agentView.voice.local;
      voiceOn.check.checked = agentView.voice.on;
      voiceSetup.hidden = !agentView.voice.on;
      if (agentView.voice.service) voiceWhich.value = agentView.voice.service;
      else if (AI_SERVICES[agentView.service]?.voice) voiceWhich.value = agentView.service;
      showVoiceKey();
      if (agentView.voice.on && !agentView.voice.hasKey) voiceStatus.textContent = tr('Not connected yet.');
    });

    // ---------- what it knows ----------
    const about = part('business', tr('About your business'), tr('Services, prices, opening hours, delivery, rules. The agent uses only what it finds here and in what you teach it. Write nothing a client mustn\u2019t know.'));
    const info = el('textarea');
    info.rows = 7;
    info.dir = 'auto';
    info.maxLength = AGENT.MAX_INFO;
    info.setAttribute('aria-label', tr('About your business'));
    const infoStatus = status();
    const infoSave = action(tr('Save'), async () => {
      const r = await change('info', info.value).catch(() => null);
      infoStatus.textContent = r ? tr('Saved.') : tr('It couldn\u2019t be saved.');
    }, 'primary');
    info.oninput = () => { infoStatus.textContent = ''; };
    const infoField = el('div', 'reply-field');
    infoField.append(info);
    const infoRow = el('div', 'set-actions');
    infoRow.append(infoSave, infoStatus);
    about.append(infoField, infoRow);
    whenChanged(() => agentView.info, () => { info.value = info.dataset.saved = agentView.info || ''; });

    // ---------- its name and closing ----------
    const sign = part('business', tr('Name and closing'), tr('Added to every answer the agent writes for a client. In chats it all goes on one line.'));
    const name = el('input');
    name.type = 'text';
    name.dir = 'auto';
    name.id = 'agent-name';
    name.maxLength = AGENT.MAX_AGENT_NAME;
    const showName = el('input');
    showName.type = 'checkbox';
    showName.id = 'agent-show-name';
    const showLine = el('label');
    showLine.append(showName, el('span', '', tr('Show the name before each answer')));
    const showRow = el('div', 'agent-kinds');
    showRow.append(showLine);
    const closing = el('textarea');
    closing.rows = 2;
    closing.dir = 'auto';
    closing.id = 'agent-closing';
    closing.maxLength = AGENT.MAX_CLOSING;
    const signStatus = status();
    const signSave = action(tr('Save'), async () => {
      const r = await change('signature', { name: name.value, showName: showName.checked, closing: closing.value }).catch(() => null);
      signStatus.textContent = r ? tr('Saved.') : tr('It couldn\u2019t be saved.');
    }, 'primary');
    sign.oninput = () => { signStatus.textContent = ''; };
    const signRow = el('div', 'set-actions');
    signRow.append(signSave, signStatus);
    sign.append(field(tr('The agent\u2019s name (optional)'), name), showRow, field(tr('Closing at the end of each answer (optional)'), closing), signRow);
    whenChanged(() => [agentView.name, agentView.showName, agentView.closing], () => {
      name.value = name.dataset.saved = agentView.name || '';
      showName.checked = Boolean(agentView.showName);
      closing.value = closing.dataset.saved = agentView.closing || '';
    });

    // ---------- past chats ----------
    const past = part('learn', tr('Learn from past chats'), tr('Export a chat from WhatsApp (in the chat: More \u2192 Export chat, without media; unpack a .zip first) or from Telegram Desktop (as JSON), then choose the file here. The agent learns your tone from your answers. Phone numbers and mail addresses are left out; the rest is saved on this computer, so choose no chat with secrets in it.'));
    const chats = el('ul', 'agent-list');
    const pastStatus = status();
    const who = el('div', 'agent-who');
    const IMPORT_FAILED = {
      big: tr('This file is too big.'), unreadable: tr('This file couldn\u2019t be read.'), 'no-chat': tr('InboxHub found no chat in this file.'),
      'no-answers': tr('There are no answers from this person in the chat.'), full: tr('There is no room for more. Remove one first.'),
    };
    const choose = action(tr('Choose a chat file\u2026'), async () => {
      pastStatus.textContent = '';
      who.replaceChildren();
      const r = await window.api.chooseAgentChat();
      if (r.canceled) return;
      if (r.error) { pastStatus.textContent = IMPORT_FAILED[r.error]; return; }
      const me = picker(r.names.map((n) => [n, n]));
      const learn = action(tr('Learn from it'), async () => {
        const done = await change('add-chat', me.value).catch(() => ({ error: 'unreadable' }));
        who.replaceChildren();
        pastStatus.textContent = done.error ? IMPORT_FAILED[done.error] : tr('The agent learned from this chat.');
      }, 'primary');
      who.append(field(tr('Which of these names is you?'), me), learn);
      me.focus();
    });
    const pastRow = el('div', 'set-actions');
    pastRow.append(choose, pastStatus);
    past.append(chats, pastRow, who);
    const removable = (text, detail, remove) => {
      const li = el('li');
      const words = el('div', 'set-text');
      const main = el('span', '', text);
      main.dir = 'auto';
      words.append(main);
      if (detail) {
        const more = el('p', 'set-hint', detail);
        more.dir = 'auto';
        words.append(more);
      }
      const b = action(tr('Remove'), remove);
      b.setAttribute('aria-label', tr('{name}: {note}', { name: tr('Remove'), note: text }));
      li.append(words, b);
      return li;
    };
    whenChanged(() => agentView.examples, () => chats.replaceChildren(...agentView.examples.map((e) =>
      removable(e.name, trn(e.count, '{n} answer', '{n} answers'), () => change('remove-chat', e.id)))));

    // ---------- the teaching chat ----------
    const teach = part('learn', tr('Teach the agent in a chat'), tr('Write as a client would and see what the agent answers. Correct an answer, and it remembers yours. You can also give it a rule, such as \u201cNever promise a delivery date\u201d. Nothing here is sent to a client.'));
    const talk = el('div', 'agent-talk');
    talk.setAttribute('role', 'log');
    const say = el('textarea');
    say.rows = 2;
    say.dir = 'auto';
    say.maxLength = AGENT.MAX_LESSON;
    say.placeholder = tr('A client\u2019s message, or a rule for the agent');
    say.setAttribute('aria-label', say.placeholder);
    const teachStatus = status();
    let turns = []; // of the try-out chat, kept until Settings is built again
    const bubble = (cls, text) => {
      const b = el('div', `agent-bubble ${cls}`, text);
      b.dir = 'auto';
      talk.append(b);
      talk.scrollTop = talk.scrollHeight;
      return b;
    };
    const taught = (r, text) => { teachStatus.textContent = r && !r.error ? text : r && r.error === 'full' ? IMPORT_FAILED.full : tr('It couldn\u2019t be saved.'); };

    // The answer to `question`, with a way to correct it.
    function showAnswer(question, turn) {
      const box = bubble('agent', turn.text);
      const fix = action(tr('Correct it'), () => {
        const area = el('textarea');
        area.rows = 3;
        area.dir = 'auto';
        area.maxLength = AGENT.MAX_LESSON;
        area.value = turn.text;
        area.setAttribute('aria-label', tr('The right answer'));
        const save = action(tr('Remember this answer'), async () => {
          const right = AGENT.cleanAnswer(area.value);
          if (!right) return;
          const r = await change('add-lesson', { ask: question, answer: right }).catch(() => null);
          taught(r, tr('The agent will answer like this from now on.'));
          if (!r || r.error) return;
          turn.text = right;
          box.replaceChildren(right, fix);
        }, 'primary');
        box.replaceChildren(area, save, action(tr('Cancel'), () => box.replaceChildren(turn.text, fix)));
        area.focus();
      });
      box.append(fix);
    }

    const askAs = action(tr('Ask as a client'), async () => {
      const question = say.value.trim();
      if (!question || askAs.disabled) return;
      askAs.disabled = true;
      teachStatus.textContent = '';
      say.value = '';
      bubble('client', question);
      const waiting = bubble('agent', tr('The AI agent is writing\u2026'));
      const mine = turns;
      const r = await window.api.tryAgent({ kind: 'direct', turns: [...mine, { role: 'client', text: question }] }).catch(() => ({ error: 'service' }));
      askAs.disabled = false;
      waiting.remove();
      if (mine !== turns) return; // started again meanwhile
      if (r.error) { bubble('note', agentFailed(r.error)); return; }
      if (r.handOver) {
        // Nothing was answered, but you can still tell it what to say.
        bubble('note', tr('Here the agent would leave the answer to you. To teach it one, correct this:'));
        showAnswer(question, { text: '' });
        return;
      }
      const turn = { role: 'me', text: r.text };
      turns.push({ role: 'client', text: question }, turn);
      showAnswer(question, turn);
    }, 'primary');
    const addRule = action(tr('Save as a rule'), async () => {
      const rule = say.value.trim();
      if (!rule) return;
      const r = await change('add-lesson', { rule }).catch(() => null);
      if (r && !r.error) say.value = '';
      taught(r, tr('The agent will follow this rule from now on.'));
    });
    const again = action(tr('Start again'), () => { turns = []; talk.replaceChildren(); teachStatus.textContent = ''; say.focus(); });
    say.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      askAs.click();
    };
    const teachRow = el('div', 'set-actions');
    teachRow.append(askAs, addRule, again);
    const sayField = el('div', 'reply-field');
    sayField.append(say);
    const learned = el('details');
    const learnedTitle = el('summary');
    const lessons = el('ul', 'agent-list');
    learned.append(learnedTitle, lessons);
    teach.append(talk, sayField, teachRow, teachStatus, learned);
    whenChanged(() => agentView.lessons, () => {
      learned.hidden = !agentView.lessons.length;
      learnedTitle.textContent = tr('What you taught it ({n})', { n: agentView.lessons.length });
      lessons.replaceChildren(...agentView.lessons.map((l) => removable(l.rule || l.ask, l.answer || '', () => change('remove-lesson', l.id))));
    });
  },
});
