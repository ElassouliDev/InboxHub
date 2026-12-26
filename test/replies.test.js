// Whether the open chat is the one a notification came from (chatNames in
// webview-preload.js). When in doubt it must say no.
const test = require('node:test');
const assert = require('node:assert');
const { loadPreload } = require('./helpers/preload');

const { chatNames } = loadPreload();
const HOSTS = {
  whatsapp: 'web.whatsapp.com', telegram: 'web.telegram.org', messenger: 'www.messenger.com',
  teams: 'teams.microsoft.com', slack: 'app.slack.com', discord: 'discord.com',
};
const shows = (service, title, header, pageTitle = '') => chatNames(HOSTS[service]).shows(title, [].concat(header), pageTitle);

const RIGHT = [
  ['whatsapp', 'Ann Smith', 'Ann Smith'],
  ['whatsapp', '\u2068Ann\u00a0Smith\u2069', ' Ann  Smith '],
  ['whatsapp', 'سارة', '\u200fسارة\u200f'],
  ['whatsapp', 'سارة 🌸', '\u2068سارة\u2069🌸'],
  ['whatsapp', '(3) العائلة', 'العائلة'],
  ['whatsapp', 'Love ❤️', 'Love ❤'],
  ['whatsapp', '🌸', '🌸'],
  ['telegram', 'Ann 🔕', 'Ann'],
  ['messenger', 'Family', 'Family'],
  ['teams', 'أحمد علي', 'أحمد علي'],
  ['slack', 'New message from Ann Smith', 'Ann Smith'],
  ['slack', 'New message in #general', 'general'],
  ['slack', 'New message in general', '#general'],
  ['slack', 'New message from Ann in #general', 'general'],
  ['slack', '[Acme] from Ann', 'Ann', '(2) Ann (DM) - Acme - Slack'],
  ['slack', 'رسالة جديدة من سارة', 'سارة'],
  ['slack', '#general', 'general'],
  ['discord', 'Ann', 'Ann', '(1) Discord | @Ann'],
  ['discord', 'Ann (#general, My Server)', 'general', 'Discord | #general | My Server'],
  ['discord', 'سارة (#عام, خادمي)', 'عام', '• Discord | #عام | خادمي'],
];
const WRONG = [
  ['whatsapp', 'Ann', 'Bob'],
  ['whatsapp', 'Ann', 'Ann Smith'],
  ['whatsapp', 'Ann', 'ann'],
  ['whatsapp', 'Ann 🌸', 'Ann 💼'],
  ['whatsapp', 'Ann 🌸', 'Ann'],
  ['whatsapp', 'سارة', 'سارة أحمد'],
  ['whatsapp', 'Ann', []], // no header found
  ['whatsapp', 'Ann', ''],
  ['whatsapp', '', ''],
  ['whatsapp', 'Ann', ['Ann', 'Bob']], // still changing from one to the other
  ['slack', 'New message from ann', '#ann'], // a channel, not the person
  ['slack', '[Acme] from Ann', 'Ann', 'Ann (DM) - Other - Slack'], // another workspace's Ann
  ['slack', '[Acme] from Ann', 'Ann'],
  ['slack', 'Thread in #general', 'general'],
  ['discord', 'Ann (#general, My Server)', 'general', 'Discord | #general | Other Server'],
  ['discord', 'Ann (#general)', 'general', 'Discord | #general | My Server'],
  ['discord', 'general', 'general', 'Discord | #general | My Server'], // a person called general
];

test('the right chat is recognised in every service\'s wording', () => {
  for (const c of RIGHT) assert.equal(shows(...c), true, JSON.stringify(c));
});
test('another chat, or a doubtful one, is not', () => {
  for (const c of WRONG) assert.equal(shows(...c), false, JSON.stringify(c));
});
