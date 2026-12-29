// The demo window, the language switch and the download links.
const $ = (s) => document.querySelector(s);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const service = (id) => window.SERVICES.find((s) => s.id === id);
const lang = () => (document.documentElement.lang === 'ar' ? 0 : 1);
const t = (pair) => pair[lang()];

// ---------- services ----------
function marker(id, className) {
  const s = service(id);
  const node = el('span', className);
  node.style.setProperty('--c', s.color);
  node.style.setProperty('--k', s.color);
  node.innerHTML = s.icon; // our own icons, from services.js
  return node;
}

for (const s of window.SERVICES) {
  const li = el('li');
  li.append(marker(s.id, 'svc'), el('bdi', '', s.name));
  $('#services').insertBefore(li, $('#services .other'));
}

// ---------- the demo (all names and messages are invented) ----------
const accounts = [
  { svc: 'whatsapp', color: '#0f766e', name: ['العمل', 'Work'], unread: 0, chats: [
    { who: ['سارة', 'Sara'], msgs: [['وصلك ملف التصميم؟', 'Did you get the design file?'], ['نعم، أراجعه الآن', 'Yes, reviewing it now', true]] },
    { who: ['محمد', 'Mohammed'], msgs: [['أرسلت الفاتورة', 'I sent the invoice']] },
    { who: ['فريق المشروع', 'Project team'], msgs: [['نلتقي غداً ١٠ صباحاً', 'See you tomorrow at 10']] }] },
  { svc: 'whatsapp', color: '#7c5cbf', name: ['العائلة', 'Family'], unread: 3, chats: [
    { who: ['البيت', 'Home'], msgs: [['العشاء الساعة ٨، لا تتأخر', 'Dinner at 8, don’t be late']] },
    { who: ['أحمد', 'Ahmed'], msgs: [['شوف الصور', 'Look at the photos']] }] },
  { svc: 'telegram', color: '#b4632f', name: ['المجتمع التقني', 'Dev community'], unread: 1, chats: [
    { who: ['مطوّرون', 'Developers'], msgs: [['نزل الإصدار الجديد', 'The new release is out']] }] },
  { svc: 'slack', color: '#2f6fb4', name: ['الفريق', 'Team'], unread: 0, chats: [
    { who: ['# عام', '# general'], msgs: [['الاجتماع بعد ربع ساعة', 'Meeting in 15 minutes'], ['تمام', 'Got it', true]] }] },
  { svc: 'gmail', color: '#a33d6d', name: ['العملاء', 'Clients'], unread: 2, chats: [
    { who: ['ليلى', 'Layla'], msgs: [['متى يمكننا البدء بالمشروع؟', 'When can we start the project?']] }] },
];
let current = 0;
let view = 'chats';
let note = false;
let locked = false;

const initial = (text) => text.replace(/^(#\s*|ال)/, '').slice(0, 1);

function avatar(text, color, svc) {
  const node = el('span', 'avatar', initial(text));
  node.style.setProperty('--c', color);
  if (svc) node.append(marker(svc, 'kind'));
  return node;
}

function open(n) {
  current = n;
  view = 'chats';
  accounts[n].unread = 0;
  if (n === 4) note = false;
  render();
}

function renderRail() {
  $('#tabs').replaceChildren(...accounts.map((a, n) => {
    const button = el('button', 'tab', initial(t(a.name)));
    button.type = 'button';
    button.style.setProperty('--c', a.color);
    const active = view === 'chats' && n === current;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
    button.setAttribute('aria-label', `${t(a.name)} (${service(a.svc).name})`);
    button.append(marker(a.svc, 'kind'));
    if (a.unread) button.append(el('span', 'badge', a.unread));
    button.onclick = () => { open(n); $('#tabs').children[n].focus(); };
    return button;
  }));
  const total = accounts.reduce((sum, a) => sum + a.unread, 0);
  $('#inbox-badge').textContent = total;
  $('#inbox-badge').hidden = !total;
  $('#inbox-btn').classList.toggle('on', view === 'inbox');
  $('#inbox-btn').setAttribute('aria-pressed', view === 'inbox');
}

function renderChats() {
  const a = accounts[current];
  $('#list').replaceChildren(...a.chats.map((chat, i) => {
    const row = el('div', i ? 'row' : 'row sel');
    const words = el('div');
    words.append(el('strong', '', t(chat.who)), el('span', '', t(chat.msgs.at(-1))));
    row.append(avatar(t(chat.who), a.color), words);
    return row;
  }));
  const chat = a.chats[0];
  $('#talk-head').replaceChildren(avatar(t(chat.who), a.color), el('span', '', t(chat.who)));
  $('#msgs').replaceChildren(...chat.msgs.map((m) => el('div', m[2] ? 'msg me' : 'msg', t(m))));
}

function renderInbox() {
  $('#inbox-list').replaceChildren(...accounts.map((a, n) => {
    const chat = a.chats[0];
    const last = chat.msgs.filter((m) => !m[2]).at(-1);
    const button = el('button', 'item');
    button.type = 'button';
    const words = el('span');
    words.append(el('strong', '', t(chat.who)), el('em', '', `${t(a.name)} · ${service(a.svc).name}`), el('span', '', t(last)));
    button.append(avatar(t(chat.who), a.color, a.svc), words);
    button.onclick = () => open(n);
    return button;
  }));
}

function render() {
  renderRail();
  renderChats();
  renderInbox();
  const a = accounts[current];
  $('#where-name').textContent = view === 'inbox' ? t(['صندوق الوارد', 'Inbox']) : t(a.name);
  $('#where-svc').textContent = view === 'inbox' ? '' : service(a.svc).name;
  $('#chats').hidden = view !== 'chats';
  $('#inbox').hidden = view !== 'inbox';
  $('#note').hidden = !note;
  $('#locked').hidden = !locked;
  $('#reply').placeholder = t(['اكتب رسالة', 'Type a message']);
  $('#note-reply').placeholder = t(['اكتب رداً', 'Write a reply']);
}

function send(input, n) {
  const text = input.value.trim();
  if (!text) return;
  accounts[n].chats[0].msgs.push([text, text, true]);
  input.value = '';
  open(n);
}

$('#inbox-btn').onclick = () => { view = view === 'inbox' ? 'chats' : 'inbox'; render(); };
$('#lock-btn').onclick = () => { locked = true; render(); $('#unlock').focus(); };
$('#unlock').onclick = () => { locked = false; render(); $('#lock-btn').focus(); };
$('#compose').onsubmit = (e) => { e.preventDefault(); send($('#reply'), current); };
$('#note-form').onsubmit = (e) => { e.preventDefault(); note = false; send($('#note-reply'), 4); };
$('#note-close').onclick = () => { note = false; render(); };

// ---------- language ----------
const TITLES = ['InboxHub — كل حساباتك في تطبيق واحد', 'InboxHub — all your accounts in one app'];
function setLang(next) {
  document.documentElement.lang = next;
  document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
  document.title = TITLES[lang()];
  render();
}
$('#lang').onclick = () => {
  const next = document.documentElement.lang === 'ar' ? 'en' : 'ar';
  setLang(next);
  try { localStorage.setItem('lang', next); } catch {}
};
let saved;
try { saved = localStorage.getItem('lang'); } catch {}
const asked = new URLSearchParams(location.search).get('lang');
setLang(['ar', 'en'].includes(asked) ? asked : saved || (navigator.language.startsWith('ar') ? 'ar' : 'en'));

// One message arrives, the way it does in the app: the icon shakes and a
// notification with a reply box appears.
setTimeout(() => {
  if (current === 4 || locked || view !== 'chats') return;
  accounts[4].unread += 1;
  note = true;
  render();
  $('#tabs').children[4].classList.add('shake');
}, 2500);

// ---------- downloads ----------
// Mac visitors see the Mac buttons first.
if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2) {
  for (const group of document.querySelectorAll('.downloads')) {
    group.querySelector('[data-file="win"]').classList.remove('main');
    group.querySelector('[data-file="arm"]').classList.add('main');
    group.prepend(group.querySelector('[data-file="arm"]'), group.querySelector('[data-file="x64"]'));
  }
}

// Point the buttons at the newest release. If GitHub does not answer, they
// keep leading to the release page.
fetch('https://api.github.com/repos/ElassouliDev/InboxHub/releases/latest')
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((release) => {
    const files = { win: /\.exe$/, arm: /arm64\.dmg$/, x64: /x64\.dmg$/ };
    for (const button of document.querySelectorAll('[data-file]')) {
      const asset = release.assets.find((a) => files[button.dataset.file].test(a.name));
      if (!asset) continue;
      button.href = asset.browser_download_url;
      button.querySelector('small').textContent = `\u2066${release.tag_name} · ${Math.round(asset.size / 1048576)} MB\u2069`;
    }
  })
  .catch(() => {});
