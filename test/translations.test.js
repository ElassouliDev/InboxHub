// Every text people see has an Arabic translation, and every translation is
// used (src/i18n.js, src/lang-ar.js). The texts are read from the code itself.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const I18N = require('../src/i18n');
const AR = require('../src/lang-ar');
const { stringsIn, pageTexts } = require('./helpers/source-strings');

const SRC = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(SRC).filter((f) => /\.(js|html)$/.test(f) && f !== 'lang-ar.js');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

// The code just before a text that is looked up, or only marked for it.
const ONE = /(?<!\w)(?:(?:tr|trKey|named)\(|trRich\([^,]*, (?:trKey\()?)$/;
const WITH_NUMBER = /(?<!\w)trn\((?:[^()'"]|\([^()]*\))*, $/;

const used = new Map(); // text -> where
const unmarked = [];
const note = (text, where) => used.has(text) || used.set(text, where);

// Not for people, or the same in every language: names of services, browsers and
// keys, errors that only go to the log, and what other programs expect.
const SAME = [
  /^(?:services|agent-services|browser-sign-in)\.js: [\p{L}. ()-]+$/u,
  /: (?:(?:CmdOrCtrl|Ctrl|Cmd|Shift)\+.*|Arrow(?:Left|Right)|Ctrl|Alt|Shift|Win|Super|Enter|Esc|Del)$/,
  /: InboxHub(?:[ /]\{\}|-backup-.*|)$/,
  /^main\.js: (?:Chat Manager|Multi WhatsApp|Yehia Elassouli|Macintosh; .*|Windows NT .*|Privacy_\w+)$/,
  /^lock-rules\.js: InboxHub is locked$/, /^main\.js: \{\} is locked$/, /^capture-guard-preload\.js: Permission denied$/,
  /^backup\.js: Accounts and settings only\./, // in the backup file
  /^agent-(?:prompt|report|ask)\.js: /, /^agent-ai\.js: Bearer \{\}$/, /^agent-main\.js: (?:Arabic|English)$/, // for the AI service
  /^storage\.js: Refusing to save invalid data to \{\}$/, /^updates\.js: GitHub answered \{\}$/,
];
const FOR_THE_LOG = /console\.(?:error|warn|log)\($/;
// Where a text is put on the screen.
const SHOWN = /(?:\b(?:label|title|message|detail|text|body|hint|placeholder|okLabel|checkboxLabel|content|tooltip|name|replyPlaceholder|fullName)(?: ?[:=]|\.textContent =) ?|\.(?:textContent|title|placeholder|ariaLabel) = |(?:toast|say|alert|updateNote|setToolTip|new Error)\(|'?aria-label'?""?, |(?:[?:]|\|\||&&) |el\([^()]*, |make\([^()]*, )$/;
const WORDS = /^\p{Lu}[\p{L}’'-]*(?: [\p{L}\d’'“”"&(){}-]+)+[ .…:?!)]*/u; // "Add account", "New messages arrive…"

for (const file of files) {
  if (file.endsWith('.html')) {
    pageTexts(read(file)).forEach((text) => note(text, file));
    continue;
  }
  const strings = stringsIn(read(file));
  strings.forEach((s, i) => {
    const where = `${file}:${s.line}`;
    const text = s.value.trim();
    if (ONE.test(s.before)) {
      if (s.template) unmarked.push(`${where} a template can’t be looked up: ${s.value}`);
      else note(s.value, where);
    } else if (WITH_NUMBER.test(s.before)) {
      note(strings[i + 1].value, where); // the text for more than one is the key
      s.one = true;
      strings[i + 1].one = true;
    } else if (!s.one && !FOR_THE_LOG.test(s.before) && !SAME.some((re) => re.test(`${file}: ${text}`)) && (WORDS.test(text) || (SHOWN.test(s.before) && /^\p{Lu}\p{Ll}{2,}/u.test(text)))) {
      unmarked.push(`${where} ${text}`);
    }
  });
}

test('the texts of the app are found', () => {
  assert.ok(used.size > 600, `only ${used.size}`);
  for (const text of ['Add an account', 'Forgot your PIN?', 'Mute All Notifications', '{n} accounts']) assert.ok(used.has(text), text);
});

test('no text is written in the code without looking up its translation', () => {
  assert.deepEqual(unmarked, []);
});

test('every text has an Arabic translation, and every translation is used', () => {
  const missing = [...used].filter(([text]) => !Object.hasOwn(AR, text)).map(([text, where]) => `${where} ${text}`);
  assert.deepEqual(missing, []);
  assert.deepEqual(Object.keys(AR).filter((text) => !used.has(text)), [], 'not used any more');
});

test('translations keep the placeholders and the tags', () => {
  const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g))].sort().join();
  const tags = (text) => (text.match(/<[^>]*>/g) || []).join();
  for (const [text, arabic] of Object.entries(AR)) {
    const forms = typeof arabic === 'string' ? { '': arabic } : arabic;
    if (typeof arabic !== 'string') assert.deepEqual(Object.keys(arabic).sort(), ['few', 'many', 'one', 'other', 'two', 'zero'], text);
    for (const [form, value] of Object.entries(forms)) {
      assert.ok(value.trim(), `${text}: empty`);
      // "One account", "two accounts": Arabic says these without a number.
      const wanted = ['zero', 'one', 'two'].includes(form) && !value.includes('{n}') ? text.replaceAll('{n}', '') : text;
      if (form !== 'zero') assert.equal(placeholders(value), placeholders(wanted), text);
      assert.equal(tags(value), tags(text), text);
      for (const [, tag] of value.matchAll(/<\/?([^>]*)>/g)) assert.ok(I18N.TAGS.includes(tag), text);
    }
  }
});

test('Help names the menus and buttons as they are written on them', () => {
  const label = (text) => AR[text].replace(/\{\w+\}/g, '');
  for (const [part, ...labels] of [
    ['choose <b>Group → New group…</b>', 'Group', 'New group…'], ['Choose <b>Other website</b>', 'Other website'],
    ['choose <b>Website permissions…</b>', 'Website permissions…'], ['choose <b>Sleep when not used</b>', 'Sleep when not used'],
    ['<b>Settings → Privacy</b>', 'Settings', 'Privacy'], ['choose <b>Sign in to Google with browser…</b>', 'Sign in to Google with browser…'],
    ['choose <b>Help → Fix Microphone', 'Help', 'Fix Microphone and Camera Access…'], ['choose <b>Mute</b>', 'Mute'], ['show a <b>Reply</b>', 'Reply'],
    ['<b>Install updates automatically:</b>', 'Install updates automatically'],
  ]) {
    const text = Object.keys(AR).find((key) => key.includes(part));
    assert.ok(text, part);
    labels.forEach((l) => assert.ok(AR[text].includes(label(l)), `${part}: ${label(l)}`));
  }
});

test('texts are filled in, with names and shortcuts in their own direction', (t) => {
  t.after(() => I18N.setLanguage({ language: 'en' }));
  assert.equal(I18N.tr('Remove {name}', { name: '{name} <b>' }), 'Remove {name} <b>');
  assert.equal(I18N.trn(1, '{n} account', '{n} accounts'), '1 account');
  assert.equal(I18N.trn(2, '{n} account', '{n} accounts'), '2 accounts');
  I18N.setLanguage({ language: 'ar' });
  assert.equal(I18N.tr('Remove {name}', { name: 'Ann' }), 'إزالة \u2068Ann\u2069');
  assert.equal(I18N.tr('Settings (Ctrl/Cmd+,)'), 'الإعدادات (\u2066Ctrl/Cmd+,\u2069)');
  const counted = [1, 2, 3, 11, 100].map((n) => I18N.trn(n, '{n} account', '{n} accounts'));
  assert.deepEqual(counted, ['حساب واحد', 'حسابان', '3 حسابات', '11 حسابًا', '100 حساب']);
  assert.equal(I18N.tr('Not translated'), 'Not translated');
  assert.ok(I18N.missing.delete('Not translated'));
});

test('the language is the one chosen, or else the computer\u2019s first one that InboxHub speaks', () => {
  assert.equal(I18N.pickLanguage('ar', ['en-US']), 'ar');
  assert.equal(I18N.pickLanguage('en', ['ar-PS']), 'en');
  assert.equal(I18N.pickLanguage('system', ['ar-PS', 'en-US']), 'ar');
  assert.equal(I18N.pickLanguage(undefined, ['fr-FR', 'ar', 'en-GB']), 'ar');
  assert.equal(I18N.pickLanguage('system', ['fr-FR']), 'en');
  assert.equal(I18N.pickLanguage('xx', []), 'en');
});

test('dates and times are in the chosen language, with the same digits and calendar', () => {
  const at = new Date(2026, 0, 5, 9, 5);
  for (const country of ['PS', 'SA', 'EG', '', 'nonsense']) {
    const locale = I18N.pickLocale('ar', country);
    assert.match(at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }), /0?9:05/);
    assert.match(at.toLocaleDateString(locale), /2026/);
    assert.equal(at.toLocaleDateString(locale, { weekday: 'long' }), 'الاثنين');
  }
});
