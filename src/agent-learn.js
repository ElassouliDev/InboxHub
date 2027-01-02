// Turns a chat exported from WhatsApp or Telegram into examples for the AI
// agent: what clients wrote and how they were answered. Who wrote is left
// out, and phone numbers, card numbers and mail addresses are taken out of the
// texts. A name inside a text stays, so the person is told to choose with care.
const { cleanText } = require('./agent-rules');

const MAX_FILE = 20 * 1024 * 1024;
const MAX_PAIRS = 150; // per chat, the newest ones
const MAX_SIDE = 500;

// Direction marks out, all kinds of spaces alike, and ١٢ as 12.
const tidy = (text) => text
  .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
  .replace(/[\u00a0\u202f\u2009]/g, ' ')
  .replace(/\r\n?/g, '\n');
const latinDigits = (text) => text
  .replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660)
  .replace(/[\u06f0-\u06f9]/g, (d) => d.charCodeAt(0) - 0x6f0);

const WHEN = '\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{1,4}[,\u060c]? +\\d{1,2}[:.]\\d{2}(?:[:.]\\d{2})?(?: ?(?:[ap]\\.? ?m\\.?|[\u0635\u0645]))?';
// Android: "31/12/2025, 21:05 - Ann: Hi". iPhone: "[31/12/2025, 21:05:10] Ann: Hi".
const STAMP = new RegExp(`^(?:${WHEN} - |\\[${WHEN}\\] )`, 'i');
const NOT_TEXT = /^<[^>]*>$|^<attached: |\b(?:image|video|audio|sticker|GIF|document|Contact card) omitted$|^(?:This message was deleted|You deleted this message)\.?$|\u062a\u0645 \u0627\u0633\u062a\u0628\u0639\u0627\u062f/i;

function readWhatsApp(text) {
  const messages = [];
  let current = null;
  for (const line of tidy(text).split('\n')) {
    const stamp = latinDigits(line).match(STAMP); // digits keep their length, so the place is the same
    if (!stamp) {
      if (current) current.text += `\n${line}`;
      continue;
    }
    const said = line.slice(stamp[0].length).match(/^([^:]{1,100}): ?(.*)$/);
    current = said && { from: said[1].trim(), text: said[2] }; // without a name it is a note such as "Ann joined"
    if (current) messages.push(current);
  }
  return messages;
}

// Telegram Desktop's "Machine-readable JSON" export of one chat.
function readTelegram(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const plain = (t) => (Array.isArray(t) ? t.map((p) => (typeof p === 'string' ? p : String((p && p.text) || ''))).join('') : String(t || ''));
  return (data && Array.isArray(data.messages) ? data.messages : [])
    .filter((m) => m && m.type === 'message' && typeof m.from === 'string' && m.from)
    .map((m) => ({ from: m.from, text: plain(m.text) }));
}

// [{ from, text }], oldest first; empty when it isn't a chat we can read.
function readChat(text) {
  const messages = /^\s*\{/.test(tidy(text)) ? readTelegram(text) : readWhatsApp(text);
  return messages.map((m) => ({ ...m, text: m.text.trim() })).filter((m) => m.text && !NOT_TEXT.test(m.text));
}

// Who wrote in the chat, the busiest first.
function namesIn(messages) {
  const count = new Map();
  messages.forEach((m) => count.set(m.from, (count.get(m.from) || 0) + 1));
  return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 50);
}

const withoutDetails = (text) => text
  .replace(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g, '[email]')
  .replace(/[+(]?[\d\u0660-\u0669](?:[ ()-]{0,2}[\d\u0660-\u0669]){6,}/g, '[number]');

// What came in and how `me` answered it: [{ client, me }].
function exchangesOf(messages, me) {
  const pairs = [];
  let client = [];
  let mine = [];
  const close = () => {
    if (client.length && mine.length) {
      const side = (texts) => cleanText(withoutDetails(texts.join('\n')), MAX_SIDE);
      pairs.push({ client: side(client), me: side(mine) });
    }
    client = [];
    mine = [];
  };
  for (const { from, text } of messages) {
    if (from === me) {
      if (client.length) mine.push(text);
    } else {
      if (mine.length) close();
      client.push(text);
    }
  }
  close();
  return pairs.filter((p) => p.client && p.me).slice(-MAX_PAIRS);
}

// The end of the chat as it was, for the client report.
const recentOf = (messages, me) => messages.slice(-40).map(({ from, text }) => ({ role: from === me ? 'me' : 'client', text: cleanText(withoutDetails(text), MAX_SIDE) })).filter((l) => l.text);

module.exports = { readChat, namesIn, exchangesOf, recentOf, withoutDetails, MAX_FILE };
