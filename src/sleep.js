// Sleeping accounts: the page is unloaded to free its memory and loads again
// when the account is opened. The sign-in stays. An account sleeps by itself
// only when "Sleep when not used" is on in its right-click menu, because
// nothing can reach it meanwhile: no messages, no calls.
// Loaded before renderer.js and uses its accounts, views and dialogs.
const SLEEP_AFTER_MS = 15 * 60 * 1000;
const SLEEP_CHECK_MS = 60 * 1000;
// Going through the accounts with Ctrl+Tab wakes only the one you stop at.
const WAKE_DELAY_MS = 400;
const MOON = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.7 14.6A8.5 8.5 0 0 1 9.4 3.3 9 9 0 1 0 20.7 14.6Z"/></svg>';

const asleep = new Set(); // ids of accounts without a page (they have no views[id])
const lastUsed = {}; // id -> when the account was last on screen, or last found busy
const wakingEls = {}; // id -> the "Waking up" notice over the page
let wakeTimer = null;
let sleepExplained = false; // what sleeping means has been said once (settings.json)

// What sleep-check.js found.
const BUSY_TEXT = {
  ringing: trKey('This account has a call coming in.'),
  call: trKey('This account is in a call, or using the microphone, the camera or screen sharing.'),
  audio: trKey('This account is playing sound.'),
  window: trKey('This account has a window of its own open.'),
  transfer: trKey('This account is sending or downloading a file.'),
  'sign-in': trKey('This account is signing in.'),
  text: trKey('This account has text that hasn\u2019t been sent, which may be lost.'),
  loading: trKey('This account is still loading.'),
  unknown: trKey('This account isn\u2019t responding, so it may be in the middle of something.'),
};

const SLEEP_NOTE = trKey('While it sleeps, it can\u2019t receive messages or calls, and you get no notifications from it. You stay signed in, and it loads again when you open it.');

// ---------- going to sleep ----------
function unloadView(id) {
  const acc = accounts.find((a) => a.id === id);
  const wv = views[id];
  if (!acc || !wv) return;
  asleep.add(id);
  delete views[id]; // first, so that anything the page still says is ignored
  clearProblem(id);
  removeWaking(id);
  wv.remove();
  inboxPageGone(id); // its messages can no longer be opened or answered from the Inbox
  window.api.callEnded(id); // nobody is left to answer the call popup
  delete unreadBySource[id];
  delete quietUntil[id];
  // The last count, to show it after a restart as well.
  if (unread[id]) {
    acc.asleepUnread = unread[id];
    persist();
  }
  renderTabs();
}

async function sleepIdleAccounts(now = Date.now()) {
  for (const { id } of accounts.filter((a) => a.sleep)) {
    // Looked up again after every wait: the account may have been opened or removed.
    const canSleep = (wv) => {
      const acc = accounts.find((a) => a.id === id);
      return acc && acc.sleep && wv && views[id] === wv && id !== activeId && !loadProblem[id] && now - lastUsed[id] >= SLEEP_AFTER_MS;
    };
    const wv = views[id];
    if (!canSleep(wv)) continue;
    const busy = await window.api.busyWith(id);
    if (!canSleep(wv)) continue;
    // A call or a song counts as use: the 15 minutes start again.
    if (busy.length) lastUsed[id] = Date.now();
    else unloadView(id);
  }
}
setInterval(sleepIdleAccounts, SLEEP_CHECK_MS);

// ---------- waking up ----------
function removeWaking(id) {
  wakingEls[id]?.remove();
  delete wakingEls[id];
}

function showWaking(acc) {
  if (wakingEls[acc.id]) return;
  const el = document.createElement('div');
  el.className = 'waking';
  el.setAttribute('role', 'status');
  const moon = document.createElement('div');
  moon.className = 'waking-moon';
  moon.innerHTML = MOON; // static SVG defined above
  const text = document.createElement('p');
  text.textContent = tr('Waking up {name}\u2026', { name: acc.name });
  el.append(moon, text);
  viewsEl.appendChild(el);
  wakingEls[acc.id] = el;
}

// url: a page to open instead of the service's usual one (a share).
function wakeView(id, url) {
  const acc = accounts.find((a) => a.id === id);
  if (!acc || !asleep.delete(id)) return;
  createView(acc, url);
  if ('asleepUnread' in acc) {
    delete acc.asleepUnread;
    persist();
  }
  const wv = views[id];
  showWaking(acc);
  wv.addEventListener('dom-ready', () => {
    if (views[id] !== wv) return;
    if (wakingEls[id]) {
      removeWaking(id);
      // The page couldn't take the keyboard until now.
      if (id === activeId && !isPageOpen() && !document.querySelector('dialog[open]')) focusAccount();
    }
    // The count from before the sleep makes way for the page's own. A page
    // that reports none by the time it has settled has nothing unread.
    setTimeout(() => {
      if (views[id] !== wv || loadProblem[id] || unreadBySource[id] || !unread[id]) return;
      unread[id] = 0;
      renderTabs();
    }, LOAD_QUIET_MS);
  });
  renderTabs();
}

// Called by activate() when another account comes on screen.
function sleepOnSwitch(id, previousId, delayWake) {
  const now = Date.now();
  if (views[previousId]) lastUsed[previousId] = now;
  lastUsed[id] = now;
  clearTimeout(wakeTimer);
  if (asleep.has(id)) {
    if (delayWake) {
      showWaking(accounts.find((a) => a.id === id));
      wakeTimer = setTimeout(() => { if (activeId === id && !isPageOpen()) activate(id); }, WAKE_DELAY_MS);
    } else {
      wakeView(id);
    }
  }
  for (const [other, el] of Object.entries(wakingEls)) {
    if (other !== id && asleep.has(other)) removeWaking(other); // passed by with Ctrl+Tab
    else el.classList.toggle('active', other === id);
  }
}

// At start: accounts with the option on stay asleep until you open them.
function startAsleep(acc) {
  asleep.add(acc.id);
  const count = acc.asleepUnread;
  if (Number.isInteger(count) && count >= -1) unread[acc.id] = count;
}

function forgetSleep(id) {
  asleep.delete(id);
  delete lastUsed[id];
  removeWaking(id);
}

// ---------- the account's right-click menu ----------
async function explainSleep(title, text, okLabel) {
  if (!(await ask({ title, text: `${text}\n\n${tr(SLEEP_NOTE)}`, okLabel }))) return false;
  sleepExplained = true;
  window.api.sleepExplained();
  return true;
}

async function setSleep(acc, on) {
  if (on && !sleepExplained) {
    const text = tr('After {n} minutes without being opened, its page is unloaded to free memory.', { n: SLEEP_AFTER_MS / 60000 });
    if (!(await explainSleep(tr('Let \u201c{name}\u201d sleep when not used?', { name: acc.name }), text, tr('Turn on')))) return;
  } else if (on) {
    toast(tr('\u201c{name}\u201d will sleep when not used. It can\u2019t receive messages or calls while it sleeps.', { name: acc.name }));
  }
  if (on) acc.sleep = true;
  else delete acc.sleep;
  await persist();
  // Without the option, the account has to be there for messages again.
  if (!on) wakeView(acc.id);
}

async function sleepNow(acc) {
  const { id } = acc;
  if (!sleepExplained && !(await explainSleep(tr('Put \u201c{name}\u201d to sleep?', { name: acc.name }), tr('Its page is unloaded to free memory.'), tr('Put to sleep')))) return;
  if (!views[id]) return;
  const busy = loadProblem[id] ? [] : await window.api.busyWith(id);
  if (busy.length) {
    const res = await ask({
      title: tr('Put \u201c{name}\u201d to sleep anyway?', { name: acc.name }),
      text: tr(BUSY_TEXT[busy[0]] || BUSY_TEXT.unknown),
      okLabel: tr('Put to sleep'),
      danger: true,
    });
    if (!res) return;
  }
  if (!views[id]) return;
  if (id === activeId) {
    // Something has to be on screen: the last used account that is awake, or else any other.
    const others = SWITCHING.findAccounts(accounts.filter((a) => a.id !== id), '', recentIds);
    const next = others.find((a) => views[a.id]) || others[0];
    if (!next) return;
    if (isPageOpen()) activeId = next.id; // the one to go back to
    else activate(next.id);
  }
  unloadView(id);
}

function sleepMenuItems(acc) {
  const items = [{ label: tr('Sleep when not used'), type: 'checkbox', checked: acc.sleep === true, run: () => setSleep(acc, !acc.sleep) }];
  if (asleep.has(acc.id)) {
    items.push({ label: tr('Wake up'), icon: 'wake', run: () => { lastUsed[acc.id] = Date.now(); wakeView(acc.id); } });
  } else if (accounts.length > 1) {
    items.push({ label: tr('Put to sleep now'), icon: 'sleep', run: () => sleepNow(acc) });
  }
  return items;
}
