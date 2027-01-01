// Accounts locked by themselves: in place of the page, a form asks for the PIN of
// the app lock. The page keeps running behind it. app-lock.js checks the PIN and
// keeps the list; this shows it. Loaded before renderer.js and uses its accounts.
const PADLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17 10V8A5 5 0 0 0 7 8v2a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2ZM9 8a3 3 0 0 1 6 0v2H9V8Z"/></svg>';

let lockedAccounts = new Set(); // ids
let lockHasPin = false;
const isAccountLocked = (id) => lockedAccounts.has(id);

// ---------- the form ----------
const accountLock = document.createElement('form');
accountLock.className = 'account-lock';
accountLock.hidden = true;
accountLock.innerHTML = `<div class="account-lock-icon">${PADLOCK}</div>
  <h2></h2><p></p>
  <input type="password" autocomplete="off" maxlength="200" />
  <button class="primary"></button>
  <p class="account-lock-message" role="alert"></p>`; // static; the words are filled in below
const accountLockPin = accountLock.querySelector('input');
const accountLockMessage = accountLock.querySelector('.account-lock-message');
let accountLockShown = null; // the account the form is for
let accountLockBusy = false;
document.getElementById('views').appendChild(accountLock);

// Called by renderTabs(), so whenever something else comes on screen.
function renderAccountLock() {
  const acc = isPageOpen() || !isAccountLocked(activeId) ? null : accounts.find((a) => a.id === activeId);
  accountLock.hidden = !acc;
  if (accountLockShown !== (acc ? acc.id : null)) {
    accountLockShown = acc ? acc.id : null;
    accountLockPin.value = '';
    accountLockMessage.textContent = '';
  }
  if (!acc) return;
  accountLock.querySelector('h2').textContent = tr('\u201c{name}\u201d is locked', { name: acc.name });
  accountLock.querySelector('p').textContent = tr('It still receives messages and calls.');
  accountLock.querySelector('button').textContent = tr('Unlock');
  accountLockPin.placeholder = tr('PIN or passphrase');
  accountLockPin.setAttribute('aria-label', accountLockPin.placeholder);
}

accountLock.onsubmit = async (e) => {
  e.preventDefault();
  const id = accountLockShown;
  if (accountLockBusy || !id || !accountLockPin.value) return;
  accountLockBusy = true;
  accountLockMessage.textContent = '';
  const { ok, waitMs } = await window.api.unlockAccount(id, accountLockPin.value).catch(() => ({ ok: false, waitMs: 0 }));
  accountLockBusy = false;
  if (ok || accountLockShown !== id) return; // unlocked: the new settings have arrived or are on their way
  accountLockPin.value = '';
  accountLockMessage.textContent = waitMs ? I18N.tooManyTries(waitMs) : tr('That isn\u2019t the right PIN.');
  accountLockPin.focus();
};

// The keyboard goes to the open account, or to its PIN.
function focusAccount() {
  if (isPageOpen()) return;
  if (isAccountLocked(activeId)) accountLockPin.focus();
  else try { views[activeId]?.focus(); } catch {}
}

// ---------- locked and unlocked ----------
// view: the settings from the main process.
function updateLocks({ hasPin, lockedAccounts: ids }) {
  const before = lockedAccounts;
  lockHasPin = hasPin;
  lockedAccounts = new Set(ids);
  if (before.size === lockedAccounts.size && ids.every((id) => before.has(id))) return;
  if (!accounts.length || !activeId) return; // starting up
  renderTabs();
  renderReport(); // what the AI said about a locked account goes out of sight
  renderAsk();
  if (isPageOpen() || before.has(activeId) === isAccountLocked(activeId)) return;
  views[activeId]?.classList.toggle('active', !isAccountLocked(activeId));
  if (isAccountLocked(activeId)) repliesDlg.close(); // it was opened to write in this account
  if (!document.querySelector('dialog[open]')) focusAccount();
}
window.api.on('settings', updateLocks);

function lockAccounts(list) {
  if (lockHasPin) return window.api.lockAccounts(list.map((a) => a.id));
  Settings.open('privacy');
  toast(tr('To lock an account, set a PIN first.'));
}

// In the account's right-click menu.
function lockMenuItems(acc) {
  const all = {
    label: tr('All accounts'),
    icon: 'lock',
    accel: platform === 'darwin' ? '\u2318L' : 'Ctrl+L',
    run: () => (lockHasPin ? window.api.lockNow() : lockAccounts([])),
  };
  const group = acc.group && accounts.filter((a) => a.group === acc.group);
  return [
    ...(isAccountLocked(acc.id) ? [{ label: tr('Unlock\u2026'), icon: 'unlock', run: () => activate(acc.id) }] : []),
    {
      label: tr('Lock'),
      icon: 'lock',
      submenu: [
        ...(isAccountLocked(acc.id) ? [] : [{ label: tr('This account'), icon: 'lock', run: () => lockAccounts([acc]) }]),
        ...(group ? [{ label: tr('Group \u201c{group}\u201d', { group: acc.group }), icon: 'group', run: () => lockAccounts(group) }] : []),
        all,
      ],
    },
  ];
}
