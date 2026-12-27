// The quick switcher: a search box over the window that lists your accounts.
// Ctrl/Cmd+P opens it from anywhere; Ctrl/Cmd+K does too, unless the page has
// its own use for it. Loaded before renderer.js and uses its accounts.
const switcherDlg = document.getElementById('switcher');
const switcherInput = document.getElementById('switcher-input');
const switcherList = document.getElementById('switcher-list');
const switcherEmpty = document.getElementById('switcher-empty');
let recentIds = []; // account ids, the last used first (kept in settings.json)
let switcherPick = 0; // the highlighted line

const unreadText = (n) => (n > 0 ? (n > 99 ? '99+' : String(n)) : '');

function switcherMark(cls, svg) {
  const el = document.createElement('span');
  el.className = `switcher-mark ${cls}`;
  el.innerHTML = svg; // static SVG from renderer.js or sleep.js
  return el;
}

function switcherRow(acc, i) {
  const svc = serviceOf(acc);
  const n = unread[acc.id] || 0;
  const muted = isMuted(acc);
  const row = document.createElement('div');
  row.className = 'switcher-item' + (muted ? ' muted' : '');
  row.id = `switcher-item-${i}`;
  row.dataset.id = acc.id;
  row.setAttribute('role', 'option');

  const avatar = document.createElement('span');
  avatar.className = 'switcher-avatar';
  avatar.style.background = acc.color;
  avatar.append(initials(acc.name));
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.style.background = svc.color;
  kind.innerHTML = svc.icon; // static SVG from services.js
  avatar.appendChild(kind);

  const label = document.createElement('span');
  label.className = 'switcher-label';
  const name = document.createElement('span');
  name.className = 'switcher-name';
  // Arabic and English names each read in their own direction, in one column.
  const text = document.createElement('bdi');
  text.textContent = acc.name;
  name.append(text);
  const about = document.createElement('span');
  about.className = 'switcher-about';
  about.textContent = [serviceName(acc), acc.group].filter(Boolean).map(isolate).join(' \u00b7 ');
  label.append(name, about);
  row.append(avatar, label);

  if (acc.id === activeId && !isPageOpen()) {
    const open = document.createElement('span');
    open.className = 'switcher-open';
    open.textContent = tr('Open now');
    row.append(open);
  }
  if (asleep.has(acc.id)) row.append(switcherMark('asleep', MOON));
  if (isAccountLocked(acc.id)) row.append(switcherMark('locked', PADLOCK));
  if (muted) row.append(switcherMark('mute', BELL_OFF));
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = unreadText(n);
  badge.classList.toggle('dot', n < 0);
  row.append(badge);

  row.setAttribute('aria-label', [
    acc.name, serviceName(acc), acc.group,
    n > 0 ? tr('{n} unread', { n }) : n < 0 ? tr('unread') : '',
    muted ? tr('muted') : '', asleep.has(acc.id) ? tr('asleep') : '', isAccountLocked(acc.id) ? tr('locked') : '', acc.id === activeId ? tr('open now') : '',
  ].filter(Boolean).join(tr(', ')));
  row.onclick = () => pickAccount(acc.id);
  row.onmousemove = () => highlight(i, { scroll: false });
  return row;
}

function highlight(i, { scroll = true } = {}) {
  const rows = [...switcherList.children];
  switcherPick = rows.length ? (i + rows.length) % rows.length : 0;
  rows.forEach((row, at) => row.setAttribute('aria-selected', String(at === switcherPick)));
  const row = rows[switcherPick];
  if (!row) return switcherInput.removeAttribute('aria-activedescendant');
  switcherInput.setAttribute('aria-activedescendant', row.id);
  if (scroll) row.scrollIntoView({ block: 'nearest' });
}

function renderSwitcher() {
  const items = accounts.map((a) => ({ id: a.id, name: a.name, service: `${a.service} ${serviceOf(a).label} ${serviceName(a)}`, group: a.group }));
  const found = SWITCHING.findAccounts(items, switcherInput.value, recentIds);
  switcherList.replaceChildren(...found.map((item, i) => switcherRow(accounts.find((a) => a.id === item.id), i)));
  switcherEmpty.hidden = found.length > 0;
  // Before you type, the open account is first and the one before it is
  // highlighted, so Enter goes back and forth between two accounts.
  const startAt = !switcherInput.value.trim() && found.length > 1 && found[0].id === activeId && !isPageOpen() ? 1 : 0;
  highlight(startAt);
}

function openSwitcher() {
  if (switcherDlg.open) return highlight(switcherPick + 1); // pressed again: the next one
  if (!accounts.length || document.querySelector('dialog[open]')) return;
  MenuUI.close();
  switcherInput.value = '';
  renderSwitcher();
  switcherDlg.showModal();
  switcherInput.focus();
}

function pickAccount(id) {
  switcherDlg.close();
  activate(id);
}

switcherInput.addEventListener('input', renderSwitcher);
switcherInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return; // Enter and arrows belong to the input method then
  if (e.key === 'ArrowDown') highlight(switcherPick + 1);
  else if (e.key === 'ArrowUp') highlight(switcherPick - 1);
  else if (e.key === 'Enter') {
    const row = switcherList.children[switcherPick];
    if (row) pickAccount(row.dataset.id);
  } else return;
  e.preventDefault();
});
// Esc closes it (as any dialog) and must not also close the Add account page behind it.
switcherDlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });
switcherList.addEventListener('mousedown', (e) => e.preventDefault()); // the search box keeps the keyboard
switcherDlg.addEventListener('click', (e) => { if (e.target === switcherDlg) switcherDlg.close(); });
// Closed without choosing: carry on typing in the account that is open.
switcherDlg.addEventListener('close', () => {
  if (document.activeElement === document.body && !isPageOpen()) focusAccount();
});
window.api.on('switcher', openSwitcher);

// ---------- next and previous account ----------
function switchBy(step) {
  if (!accounts.length || document.querySelector('dialog[open]')) return;
  const at = accounts.findIndex((a) => a.id === activeId);
  activate(accounts[(at + step + accounts.length) % accounts.length].id, { delayWake: true });
}
window.api.on('switch-by', (step) => switchBy(step < 0 ? -1 : 1));
