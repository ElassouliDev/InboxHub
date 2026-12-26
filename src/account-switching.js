// Finding and ordering accounts for the quick switcher, the list of recently
// used accounts, and the keys that switch accounts. Loaded by the window
// (index.html) and by the main process (require).
(function () {
  // ---------- search ----------
  // Capitals, accents and Arabic spelling variants don't matter: "jose" finds
  // "José", "احمد" finds "أحمد" and "عائله" finds "عائلة".
  const LETTERS = { ٱ: 'ا', ى: 'ي', ی: 'ي', ک: 'ك', ة: 'ه', ß: 'ss', ø: 'o', ł: 'l', đ: 'd', ı: 'i', æ: 'ae', œ: 'oe' };
  function plain(text) {
    return String(text || '')
      .normalize('NFKD') // splits "é" into "e" and its accent, "أ" into "ا" and its hamza
      .replace(/[\p{M}\u0640\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069]/gu, '') // accents, vowel marks, stretching, direction marks
      .toLowerCase()
      .replace(/[ٱىیکةßøłđıæœ]/g, (c) => LETTERS[c])
      .replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660) // ٠-٩
      .replace(/\s+/g, ' ')
      .trim();
  }

  // How well one typed word fits: the start of the name, the start of a word
  // in it, inside it, then the service or group. 0 = not at all.
  function fit(word, name, about) {
    if (name.startsWith(word)) return 4;
    if (name.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(word))) return 3;
    if (name.includes(word)) return 2;
    return about.includes(word) ? 1 : 0;
  }

  // items: [{ id, name, service, group }] in sidebar order. Every typed word has
  // to fit somewhere. Equally good ones, and all of them when nothing is typed,
  // are listed by when they were last used, then in sidebar order.
  function findAccounts(items, query, recent = []) {
    const words = plain(query).split(' ').filter(Boolean);
    const lastUsed = (id) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
    return items
      .map((item, at) => {
        const fits = words.map((w) => fit(w, plain(item.name), plain(`${item.service} ${item.group || ''}`)));
        return { item, at, score: fits.includes(0) ? -1 : fits.reduce((a, b) => a + b, 0) };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score || lastUsed(a.item.id) - lastUsed(b.item.id) || a.at - b.at)
      .map((x) => x.item);
  }

  // ---------- recently used ----------
  // Account ids, the last used first. Kept in settings.json, so anything may
  // be in there: only accounts that still exist count, each once.
  const cleanRecent = (recent, ids) => [...new Set(Array.isArray(recent) ? recent : [])].filter((id) => ids.includes(id));
  const touchRecent = (recent, id) => [id, ...recent.filter((x) => x !== id)];

  // ---------- keys ----------
  // Keys that always belong to InboxHub, even if the page would use them:
  // Ctrl/Cmd+; (saved replies), Ctrl/Cmd+P (switch account), Ctrl/Cmd+L (lock) and
  // Ctrl+Tab / Ctrl+Shift+Tab (on a Mac too). Teams has Ctrl+L as well, to go to its chat list; Esc does the same there.
  // Ctrl/Cmd+K isn't here: Slack, Discord, Teams and others have their own
  // search on it, so it is an ordinary menu shortcut, which a page gets first.
  // input: what Electron's before-input-event gives.
  function appKey(input, isMac) {
    if (input.type !== 'keyDown' || input.alt) return null;
    if (input.key === 'Tab' && input.control && !input.meta) return input.shift ? 'previous' : 'next';
    const mod = isMac ? input.meta && !input.control : input.control && !input.meta;
    if (!mod || input.shift) return null;
    // Saved replies. On an Arabic, Russian or German keyboard that key types a letter.
    if (input.key === ';' || (input.code === 'Semicolon' && /[^\x00-\x7f]/.test(input.key))) return 'replies';
    // On an Arabic or Russian keyboard these keys type other letters.
    const latin = /^[a-z]$/i.test(input.key);
    const letter = latin ? input.key.toLowerCase() : { KeyP: 'p', KeyL: 'l' }[input.code];
    return { p: 'switcher', l: 'lock' }[letter] || null;
  }

  const api = { plain, findAccounts, cleanRecent, touchRecent, appKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SWITCHING = api;
})();
