// SERVICES and SIGN_IN_HOSTS come from services.js, loaded before this file.
const COLORS = ['#25D366', '#2AABEE', '#5B5FC7', '#0A66C2', '#E1306C', '#F5A623', '#1ABC9C', '#607D8B'];
const BELL_OFF = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20 18.7 5.3 4 4 5.3l3 3V11c0 2-1 3.6-2 4.6V17h11.7l2 2 1.3-1.3ZM12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Zm6-11c0-3-1.6-5.4-4.5-6V4a1.5 1.5 0 0 0-3 0v1c-.7.2-1.4.5-1.9.9L18 15.3V11Z"/></svg>';

// "Muted until" values: 0 = not muted, -1 = until unmuted, otherwise a time.
const MUTE_FOREVER = -1;
const MUTE_OPTIONS = [
  { label: 'Mute for 1 hour', ms: 60 * 60 * 1000 },
  { label: 'Mute for 8 hours', ms: 8 * 60 * 60 * 1000 },
  { label: 'Mute for 1 day', ms: 24 * 60 * 60 * 1000 },
  { label: 'Mute until I unmute', ms: MUTE_FOREVER },
];

const tabsEl = document.getElementById('tabs');
const viewsEl = document.getElementById('views');
const menuEl = document.getElementById('menu');

let accounts = [];
let activeId = null;
let userAgent = '';
let webviewPreload = '';
let platform = '';
let appInfo = { version: '', developer: null };
const unread = {}; // id -> count shown (-1 = unread without a count, shown as a dot)
const unreadBySource = {}; // id -> { title, badge }
const views = {}; // id -> <webview>
let collapsedGroups = new Set(); // names of folded groups (kept in localStorage)

const serviceOf = (acc) => SERVICES[acc.service] || SERVICES.whatsapp;
const serviceName = (acc) => serviceOf(acc).fullName || serviceOf(acc).label;
const isMuted = (acc) => acc.mutedUntil === MUTE_FOREVER || acc.mutedUntil > Date.now();

function mutedLabel(acc) {
  if (acc.mutedUntil === MUTE_FOREVER) return 'Muted until you unmute';
  const t = new Date(acc.mutedUntil);
  const sameDay = t.toDateString() === new Date().toDateString();
  const time = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `Muted until ${sameDay ? time : t.toLocaleDateString([], { weekday: 'short' }) + ' ' + time}`;
}

// ---------- dialogs ----------
const dlg = document.getElementById('dlg');
function ask({ title, text = '', value = null, colors = false, current = null, okLabel = 'OK', danger = false }) {
  const input = document.getElementById('dlg-input');
  const colorsEl = document.getElementById('dlg-colors');
  const textEl = document.getElementById('dlg-text');
  const ok = document.getElementById('dlg-ok');
  document.getElementById('dlg-title').textContent = title;
  textEl.textContent = text;
  ok.textContent = okLabel;
  ok.classList.toggle('danger-btn', danger);
  input.style.display = value === null ? 'none' : '';
  input.value = value ?? '';

  let picked = current;
  const paintColors = () => [...colorsEl.children].forEach((x) => x.classList.toggle('sel', x.dataset.color === picked));
  colorsEl.replaceChildren();
  colorsEl.style.display = colors ? '' : 'none';
  if (colors) {
    COLORS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.color = c;
      b.style.background = c;
      b.onclick = () => { picked = c; paintColors(); };
      colorsEl.appendChild(b);
    });
    paintColors();
  }

  return new Promise((resolve) => {
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return resolve(null);
      resolve({ value: input.value.trim(), color: picked });
    };
    dlg.returnValue = '';
    dlg.showModal();
    if (value !== null) input.select();
    else ok.focus();
  });
}

// ---------- persistence ----------
const persist = () => window.api.save(accounts);

// ---------- rendering ----------
function initials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

// Windows has no taskbar badge, so draw the unread count for an overlay icon.
function overlayImage(total, dot) {
  if (platform !== 'win32' || (total <= 0 && !dot)) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#E53935';
  g.beginPath();
  g.arc(16, 16, 16, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = `bold ${total > 99 ? 13 : total > 9 ? 17 : 21}px Segoe UI, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (total > 0) g.fillText(total > 99 ? '99+' : String(total), 16, 17);
  else {
    g.beginPath();
    g.arc(16, 16, 6, 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL('image/png');
}

// ---------- groups ----------
const CHEVRON = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6 1.4-1.4Z"/></svg>';

function loadCollapsed() {
  try {
    collapsedGroups = new Set(JSON.parse(localStorage.getItem('collapsedGroups') || '[]'));
  } catch {
    collapsedGroups = new Set();
  }
}
function saveCollapsed() {
  try { localStorage.setItem('collapsedGroups', JSON.stringify([...collapsedGroups])); } catch {}
}

const groupNames = () => [...new Set(accounts.map((a) => a.group).filter(Boolean))];

// Keeps each group's accounts next to each other, where its first account is.
function normalizeGroups() {
  const order = [];
  const blocks = new Map();
  for (const a of accounts) {
    if (!a.group) delete a.group;
    const key = a.group ? 'g:' + a.group : 'a:' + a.id;
    if (!blocks.has(key)) { blocks.set(key, []); order.push(key); }
    blocks.get(key).push(a);
  }
  accounts = order.flatMap((k) => blocks.get(k));
  // Forget folded groups that no longer exist.
  const names = new Set(groupNames());
  [...collapsedGroups].forEach((g) => { if (!names.has(g)) collapsedGroups.delete(g); });
  saveCollapsed();
}

// Puts an account in a group (at its end), or takes it out (just below the group).
async function setGroup(acc, name) {
  const old = acc.group;
  name = (name || '').trim();
  if ((old || '') === name) return;
  accounts = accounts.filter((a) => a !== acc);
  const anchor = accounts.map((a) => a.group).lastIndexOf(name || old);
  if (name) acc.group = name;
  else delete acc.group;
  if (anchor >= 0) accounts.splice(anchor + 1, 0, acc);
  else accounts.push(acc);
  if (name) collapsedGroups.delete(name);
  normalizeGroups();
  await persist();
  renderTabs();
}

async function renameGroup(oldName) {
  const res = await ask({ title: 'Rename group', value: oldName, okLabel: 'Save' });
  const name = res && res.value;
  if (!name || name === oldName) return;
  // Renaming to an existing group's name merges the two.
  accounts.forEach((a) => { if (a.group === oldName) a.group = name; });
  if (collapsedGroups.delete(oldName)) collapsedGroups.add(name);
  normalizeGroups();
  await persist();
  renderTabs();
}

async function ungroup(name) {
  accounts.forEach((a) => { if (a.group === name) delete a.group; });
  collapsedGroups.delete(name);
  normalizeGroups();
  await persist();
  renderTabs();
}

function toggleGroup(name) {
  if (collapsedGroups.has(name)) collapsedGroups.delete(name);
  else collapsedGroups.add(name);
  saveCollapsed();
  renderTabs();
}

async function askNewGroup(acc) {
  const res = await ask({
    title: 'New group',
    text: `Name the group for "${acc.name}", for example Work, Family or Clients.`,
    value: '',
    okLabel: 'Create',
  });
  if (res && res.value) await setGroup(acc, res.value);
}

function groupHeader(name, members) {
  const collapsed = collapsedGroups.has(name);
  const head = document.createElement('button');
  head.className = 'group-head';
  head.title = `${name} \u00b7 ${members.length} account${members.length === 1 ? '' : 's'}\nClick to ${collapsed ? 'show' : 'fold'} \u00b7 right-click for options`;
  const label = document.createElement('span');
  label.className = 'group-name';
  label.textContent = name;
  const chev = document.createElement('span');
  chev.className = 'chev';
  chev.innerHTML = CHEVRON; // static SVG defined above
  head.append(label, chev);
  head.onclick = () => toggleGroup(name);
  head.oncontextmenu = (e) => openGroupMenu(e, name);
  // Drop an account on the group's name to put it in the group.
  head.addEventListener('dragover', (e) => {
    if (!draggingId) return;
    e.preventDefault();
    e.stopPropagation();
    clearDropMarks();
    head.classList.add('drop-into');
  });
  head.addEventListener('dragleave', () => head.classList.remove('drop-into'));
  head.addEventListener('drop', (e) => {
    if (!draggingId) return;
    e.preventDefault();
    e.stopPropagation();
    head.classList.remove('drop-into');
    const acc = accounts.find((a) => a.id === draggingId);
    draggingId = null;
    clearDropMarks();
    if (acc) setGroup(acc, name);
  });
  return head;
}

// A folded group shows its accounts as small dots and adds up their unread counts.
function foldedSummary(name, members) {
  const wrap = document.createElement('button');
  wrap.className = 'group-folded' + (members.some((a) => a.id === activeId) && !isAddPageOpen() ? ' active' : '');
  wrap.title = members.map((a) => a.name).join(', ');
  const dots = document.createElement('span');
  dots.className = 'group-dots';
  members.slice(0, 6).forEach((a) => {
    const d = document.createElement('span');
    d.style.background = a.color;
    dots.appendChild(d);
  });
  const counted = members.filter((a) => !isMuted(a));
  const total = counted.reduce((sum, a) => sum + Math.max(0, unread[a.id] || 0), 0);
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = total > 0 ? (total > 99 ? '99+' : String(total)) : '';
  badge.classList.toggle('dot', total === 0 && counted.some((a) => unread[a.id] < 0));
  wrap.append(dots, badge);
  wrap.onclick = () => toggleGroup(name);
  wrap.oncontextmenu = (e) => openGroupMenu(e, name);
  return wrap;
}

function renderTabs() {
  tabsEl.replaceChildren();
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+';
  let groupEl = null;
  accounts.forEach((acc, i) => {
    if (!acc.group) {
      groupEl = null;
    } else if (!groupEl || groupEl.dataset.group !== acc.group) {
      const members = accounts.filter((a) => a.group === acc.group);
      const folded = collapsedGroups.has(acc.group);
      groupEl = document.createElement('div');
      groupEl.className = 'group' + (folded ? ' collapsed' : '');
      groupEl.dataset.group = acc.group;
      groupEl.appendChild(groupHeader(acc.group, members));
      if (folded) groupEl.appendChild(foldedSummary(acc.group, members));
      tabsEl.appendChild(groupEl);
    }
    if (acc.group && collapsedGroups.has(acc.group)) return;
    const svc = serviceOf(acc);
    const muted = isMuted(acc);
    const b = document.createElement('div');
    b.className = 'tab' + (acc.id === activeId && !isAddPageOpen() ? ' active' : '') + (muted ? ' muted' : '');
    b.setAttribute('role', 'button');
    b.tabIndex = 0;
    b.style.background = acc.color;
    const keys = i < 9 ? `  (${mod}${i + 1})` : '';
    b.title = `${acc.name} · ${serviceName(acc)}${acc.group ? ' · ' + acc.group : ''}${keys}${muted ? '\n' + mutedLabel(acc) : ''}\nDrag to reorder or into a group`;
    b.append(initials(acc.name));

    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.style.background = svc.color;
    kind.innerHTML = svc.icon; // static SVG defined above
    b.appendChild(kind);

    if (muted) {
      const m = document.createElement('span');
      m.className = 'mute-mark';
      m.innerHTML = BELL_OFF; // static SVG defined above
      b.appendChild(m);
    }

    const badge = document.createElement('span');
    badge.className = 'badge';
    const n = unread[acc.id] || 0;
    badge.textContent = n > 0 ? (n > 99 ? '99+' : String(n)) : '';
    badge.classList.toggle('dot', n < 0);
    b.appendChild(badge);

    const close = document.createElement('button');
    close.className = 'close';
    close.title = `Remove ${acc.name}`;
    close.textContent = '×';
    close.onclick = (e) => {
      e.stopPropagation();
      removeAccount(acc.id);
    };
    b.appendChild(close);

    b.onclick = () => activate(acc.id);
    b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') activate(acc.id); };
    b.oncontextmenu = (e) => openMenu(e, acc.id);
    makeDraggable(b, acc.id);
    (groupEl || tabsEl).appendChild(b);
  });

  // Muted accounts don't add to the Dock/taskbar/tray count. Unread dots
  // (no count) show a dot there only when nothing has a real count.
  const counted = accounts.filter((a) => !isMuted(a));
  const total = counted.reduce((sum, a) => sum + Math.max(0, unread[a.id] || 0), 0);
  const dot = total === 0 && counted.some((a) => unread[a.id] < 0);
  window.api.setBadge({
    total,
    dot,
    overlay: overlayImage(total, dot),
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, label: serviceName(a), unread: unread[a.id] || 0, muted: isMuted(a),
    })),
  });
}

// ---------- drag to reorder ----------
let draggingId = null;

function clearDropMarks() {
  tabsEl.querySelectorAll('.drop-into').forEach((t) => t.classList.remove('drop-into'));
  tabsEl.querySelectorAll('.drop-before, .drop-after').forEach((t) => t.classList.remove('drop-before', 'drop-after'));
}

function makeDraggable(tab, id) {
  tab.draggable = true;
  tab.addEventListener('dragstart', (e) => {
    draggingId = id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
    requestAnimationFrame(() => tab.classList.add('dragging'));
  });
  tab.addEventListener('dragend', () => {
    draggingId = null;
    tab.classList.remove('dragging');
    clearDropMarks();
  });
  tab.addEventListener('dragover', (e) => {
    if (!draggingId || draggingId === id) return;
    e.preventDefault();
    e.stopPropagation();
    const r = tab.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    clearDropMarks();
    tab.classList.add(after ? 'drop-after' : 'drop-before');
  });
  tab.addEventListener('drop', (e) => {
    if (!draggingId || draggingId === id) return;
    e.preventDefault();
    e.stopPropagation();
    moveAccount(draggingId, id, tab.classList.contains('drop-after'));
  });
}

// Dropping below the last icon moves the account to the end.
tabsEl.addEventListener('dragover', (e) => {
  if (!draggingId) return;
  e.preventDefault();
});
tabsEl.addEventListener('drop', (e) => {
  if (!draggingId || e.target !== tabsEl) return;
  e.preventDefault();
  moveAccount(draggingId, null, true);
});

// Moves an account next to another one, into that one's group (if any).
// With no target (toId null) it goes to the end, outside any group.
async function moveAccount(fromId, toId, after) {
  const moving = accounts.find((a) => a.id === fromId);
  if (!moving || fromId === toId) return;
  const target = accounts.find((a) => a.id === toId);
  const rest = accounts.filter((a) => a.id !== fromId);
  if (target) {
    const at = rest.indexOf(target);
    rest.splice(after ? at + 1 : at, 0, moving);
    if (target.group) moving.group = target.group;
    else delete moving.group;
  } else {
    rest.push(moving);
    delete moving.group;
  }
  accounts = rest;
  normalizeGroups();
  draggingId = null;
  clearDropMarks();
  await persist();
  renderTabs();
}

// Combine the title and app-badge counts: a real count wins over a dot.
function setUnread(id, source, n) {
  const src = (unreadBySource[id] = { ...unreadBySource[id], [source]: n });
  const values = Object.values(src);
  const best = Math.max(0, ...values);
  const next = best > 0 ? best : values.includes(-1) ? -1 : 0;
  if (unread[id] === next) return;
  unread[id] = next;
  renderTabs();
}

function unreadFromTitle(svc, title) {
  const m = (svc.titleCount || /^\((\d+)\)/).exec(title);
  if (m) return parseInt(m[1], 10);
  return svc.titleDot && svc.titleDot.test(title) ? -1 : 0;
}

function sendMuteState(acc) {
  try { views[acc.id]?.send('chat-mgr:muted', isMuted(acc)); } catch {}
}

function createView(acc) {
  const svc = serviceOf(acc);
  const wv = document.createElement('webview');
  wv.setAttribute('partition', `persist:${acc.id}`);
  wv.setAttribute('useragent', userAgent);
  wv.setAttribute('preload', webviewPreload);
  wv.setAttribute('allowpopups', '');
  wv.src = svc.url;
  wv.addEventListener('dom-ready', () => sendMuteState(acc));
  if (svc.signIn) {
    wv.addEventListener('did-navigate', (e) => {
      if (svc.signIn.when.test(e.url)) wv.loadURL(svc.signIn.url);
    });
  }
  if (svc.reloadOn) {
    let retries = 0;
    wv.addEventListener('console-message', (e) => {
      if (svc.reloadOn.test(e.message) && retries < 3) {
        retries += 1;
        setTimeout(() => wv.reload(), 1500);
      }
    });
    wv.addEventListener('did-navigate', (e) => {
      if (!/^https:\/\/teams\./.test(e.url)) retries = 0;
    });
  }
  if (svc.unread.includes('title')) {
    wv.addEventListener('page-title-updated', (e) => {
      setUnread(acc.id, 'title', unreadFromTitle(svc, e.title));
    });
  }
  wv.addEventListener('ipc-message', (e) => {
    if (e.channel === 'notification-click') {
      window.api.focusWindow();
      activate(acc.id);
    } else if (e.channel === 'badge' && svc.unread.includes('badge')) {
      setUnread(acc.id, 'badge', e.args[0] || 0);
    } else if (e.channel === 'call') {
      // Show the call popup; the app itself stays where it is until you answer.
      const { title, body } = e.args[0] || {};
      window.api.incomingCall({ accountId: acc.id, name: acc.name, color: acc.color, service: acc.service, title, body });
    } else if (e.channel === 'call-ended') {
      window.api.callEnded(acc.id);
    } else if (e.channel === 'call-action-result' && !e.args[0]?.pressed) {
      // The service's own Answer/Decline button wasn't found: show the call so you can handle it.
      activate(acc.id);
      window.api.focusWindow();
    }
  });
  viewsEl.appendChild(wv);
  views[acc.id] = wv;
}

function activate(id) {
  if (!views[id]) return;
  closeAddPage();
  activeId = id;
  // Showing an account unfolds its group.
  const acc = accounts.find((a) => a.id === id);
  if (acc && acc.group && collapsedGroups.delete(acc.group)) saveCollapsed();
  Object.entries(views).forEach(([vid, wv]) => wv.classList.toggle('active', vid === id));
  renderTabs();
  try { views[id].focus(); } catch {}
}

// ---------- account actions ----------
// The Add account page fills the main area: pick a service, name it, add it.
const SERVICE_GROUPS = [
  ['Messaging', ['whatsapp', 'telegram', 'messenger', 'discord']],
  ['Work chat', ['teams', 'slack', 'googlechat']],
  ['Email', ['gmail', 'outlook']],
  ['Social', ['facebook', 'instagram', 'linkedin', 'x', 'pinterest']],
  ['Freelance', ['upwork', 'fiverr', 'freelancer', 'mostaql']],
];

const addPage = document.getElementById('add-page');
const addGroupsEl = document.getElementById('add-groups');
const addSearch = document.getElementById('add-search');
const addEmpty = document.getElementById('add-empty');
const addName = document.getElementById('add-name');
const addColorsEl = document.getElementById('add-colors');
const addChosen = document.getElementById('add-chosen');
const addOk = document.getElementById('add-ok');
const addBtn = document.getElementById('add');
let addService = null;
let addGroup = null; // group the new account goes into, when added from a group's menu
let addColor = null;
let nameEdited = false;

function isAddPageOpen() {
  return !document.getElementById('add-page').hidden;
}

function serviceGroups() {
  const listed = new Set(SERVICE_GROUPS.flatMap(([, keys]) => keys));
  const other = Object.keys(SERVICES).filter((k) => !listed.has(k));
  return [...SERVICE_GROUPS, ['More', other]]
    .map(([title, keys]) => [title, keys.filter((k) => SERVICES[k])])
    .filter(([, keys]) => keys.length);
}

// "Upwork", then "Upwork 2", "Upwork 3"... for more accounts of the same service.
function suggestedName(key) {
  const label = SERVICES[key].label;
  const taken = new Set(accounts.map((a) => a.name));
  if (!taken.has(label)) return label;
  let n = 2;
  while (taken.has(`${label} ${n}`)) n++;
  return `${label} ${n}`;
}

function renderAddColors() {
  const choices = [...new Set([addService ? SERVICES[addService].color : null, ...COLORS].filter(Boolean))];
  addColorsEl.replaceChildren(...choices.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = c;
    b.style.background = c;
    b.classList.toggle('sel', c === addColor);
    b.onclick = () => { addColor = c; renderAddColors(); };
    return b;
  }));
}

function renderAddForm() {
  const svc = addService && SERVICES[addService];
  addPage.classList.toggle('chosen', Boolean(svc));
  addOk.disabled = !svc;
  addName.disabled = !svc;
  addChosen.replaceChildren();
  if (svc) {
    const icon = document.createElement('span');
    icon.className = 'svc-icon';
    icon.style.setProperty('--svc', svc.color);
    icon.innerHTML = svc.icon; // static SVG from services.js
    const text = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = svc.fullName || svc.label;
    const hint = document.createElement('span');
    hint.textContent = `After adding, ${svc.hint}`;
    text.append(name, hint);
    addChosen.append(icon, text);
  } else {
    const hint = document.createElement('span');
    hint.className = 'add-placeholder';
    hint.textContent = 'Choose a service above to continue.';
    addChosen.append(hint);
  }
  renderAddColors();
}

function chooseService(key) {
  // Follow the service colour unless the user already chose another.
  if (!addColor || (addService && addColor === SERVICES[addService].color)) addColor = SERVICES[key].color;
  addService = key;
  if (!nameEdited) addName.value = suggestedName(key);
  addGroupsEl.querySelectorAll('.svc-card').forEach((c) => c.classList.toggle('sel', c.dataset.service === key));
  renderAddForm();
}

function renderServiceCards() {
  const q = addSearch.value.trim().toLowerCase();
  // A search matches the service name or its group ("freelance" lists them all).
  const matches = (key, group) => {
    const s = SERVICES[key];
    return !q || [key, s.label, s.fullName || '', group].some((t) => t.toLowerCase().includes(q));
  };
  const sections = serviceGroups().map(([title, keys]) => {
    const shown = keys.filter((k) => matches(k, title));
    if (!shown.length) return null;
    const sec = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'svc-grid';
    shown.forEach((key) => {
      const s = SERVICES[key];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'svc-card' + (key === addService ? ' sel' : '');
      card.dataset.service = key;
      card.style.setProperty('--svc', s.color);
      const icon = document.createElement('span');
      icon.className = 'svc-icon';
      icon.innerHTML = s.icon; // static SVG from services.js
      const label = document.createElement('span');
      label.className = 'svc-label';
      label.textContent = s.label;
      card.append(icon, label);
      const count = accounts.filter((a) => a.service === key).length;
      if (count) {
        const note = document.createElement('span');
        note.className = 'svc-note';
        note.textContent = `${count} added`;
        card.append(note);
      }
      card.onclick = () => chooseService(key);
      card.ondblclick = () => { chooseService(key); confirmAdd(); };
      grid.append(card);
    });
    sec.append(h, grid);
    return sec;
  }).filter(Boolean);
  addGroupsEl.replaceChildren(...sections);
  addEmpty.hidden = sections.length > 0;
}

function openAddPage(group = null) {
  addGroup = typeof group === 'string' ? group : null;
  addPage.querySelector('h1').textContent = addGroup ? `Add an account to \u201c${addGroup}\u201d` : 'Add an account';
  addService = null;
  addColor = null;
  nameEdited = false;
  addName.value = '';
  addSearch.value = '';
  renderServiceCards();
  renderAddForm();
  addPage.hidden = false;
  // With no accounts yet, this page is the start screen and can't be closed.
  addPage.classList.toggle('first', accounts.length === 0);
  addBtn.classList.add('on');
  Object.values(views).forEach((wv) => wv.classList.remove('active'));
  renderTabs();
  addPage.scrollTop = 0;
  addSearch.focus();
}

function closeAddPage() {
  if (!isAddPageOpen()) return;
  addPage.hidden = true;
  addBtn.classList.remove('on');
  renderTabs();
}

// Back to the account that was open before.
function leaveAddPage() {
  if (!accounts.length) return;
  closeAddPage();
  activate(views[activeId] ? activeId : accounts[0].id);
}

async function confirmAdd() {
  if (!addService) return;
  const acc = {
    id: 'acc-' + Date.now(),
    name: addName.value.trim() || suggestedName(addService),
    color: addColor || SERVICES[addService].color,
    service: addService,
    mutedUntil: 0,
  };
  if (addGroup) acc.group = addGroup;
  const lastOfGroup = addGroup ? accounts.map((a) => a.group).lastIndexOf(addGroup) : -1;
  if (lastOfGroup >= 0) accounts.splice(lastOfGroup + 1, 0, acc);
  else accounts.push(acc);
  normalizeGroups();
  await persist();
  createView(acc);
  activate(acc.id);
}

const addAccount = openAddPage;

addSearch.addEventListener('input', renderServiceCards);
addSearch.addEventListener('keydown', (e) => {
  // Enter picks the first match.
  if (e.key !== 'Enter') return;
  const first = addGroupsEl.querySelector('.svc-card');
  if (first) { chooseService(first.dataset.service); addName.focus(); addName.select(); }
});
addName.addEventListener('input', () => { nameEdited = true; });
addName.addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmAdd(); });
addOk.onclick = confirmAdd;
document.getElementById('add-cancel').onclick = leaveAddPage;
document.getElementById('add-close').onclick = leaveAddPage;
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isAddPageOpen() && !dlg.open && !helpDlg.open && !menuFor) leaveAddPage();
}, true); // before the menu's own Esc handler clears menuFor

async function removeAccount(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  const res = await ask({
    title: `Remove "${acc.name}"?`,
    text: `This logs this ${serviceName(acc)} account out of Chat Manager and deletes its local data. ${serviceOf(acc).keeps}`,
    okLabel: 'Remove',
    danger: true,
  });
  if (!res) return;
  views[id]?.remove();
  delete views[id];
  delete unread[id];
  delete unreadBySource[id];
  accounts = accounts.filter((a) => a.id !== id);
  await window.api.wipe(id);
  await persist();
  if (activeId === id) activeId = accounts[0]?.id ?? null;
  if (activeId) activate(activeId);
  else {
    renderTabs();
    openAddPage();
  }
}

async function setMute(acc, ms) {
  acc.mutedUntil = ms === 0 ? 0 : ms === MUTE_FOREVER ? MUTE_FOREVER : Date.now() + ms;
  sendMuteState(acc);
  await persist();
  renderTabs();
}

// Timed mutes end by themselves.
setInterval(() => {
  const expired = accounts.filter((a) => a.mutedUntil > 0 && a.mutedUntil <= Date.now());
  expired.forEach((a) => setMute(a, 0));
}, 30 * 1000);

// ---------- right-click menu ----------
let menuFor = null;

function menuButton(label, onClick, cls = '') {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.onclick = () => {
    closeMenu();
    onClick();
  };
  return b;
}

function openMenu(e, id) {
  e.preventDefault();
  const idx = accounts.findIndex((a) => a.id === id);
  const acc = accounts[idx];
  if (!acc) return;
  menuFor = id;
  const items = [
    menuButton('Rename', async () => {
      const res = await ask({ title: 'Rename account', value: acc.name, okLabel: 'Save' });
      if (res && res.value) { acc.name = res.value; await persist(); renderTabs(); }
    }),
    menuButton('Change colour', async () => {
      const res = await ask({ title: 'Choose colour', colors: true, current: acc.color, okLabel: 'Save' });
      if (res && res.color) { acc.color = res.color; await persist(); renderTabs(); }
    }),
    document.createElement('hr'),
  ];
  if (isMuted(acc)) {
    const note = document.createElement('div');
    note.className = 'menu-note';
    note.textContent = mutedLabel(acc);
    items.push(note, menuButton('Unmute notifications', () => setMute(acc, 0)));
  } else {
    MUTE_OPTIONS.forEach((o) => items.push(menuButton(o.label, () => setMute(acc, o.ms))));
  }
  items.push(document.createElement('hr'));
  groupNames()
    .filter((g) => g !== acc.group)
    .slice(0, 6)
    .forEach((g) => items.push(menuButton(`Move to group \u201c${g}\u201d`, () => setGroup(acc, g))));
  items.push(menuButton(acc.group ? 'Move to a new group\u2026' : 'Add to a new group\u2026', () => askNewGroup(acc)));
  if (acc.group) items.push(menuButton(`Remove from \u201c${acc.group}\u201d`, () => setGroup(acc, '')));
  items.push(
    document.createElement('hr'),
    menuButton('Reload', () => views[acc.id]?.reload()),
    // Google refuses sign-in inside apps; this does it in Chrome / Edge / Brave.
    menuButton('Sign in to Google with browser\u2026', async () => {
      const result = await window.api.googleSignIn(acc.id);
      // Start the account over, now signed in to Google.
      if (result === 'signed-in') views[acc.id]?.loadURL(serviceOf(acc).url);
    }),
  );
  // Moving happens within the account's group, or among the accounts outside groups.
  const block = accounts.filter((a) => (a.group || '') === (acc.group || ''));
  const at = block.indexOf(acc);
  if (at > 0) {
    items.push(menuButton('Move up', () => moveAccount(acc.id, block[at - 1].id, false)));
    items.push(menuButton('Move to top', () => moveAccount(acc.id, block[0].id, false)));
  }
  if (at < block.length - 1) {
    items.push(menuButton('Move down', () => moveAccount(acc.id, block[at + 1].id, true)));
    items.push(menuButton('Move to bottom', () => moveAccount(acc.id, block[block.length - 1].id, true)));
  }
  items.push(document.createElement('hr'), menuButton('Remove & log out', () => removeAccount(acc.id), 'danger'));
  showMenu(e, items);
}

function showMenu(e, items) {
  menuEl.replaceChildren(...items);
  menuEl.classList.remove('hidden');
  menuEl.style.left = e.clientX + 'px';
  menuEl.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - menuEl.offsetHeight - 8)) + 'px';
}

function openGroupMenu(e, name) {
  e.preventDefault();
  e.stopPropagation();
  menuFor = 'group:' + name;
  const note = document.createElement('div');
  note.className = 'menu-note';
  note.textContent = `Group \u201c${name}\u201d`;
  showMenu(e, [
    note,
    menuButton('Add account to this group\u2026', () => openAddPage(name)),
    menuButton(collapsedGroups.has(name) ? 'Show accounts' : 'Fold group', () => toggleGroup(name)),
    menuButton('Rename group\u2026', () => renameGroup(name)),
    document.createElement('hr'),
    menuButton('Ungroup (keep the accounts)', () => ungroup(name)),
  ]);
}

// ---------- help ----------
const helpDlg = document.getElementById('help-dlg');
function showHelp() {
  closeMenu();
  const dev = appInfo.developer;
  document.getElementById('help-version').textContent = appInfo.version ? `Version ${appInfo.version}` : '';
  if (dev) {
    const mail = document.getElementById('help-mail');
    mail.href = `mailto:${dev.email}?subject=${encodeURIComponent('Chat Manager help')}`;
    mail.textContent = dev.email;
    document.getElementById('help-issues').href = dev.issues;
    document.getElementById('help-linkedin').href = dev.linkedin;
    const link = document.getElementById('help-dev');
    link.href = dev.github;
    link.textContent = dev.name;
  }
  if (!helpDlg.open) helpDlg.showModal();
}
document.getElementById('help').onclick = showHelp;
document.getElementById('help-close').onclick = () => helpDlg.close();
// Clicking the dimmed area around the help window closes it.
helpDlg.addEventListener('click', (e) => { if (e.target === helpDlg) helpDlg.close(); });
window.api.on('show-help', showHelp);

function closeMenu() {
  menuEl.classList.add('hidden');
  menuFor = null;
}
window.addEventListener('click', (e) => { if (menuFor && !menuEl.contains(e.target)) closeMenu(); });
window.addEventListener('blur', closeMenu);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ---------- theme ----------
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2v16a8 8 0 0 1 0-16Z"/></svg>',
  light: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0-5 1 3h-2l1-3Zm0 20-1-3h2l-1 3ZM2 12l3-1v2l-3-1Zm20 0-3 1v-2l3 1ZM4.9 4.9l2.8 1.4-1.4 1.4-1.4-2.8Zm14.2 14.2-2.8-1.4 1.4-1.4 1.4 2.8Zm0-14.2-1.4 2.8-1.4-1.4 2.8-1.4ZM4.9 19.1l1.4-2.8 1.4 1.4-2.8 1.4Z"/></svg>',
  dark: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.7 14.6A8.5 8.5 0 0 1 9.4 3.3 9 9 0 1 0 20.7 14.6Z"/></svg>',
};
const THEME_NAMES = { system: 'System', light: 'Light', dark: 'Dark' };
const THEME_ORDER = ['system', 'light', 'dark'];
const themeBtn = document.getElementById('theme');
let theme = 'system';

function showTheme(next) {
  theme = THEME_ORDER.includes(next) ? next : 'system';
  const after = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
  themeBtn.innerHTML = THEME_ICONS[theme]; // static SVG defined above
  themeBtn.title = `Theme: ${THEME_NAMES[theme]} — click for ${THEME_NAMES[after]}`;
  themeBtn.setAttribute('aria-label', themeBtn.title);
}

themeBtn.onclick = () => {
  const next = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
  showTheme(next);
  window.api.setTheme(next);
};
window.api.on('theme', showTheme);

// Enter in the dialog presses the main button (Add / Save / Remove): Cancel
// is a plain button, so it is not the form's default. Esc still cancels.
document.getElementById('dlg-cancel').onclick = () => dlg.close('cancel');

document.getElementById('add').onclick = addAccount;
window.api.on('add-account', addAccount);
window.api.on('switch-index', (i) => accounts[i] && activate(accounts[i].id));
window.api.on('switch-to', (id) => activate(id));
// Answer / Decline / Open from the call popup.
window.api.on('call-action', ({ accountId, action }) => {
  if (!views[accountId]) return;
  if (action === 'answer' || action === 'open') activate(accountId);
  if (action === 'answer' || action === 'decline') {
    try { views[accountId].send('chat-mgr:call-action', action); } catch {}
  }
});
window.api.on('reload-current', () => activeId && views[activeId]?.reload());

// ---------- boot ----------
(async () => {
  const data = await window.api.load();
  accounts = data.accounts;
  appInfo = { version: data.version, developer: data.developer };
  loadCollapsed();
  normalizeGroups();
  userAgent = data.userAgent;
  webviewPreload = data.webviewPreload;
  platform = data.platform;
  showTheme(data.theme);
  accounts.forEach(createView);
  await persist();
  if (accounts[0]) activate(accounts[0].id);
  else openAddPage();
})();
