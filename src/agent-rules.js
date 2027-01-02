// The rules of the AI agent: in which chats it may answer, and what it is told
// about a chat. Loaded by the window (agent.js) and by the main process
// (agent-main.js), which both keep to the same limits.
(function () {
  const MODES = ['off', 'draft', 'auto'];
  // What each service's notifications say about a chat. Telegram, Messenger and
  // Teams don't say whether a chat is a group, so there it is all or by name.
  const KINDS_OF = {
    whatsapp: ['direct', 'group', 'unknown'],
    slack: ['direct', 'channel', 'unknown'],
    discord: ['direct', 'channel'],
    telegram: ['unknown'],
    messenger: ['unknown'],
    teams: ['unknown'],
    gmail: ['unknown'],
    outlook: ['unknown'],
    linkedin: ['unknown'],
  };
  // InboxHub can't send in these, so the agent only writes drafts to copy.
  const DRAFT_ONLY = ['gmail', 'outlook', 'linkedin'];
  const MAIL = ['gmail', 'outlook'];
  const KINDS = ['direct', 'group', 'channel', 'unknown'];
  const MAX_NAMES = 100;
  const MAX_NAME = 200;
  const MAX_INFO = 20000;
  const MAX_LESSONS = 200;
  const MAX_LESSON = 1000;
  const MAX_TURNS = 20;
  const MAX_TURN = 2000;
  const MAX_ANSWER = 2000;
  const MAX_AGENT_NAME = 60;
  const MAX_CLOSING = 300;

  const cut = (text, max) => (text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, '') : text).toWellFormed();
  const cleanText = (v, max) => cut(typeof v === 'string' ? v.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim() : '', max).trim();

  // Names are compared without regard to capitals, spaces and invisible marks.
  const plainName = (v) => String(v || '').normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c\ufeff\ufe0e\ufe0f\u00ad]/g, '')
    .replace(/\s+/g, ' ').trim().replace(/^#/, '').toLowerCase();

  function cleanNames(v) {
    const names = new Map();
    for (const name of Array.isArray(v) ? v : []) {
      const text = cleanText(name, MAX_NAME).replace(/\s+/g, ' ');
      if (plainName(text) && !names.has(plainName(text))) names.set(plainName(text), text);
    }
    return [...names.values()].slice(0, MAX_NAMES);
  }

  // One account's rules. Anything unclear means off.
  function cleanRules(v) {
    const r = v && typeof v === 'object' ? v : {};
    return {
      mode: MODES.includes(r.mode) ? r.mode : 'off',
      kinds: Array.isArray(r.kinds) ? KINDS.filter((k) => r.kinds.includes(k)) : ['direct'],
      always: cleanNames(r.always),
      never: cleanNames(r.never),
    };
  }

  // Whether the agent answers in the chat of an Inbox entry. "Never" wins over
  // everything; a chat listed by name is answered whatever kind it is.
  // { mode: 'off' | 'draft' | 'auto', why: '' | 'never' | 'kind' | 'unknown' }
  function decide(rules, { chat, kind }) {
    const r = cleanRules(rules);
    if (r.mode === 'off') return { mode: 'off', why: '' };
    const listed = (names) => Boolean(plainName(chat)) && names.some((n) => plainName(n) === plainName(chat));
    if (listed(r.never)) return { mode: 'off', why: 'never' };
    const known = KINDS.includes(kind) ? kind : 'unknown';
    if (listed(r.always) || r.kinds.includes(known)) return { mode: r.mode, why: '' };
    return { mode: 'off', why: known === 'unknown' ? 'unknown' : 'kind' };
  }

  // A conversation ready to send: the client's messages and the answers that
  // certainly went out, in turns, ending with the client.
  function cleanTurns(v) {
    const turns = [];
    for (const t of Array.isArray(v) ? v.slice(-MAX_TURNS) : []) {
      const text = cleanText(t && t.text, MAX_TURN);
      const role = t && t.role === 'me' ? 'me' : 'client';
      if (!text || (!turns.length && role === 'me')) continue;
      const last = turns.at(-1);
      if (last && last.role === role) last.text += `\n${text}`;
      else turns.push({ role, text });
    }
    while (turns.length && turns.at(-1).role === 'me') turns.pop();
    return turns;
  }

  // WhatsApp's notification of a voice message, in any language: a microphone and its length.
  const isVoice = (e) => /^(?:[^\n:]{1,100}: )?\u{1F3A4}.*\p{Nd}:\p{Nd}{2}/u.test(e.body || '');
  // What a message says. heard: the words of a voice message (agent.js).
  const said = (e) => (e.heard ? `(voice message) ${e.heard}` : e.body);

  // entries: the Inbox's messages of this chat; only those up to `entry` count.
  // before: what was said earlier, for one found in the chat itself (agent-past.js).
  const turnsOf = (entries, entry) => cleanTurns(entries
    .filter((e) => e.at < entry.at || (e.at === entry.at && e.key <= entry.key))
    .sort((a, b) => a.at - b.at || a.key - b.key)
    .flatMap((e) => [...(e.before || []), { role: 'client', text: said(e) }, ...(e.reply && e.reply.state === 'sent' ? [{ role: 'me', text: e.reply.text }] : [])]));

  // On one line: a line break could send half an answer in some chats.
  const cleanAnswer = (v) => cleanText(cleanText(v, MAX_ANSWER * 2).replace(/\s*\n\s*/g, ' ').replace(/^"([^"]*)"$/, '$1'), MAX_ANSWER);

  // A mail keeps its lines: it is copied, not typed into a chat.
  const cleanMail = (v) => cleanText(v, MAX_ANSWER * 2);

  // The agent's name before an answer and the closing after it, if they are wanted.
  const closingFor = (closing, mail) => (mail ? closing : closing.replace(/\s*\n\s*/g, ' '));
  function unsigned(text, { name = '', showName = false, closing = '' }) {
    let t = text;
    if (showName && name && t.startsWith(`${name}:`)) t = t.slice(name.length + 1).trimStart();
    for (const end of [closing, closingFor(closing, false)]) {
      if (end && t.endsWith(end)) t = t.slice(0, -end.length).replace(/[\s\u2014]+$/, '');
    }
    return t;
  }
  function signed(text, { name = '', showName = false, closing = '' }, { mail = false } = {}) {
    const plain = unsigned(text, { name, showName, closing }); // it may have copied them from its earlier answers
    const before = showName && name ? `${name}: ` : '';
    const after = closing ? `${mail ? '\n\n' : ' \u2014 '}${closingFor(closing, mail)}` : '';
    return plain ? `${before}${plain}${after}` : '';
  }

  // { ask, answer } from a corrected answer, or { rule }.
  function cleanLesson(v) {
    const l = v && typeof v === 'object' ? v : {};
    const rule = cleanText(l.rule, MAX_LESSON);
    if (rule) return { rule };
    const ask = cleanText(l.ask, MAX_LESSON);
    const answer = cleanText(l.answer, MAX_LESSON);
    return ask && answer ? { ask, answer } : null;
  }

  const api = { MODES, KINDS_OF, DRAFT_ONLY, MAIL, MAX_AGENT_NAME, MAX_CLOSING, cleanMail, signed, unsigned, MAX_INFO, MAX_LESSONS, MAX_LESSON, cleanText, cleanRules, decide, cleanTurns, turnsOf, isVoice, said, cleanAnswer, cleanLesson, plainName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.AGENT = api;
})();
