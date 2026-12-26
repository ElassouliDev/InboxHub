// Saved replies: short texts you use often, kept in the settings as
// [{ title, text }] in your own order. Loaded by the window and by the main
// process (require), which both keep to the same limits.
(function () {
  const MAX_REPLIES = 50;
  const MAX_TITLE = 60;
  const MAX_TEXT = 4000;

  // At most max characters, and never half an emoji.
  const cut = (text, max) => (text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, '') : text).toWellFormed();

  const cleanTitle = (v) => cut(typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ +/g, ' ').trim() : '', MAX_TITLE).trim();
  // Line breaks and tabs stay; other control characters could do something in a page.
  const cleanText = (v) => cut(typeof v === 'string' ? v.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').replace(/^\n+|\s+$/g, '') : '', MAX_TEXT);

  // One reply ready to keep, or null without a text. A title is made from the text.
  function cleanReply(v) {
    const text = v && typeof v === 'object' ? cleanText(v.text) : '';
    if (!text.trim()) return null;
    return { title: cleanTitle(v.title) || cleanTitle(text.trim().split('\n')[0]), text };
  }

  // undefined for something that isn't a list at all.
  const cleanReplies = (v) => (Array.isArray(v) ? v.slice(0, MAX_REPLIES).map(cleanReply).filter(Boolean) : undefined);

  // From a backup: yours stay, and the ones you don't have yet come after them.
  function mergeReplies(mine, restored) {
    const same = (a, b) => a.title === b.title && a.text === b.text;
    return [...mine, ...restored.filter((r) => !mine.some((m) => same(m, r)))].slice(0, MAX_REPLIES);
  }

  const api = { MAX_REPLIES, MAX_TITLE, MAX_TEXT, cleanReply, cleanReplies, mergeReplies };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.REPLIES = api;
})();
