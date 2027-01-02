// SERVICES and SIGN_IN_HOSTS come from services.js, loaded before this file.
const COLORS = ['#25D366', '#2AABEE', '#5B5FC7', '#0A66C2', '#E1306C', '#F5A623', '#1ABC9C', '#607D8B'];
const BELL = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Zm6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1l-2-2Z"/></svg>';
const BELL_OFF = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20 18.7 5.3 4 4 5.3l3 3V11c0 2-1 3.6-2 4.6V17h11.7l2 2 1.3-1.3ZM12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Zm6-11c0-3-1.6-5.4-4.5-6V4a1.5 1.5 0 0 0-3 0v1c-.7.2-1.4.5-1.9.9L18 15.3V11Z"/></svg>';

// "Muted until" values: 0 = not muted, -1 = until unmuted, otherwise a time.
const MUTE_FOREVER = -1;
const MUTE_OPTIONS = [
  { label: trKey('For 1 hour'), ms: 60 * 60 * 1000 },
  { label: trKey('For 8 hours'), ms: 8 * 60 * 60 * 1000 },
  { label: trKey('For 1 day'), ms: 24 * 60 * 60 * 1000 },
  { label: trKey('Until I unmute'), ms: MUTE_FOREVER },
];

const tabsEl = document.getElementById('tabs');
const viewsEl = document.getElementById('views');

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
let muteAll = false; // "Mute All Notifications": every account silent
let shakeOn = true; // "Shake on New Messages"

const serviceOf = SITES.serviceFor; // built in, or made from the account's own address
const serviceName = (acc) => serviceOf(acc).fullName || serviceOf(acc).label;
// quiet.js decides, from the mutes and the work hours.
const quietOf = (acc) => Quiet.quietState(acc, { muteAll, workHours }, Date.now());
const isMuted = (acc) => !quietOf(acc).counted; // muted, or outside its work hours: not in the totals
const isQuiet = (acc) => quietOf(acc).quiet; // no notifications, sounds or shaking

function mutedLabel(acc) {
  if (acc.mutedUntil === MUTE_FOREVER) return tr('Muted until you unmute');
  const t = new Date(acc.mutedUntil);
  const sameDay = t.toDateString() === new Date().toDateString();
  const options = { hour: '2-digit', minute: '2-digit', ...(sameDay ? {} : { weekday: 'short' }) };
  return tr('Muted until {time}', { time: t.toLocaleString(I18N.locale, options) });
}

// Why an account is quiet, for its tooltip.
const quietLabel = (acc) =>
  [Quiet.mutedByHand(acc, Date.now()) ? mutedLabel(acc) : '', workHoursNote(workHoursOf(acc))].filter(Boolean).join('\n');

// ---------- dialogs ----------
const dlg = document.getElementById('dlg');
function ask({ title, text = '', value = null, colors = false, current = null, okLabel = tr('OK'), danger = false }) {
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
  const res = await ask({ title: tr('Rename group'), value: oldName, okLabel: tr('Save') });
  const name = res && res.value;
  if (!name || name === oldName) return;
  // Renaming to an existing group's name merges the two, and that group's work hours stay.
  if (!groupNames().includes(name)) window.api.renameWorkHoursGroup(oldName, name);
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
    title: tr('New group'),
    text: tr('Name the group for "{name}", for example Work, Family or Clients.', { name: acc.name }),
    value: '',
    okLabel: tr('Create'),
  });
  if (res && res.value) await setGroup(acc, res.value);
}

const accountCount = (n) => trn(n, '{n} account', '{n} accounts');

function groupHeader(name, members) {
  const collapsed = collapsedGroups.has(name);
  const head = document.createElement('button');
  head.className = 'group-head';
  head.title = `${isolate(name)} \u00b7 ${accountCount(members.length)}\n${collapsed ? tr('Click to show \u00b7 right-click for options') : tr('Click to fold \u00b7 right-click for options')}`;
  const label = document.createElement('span');
  label.className = 'group-name';
  label.dir = 'auto';
  label.textContent = name;
  const chev = document.createElement('span');
  chev.className = 'chev';
  chev.innerHTML = CHEVRON; // static SVG defined above
  head.append(label, chev);
  head.onclick = () => toggleGroup(name);
  head.oncontextmenu = (e) => openGroupMenu(e, name);
  // Drag the group's name to move the whole group.
  head.draggable = true;
  head.addEventListener('dragstart', (e) => {
    draggingGroup = name;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'group:' + name);
    requestAnimationFrame(() => head.parentElement?.classList.add('dragging'));
  });
  head.addEventListener('dragend', () => {
    draggingGroup = null;
    head.parentElement?.classList.remove('dragging');
    clearDropMarks();
  });
  // Another group dropped on this name goes above or below this group.
  head.addEventListener('dragover', (e) => {
    if (!draggingGroup || draggingGroup === name) return;
    e.preventDefault();
    e.stopPropagation();
    const box = head.parentElement.getBoundingClientRect();
    clearDropMarks();
    head.parentElement.classList.add(e.clientY > box.top + box.height / 2 ? 'drop-after' : 'drop-before');
  });
  head.addEventListener('drop', (e) => {
    if (!draggingGroup || draggingGroup === name) return;
    e.preventDefault();
    e.stopPropagation();
    moveGroup(draggingGroup, 'g:' + name, head.parentElement.classList.contains('drop-after'));
  });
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

// ---------- sound (media.js) ----------
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4.5v-15L8 9H4Z"/><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M16.5 8.8a4.5 4.5 0 0 1 0 6.4M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
let playing = new Set(); // ids of the accounts with sound
window.api.on('playing', (ids) => {
  playing = new Set(ids);
  renderTabs();
});
// What can't be stopped from here, such as a call, is shown instead.
async function stopSound(id) {
  if (!(await window.api.stopSound(id))) activate(id);
}

// A folded group shows its accounts as small dots and adds up their unread counts.
function foldedSummary(name, members) {
  const wrap = document.createElement('button');
  wrap.className = 'group-folded' + (members.some((a) => a.id === activeId) && !isPageOpen() ? ' active' : '');
  wrap.title = members.map((a) => isolate(a.name)).join(tr(', '));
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
  if (members.some((a) => playing.has(a.id))) {
    const mark = document.createElement('span');
    mark.className = 'sound-mark';
    mark.innerHTML = SPEAKER; // static SVG
    wrap.appendChild(mark);
    wrap.title += `\n${tr('Playing sound')}`;
  }
  wrap.onclick = () => toggleGroup(name);
  wrap.oncontextmenu = (e) => openGroupMenu(e, name);
  return wrap;
}

function renderTabs() {
  const scrolled = tabsEl.scrollTop;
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
    b.className = 'tab' + (acc.id === activeId && !isPageOpen() ? ' active' : '') + (muted ? ' muted' : '') +
      (loadProblem[acc.id] ? ' problem' : '') + (asleep.has(acc.id) ? ' asleep' : '');
    b.dataset.id = acc.id;
    b.setAttribute('role', 'button');
    b.tabIndex = 0;
    b.style.background = acc.color;
    const keys = i < 9 ? `  (${isolate(`${mod}${i + 1}`)})` : '';
    b.title = `${isolate(acc.name)} · ${isolate(serviceName(acc))}${acc.group ? ' · ' + isolate(acc.group) : ''}${keys}${quietLabel(acc) && '\n' + quietLabel(acc)}${asleep.has(acc.id) ? `\n${tr('Asleep: no messages or calls until you open it')}` : ''}${isAccountLocked(acc.id) ? `\n${tr('Locked: opens with your PIN')}` : ''}\n${tr('Drag to reorder or into a group')}`;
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
    if (asleep.has(acc.id)) {
      const z = document.createElement('span');
      z.className = 'sleep-mark';
      z.innerHTML = MOON; // static SVG from sleep.js
      b.appendChild(z);
    }

    if (isAccountLocked(acc.id)) {
      const lock = document.createElement('span');
      lock.className = 'lock-mark';
      lock.innerHTML = PADLOCK; // static SVG from account-lock.js
      b.appendChild(lock);
    }

    const badge = document.createElement('span');
    badge.className = 'badge';
    const n = unread[acc.id] || 0;
    badge.textContent = n > 0 ? (n > 99 ? '99+' : String(n)) : '';
    badge.classList.toggle('dot', n < 0);
    b.appendChild(badge);

    const close = document.createElement('button');
    close.className = 'close';
    close.title = tr('Remove {name}', { name: acc.name });
    close.textContent = '×';
    close.onclick = (e) => {
      e.stopPropagation();
      removeAccount(acc.id);
    };
    b.appendChild(close);

    if (playing.has(acc.id)) {
      // Takes the place of the ×: Remove is in the right-click menu too.
      const mark = document.createElement('button');
      mark.className = 'sound-mark';
      mark.innerHTML = SPEAKER; // static SVG
      mark.title = tr('Playing sound. Click to stop it');
      mark.setAttribute('aria-label', mark.title);
      mark.onkeydown = (e) => e.stopPropagation(); // Enter is for this button, not the account
      mark.onclick = (e) => {
        e.stopPropagation();
        stopSound(acc.id);
      };
      b.classList.add('playing');
      b.appendChild(mark);
    }

    b.onclick = () => activate(acc.id);
    b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') activate(acc.id); };
    b.oncontextmenu = (e) => openMenu(e, acc.id);
    makeDraggable(b, acc.id);
    (groupEl || tabsEl).appendChild(b);
  });

  tabsEl.scrollTop = scrolled;
  renderAccountLock();
  Sidebar.update();
  Titlebar.showAccount(isPageOpen() ? null : accounts.find((a) => a.id === activeId));

  // Muted accounts don't add to the Dock/taskbar/tray count. Unread dots
  // (no count) show a dot there only when nothing has a real count.
  const counted = accounts.filter((a) => !isMuted(a));
  const total = counted.reduce((sum, a) => sum + Math.max(0, unread[a.id] || 0), 0);
  const dot = total === 0 && counted.some((a) => unread[a.id] < 0);
  // Muted, unmuted, moved to a group with other hours, or the hours ended: tell the page.
  accounts.forEach((a) => { if (toldQuiet[a.id] !== isQuiet(a)) sendMuteState(a); });
  Settings.refresh();
  window.api.setBadge({
    total,
    dot,
    workHours: workHoursStatus(),
    overlay: overlayImage(total, dot),
    activeId: isPageOpen() ? null : activeId,
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, label: serviceName(a), group: a.group || '', unread: unread[a.id] || 0, muted: isMuted(a),
    })),
  });
  renderInboxSoon(); // it shows the accounts' names and colours too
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
    if (draggingGroup) {
      const acc = accounts.find((a) => a.id === id);
      if (acc && acc.group === draggingGroup) return;
    } else if (!draggingId || draggingId === id) return;
    e.preventDefault();
    e.stopPropagation();
    const r = tab.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    clearDropMarks();
    tab.classList.add(after ? 'drop-after' : 'drop-before');
  });
  tab.addEventListener('drop', (e) => {
    const after = tab.classList.contains('drop-after');
    if (draggingGroup) {
      const acc = accounts.find((a) => a.id === id);
      if (!acc || acc.group === draggingGroup) return;
      e.preventDefault();
      e.stopPropagation();
      moveGroup(draggingGroup, blockKey(acc), after);
      return;
    }
    if (!draggingId || draggingId === id) return;
    e.preventDefault();
    e.stopPropagation();
    moveAccount(draggingId, id, after);
  });
}

// Dropping below the last icon moves the account to the end.
tabsEl.addEventListener('dragover', (e) => {
  if (!draggingId && !draggingGroup) return;
  e.preventDefault();
});
tabsEl.addEventListener('drop', (e) => {
  if (e.target !== tabsEl) return;
  if (draggingGroup) {
    e.preventDefault();
    moveGroup(draggingGroup, null, true);
    return;
  }
  if (!draggingId) return;
  e.preventDefault();
  moveAccount(draggingId, null, true);
});

// ---------- reordering groups ----------
let draggingGroup = null;
const blockKey = (a) => (a.group ? 'g:' + a.group : 'a:' + a.id);

// The sidebar as blocks: a group, or one account outside groups.
function sidebarBlocks() {
  const blocks = [];
  accounts.forEach((a) => {
    const key = blockKey(a);
    const last = blocks[blocks.length - 1];
    if (last && last.key === key) last.items.push(a);
    else blocks.push({ key, items: [a] });
  });
  return blocks;
}

// Moves a whole group before or after another block (null = to the end).
async function moveGroup(name, targetKey, after) {
  const blocks = sidebarBlocks();
  const from = blocks.findIndex((b) => b.key === 'g:' + name);
  if (from < 0 || targetKey === 'g:' + name) return;
  const [moving] = blocks.splice(from, 1);
  const at = targetKey ? blocks.findIndex((b) => b.key === targetKey) : -1;
  if (at < 0) blocks.push(moving);
  else blocks.splice(after ? at + 1 : at, 0, moving);
  accounts = blocks.flatMap((b) => b.items);
  draggingGroup = null;
  clearDropMarks();
  await persist();
  renderTabs();
}

function moveGroupBy(name, step) {
  const blocks = sidebarBlocks();
  const i = blocks.findIndex((b) => b.key === 'g:' + name);
  const j = i + step;
  if (i < 0 || j < 0 || j >= blocks.length) return;
  moveGroup(name, blocks[j].key, step > 0);
}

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
  const prev = unread[id] || 0;
  if (prev === next) return;
  unread[id] = next;
  inboxUnreadChanged(id, prev, next);
  renderTabs();
  // More unread than before (or a first unread dot) means a new message.
  if (next > Math.max(prev, 0) || (next < 0 && prev === 0)) messageArrived(id);
}

// ---------- new-message shake ----------
// A new message shakes the account's icon (or its folded group), and when
// you're in another app the Dock icon bounces / the taskbar flashes. Muted
// accounts and "Mute All Notifications" stay still. Counts that show up while
// a page is still loading are the old unread messages, not new ones.
const LOAD_QUIET_MS = 20 * 1000;
const SHAKE_GAP_MS = 2000; // a notification and a count change are one message
const quietUntil = {}; // id -> time before which count changes don't shake
const lastShake = {}; // id -> time of the last shake

function messageArrived(id, { fromNotification = false } = {}) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc || !shakeOn || isQuiet(acc)) return;
  if (!fromNotification && Date.now() < (quietUntil[id] || 0)) return;
  if (Date.now() - (lastShake[id] || 0) < SHAKE_GAP_MS) return;
  lastShake[id] = Date.now();
  shakeTab(id);
  window.api.attention(); // the main process does nothing if you're in the window
}

function shakeTab(id) {
  const acc = accounts.find((a) => a.id === id);
  let el = tabsEl.querySelector(`.tab[data-id="${CSS.escape(id)}"]`);
  if (!el && acc && acc.group) el = tabsEl.querySelector(`.group[data-group="${CSS.escape(acc.group)}"] .group-folded`);
  if (!el) return;
  el.classList.remove('shake');
  void el.offsetWidth; // restart the animation if it's already running
  el.classList.add('shake');
  el.addEventListener('animationend', () => el.classList.remove('shake'), { once: true });
}

function unreadFromTitle(svc, title) {
  const m = (svc.titleCount || /^\((\d+)\)/).exec(title);
  if (m) return parseInt(m[1], 10);
  return svc.titleDot && svc.titleDot.test(title) ? -1 : 0;
}

const toldQuiet = {}; // id -> what its page was last told
function sendMuteState(acc) {
  toldQuiet[acc.id] = isQuiet(acc);
  try { views[acc.id]?.send('chat-mgr:muted', toldQuiet[acc.id]); } catch {}
}

// ---------- pages that fail to load ----------
// When an account's page can't load (no internet, the site is down), its
// page crashes, or it stays blank, a notice covers it with a Retry button,
// and the app retries by itself: after 5 s, 15 s, 30 s, then every minute,
// and right away when the internet comes back.
const RETRY_DELAYS = [5, 15, 30, 60];
const BLANK_CHECK_MS = 20000;
const loadProblem = {}; // id -> { kind, detail, tries, timer, tick, el }

const PROBLEM_TEXT = {
  offline: [trKey('No internet connection'), trKey('InboxHub will reload this account when you are back online.')],
  failed: [trKey('This page didn\u2019t load'), trKey('The site may be down or slow right now.')],
  crashed: [trKey('This page stopped working'), trKey('Its page crashed. Reloading usually fixes it.')],
  blank: [trKey('This page looks empty'), trKey('It may not have loaded correctly.')],
  frozen: [trKey('This page isn\u2019t responding'), trKey('You can wait, or reload it.')],
};

function problemEl(acc) {
  const p = loadProblem[acc.id];
  if (p.el) return p.el;
  const el = document.createElement('div');
  el.className = 'load-error';
  el.innerHTML = `<div class="load-card">
      <div class="load-icon">!</div>
      <h2></h2><p class="load-text"></p><p class="load-detail"></p>
      <div class="load-actions"><button type="button" class="primary load-retry"></button></div>
      <p class="load-next"></p>
    </div>`; // static markup; text is filled in with textContent below
  el.querySelector('.load-retry').onclick = () => retryView(acc.id);
  viewsEl.appendChild(el);
  p.el = el;
  return el;
}

function paintProblem(acc) {
  const p = loadProblem[acc.id];
  if (!p) return;
  const el = problemEl(acc);
  const kind = !navigator.onLine ? 'offline' : p.kind;
  const [title, text] = PROBLEM_TEXT[kind];
  el.querySelector('h2').textContent = tr(title);
  el.querySelector('.load-text').textContent = tr('{name}: {note}', { name: acc.name === serviceName(acc) ? acc.name : `${acc.name} (${serviceName(acc)})`, note: tr(text) });
  el.querySelector('.load-detail').textContent = p.detail || '';
  el.querySelector('.load-retry').textContent = kind === 'frozen' ? tr('Reload now') : tr('Retry now');
  const next = el.querySelector('.load-next');
  if (p.retryAt && kind !== 'offline') {
    const secs = Math.max(0, Math.ceil((p.retryAt - Date.now()) / 1000));
    next.textContent = tr('Trying again in {n} s', { n: secs });
  } else {
    next.textContent = '';
  }
  el.classList.toggle('active', acc.id === activeId);
}

function reportProblem(acc, kind, detail = '') {
  if (!views[acc.id]) return; // put to sleep or removed meanwhile
  const p = (loadProblem[acc.id] ||= { tries: 0 });
  p.kind = kind;
  p.detail = detail;
  clearTimeout(p.timer);
  clearInterval(p.tick);
  p.retryAt = 0;
  // A frozen page may still recover by itself, so it isn't reloaded automatically.
  if (kind !== 'frozen') {
    const delay = RETRY_DELAYS[Math.min(p.tries, RETRY_DELAYS.length - 1)] * 1000;
    p.retryAt = Date.now() + delay;
    p.timer = setTimeout(() => { if (navigator.onLine) retryView(acc.id, true); }, delay);
    p.tick = setInterval(() => paintProblem(acc), 1000);
  }
  paintProblem(acc);
  renderTabs();
}

function clearProblem(id) {
  const p = loadProblem[id];
  if (!p) return;
  clearTimeout(p.timer);
  clearInterval(p.tick);
  p.el?.remove();
  delete loadProblem[id];
  renderTabs();
}

function retryView(id, automatic = false) {
  const wv = views[id];
  const acc = accounts.find((a) => a.id === id);
  if (!wv || !acc) return;
  const p = loadProblem[id];
  if (p) p.tries = automatic ? p.tries + 1 : 0;
  // A crashed or never-loaded page starts over from the service's address.
  const url = (() => { try { return wv.getURL(); } catch { return ''; } })();
  if (p && (p.kind === 'crashed' || !/^https?:/.test(url))) wv.loadURL(serviceOf(acc).url).catch(() => {});
  else wv.reload();
}

function watchLoading(acc, wv) {
  let blankTimer = null;
  let thisLoadFailed = false;
  wv.addEventListener('did-start-loading', () => {
    thisLoadFailed = false;
    clearTimeout(blankTimer);
  });
  wv.addEventListener('did-fail-load', (e) => {
    // -3 means the load was replaced by another one, which is normal.
    if (!e.isMainFrame || e.errorCode === -3) return;
    thisLoadFailed = true;
    reportProblem(acc, navigator.onLine ? 'failed' : 'offline', e.errorDescription ? `(${e.errorDescription})` : '');
  });
  // The page's content arrived: whatever went wrong before is over. (Some
  // sites never stop "loading", so this doesn't wait for that.)
  wv.addEventListener('dom-ready', () => {
    if (!thisLoadFailed && loadProblem[acc.id] && loadProblem[acc.id].kind !== 'frozen') clearProblem(acc.id);
  });
  wv.addEventListener('did-stop-loading', () => {
    if (thisLoadFailed) return;
    // Some pages load "fine" but show nothing. Check once things settle.
    clearTimeout(blankTimer);
    blankTimer = setTimeout(async () => {
      if (loadProblem[acc.id]) return;
      try {
        const empty = await wv.executeJavaScript(
          `!document.body || (document.body.querySelectorAll('*').length < 3 && !document.body.innerText.trim())`,
        );
        if (empty) reportProblem(acc, 'blank');
      } catch {}
    }, BLANK_CHECK_MS);
  });
  wv.addEventListener('render-process-gone', (e) => {
    if (e.details && e.details.reason === 'clean-exit') return;
    reportProblem(acc, 'crashed', e.details ? `(${e.details.reason})` : '');
  });
  wv.addEventListener('unresponsive', () => reportProblem(acc, 'frozen'));
  wv.addEventListener('responsive', () => {
    if (loadProblem[acc.id]?.kind === 'frozen') clearProblem(acc.id);
  });
}

// Back online: reload every account that couldn't load.
window.addEventListener('online', () => {
  Object.keys(loadProblem).forEach((id) => {
    if (loadProblem[id].kind !== 'frozen') retryView(id);
  });
});
window.addEventListener('offline', () => {
  Object.keys(loadProblem).forEach((id) => {
    const acc = accounts.find((a) => a.id === id);
    if (acc) paintProblem(acc);
  });
});

function createView(acc, url = serviceOf(acc).url) {
  const svc = serviceOf(acc);
  const wv = document.createElement('webview');
  wv.setAttribute('partition', `persist:${acc.id}`);
  wv.setAttribute('useragent', userAgent);
  wv.setAttribute('preload', webviewPreload);
  wv.setAttribute('allowpopups', '');
  wv.src = url;
  lastUsed[acc.id] = Date.now();
  quietUntil[acc.id] = Date.now() + LOAD_QUIET_MS;
  wv.addEventListener('did-navigate', () => { quietUntil[acc.id] = Date.now() + LOAD_QUIET_MS; });
  // The page that held the notifications is gone.
  wv.addEventListener('did-navigate', () => inboxPageGone(acc.id));
  wv.addEventListener('render-process-gone', () => inboxPageGone(acc.id));
  wv.addEventListener('dom-ready', () => { sendMuteState(acc); agentWatch(acc); });
  watchLoading(acc, wv);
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
        setTimeout(() => { if (views[acc.id] === wv) wv.reload(); }, 1500);
      }
    });
    wv.addEventListener('did-navigate', (e) => {
      if (!/^https:\/\/teams\./.test(e.url)) retries = 0;
    });
  }
  if (svc.unread.includes('title')) {
    wv.addEventListener('page-title-updated', (e) => {
      if (views[acc.id] === wv) setUnread(acc.id, 'title', unreadFromTitle(svc, e.title));
    });
  }
  wv.addEventListener('ipc-message', (e) => {
    if (views[acc.id] !== wv) return; // put to sleep or removed meanwhile
    if (svc.custom && siteMayNot(acc, e.channel)) return;
    if (e.channel === 'notification-click') {
      inboxOpened(acc.id, e.args[0]);
      window.api.focusWindow();
      activate(acc.id);
    } else if (e.channel === 'message') {
      messageArrived(acc.id, { fromNotification: true });
    } else if (e.channel === 'inbox') {
      inboxAdd(acc, e.args[0]);
    } else if (e.channel === 'notify-gone') {
      inboxNoteGone(acc, e.args[0]);
    } else if (e.channel === 'badge' && svc.unread.includes('badge')) {
      setUnread(acc.id, 'badge', e.args[0] || 0);
    } else if (e.channel === 'call') {
      // Show the call popup; the app itself stays where it is until you answer.
      const { id, load, title, body } = e.args[0] || {};
      window.api.incomingCall({ accountId: acc.id, id, load, name: acc.name, color: acc.color, service: acc.service, url: acc.url, title, body });
    } else if (e.channel === 'share') {
      // A "Share" button on the page (Web Share API).
      const { title, text, url } = e.args[0] || {};
      openSharePicker({ service: '', text: text || (url ? '' : title), url, phone: '', chat: '', to: '', subject: title, link: '' });
    } else if (e.channel === 'notify') {
      // A chat message: the app shows it with a Reply box (see webview-preload.js).
      // The page may not have heard yet that it is quiet now (just after the computer wakes up).
      if (isQuiet(acc)) return;
      const n = e.args[0] || {};
      window.api.notify({
        accountId: acc.id, id: n.id, load: n.load, title: n.title, body: n.body, tag: n.tag, icon: n.icon, silent: n.silent, canReply: n.canReply,
        account: acc.name, service: serviceName(acc),
      });
    } else if (e.channel === 'mic-silent') {
      window.api.micSilent();
    } else if (e.channel === 'notify-close') {
      const { id, load } = e.args[0] || {};
      window.api.closeNotification(acc.id, id, load);
      inboxNoteGone(acc, e.args[0], { closed: true });
    } else if (e.channel === 'notify-voice-result' || e.channel === 'page-answer') {
      agentPageAnswered(acc.id, e.args[0] || {});
    } else if (e.channel === 'notify-reply-result') {
      const r = e.args[0] || {};
      if (inboxReplyResult(acc.id, r)) return; // the reply came from the Inbox, which shows how it went
      const noteKey = `${acc.id}:${r.load}:${r.id}`;
      const text = noteReplies.get(noteKey);
      noteReplies.delete(noteKey);
      if (r.ok) {
        inboxOpened(acc.id, r);
      } else {
        // The reply couldn't be sent from the notification: show the chat so you can finish it.
        activate(acc.id);
        window.api.focusWindow();
        noteReplyFailed(r.reason, text);
      }
    } else if (e.channel === 'call-ended') {
      window.api.callEnded(acc.id, e.args[0] || {});
    } else if (e.channel === 'call-action-result' && !e.args[0]?.pressed) {
      // The service's own Answer/Decline button wasn't found: show the call so you can handle it.
      activate(acc.id);
      window.api.focusWindow();
    }
  });
  // A page can take the keyboard by itself.
  wv.addEventListener('focus', () => { if (isAccountLocked(acc.id)) focusAccount(); });
  viewsEl.appendChild(wv);
  views[acc.id] = wv;
}

// delayWake: when passing through accounts, a sleeping one wakes only if you stop at it.
function activate(id, { delayWake = false } = {}) {
  if (!views[id] && !asleep.has(id)) return;
  closeAddPage();
  Settings.close();
  closeInbox();
  closeAgentPage();
  const previousId = activeId;
  if (id !== previousId) repliesDlg.close(); // it was opened to write in the other account
  activeId = id;
  recentIds = SWITCHING.touchRecent(recentIds, id);
  window.api.accountShown(id);
  sleepOnSwitch(id, previousId, delayWake);
  // Showing an account unfolds its group.
  const acc = accounts.find((a) => a.id === id);
  if (acc && acc.group && collapsedGroups.delete(acc.group)) saveCollapsed();
  Object.entries(views).forEach(([vid, wv]) => wv.classList.toggle('active', vid === id && !isAccountLocked(id)));
  Object.entries(loadProblem).forEach(([pid, p]) => p.el?.classList.toggle('active', pid === id));
  renderTabs();
  Sidebar.show(id);
  focusAccount();
}

// ---------- account actions ----------
// The Add account page fills the main area: pick a service, name it, add it.
const SERVICE_GROUPS = [
  [trKey('Messaging'), ['whatsapp', 'telegram', 'messenger', 'discord']],
  [trKey('Work chat'), ['teams', 'slack', 'googlechat']],
  [trKey('Email'), ['gmail', 'outlook']],
  [trKey('Social'), ['facebook', 'instagram', 'linkedin', 'x', 'pinterest']],
  [trKey('Freelance'), ['upwork', 'fiverr', 'freelancer', 'mostaql']],
  [trKey('Code & design'), ['github', 'gitlab', 'behance']],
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
// A page of the app itself (Add account, Settings, Inbox, AI agent) covers the accounts.
const isPageOpen = () => isAddPageOpen() || Settings.isOpen() || isInboxOpen() || isAgentPageOpen();

// What the page shows for a service, or for "Other website" (custom-sites-ui.js).
const addInfo = (key) => (key === SITES.CUSTOM ? ADD_SITE : SERVICES[key]);

function serviceGroups() {
  const listed = new Set(SERVICE_GROUPS.flatMap(([, keys]) => keys));
  const other = Object.keys(SERVICES).filter((k) => !listed.has(k));
  return [...SERVICE_GROUPS, [trKey('More'), other], [trKey('Not listed'), [SITES.CUSTOM]]]
    .map(([title, keys]) => [title, keys.filter(addInfo)])
    .filter(([, keys]) => keys.length);
}

// "Upwork", then "Upwork 2", "Upwork 3"... for more accounts of the same service.
function suggestedName(key) {
  const label = key === SITES.CUSTOM ? addedSite().name : SERVICES[key].label;
  if (!label) return '';
  const taken = new Set(accounts.map((a) => a.name));
  if (!taken.has(label)) return label;
  let n = 2;
  while (taken.has(`${label} ${n}`)) n++;
  return `${label} ${n}`;
}

function renderAddColors() {
  const choices = [...new Set([addService ? addInfo(addService).color : null, ...COLORS].filter(Boolean))];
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
  const svc = addService && addInfo(addService);
  const website = addService === SITES.CUSTOM;
  addAddressField.hidden = !website;
  addPage.classList.toggle('chosen', Boolean(svc));
  addOk.disabled = !svc || (website && !addedSite().url);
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
    if (website) showSiteNote(hint);
    else hint.textContent = tr('After adding, {hint}', { hint: tr(svc.hint) });
    text.append(name, hint);
    addChosen.append(icon, text);
  } else {
    const hint = document.createElement('span');
    hint.className = 'add-placeholder';
    hint.textContent = tr('Choose a service above to continue.');
    addChosen.append(hint);
  }
  renderAddColors();
}

function chooseService(key) {
  // Follow the service colour unless the user already chose another.
  if (!addColor || (addService && addColor === addInfo(addService).color)) addColor = addInfo(key).color;
  addService = key;
  if (!nameEdited) addName.value = suggestedName(key);
  addGroupsEl.querySelectorAll('.svc-card').forEach((c) => c.classList.toggle('sel', c.dataset.service === key));
  renderAddForm();
}

function renderServiceCards() {
  const q = addSearch.value.trim().toLowerCase();
  // A search matches the service name or its group ("freelance" lists them all).
  const matches = (key, group) => {
    if (key === SITES.CUSTOM) return true; // whatever you look for, it can be added this way
    const s = SERVICES[key];
    return !q || [key, s.label, s.fullName || '', group, tr(group)].some((t) => t.toLowerCase().includes(q));
  };
  const sections = serviceGroups().map(([title, keys]) => {
    const shown = keys.filter((k) => matches(k, title));
    if (!shown.length) return null;
    const sec = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = tr(title);
    const grid = document.createElement('div');
    grid.className = 'svc-grid';
    shown.forEach((key) => {
      const s = addInfo(key);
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
        note.textContent = tr('{n} added', { n: count });
        card.append(note);
      }
      card.onclick = () => (key === SITES.CUSTOM ? chooseWebsite() : chooseService(key));
      if (key !== SITES.CUSTOM) card.ondblclick = () => { chooseService(key); confirmAdd(); };
      grid.append(card);
    });
    sec.append(h, grid);
    return sec;
  }).filter(Boolean);
  addGroupsEl.replaceChildren(...sections);
  addEmpty.hidden = sections.length > 1; // "Other website" is always there
}

function openAddPage(group = null) {
  Settings.close();
  closeInbox();
  closeAgentPage();
  addGroup = typeof group === 'string' ? group : null;
  addPage.querySelector('h1').textContent = addGroup ? tr('Add an account to \u201c{group}\u201d', { group: addGroup }) : tr('Add an account');
  addService = null;
  addColor = null;
  nameEdited = false;
  addName.value = '';
  addSearch.value = '';
  addAddress.value = '';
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
  activate(accounts.some((a) => a.id === activeId) ? activeId : accounts[0].id);
}

let adding = false; // a double click would add two
async function confirmAdd() {
  if (adding || !isAddPageOpen() || !addService || (addService === SITES.CUSTOM && !addedSite().url)) return;
  const acc = {
    id: `acc-${crypto.randomUUID()}`,
    name: addName.value.trim() || suggestedName(addService),
    color: addColor || addInfo(addService).color,
    service: addService,
    mutedUntil: 0,
  };
  if (addService === SITES.CUSTOM) acc.url = addedSite().url;
  if (addGroup) acc.group = addGroup;
  const lastOfGroup = addGroup ? accounts.map((a) => a.group).lastIndexOf(addGroup) : -1;
  if (lastOfGroup >= 0) accounts.splice(lastOfGroup + 1, 0, acc);
  else accounts.push(acc);
  normalizeGroups();
  adding = true;
  try {
    await persist();
  } catch (err) {
    console.error(err);
    accounts = accounts.filter((a) => a !== acc);
    renderTabs();
    toast(tr(NOT_SAVED));
    return;
  } finally {
    adding = false;
  }
  createView(acc);
  activate(acc.id);
}

const addAccount = openAddPage;

addSearch.addEventListener('input', renderServiceCards);
addSearch.addEventListener('keydown', (e) => {
  // Enter picks the first match.
  if (e.key !== 'Enter') return;
  const first = addGroupsEl.querySelector('.svc-card');
  if (first && first.dataset.service === SITES.CUSTOM) chooseWebsite();
  else if (first) { chooseService(first.dataset.service); addName.focus(); addName.select(); }
});
addName.addEventListener('input', () => { nameEdited = true; });
addName.addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmAdd(); });
addOk.onclick = confirmAdd;
document.getElementById('add-cancel').onclick = leaveAddPage;
document.getElementById('add-close').onclick = leaveAddPage;
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isAddPageOpen() && !dlg.open && !helpDlg.open) leaveAddPage();
}, true); // an open menu keeps Esc for itself (menu-ui.js)

async function removeAccount(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  const res = await ask({
    title: tr('Remove "{name}"?', { name: acc.name }),
    text: `${tr('This logs this {service} account out of InboxHub and deletes its local data.', { service: serviceName(acc) })} ${tr(serviceOf(acc).keeps)}`,
    okLabel: tr('Remove'),
    danger: true,
  });
  if (!res) return;
  clearProblem(id);
  views[id]?.remove();
  delete views[id];
  delete unread[id];
  delete unreadBySource[id];
  delete quietUntil[id];
  delete lastShake[id];
  delete toldQuiet[id];
  inboxRemoveAccount(id);
  window.api.callEnded(id);
  forgetSleep(id);
  recentIds = recentIds.filter((r) => r !== id);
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

// ---------- right-click menus ----------
// Drawn by menu-ui.js, like the title bar's menus.
const SEPARATOR = { type: 'separator' };

// The account at the top of its menu: its icon, name and service.
function menuAccountHeader(acc) {
  const svc = serviceOf(acc);
  const avatar = document.createElement('span');
  avatar.className = 'menu-avatar';
  avatar.style.background = acc.color;
  avatar.append(initials(acc.name));
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.style.background = svc.color;
  kind.innerHTML = svc.icon; // static SVG from services.js
  avatar.appendChild(kind);
  const detail = [isolate(serviceName(acc)), Quiet.mutedByHand(acc, Date.now()) ? mutedLabel(acc) : ''].filter(Boolean).join(' \u00b7 ');
  return { type: 'header', title: isolate(acc.name), detail, avatar };
}

// Move > Up, To top, Down, To bottom. up and down say which way there is room.
const moveMenuItem = (up, down, { toUp, toTop, toDown, toBottom }) => ({
  label: tr('Move'),
  icon: 'move',
  enabled: up || down,
  submenu: [
    { label: tr('Up'), icon: 'up', enabled: up, run: toUp },
    { label: tr('Down'), icon: 'down', enabled: down, run: toDown },
    SEPARATOR,
    { label: tr('To top'), icon: 'top', enabled: up, run: toTop },
    { label: tr('To bottom'), icon: 'bottom', enabled: down, run: toBottom },
  ],
});

function openMenu(e, id) {
  e.preventDefault();
  const acc = accounts.find((a) => a.id === id);
  if (!acc) return;
  // Moving happens within the account's group, or among the accounts outside groups.
  const block = accounts.filter((a) => (a.group || '') === (acc.group || ''));
  const at = block.indexOf(acc);
  const last = block.length - 1;
  const groups = groupNames();
  const locked = isAccountLocked(acc.id);
  const items = [
    menuAccountHeader(acc),
    SEPARATOR,
    {
      label: tr('Reload'),
      icon: 'reload',
      accel: acc.id === activeId ? (platform === 'darwin' ? '⌘R' : 'Ctrl+R') : '',
      run: () => (views[acc.id] ? views[acc.id].reload() : wakeView(acc.id)),
    },
    {
      label: tr('Rename…'),
      icon: 'rename',
      run: async () => {
        const res = await ask({ title: tr('Rename account'), value: acc.name, okLabel: tr('Save') });
        if (res && res.value) { acc.name = res.value; await persist(); renderTabs(); }
      },
    },
    {
      label: tr('Change colour…'),
      icon: 'colour',
      run: async () => {
        const res = await ask({ title: tr('Choose colour'), colors: true, current: acc.color, okLabel: tr('Save') });
        if (res && res.color) { acc.color = res.color; await persist(); renderTabs(); }
      },
    },
    ...(locked ? [] : siteMenuItems(acc)),
    ...lockMenuItems(acc),
    SEPARATOR,
    ...(playing.has(acc.id) ? [{ label: tr('Stop the sound'), icon: 'silence', run: () => stopSound(acc.id) }] : []),
    ...workHoursMenu(acc),
    Quiet.mutedByHand(acc, Date.now())
      ? { label: tr('Unmute'), icon: 'unmute', run: () => setMute(acc, 0) }
      : { label: tr('Mute'), icon: 'mute', submenu: MUTE_OPTIONS.map((o) => ({ label: tr(o.label), run: () => setMute(acc, o.ms) })) },
    {
      label: tr('Group'),
      icon: 'group',
      submenu: [
        ...groups.map((g) => ({ label: g, type: 'radio', checked: g === acc.group, run: () => setGroup(acc, g) })),
        ...(groups.length ? [SEPARATOR] : []),
        { label: tr('New group…'), icon: 'add', run: () => askNewGroup(acc) },
        ...(acc.group ? [{ label: tr('Remove from \u201c{group}\u201d', { group: acc.group }), icon: 'ungroup', run: () => setGroup(acc, '') }] : []),
      ],
    },
    ...sleepMenuItems(acc),
    moveMenuItem(at > 0, at < last, {
      toUp: () => moveAccount(acc.id, block[at - 1].id, false),
      toTop: () => moveAccount(acc.id, block[0].id, false),
      toDown: () => moveAccount(acc.id, block[at + 1].id, true),
      toBottom: () => moveAccount(acc.id, block[last].id, true),
    }),
    SEPARATOR,
    // Google refuses sign-in inside apps; this does it in Chrome / Edge / Brave.
    ...(locked ? [] : [{
      label: tr('Sign in to Google with browser…'),
      icon: 'signIn',
      run: async () => {
        const result = await window.api.googleSignIn(acc.id);
        // Start the account over, now signed in to Google.
        if (result !== 'signed-in') return;
        if (views[acc.id]) views[acc.id].loadURL(serviceOf(acc).url);
        else wakeView(acc.id);
      },
    }, SEPARATOR]),
    { label: tr('Remove & log out…'), icon: 'remove', danger: true, run: () => removeAccount(acc.id) },
  ];
  MenuUI.open(items, { x: e.clientX, y: e.clientY }, { label: [acc.name, serviceName(acc)].join(tr(', ')) });
}

// A group at the top of its menu: its accounts' colours, its name and size.
function menuGroupHeader(name) {
  const members = accounts.filter((a) => a.group === name);
  const avatar = document.createElement('span');
  avatar.className = 'menu-avatar menu-avatar-group';
  members.slice(0, 4).forEach((a) => {
    const dot = document.createElement('span');
    dot.style.background = a.color;
    avatar.appendChild(dot);
  });
  return { type: 'header', title: isolate(name), detail: accountCount(members.length), avatar };
}

function openGroupMenu(e, name) {
  e.preventDefault();
  e.stopPropagation();
  const folded = collapsedGroups.has(name);
  const blocks = sidebarBlocks();
  const at = blocks.findIndex((b) => b.key === 'g:' + name);
  const items = [
    menuGroupHeader(name),
    SEPARATOR,
    { label: tr('Add account to this group…'), icon: 'add', run: () => openAddPage(name) },
    { label: folded ? tr('Show accounts') : tr('Fold group'), icon: folded ? 'unfold' : 'fold', run: () => toggleGroup(name) },
    { label: tr('Rename group…'), icon: 'rename', run: () => renameGroup(name) },
    moveMenuItem(at > 0, at < blocks.length - 1, {
      toUp: () => moveGroupBy(name, -1),
      toTop: () => moveGroup(name, blocks[0].key, false),
      toDown: () => moveGroupBy(name, 1),
      toBottom: () => moveGroup(name, null, true),
    }),
    { label: tr('Lock its accounts'), icon: 'lock', run: () => lockAccounts(accounts.filter((a) => a.group === name)) },
    SEPARATOR,
    { label: tr('Ungroup (keep the accounts)'), icon: 'ungroup', run: () => ungroup(name) },
  ];
  MenuUI.open(items, { x: e.clientX, y: e.clientY }, { label: tr('Group {name}', { name }) });
}

// ---------- share ----------
// A page asked to share something ("Share on WhatsApp", a wa.me or mail link,
// or a Share button): list your accounts and send it from the one you pick.
// Accounts of the service the link was meant for come first.
const shareDlg = document.getElementById('share-dlg');
const shareList = document.getElementById('share-list');
const shareExternal = document.getElementById('share-external');
let pendingShare = null;

// A short note at the bottom of the window. sticky: stays until replaced or cleared.
function toast(text, { sticky = false } = {}) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = !text;
  clearTimeout(toast.timer);
  if (!sticky) toast.timer = setTimeout(() => { el.hidden = true; }, 6000);
}

const NOT_SAVED = trKey('InboxHub couldn\u2019t save your list of accounts. The disk may be full.');

// What gets copied for services that can't open a ready message.
const shareCopyText = (share) => SHARE.shareText(share) || share.to || '';

// The address that opens the message in this account, or '' (copy and paste).
function shareTarget(acc, share) {
  const build = SHARE.SHARE_TO[acc.service];
  let origin = '';
  try { origin = new URL(views[acc.id].getURL()).origin; } catch {} // none while it sleeps
  return build ? build(share, origin) : '';
}

function shareRow(acc, share) {
  const svc = serviceOf(acc);
  const opens = Boolean(shareTarget(acc, share));
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'share-item';
  const avatar = document.createElement('span');
  avatar.className = 'share-avatar';
  avatar.style.background = acc.color;
  avatar.append(initials(acc.name));
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.style.background = svc.color;
  kind.innerHTML = svc.icon; // static SVG from services.js
  avatar.appendChild(kind);
  const label = document.createElement('span');
  const name = document.createElement('div');
  name.className = 'share-name';
  name.textContent = `${isolate(acc.name)} · ${isolate(svc.label)}`;
  const how = document.createElement('div');
  how.className = 'share-how';
  how.textContent = share.chat && opens ? tr('Opens the chat')
    : opens ? tr('Opens a new message, ready to send')
    : tr('Copies the message for you to paste in a chat');
  label.append(name, how);
  b.append(avatar, label);
  b.onclick = () => shareWith(acc, share);
  return b;
}

function openSharePicker(share) {
  pendingShare = share;
  MenuUI.close();
  const best = share.service ? SHARE.shareServices(share) : [];
  const copyText = shareCopyText(share);
  const bestAccounts = accounts.filter((a) => best.includes(a.service));
  // Others take the message by pasting; a bare m.me chat link has nothing to paste.
  const others = copyText ? accounts.filter((a) => !best.includes(a.service)) : [];
  const email = share.service === 'email';
  const where = email ? 'email' : share.service ? (SERVICES[share.service] || {}).label : '';
  document.getElementById('share-title').textContent = share.service === 'email' ? tr('Write an email with') : tr('Share with');
  const preview = share.service === 'email'
    ? [share.to && tr('To: {to}', { to: share.to }), share.subject && tr('Subject: {subject}', { subject: share.subject }), share.text].filter(Boolean).join('\n')
    : share.chat ? tr('Chat with {name}', { name: share.chat }) : copyText;
  document.getElementById('share-preview').textContent = preview;

  const section = (text) => {
    const h = document.createElement('div');
    h.className = 'share-section';
    h.textContent = text;
    return h;
  };
  const rows = [];
  if (bestAccounts.length) {
    if (others.length) rows.push(section(email ? tr('Your email accounts') : tr('Your {service} accounts', { service: where })));
    rows.push(...bestAccounts.map((a) => shareRow(a, share)));
  } else if (where) {
    const none = document.createElement('div');
    none.className = 'share-empty';
    none.textContent = email ? tr('You haven\u2019t added an email account.') : tr('You haven\u2019t added a {service} account.', { service: where });
    rows.push(none);
  }
  if (others.length) {
    if (where) rows.push(section(tr('Other accounts')));
    rows.push(...others.map((a) => shareRow(a, share)));
  }
  shareList.replaceChildren(...rows);

  const link = share.link || '';
  document.getElementById('share-copy').hidden = !copyText;
  shareExternal.textContent = !link ? ''
    : /^https?:/.test(link) ? tr('Open in browser')
    : /^mailto:/.test(link) ? tr('Open in mail app')
    : tr('Open in other app');
  if (!shareDlg.open) shareDlg.showModal();
  const first = shareList.querySelector('.share-item');
  if (first) first.focus();
}

function shareWith(acc, share) {
  shareDlg.close();
  const target = shareTarget(acc, share);
  const wasAsleep = asleep.has(acc.id);
  if (wasAsleep) wakeView(acc.id, target || undefined); // loads the message straight away
  const wv = views[acc.id];
  if (!wv) return;
  activate(acc.id);
  window.api.focusWindow();
  if (!target) {
    window.api.copyText(shareCopyText(share));
    toast(tr('Message copied. Open a chat in {name} and paste it ({shortcut}).', { name: acc.name, shortcut: platform === 'darwin' ? '⌘V' : 'Ctrl+V' }));
    return;
  }
  if (wasAsleep) return;
  let now = '';
  try { now = wv.getURL(); } catch {}
  const strip = (u) => u.split('#')[0];
  if (target.includes('#') && strip(now) === strip(target)) {
    // Same page with a new #address (Telegram): it's read when the page starts, so reload.
    const hash = target.slice(target.indexOf('#'));
    wv.executeJavaScript(`location.hash = ${JSON.stringify(hash)}; location.reload();`).catch(() => {});
  } else {
    wv.loadURL(target).catch(() => {});
  }
}

document.getElementById('share-close').onclick = () => shareDlg.close();
document.getElementById('share-cancel').onclick = () => shareDlg.close();
document.getElementById('share-copy').onclick = () => {
  if (!pendingShare) return;
  window.api.copyText(shareCopyText(pendingShare));
  shareDlg.close();
  toast(tr('Message copied.'));
};
shareExternal.onclick = () => {
  if (pendingShare && pendingShare.link) window.api.openLink(pendingShare.link);
  shareDlg.close();
};
shareDlg.addEventListener('click', (e) => { if (e.target === shareDlg) shareDlg.close(); });
window.api.on('share', openSharePicker);

// ---------- updates ----------
// The button at the bottom of the sidebar: "Update" when a new version is out,
// a progress ring while it downloads, then "Restart" to install it. Right-click
// it for what's new or to skip the version. Nothing pops up over the chats.
const updateBtn = document.getElementById('update');
const updateFace = updateBtn.querySelector('.update-face');
const updateLabel = updateBtn.querySelector('.update-label');
const ringFill = updateBtn.querySelector('.ring-fill');
const RING = 2 * Math.PI * 9;
ringFill.style.strokeDasharray = String(RING);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
let updateState = { phase: 'idle' };

function renderUpdate(state) {
  const prev = updateState.phase;
  updateState = state;
  const { phase, version: v, percent = 0, inBrowser, error, preparing } = state;
  updateBtn.hidden = phase === 'idle';
  if (phase === 'idle') return;
  updateBtn.dataset.phase = phase;
  updateBtn.dataset.preparing = String(Boolean(preparing));
  const busy = phase === 'installing' || (phase === 'downloading' && preparing);
  updateBtn.setAttribute('aria-disabled', String(busy));
  updateLabel.textContent = {
    available: tr('Update'), downloading: preparing ? tr('Checking') : `${percent}%`, paused: tr('Paused'), ready: tr('Restart'), installing: tr('Restart'), failed: tr('Retry'),
  }[phase];
  const at = { version: v, percent };
  const title = {
    available: inBrowser ? tr('InboxHub {version} is available. Click to download it.', at) : tr('InboxHub {version} is available. Click to update.', at),
    downloading: preparing ? tr('Checking InboxHub {version} before installing it…', at) : tr('Downloading InboxHub {version}… {percent}%. Click to pause.', at),
    paused: tr('The InboxHub {version} download is paused at {percent}%. Click to continue.', at),
    ready: tr('InboxHub {version} is ready. Click to restart and update.', at),
    installing: tr('Installing InboxHub {version}…', at),
    failed: tr('The update didn’t finish: {error}. Click to try again.', { error: String(error || tr('unknown problem')).replace(/\.$/, '') }),
  }[phase];
  updateBtn.title = busy ? title : `${title}\n${tr('Right-click for what’s new.')}`;
  updateBtn.setAttribute('aria-label', title);
  // Checking: a short arc that spins, since there's no percentage to show.
  const filled = preparing ? 0.28 : Math.max(0, Math.min(100, percent)) / 100;
  ringFill.style.strokeDashoffset = String(RING * (1 - filled));
  if (prev === phase || prev === 'idle' || reducedMotion.matches) return;
  // A new step: the content settles in instead of swapping abruptly.
  updateFace.animate([{ opacity: 0.35, filter: 'blur(2px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 200, easing: EASE_OUT });
  // Ready is the moment to act: one small pop, once.
  if (phase === 'ready') {
    updateBtn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 360, easing: EASE_OUT });
  }
}

updateBtn.onclick = () => {
  const { phase } = updateState;
  if (phase === 'available' || phase === 'failed' || phase === 'paused') window.api.startUpdate();
  else if (phase === 'downloading' && !updateState.preparing) window.api.pauseUpdate();
  else if (phase === 'ready') window.api.restartToUpdate();
};
updateBtn.oncontextmenu = (e) => {
  e.preventDefault();
  const { phase, version } = updateState;
  if (phase === 'idle') return;
  const items = [{ label: tr('What’s new in {version}', { version }), icon: 'notes', run: () => window.api.updateNotes() }];
  if (phase === 'ready') items.push({ label: tr('Restart to update'), icon: 'reload', run: () => window.api.restartToUpdate() });
  if (phase === 'downloading' && !updateState.preparing) items.push({ label: tr('Pause download'), icon: 'pause', run: () => window.api.pauseUpdate() });
  if (phase === 'paused') items.push({ label: tr('Resume download'), icon: 'resume', run: () => window.api.startUpdate() });
  if (phase === 'available' || phase === 'failed' || phase === 'paused' || phase === 'ready') {
    items.push({ type: 'separator' }, { label: tr('Skip this version'), icon: 'skip', run: () => window.api.skipUpdate() });
  }
  MenuUI.open(items, { x: e.clientX, y: e.clientY }, { label: tr('Update') });
};
window.api.on('update-state', renderUpdate);
window.api.on('update-note', (text) => toast(text));
window.api.updateState().then(renderUpdate);

// ---------- help ----------
const helpDlg = document.getElementById('help-dlg');
function showHelp() {
  MenuUI.close();
  const dev = appInfo.developer;
  document.getElementById('help-version').textContent = appInfo.version ? tr('Version {version}', { version: appInfo.version }) : '';
  if (dev) {
    const mail = document.getElementById('help-mail');
    mail.href = `mailto:${dev.email}?subject=${encodeURIComponent(tr('InboxHub help'))}`;
    mail.textContent = dev.email;
    document.getElementById('help-issues').href = dev.issues;
    document.getElementById('help-linkedin').href = dev.linkedin;
    const link = document.getElementById('help-dev');
    link.href = dev.github;
    link.textContent = dev.name;
  }
  if (!helpDlg.open) helpDlg.showModal();
}
document.getElementById('help-close').onclick = () => helpDlg.close();
document.getElementById('help-share').onclick = (e) => {
  e.preventDefault();
  helpDlg.close();
  window.api.shareApp();
};
// The answer shows at the bottom of the window, so the help window makes way.
document.getElementById('help-updates').onclick = () => {
  helpDlg.close();
  window.api.checkUpdates();
};
// Clicking the dimmed area around the help window closes it.
helpDlg.addEventListener('click', (e) => { if (e.target === helpDlg) helpDlg.close(); });
window.api.on('show-help', showHelp);

// ---------- mute all notifications ----------
const muteAllBtn = document.getElementById('mute-all');

function showMuteAll(next) {
  muteAll = Boolean(next);
  muteAllBtn.innerHTML = muteAll ? BELL_OFF : BELL; // static SVG defined above
  muteAllBtn.classList.toggle('on', muteAll);
  muteAllBtn.title = muteAll
    ? tr('All notifications are muted \u2014 click to turn them back on')
    : tr('Mute all notifications');
  muteAllBtn.setAttribute('aria-label', muteAllBtn.title);
  muteAllBtn.setAttribute('aria-pressed', String(muteAll));
  document.body.classList.toggle('all-muted', muteAll);
  accounts.forEach(sendMuteState);
}

muteAllBtn.onclick = () => {
  showMuteAll(!muteAll);
  window.api.setMuteAll(muteAll);
  toast(muteAll ? tr('All notifications muted. Calls still come through.') : tr('Notifications are on again.'));
};
window.api.on('mute-all', (muted) => {
  if (muted !== muteAll) toast(muted ? tr('All notifications muted. Calls still come through.') : tr('Notifications are on again.'));
  showMuteAll(muted);
});
window.api.on('shake-on-message', (on) => { shakeOn = Boolean(on); });

// ---------- theme ----------
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2v16a8 8 0 0 1 0-16Z"/></svg>',
  light: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0-5 1 3h-2l1-3Zm0 20-1-3h2l-1 3ZM2 12l3-1v2l-3-1Zm20 0-3 1v-2l3 1ZM4.9 4.9l2.8 1.4-1.4 1.4-1.4-2.8Zm14.2 14.2-2.8-1.4 1.4-1.4 1.4 2.8Zm0-14.2-1.4 2.8-1.4-1.4 2.8-1.4ZM4.9 19.1l1.4-2.8 1.4 1.4-2.8 1.4Z"/></svg>',
  dark: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.7 14.6A8.5 8.5 0 0 1 9.4 3.3 9 9 0 1 0 20.7 14.6Z"/></svg>',
};
const THEME_NAMES = { system: trKey('System'), light: trKey('Light'), dark: trKey('Dark') };
const THEME_ORDER = ['system', 'light', 'dark'];
const themeBtn = document.getElementById('theme');
let theme = 'system';

function showTheme(next) {
  theme = THEME_ORDER.includes(next) ? next : 'system';
  const after = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
  themeBtn.innerHTML = THEME_ICONS[theme]; // static SVG defined above
  themeBtn.title = tr('Theme: {theme} — click for {next}', { theme: tr(THEME_NAMES[theme]), next: tr(THEME_NAMES[after]) });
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
  // A sleeping account wakes and shows itself, but the call popup's button has nothing to press there.
  if (action === 'answer' || action === 'open') activate(accountId);
  if (!views[accountId]) return;
  if (action === 'answer' || action === 'decline') {
    try { views[accountId].send('chat-mgr:call-action', action); } catch {}
  }
});
// Clicks and replies on the notifications the app showed for a chat.
// `load` says which load of the page showed it (see webview-preload.js).
window.api.on('notify-click', ({ accountId, id, load }) => {
  // A page that slept since then doesn't know the notification any more: just open the account.
  const wasAsleep = asleep.has(accountId);
  inboxOpened(accountId, { id, load });
  activate(accountId);
  if (wasAsleep) return;
  try { views[accountId]?.send('chat-mgr:notify-click', { id, load }); } catch {}
});
const noteReplies = new Map(); // reply on its way -> its text, kept until the page says how it went
window.api.on('notify-reply', ({ accountId, id, load, text }) => {
  if (asleep.has(accountId)) {
    // Which chat it was for is gone with the page, so never guess: keep the text for you to paste.
    activate(accountId);
    window.api.focusWindow();
    window.api.copyText(text);
    toast(tr('This account was asleep, so your reply wasn\u2019t sent. It\u2019s copied: open the chat and paste it.'));
    return;
  }
  lastUsed[accountId] = Date.now(); // don't fall asleep while sending it
  noteReplies.set(`${accountId}:${load}:${id}`, text);
  if (noteReplies.size > 20) noteReplies.delete(noteReplies.keys().next().value);
  try { views[accountId]?.send('chat-mgr:notify-reply', { id, load, text }); } catch {}
});
// Unlocked (app-lock.js): carry on typing in the account that is open.
window.api.on('unlocked', () => {
  if (!isPageOpen() && !document.querySelector('dialog[open]')) focusAccount();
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
  shakeOn = data.shakeOnMessage !== false;
  workHours = data.settings.workHours;
  Settings.update(data.settings);
  updateLocks(data.settings);
  savedReplies = data.settings.savedReplies;
  siteNotify = data.siteNotify;
  recentIds = data.recent;
  sleepExplained = data.sleepExplained;
  const first = accounts.find((a) => a.id === recentIds[0]) || accounts[0];
  accounts.forEach((acc) => (acc.sleep === true && acc !== first ? startAsleep(acc) : createView(acc)));
  showMuteAll(data.muteAll);
  // The accounts open all the same, even when the file can't be written now.
  await persist().catch((err) => { console.error(err); toast(tr(NOT_SAVED)); });
  if (first) activate(first.id);
  else openAddPage();
  offerAgentGuide(); // agent-guide.js
})();
