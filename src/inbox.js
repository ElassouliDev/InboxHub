// The Inbox page: recent message notifications from every account in one list.
// The list itself is in inbox-book.js. Loaded before renderer.js, whose
// functions (activate, toast, ...) are used only once the app is running.
//
// Message text is private and comes from web pages: it is only ever put on
// screen with textContent, kept in memory, and never logged or saved.
const inboxPage = document.getElementById('inbox-page');
const inboxBtn = document.getElementById('inbox-btn');
const inboxBadge = document.getElementById('inbox-badge');
const inboxList = document.getElementById('inbox-list');
const inboxSearch = document.getElementById('inbox-search');
const inboxFrom = document.getElementById('inbox-from');
const inboxSeeAll = document.getElementById('inbox-see-all');
const inboxClearAll = document.getElementById('inbox-clear-all');

const inbox = INBOX.createBook();
const INBOX_KEYS = navigator.platform.startsWith('Mac') ? '\u2318\u21e7J' : 'Ctrl+Shift+J';
const CHAT_PREVIEW = 3; // messages shown of a chat before "Show earlier"
const REPLY_WAIT_MS = 30 * 1000;
const READ_SETTLE_MS = 10 * 1000;

let inboxUnseenOnly = false;
let inboxDrafts = new Map(); // entry key -> reply being written
let inboxReplyTo = null; // key of the entry whose reply box is open
let inboxKept = new Set(); // answered here: they stay in "Unseen" until the filter changes
let inboxExpanded = new Set(); // chats showing all their messages
let inboxReplySeq = 0;
let inboxOpening = null; // the notification a click was just sent to
const inboxIcons = new Map(); // `${accountId} ${url}` -> Promise of a data: picture
const inboxReadTimers = {}; // accountId -> timer

const isInboxOpen = () => !inboxPage.hidden;

// ---------- what the accounts report ----------
function inboxAdd(acc, raw) {
  if (!accounts.includes(acc)) return; // removed meanwhile
  const entry = inbox.add(acc.id, raw, { muted: Boolean(raw && raw.muted) || isQuiet(acc) });
  if (!entry) return;
  const icon = String(raw.icon || '');
  if (icon.startsWith('https:')) {
    // Pictures on the service's own servers are fetched by the main process.
    const key = `${acc.id} ${icon}`;
    if (!inboxIcons.has(key)) {
      if (inboxIcons.size >= 200) inboxIcons.delete(inboxIcons.keys().next().value);
      inboxIcons.set(key, window.api.inboxIcon(acc.id, icon).catch(() => ''));
    }
    inboxIcons.get(key).then((png) => {
      if (!INBOX.isSmallPng(png)) return;
      entry.icon = png;
      renderInboxSoon();
    });
  } else if (INBOX.isSmallPng(icon)) {
    entry.icon = icon;
  }
  agentMessage(entry); // agent.js
  renderInboxSoon();
}

// A reply being written to a message that just became unreachable: say so, and keep the text.
function inboxStrandDraft() {
  const entry = inboxReplyTo && inbox.get(inboxReplyTo);
  if (!entry || entry.canReply) return;
  const text = (inboxDrafts.get(entry.key) || '').trim();
  if (text && !(entry.reply && entry.reply.state === 'sending')) entry.reply = { state: 'failed', reason: 'gone', text, ref: 0 };
  inboxKept.add(entry.key);
  inboxDrafts.delete(entry.key);
  inboxReplyTo = null;
}

function inboxPageGone(accountId) {
  clearTimeout(inboxReadTimers[accountId]);
  inbox.pageGone(accountId);
  inboxStrandDraft();
  renderInboxSoon();
}

// The page dropped a notification. closed: it did so itself, often as part of opening the chat.
function inboxNoteGone(acc, note, { closed = false } = {}) {
  const entry = inbox.noteGone(acc.id, note);
  const o = inboxOpening;
  if (!closed && o && note && o.accountId === acc.id && o.id === note.id && o.load === note.load) {
    inboxOpening = null;
    inboxCantJump(acc, o.title);
  }
  if (!entry) return;
  inboxStrandDraft();
  renderInboxSoon();
}

// A notification was opened or answered outside the Inbox.
function inboxOpened(accountId, note) {
  const entry = inbox.find(accountId, note);
  if (!entry) return;
  inbox.markSeen(inbox.chatOf(entry));
  renderInboxSoon();
}

// Everything in an account was read (its unread count went back to nothing), so
// its messages here aren't new either. Some sites blink their title, and a
// loading page has no count yet, so the count must stay at nothing for a while.
function inboxUnreadChanged(accountId, before, count) {
  clearTimeout(inboxReadTimers[accountId]);
  if (!before || count || Date.now() < (quietUntil[accountId] || 0)) return;
  const read = inbox.ofAccount(accountId);
  inboxReadTimers[accountId] = setTimeout(() => {
    inbox.markSeen(read, 'page');
    renderInboxSoon();
  }, READ_SETTLE_MS);
}

function inboxRemoveAccount(accountId) {
  clearTimeout(inboxReadTimers[accountId]);
  delete inboxReadTimers[accountId];
  inbox.removeAccount(accountId);
  [...inboxIcons.keys()].filter((k) => k.startsWith(`${accountId} `)).forEach((k) => inboxIcons.delete(k));
  if (inboxFrom.value === `a:${accountId}`) inboxFrom.value = '';
  inboxForget();
  renderInboxSoon();
}

// Drops what is remembered about entries that are no longer listed.
function inboxForget() {
  const has = (key) => Boolean(inbox.get(key));
  inboxDrafts = new Map([...inboxDrafts].filter(([key]) => has(key)));
  inboxKept = new Set([...inboxKept].filter(has));
  if (inboxReplyTo && !has(inboxReplyTo)) inboxReplyTo = null;
}

// ---------- opening and answering ----------
function inboxCantJump(acc, title) {
  toast(title
    ? tr('InboxHub can\u2019t jump straight to \u201c{title}\u201d any more, so this is {account} as you left it.', { title, account: acc.name })
    : tr('InboxHub can\u2019t jump straight to this chat any more, so this is {account} as you left it.', { account: acc.name }));
}

function inboxOpenEntry(entry) {
  const acc = accounts.find((a) => a.id === entry.accountId);
  if (!acc) return;
  inbox.markSeen(inbox.chatOf(entry));
  activate(acc.id);
  if (!entry.live) return inboxCantJump(acc, entry.title);
  inboxOpening = { accountId: acc.id, id: entry.id, load: entry.load, title: entry.title };
  try {
    views[acc.id].send('chat-mgr:notify-click', { id: entry.id, load: entry.load });
  } catch {
    inboxCantJump(acc, entry.title);
  }
}

const REPLY_FAILED = {
  gone: trKey('Not sent. The account\u2019s page no longer has this message open, so it can\u2019t be answered from here.'),
  'no-chat': trKey('Not sent. InboxHub couldn\u2019t make sure the right chat was open. Open it and reply there.'),
  'same-name': trKey('Not sent. More than one chat has this name, so InboxHub can\u2019t tell which is open. Open it and reply there.'),
  draft: trKey('Not sent. There\u2019s already a draft in this chat. Open it to finish or clear the draft first.'),
  'no-box': trKey('Not sent. The chat\u2019s message box didn\u2019t show up.'),
  'no-type': trKey('Not sent. InboxHub couldn\u2019t type in the chat\u2019s message box.'),
  busy: trKey('Not sent. The account was being used at the same moment.'),
  answered: trKey('Not sent. You had already answered in this chat.'),
  'not-sent': trKey('Not sent yet. Your reply is typed in the chat: open it and press Enter.'),
  mixed: trKey('Not sent yet. The chat\u2019s message box has something else in it besides your reply: open it and check before pressing Enter.'),
  'left-typed': trKey('Not sent. The page switched chats while your reply was being typed, so it may be in another chat\u2019s message box. Check there before pressing Enter.'),
};
const RETRY = new Set(['no-chat', 'draft', 'no-box', 'no-type', 'busy']); // nothing was typed, so trying again is safe
const TYPED = new Set(['not-sent', 'mixed']); // the text is in the chat's own box

function inboxSetReply(entry, reply) {
  entry.reply = { ...entry.reply, ...reply };
  const { state, reason, text } = entry.reply;
  if (state === 'sent') inbox.markSeen(inbox.chatOf(entry));
  if (state === 'failed' && RETRY.has(reason) && entry.canReply && !inboxDrafts.has(entry.key)) {
    inboxDrafts.set(entry.key, text); // still there to send again
    if (!inboxReplyTo) inboxReplyTo = entry.key;
  }
  inboxLive.textContent = inboxReplyText(entry.reply);
  renderInboxSoon();
}

function inboxReplyText({ state, reason }) {
  if (state === 'sending') return tr('Sending\u2026');
  if (state === 'sent') return tr('Sent');
  if (state === 'failed') return tr(REPLY_FAILED[reason]);
  return tr('InboxHub can\u2019t tell whether this was sent. Look in the chat before sending it again.');
}

// byItself: the AI agent sends it without your asking.
function inboxSend(entry, text = (inboxDrafts.get(entry.key) || '').trim(), byItself = false) {
  if (!text || (entry.reply && entry.reply.state === 'sending')) return;
  inboxDrafts.delete(entry.key);
  if (inboxReplyTo === entry.key) inboxReplyTo = null; // the agent may send while you write to somebody else
  inboxKept.add(entry.key);
  const ref = ++inboxReplySeq;
  inboxSetReply(entry, { state: 'sending', reason: '', text, ref });
  try {
    if (!entry.canReply) throw new Error('gone');
    lastUsed[entry.accountId] = Date.now(); // don't fall asleep while sending it
    views[entry.accountId].send('chat-mgr:notify-reply', { id: entry.id, load: entry.load, text, ref, byItself });
  } catch {
    inboxSetReply(entry, { state: 'failed', reason: 'gone' });
    return;
  }
  // "Sent" is only ever said by the page. No answer at all means we don't know.
  setTimeout(() => {
    if (entry.reply.ref === ref && entry.reply.state === 'sending') inboxSetReply(entry, { state: 'unsure' });
  }, REPLY_WAIT_MS);
}

// How a reply from a desktop notification went wrong, for the note in the
// window. The chat is on screen by then. The reply was typed in the
// notification, which is gone, so it's put on the clipboard, and the note says so.
function noteReplyFailed(reason, text) {
  const why = {
    gone: tr('That notification is no longer open in the chat, so your reply wasn\u2019t sent.'),
    'no-chat': tr('Your reply wasn\u2019t sent: InboxHub couldn\u2019t make sure the right chat was open. Check the chat and reply there.'),
    'same-name': tr('Your reply wasn\u2019t sent: more than one chat has this name. Check the chat and reply there.'),
    draft: tr('Your reply wasn\u2019t sent: there\u2019s already a draft in this chat.'),
  }[reason];
  if (!why && TYPED.has(reason)) return toast(tr(REPLY_FAILED[reason]));
  if (!why && !Object.hasOwn(REPLY_FAILED, reason)) {
    return toast(tr('InboxHub couldn\u2019t check that your reply was sent. Look in the chat before sending it again.'));
  }
  if (text) window.api.copyText(text);
  const copied = text && tr('Your reply is copied: paste it with {shortcut}.', { shortcut: platform === 'darwin' ? '\u2318V' : 'Ctrl+V' });
  toast([why || tr(REPLY_FAILED[reason]), copied].filter(Boolean).join(' '));
}

// The page's answer to a reply. False when the reply wasn't sent from here.
function inboxReplyResult(accountId, r) {
  if (!r.ref) return false;
  const entry = inbox.ofAccount(accountId).find((e) => e.reply && e.reply.ref === r.ref);
  const failed = !r.ok && Object.hasOwn(REPLY_FAILED, r.reason);
  const reply = r.ok ? { state: 'sent', reason: '' } : failed ? { state: 'failed', reason: r.reason } : { state: 'unsure', reason: '' };
  if (entry) {
    if (r.reason === 'gone') inbox.noteGone(accountId, entry);
    inboxSetReply(entry, reply);
  } else if (!r.ok) {
    toast(inboxReplyText(reply)); // cleared from the list while it was being sent
  }
  return true;
}

// ---------- the page ----------
function openInbox() {
  if (isInboxOpen()) return;
  closeAddPage();
  Settings.close();
  closeAgentPage();
  inboxPage.hidden = false;
  inboxKept = new Set();
  inboxBtn.classList.add('on');
  inboxBtn.setAttribute('aria-pressed', 'true');
  Object.values(views).forEach((wv) => wv.classList.remove('active'));
  renderTabs();
  renderInbox();
  inboxList.scrollTop = 0;
  inboxSearch.focus();
}

function closeInbox() {
  if (!isInboxOpen()) return;
  inboxPage.hidden = true;
  inboxBtn.classList.remove('on');
  inboxBtn.setAttribute('aria-pressed', 'false');
}

// Back to the account that was open before.
function leaveInbox() {
  if (!accounts.length) return openAddPage();
  activate(accounts.some((a) => a.id === activeId) ? activeId : accounts[0].id);
}

function inboxShown() {
  const from = inboxFrom.value;
  const picked = !from ? null
    : new Set(accounts.filter((a) => (from.startsWith('a:') ? a.id === from.slice(2) : a.service === from.slice(2))).map((a) => a.id));
  const nameOf = (id) => {
    const acc = accounts.find((a) => a.id === id);
    return acc ? `${acc.name} ${serviceName(acc)}` : '';
  };
  const keep = inboxReplyTo ? new Set([...inboxKept, inboxReplyTo]) : inboxKept;
  return inbox.select({ unseen: inboxUnseenOnly, accounts: picked, query: inboxSearch.value, keep, nameOf }).filter((e) => !isAccountLocked(e.accountId));
}
const inboxFiltered = () => inboxUnseenOnly || Boolean(inboxFrom.value || inboxSearch.value.trim());

const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
// focusKey: finds the same control again after the list is drawn anew.
function inboxButton(cls, text, focusKey, onClick) {
  const b = make('button', cls, text);
  b.type = 'button';
  b.dataset.focusKey = focusKey;
  b.onclick = onClick;
  return b;
}

function renderInboxFrom() {
  const services = [...new Set(accounts.map((a) => a.service))].filter((s) => s === SITES.CUSTOM || SERVICES[s]);
  const wanted = [
    [tr('Accounts'), accounts.map((a) => [`a:${a.id}`, a.name === serviceName(a) ? a.name : `${a.name} \u00b7 ${serviceOf(a).label}`])],
    [tr('Services'), services.map((s) => [`s:${s}`, s === SITES.CUSTOM ? tr('Other websites') : SERVICES[s].label])],
  ];
  const sign = JSON.stringify(wanted);
  if (inboxFrom.dataset.sign === sign) return; // an open list would close
  const before = inboxFrom.value;
  inboxFrom.replaceChildren(new Option(tr('All accounts'), ''), ...wanted.map(([label, options]) => {
    const group = make('optgroup');
    group.label = label;
    group.append(...options.map(([value, text]) => new Option(text, value)));
    return group;
  }));
  inboxFrom.dataset.sign = sign;
  inboxFrom.value = before;
  if (inboxFrom.selectedIndex < 0) inboxFrom.value = '';
}

function inboxAvatar(acc, chat) {
  const avatar = make('span', 'inbox-avatar');
  avatar.setAttribute('aria-hidden', 'true');
  avatar.style.background = acc.color;
  const icon = (chat.entries.findLast((e) => e.icon) || {}).icon;
  if (icon) {
    const img = make('img');
    img.alt = '';
    img.src = icon;
    avatar.append(img);
  } else {
    avatar.append(initials(chat.title || acc.name));
  }
  const kind = make('span', 'kind');
  kind.style.background = serviceOf(acc).color;
  kind.innerHTML = serviceOf(acc).icon; // static SVG from services.js
  avatar.append(kind);
  return avatar;
}

function inboxTime(at, now) {
  const t = make('time', 'inbox-time', INBOX.relativeTime(at, now));
  t.dateTime = new Date(at).toISOString();
  t.title = new Date(at).toLocaleString(I18N.locale);
  return t;
}

function inboxReplyForm(entry, chat) {
  const form = make('form', 'inbox-reply');
  const input = make('input');
  input.type = 'text';
  input.maxLength = 4000;
  input.dir = 'auto';
  input.autocomplete = 'off';
  input.dataset.focusKey = `${entry.key}:text`;
  input.placeholder = tr('Write a reply');
  input.setAttribute('aria-label', chat.title ? tr('Reply to {name}', { name: chat.title }) : tr('Reply to this message'));
  input.value = inboxDrafts.get(entry.key) || '';
  const send = make('button', 'primary', tr('Send'));
  send.dataset.focusKey = `${entry.key}:send`;
  send.disabled = !input.value.trim();
  input.oninput = () => {
    inboxDrafts.set(entry.key, input.value);
    send.disabled = !input.value.trim();
  };
  input.onkeydown = (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    e.stopPropagation();
    inboxCloseReply(entry);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    inboxSend(entry);
  };
  form.append(input, ...savedReplyButton(entry.key), send, inboxButton('', tr('Cancel'), `${entry.key}:cancel`, () => inboxCloseReply(entry)));
  return form;
}

function inboxOpenReply(entry) {
  inboxReplyTo = entry.key;
  renderInbox();
  inboxFocus(`${entry.key}:text`);
}
function inboxCloseReply(entry) {
  inboxReplyTo = null;
  renderInbox();
  inboxFocus(`${entry.key}:reply`);
}
const inboxFocus = (key) => inboxList.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();

function inboxMessage(entry, chat, acc, now) {
  const li = make('li', 'inbox-msg' + (entry.seen ? '' : ' unseen'));
  const row = make('div', 'inbox-row');
  const open = inboxButton('inbox-open', undefined, `${entry.key}:open`, () => inboxOpenEntry(entry));
  open.title = entry.live ? tr('Open this chat') : tr('Open {name}', { name: acc.name });
  if (!entry.seen) open.append(make('span', 'inbox-sr', tr('Unseen: ')));
  const text = make('span', 'inbox-text', entry.body || tr('New notification'));
  text.dir = 'auto';
  open.append(text, entry.earlier ? make('span', 'inbox-time', tr('Earlier')) : inboxTime(entry.at, now));
  row.append(open);

  const state = entry.reply && entry.reply.state;
  // The reply may or may not be out, or waits in the chat's own box: finish it there.
  const stuck = state === 'unsure' || (state === 'failed' && !(RETRY.has(entry.reply.reason) && entry.canReply));
  const canReply = entry.canReply && state !== 'sending' && !stuck;
  if (canReply && inboxReplyTo !== entry.key) {
    row.append(inboxButton('inbox-act', tr('Reply'), `${entry.key}:reply`, () => inboxOpenReply(entry)));
  }
  const clear = inboxButton('inbox-act inbox-x', '\u00d7', `${entry.key}:clear`, () => inboxClear([entry]));
  clear.title = tr('Clear this message');
  clear.setAttribute('aria-label', tr('Clear this message'));
  row.append(clear);
  li.append(row);
  if (entry.heard) li.append(agentHeard(entry)); // agent.js

  if (entry.reply) {
    const { state: how, text: said, reason } = entry.reply;
    const box = make('div', `inbox-said ${how}`);
    const mine = make('span', 'inbox-mine', said);
    mine.dir = 'auto';
    box.append(mine, make('span', 'inbox-how', inboxReplyText(entry.reply)));
    if (how === 'failed' || how === 'unsure') {
      if (stuck && !TYPED.has(reason)) box.append(inboxButton('inbox-act', tr('Copy text'), `${entry.key}:copy`, () => window.api.copyText(said)));
      box.append(inboxButton('inbox-act', entry.live ? tr('Open chat') : tr('Open {name}', { name: acc.name }), `${entry.key}:goto`, () => inboxOpenEntry(entry)));
    }
    li.append(box);
  }
  li.append(...agentNote(entry, canReply)); // agent.js
  if (canReply && inboxReplyTo === entry.key) li.append(inboxReplyForm(entry, chat));
  return li;
}

function inboxChat(chat, acc, now) {
  const li = make('li', 'inbox-chat');
  const unseen = chat.entries.filter((e) => !e.seen);
  li.classList.toggle('unseen', unseen.length > 0);
  const newest = chat.entries[chat.entries.length - 1];

  const main = make('div', 'inbox-main');
  const head = make('div', 'inbox-head');
  const who = make('div', 'inbox-who');
  const name = make('h3', '', chat.title || serviceName(acc));
  name.dir = 'auto';
  const from = make('div', 'inbox-account');
  const dot = make('span', 'inbox-dot');
  dot.style.background = acc.color;
  const label = make('span', '', acc.name === serviceOf(acc).label ? acc.name : `${acc.name} \u00b7 ${serviceOf(acc).label}`);
  label.dir = 'auto';
  from.append(dot, label);
  if (newest.muted) from.append(make('span', 'inbox-muted', tr('Muted')));
  who.append(name, from);
  head.append(who);
  if (unseen.length) {
    head.append(inboxButton('inbox-act', tr('Mark seen'), `${chat.key}:see`, () => { inbox.markSeen(chat.entries); renderInbox(); }));
  }
  if (chat.entries.length > 1) {
    head.append(inboxButton('inbox-act', tr('Clear chat'), `${chat.key}:clear`, () => inboxClear(chat.entries)));
  }

  const list = make('ul', 'inbox-msgs');
  // A search or an open reply box always shows; otherwise only the newest few.
  const all = inboxExpanded.has(chat.key) || inboxSearch.value.trim() || chat.entries.length <= CHAT_PREVIEW + 1;
  const shown = all ? chat.entries
    : chat.entries.filter((e, i) => i >= chat.entries.length - CHAT_PREVIEW || e.key === inboxReplyTo || inboxKept.has(e.key));
  if (shown.length < chat.entries.length) {
    const item = make('li');
    item.append(inboxButton('inbox-more', tr('Show {n} earlier', { n: chat.entries.length - shown.length }), `${chat.key}:more`, () => {
      inboxExpanded.add(chat.key);
      renderInbox();
      inboxFocus(`${chat.entries[0].key}:open`);
    }));
    list.append(item);
  }
  list.append(...shown.map((e) => inboxMessage(e, chat, acc, now)));
  main.append(head, list);
  li.append(inboxAvatar(acc, chat), main);
  return li;
}

function inboxEmpty() {
  const box = make('div', 'inbox-empty');
  if (inbox.all().some((e) => !isAccountLocked(e.accountId))) {
    box.append(
      make('h2', '', inboxUnseenOnly && !inboxFrom.value && !inboxSearch.value.trim() ? tr('You\u2019ve seen everything') : tr('Nothing matches')),
      make('p', '', tr('Change the search or the filters to see other messages.')),
      inboxButton('primary', tr('Show all messages'), 'empty:reset', () => {
        inboxSearch.value = '';
        inboxFrom.value = '';
        inboxSetUnseen(false);
        inboxSearch.focus();
      }),
    );
  } else {
    box.append(
      make('h2', '', tr('No messages yet')),
      make('p', '', accounts.length
        ? tr('New messages from your accounts show up here as they arrive. An account only appears once you\u2019re signed in and its site has notifications turned on.')
        : tr('Add an account, and its new messages show up here.')),
    );
  }
  return box;
}

function renderInboxBadge() {
  const n = inbox.unseenCount((e) => !isAccountLocked(e.accountId));
  inboxBadge.textContent = n > 99 ? '99+' : n ? String(n) : '';
  const label = n ? tr('Inbox, {n} unseen', { n }) : tr('Inbox');
  inboxBtn.setAttribute('aria-label', label);
  inboxBtn.title = `${label} (${INBOX_KEYS})`;
}

let inboxComposing = false; // typing Chinese, Japanese...: redrawing would break off the word
let inboxTimer = null;

function renderInbox() {
  clearTimeout(inboxTimer);
  inboxTimer = null;
  renderInboxBadge();
  renderAgentPage(); // agent-page.js: what waits there comes from these messages
  if (!isInboxOpen() || inboxComposing) return;
  inboxForget();
  renderInboxFrom();

  const shown = inboxShown().filter((e) => accounts.some((a) => a.id === e.accountId));
  const filtered = inboxFiltered();
  document.getElementById('inbox-all').setAttribute('aria-pressed', String(!inboxUnseenOnly));
  document.getElementById('inbox-unseen').setAttribute('aria-pressed', String(inboxUnseenOnly));
  inboxSeeAll.textContent = filtered ? tr('Mark these seen') : tr('Mark all seen');
  inboxSeeAll.disabled = !shown.some((e) => !e.seen);
  inboxClearAll.textContent = filtered ? tr('Clear these') : tr('Clear all');
  inboxClearAll.disabled = !shown.length;

  // Keep the keyboard focus, and the reply being written, where they are.
  const active = inboxList.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active && active.dataset.focusKey;
  const selection = active && active.tagName === 'INPUT' ? [active.selectionStart, active.selectionEnd] : null;
  const top = active ? active.getBoundingClientRect().top : 0;

  const now = Date.now();
  const nodes = [];
  let day = '';
  let list = null;
  INBOX.groupByChat(shown).forEach((chat) => {
    const label = INBOX.dayLabel(chat.entries[chat.entries.length - 1].at, now);
    if (label !== day) {
      day = label;
      list = make('ul', 'inbox-day');
      nodes.push(make('h2', '', label), list);
    }
    list.append(inboxChat(chat, accounts.find((a) => a.id === chat.accountId), now));
  });
  if (!nodes.length) nodes.push(inboxEmpty());
  inboxList.replaceChildren(...nodes);

  if (!active) return;
  const again = focusKey && inboxList.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
  if (again) {
    again.focus({ preventScroll: true });
    if (selection) again.setSelectionRange(...selection);
    inboxList.scrollTop += again.getBoundingClientRect().top - top;
  } else {
    inboxList.focus({ preventScroll: true });
  }
}

// Many changes at once (a burst of messages) are drawn once.
function renderInboxSoon() {
  if (!inboxTimer) inboxTimer = setTimeout(renderInbox, 50);
}

function inboxClear(entries) {
  inbox.remove(entries);
  renderInbox();
}

function inboxSetUnseen(on) {
  inboxUnseenOnly = on;
  inboxKept = new Set();
  renderInbox();
}

const inboxLive = make('div', 'inbox-sr'); // reads out how a reply went
inboxLive.setAttribute('role', 'status');
inboxPage.append(inboxLive);
inboxList.tabIndex = -1;

inboxBtn.onclick = () => (isInboxOpen() ? leaveInbox() : openInbox());
document.getElementById('inbox-close').onclick = leaveInbox;
document.getElementById('inbox-all').onclick = () => inboxSetUnseen(false);
document.getElementById('inbox-unseen').onclick = () => inboxSetUnseen(true);
inboxSearch.addEventListener('input', renderInbox);
inboxFrom.addEventListener('change', () => { inboxKept = new Set(); renderInbox(); });
inboxSeeAll.onclick = () => { inbox.markSeen(inboxShown()); renderInbox(); };
inboxClearAll.onclick = async () => {
  const shown = inboxShown();
  const res = await ask({
    title: inboxFiltered() ? tr('Clear these messages?') : tr('Clear all messages?'),
    text: trn(shown.length, 'This empties {n} message from this list only. Your chats are not affected.', 'This empties {n} messages from this list only. Your chats are not affected.'),
    okLabel: tr('Clear'),
    danger: true,
  });
  if (res) inboxClear(shown);
};
inboxList.addEventListener('compositionstart', () => { inboxComposing = true; });
inboxList.addEventListener('compositionend', () => { inboxComposing = false; renderInboxSoon(); });
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || !isInboxOpen() || e.defaultPrevented || MenuUI.isOpen() || document.querySelector('dialog[open]')) return;
  if (e.target === inboxSearch && inboxSearch.value) return; // there Esc first empties the box
  leaveInbox();
});
window.api.on('show-inbox', openInbox);
// "5 min ago" and "Today" move on by themselves.
setInterval(() => { if (isInboxOpen()) renderInbox(); }, 30 * 1000);
renderInboxBadge();
