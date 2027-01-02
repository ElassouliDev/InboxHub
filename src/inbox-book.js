// The Inbox's list of messages, without its window (that is inbox.js), so it
// can be tested on its own. Kept in memory only: nothing here is ever saved.
//
// An entry can be opened or answered only while `live`: the page that showed
// it still holds its notification. `id` and `load` say which one. Pages number
// notifications from 1 on every load, so both must match (webview-preload.js).
(function () {
  const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n') : window.I18N;
  const { tr } = I18N;
  const MAX_ENTRIES = 500;
  const MAX_TITLE = 200;
  const MAX_BODY = 1000;
  const MAX_ICON = 200000;
  const REPEAT_MS = 60 * 1000; // the same notification again within this is one message
  const BURST = 60; // messages one account may add at once...
  const PER_SECOND = 2; // ...and then per second

  // Text from a page: control characters out, line breaks kept only in messages.
  const cleanText = (v, max, lines = false) => {
    let s = typeof v === 'string' ? v.slice(0, max * 2) : '';
    s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ');
    if (!lines) s = s.replace(/\s+/g, ' ');
    s = s.trim();
    // Cut between characters, not inside an emoji.
    return s.length > max ? s.slice(0, max).replace(/[\ud800-\udbff]$/, '') + '\u2026' : s;
  };

  // A small PNG as a data: address. The size is read from the picture itself,
  // since a tiny file can unpack to a huge picture.
  function isSmallPng(v) {
    if (typeof v !== 'string' || v.length > MAX_ICON || !/^data:image\/png;base64,[A-Za-z0-9+/]{32,}={0,2}$/.test(v)) return false;
    const head = atob(v.slice(22, 54));
    if (!head.startsWith('\x89PNG\r\n\x1a\n') || head.slice(12, 16) !== 'IHDR') return false;
    const num = (at) => [0, 1, 2, 3].reduce((n, i) => n * 256 + head.charCodeAt(at + i), 0);
    const [w, h] = [num(16), num(20)];
    return w > 0 && h > 0 && w <= 512 && h <= 512;
  }

  const chatKey = (e) => `${e.accountId}\n${e.title.toLowerCase()}`;

  function createBook({ max = MAX_ENTRIES, now = Date.now } = {}) {
    let entries = []; // in the order they arrived
    let lastKey = 0;
    const allowance = new Map(); // accountId -> { left, at }

    function hasRoom(accountId) {
      const a = allowance.get(accountId) || { left: BURST, at: now() };
      a.left = Math.min(BURST, a.left + (Math.max(0, now() - a.at) / 1000) * PER_SECOND);
      a.at = now();
      allowance.set(accountId, a);
      if (a.left < 1) return false;
      a.left -= 1;
      return true;
    }

    // Returns the entry, or null when there is nothing to list.
    function add(accountId, raw, { muted = false } = {}) {
      const r = raw && typeof raw === 'object' ? raw : {};
      const title = cleanText(r.title, MAX_TITLE);
      const body = cleanText(r.body, MAX_BODY, true);
      if (!accountId || (!title && !body) || !hasRoom(accountId)) return null;
      const tag = typeof r.tag === 'string' ? r.tag.slice(0, 200) : '';
      const load = typeof r.load === 'string' && /^[a-z0-9]{8,64}$/.test(r.load) ? r.load : '';
      const id = load && Number.isInteger(r.id) && r.id > 0 ? r.id : 0;
      const live = id > 0;
      // Pictures take the page a moment, so it says when the message came.
      const at = Number.isFinite(r.at) && r.at <= now() && r.at > now() - 15000 ? r.at : now();
      const handle = { id, load, live, canReply: live && r.canReply === true };

      // A notification with the same tag replaces the one before it. Chats use
      // one tag for all their messages, so only the same text counts as the same
      // message; anything else is a further message of that chat.
      const same = tag && entries.findLast((e) => e.accountId === accountId && e.tag === tag && e.title === title && e.body === body);
      if (same && !same.seen && !same.reply && at - same.at < REPEAT_MS) {
        Object.assign(same, handle, { at: Math.max(at, same.at) });
        return same;
      }

      const entry = { key: ++lastKey, accountId, title, body, tag, icon: '', at, seen: r.open === true, muted: Boolean(muted), ...handle, reply: null,
        // For the AI agent: the chat's own name and kind (webview-preload.js), and what the agent did.
        chat: cleanText(r.chat, MAX_TITLE) || title, kind: ['direct', 'group', 'channel'].includes(r.kind) ? r.kind : '', agent: null,
        open: r.open === true, // it came in the chat on screen, so you have seen it
        earlier: false, before: null, // found in the chat itself (agent-past.js)
        heard: '' }; // the words of a voice message (agent.js)
      entries.push(entry);
      // Full: the account with the most entries gives up its oldest, so a noisy
      // one can't push out everybody else's messages.
      while (entries.length > max) {
        const counts = new Map();
        entries.forEach((e) => counts.set(e.accountId, (counts.get(e.accountId) || 0) + 1));
        const most = Math.max(...counts.values());
        entries.splice(entries.findIndex((e) => counts.get(e.accountId) === most), 1);
      }
      return entry;
    }

    const get = (key) => entries.find((e) => e.key === key) || null;
    // The entry of one notification of one page load, open or not.
    const find = (accountId, note) =>
      (note && note.load && entries.find((e) => e.accountId === accountId && e.load === note.load && e.id > 0 && e.id === note.id)) || null;
    const lose = (e) => { e.live = false; e.canReply = false; };

    // Nothing the old page held can be reached any more. A reply on its way may
    // or may not have gone out.
    function pageGone(accountId) {
      entries.filter((e) => e.accountId === accountId).forEach((e) => {
        lose(e);
        if (e.reply && e.reply.state === 'sending') e.reply = { ...e.reply, state: 'unsure' };
      });
    }
    function noteGone(accountId, note) {
      const e = find(accountId, note);
      if (e) lose(e);
      return e;
    }

    const chatOf = (entry) => entries.filter((e) => chatKey(e) === chatKey(entry));
    // by: 'page' when the account's page says it was read. That may be because
    // the AI agent opened the chat to listen (agentOpened), not you.
    const markSeen = (list, by = 'you') => list.forEach((e) => {
      if (by === 'you') e.agentOpened = false;
      e.seen = true;
    });
    const remove = (list) => {
      const gone = new Set(list);
      entries = entries.filter((e) => !gone.has(e));
    };
    function removeAccount(accountId) {
      entries = entries.filter((e) => e.accountId !== accountId);
      allowance.delete(accountId);
    }

    // What the filters let through. keep: entries that stay in "Unseen" after
    // being answered, so how the reply went doesn't vanish with them.
    function select({ unseen = false, accounts = null, query = '', keep = null, nameOf = () => '' } = {}) {
      const words = query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
      return entries.filter((e) => {
        if (unseen && e.seen && !(keep && keep.has(e.key))) return false;
        if (accounts && !accounts.has(e.accountId)) return false;
        if (!words.length) return true;
        const text = `${e.title}\n${e.body}\n${e.heard}\n${nameOf(e.accountId)}`.normalize('NFKC').toLowerCase();
        return words.every((w) => text.includes(w));
      });
    }

    return {
      add, get, find, pageGone, noteGone, chatOf, markSeen, remove, removeAccount, select,
      all: () => entries.slice(),
      ofAccount: (accountId) => entries.filter((e) => e.accountId === accountId),
      // Messages of muted accounts are listed but never counted.
      unseenCount: (counts = () => true) => entries.filter((e) => !e.seen && !e.muted && counts(e)).length,
    };
  }

  // Entries as chats, the one with the newest message first; messages oldest first.
  function groupByChat(list) {
    const chats = new Map();
    [...list].sort((a, b) => a.at - b.at || a.key - b.key).forEach((e) => {
      const key = chatKey(e);
      if (!chats.has(key)) chats.set(key, { key, accountId: e.accountId, title: e.title, entries: [] });
      chats.get(key).entries.push(e);
    });
    const newest = (c) => c.entries[c.entries.length - 1];
    return [...chats.values()].sort((a, b) => newest(b).at - newest(a).at || newest(b).key - newest(a).key);
  }

  const daysAgo = (at, now) => {
    const midnight = (t) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
    return Math.round((midnight(now) - midnight(at)) / 86400000); // rounded: days with a clock change are 23 or 25 hours
  };
  const clock = (at) => new Date(at).toLocaleTimeString(I18N.locale, { hour: '2-digit', minute: '2-digit' });

  function dayLabel(at, now) {
    const d = daysAgo(at, now);
    if (d <= 0) return tr('Today');
    if (d === 1) return tr('Yesterday');
    return new Date(at).toLocaleDateString(I18N.locale, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function relativeTime(at, now) {
    const mins = Math.floor((now - at) / 60000);
    if (mins < 1) return tr('Just now');
    if (mins < 60) return tr('{n} min ago', { n: mins });
    const d = daysAgo(at, now);
    if (d <= 0) return tr('{n} h ago', { n: Math.floor(mins / 60) });
    if (d === 1) return tr('Yesterday {time}', { time: clock(at) });
    return `${new Date(at).toLocaleDateString(I18N.locale, { day: 'numeric', month: 'short' })} ${clock(at)}`;
  }

  const api = { createBook, groupByChat, dayLabel, relativeTime, isSmallPng, MAX_ENTRIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.INBOX = api;
})();
