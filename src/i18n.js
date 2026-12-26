// The language of InboxHub's own texts. The English text is the key, so the code
// stays readable and a missing translation shows English; lang-ar.js has the
// Arabic. Used by the main process and by every window (index, call popup, lock
// screen, screen picker), which load lang-ar.js and this file first.
//
//   tr('Remove “{name}”?', { name })          one text
//   trn(n, '{n} minute', '{n} minutes')       a text with a number
//   isolate(name)                             a name between other words
//   trKey('Dark')                             only marks a text; tr() it when it is shown
//
// The texts must stand in the call itself: test/translations.test.js reads them
// from there and fails when one has no Arabic, or an Arabic one isn't used.
// Nothing here makes HTML: texts go into the page as text, and the only tags a
// translation can use are the few in TAGS, without attributes.
(() => {
  const isNode = typeof module !== 'undefined' && Boolean(module.exports);
  const TABLES = { en: null, ar: isNode ? require('./lang-ar') : window.LANG_AR };
  const LANGUAGES = Object.keys(TABLES);

  let language = 'en';
  let locale = 'en';
  const missing = new Set(); // for the tests

  // ---------- which language ----------
  // setting: 'system', 'en' or 'ar'. preferred: the computer's languages, best first.
  function pickLanguage(setting, preferred = []) {
    if (LANGUAGES.includes(setting)) return setting;
    const known = preferred.map((p) => String(p).toLowerCase().split(/[-_]/)[0]).find((p) => LANGUAGES.includes(p));
    return known || 'en';
  }
  // For dates and times: the chosen language as written in the computer's
  // country (12 or 24 hours, the names of the months). Digits and calendar are
  // the same in both languages, so times match the numbers next to them.
  function pickLocale(lang, country = '') {
    const tag = /^[A-Z]{2}$/.test(country) ? `${lang}-${country}` : lang;
    return `${tag}-u-ca-gregory-nu-latn`;
  }
  function setLanguage(next) {
    language = LANGUAGES.includes(next && next.language) ? next.language : 'en';
    locale = (next && next.locale) || pickLocale(language);
  }
  const isRtl = () => language === 'ar';

  // ---------- texts ----------
  // Inside Arabic, a name or address keeps its own direction, and a shortcut
  // like "Ctrl+," reads left to right. isolate() is for names put together
  // without tr(), as in "Ann (work) \u00b7 Slack".
  const SHORTCUT = /(?:(?:Ctrl\/Cmd|Cmd\/Ctrl|Ctrl|Cmd|Shift|Alt)\+|[\u2318\u21e7\u2325\u2303]+)(?:(?:Shift|Alt)\+)?(?:Enter|Tab|F\d+|\d\u2013\d|\S)/g;
  const isolate = (value) => (isRtl() && typeof value === 'string' && value ? `\u2068${value}\u2069` : String(value));
  const fill = (text, params) => (params ? text.replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(params, name) ? isolate(params[name]) : all)) : text);
  const arrange = (text) => (isRtl() ? text.replace(SHORTCUT, '\u2066$&\u2069') : text);

  function lookUp(key) {
    const table = TABLES[language];
    if (!table) return null;
    if (Object.hasOwn(table, key)) return table[key];
    missing.add(key);
    return null;
  }
  const tr = (key, params) => fill(arrange(lookUp(key) || key), params);

  function trn(n, one, other, params) {
    const forms = lookUp(other) || { one, other };
    const form = new Intl.PluralRules(language).select(n);
    return fill(arrange(forms[form] || forms.other), { n, ...params });
  }
  const trKey = (key) => key;

  // The word to type before a forgotten PIN is removed with all accounts. Every
  // language's word counts, whichever keyboard is on, and in Arabic also
  // without the hamza, with vowel marks or with an ending written as it sounds.
  const plain = (text) => text.normalize('NFKC').replace(/[\u0640\u064b-\u0652]/g, '').replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0629/g, '\u0647').trim().toUpperCase();
  const RESET_WORDS = ['REMOVE', ...Object.values(TABLES).filter(Boolean).map((table) => table.REMOVE)].map(plain);
  const confirmsReset = (text) => typeof text === 'string' && RESET_WORDS.includes(plain(text));

  // For the lock screen and for the PIN in Settings.
  const tooManyTries = (ms) => (ms < 60000
    ? trn(Math.ceil(ms / 1000), 'Too many wrong tries. Try again in {n} second.', 'Too many wrong tries. Try again in {n} seconds.')
    : trn(Math.ceil(ms / 60000), 'Too many wrong tries. Try again in {n} minute.', 'Too many wrong tries. Try again in {n} minutes.'));

  // ---------- pages ----------
  const TAGS = ['b', 'i', 'strong', 'small'];
  const ATTRIBUTES = ['title', 'placeholder', 'aria-label'];

  // text can have the TAGS in it; what params bring in is only ever text.
  function setRich(el, text, params) {
    const nodes = [el];
    el.replaceChildren();
    for (const part of text.split(/(<\/?[a-z]+>)/)) {
      const [, close, tag] = /^<(\/?)([a-z]+)>$/.exec(part) || [];
      if (close !== undefined && TAGS.includes(tag)) {
        if (!close) {
          const child = document.createElement(tag);
          nodes.at(-1).append(child);
          nodes.push(child);
        } else if (nodes.length > 1) nodes.pop();
      } else if (part) nodes.at(-1).append(fill(part, params));
    }
  }
  const trRich = (el, key, params) => setRich(el, tr(key), params);

  const tidy = (text) => text.replace(/\s+/g, ' ').trim();
  const isText = (node) => node.nodeType === 3 && /\p{L}/u.test(node.data);
  const isInline = (el) => TAGS.includes(el.localName) && !el.id && !el.className;
  const markup = (el) => [...el.childNodes].map((n) => (n.nodeType === 3 ? n.data : n.nodeType === 1 ? `<${n.localName}>${markup(n)}</${n.localName}>` : '')).join('');

  // The texts written in a page's HTML, found once, before scripts add to it.
  let written = null;
  function findWritten() {
    written = [];
    const visit = (el) => {
      if (['script', 'style', 'svg'].includes(el.localName) || el.translate === false) return;
      for (const name of ATTRIBUTES) {
        const key = el.getAttribute(name);
        if (key && /\p{L}/u.test(key)) written.push({ key, set: (text) => el.setAttribute(name, text) });
      }
      const texts = [...el.childNodes].filter(isText);
      if ((texts.length && [...el.children].every(isInline))) {
        written.push({ key: tidy(markup(el)), set: (text) => setRich(el, text) });
        return;
      }
      // Text next to a button or a picture: only the text itself.
      for (const node of texts) {
        const [, before, , after] = /^(\s*)([^]*?)(\s*)$/.exec(node.data);
        written.push({ key: tidy(node.data), set: (text) => { node.data = before + text + after; } });
      }
      [...el.children].forEach(visit);
    };
    visit(document.documentElement);
  }
  // Puts the page in the current language. Again after setLanguage().
  function translatePage() {
    const first = !written;
    if (first) findWritten();
    document.documentElement.lang = language;
    document.documentElement.dir = isRtl() ? 'rtl' : 'ltr';
    if (!first || language !== 'en') written.forEach(({ key, set }) => set(tr(key)));
  }

  // For parts of the window that a script makes once and keeps: parts is
  // { title: trKey('…'), text: trKey('…') }, and translatePage() keeps them up to date.
  function trLive(el, parts) {
    for (const [name, key] of Object.entries(parts)) {
      const set = (text) => (name === 'text' ? (el.textContent = text) : el.setAttribute(name, text));
      written.push({ key, set });
      set(tr(key));
    }
  }

  const api = {
    LANGUAGES, TAGS, tr, trn, trKey, trRich, trLive, isolate, translatePage, pickLanguage, pickLocale, setLanguage, isRtl, missing, tooManyTries, confirmsReset,
    get language() { return language; },
    get locale() { return locale; },
  };
  if (isNode) module.exports = api;
  else {
    window.I18N = api;
    Object.assign(window, { tr, trn, trKey, trRich, trLive, isolate });
    setLanguage(window.appLanguage); // from the preload script
    translatePage();
  }
})();
