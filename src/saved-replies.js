// Saved replies in the window: their section on the Settings page, and the
// list that Ctrl/Cmd+; opens over an account or over a reply in the Inbox.
// The text only ever goes into the box; sending it is up to you.
// Loaded before renderer.js.
let savedReplies = []; // [{ title, text }], as the settings have them
const REPLY_KEYS = navigator.platform.startsWith('Mac') ? '\u2318;' : 'Ctrl+;';

// ---------- Settings ----------
Settings.addSection({
  id: 'replies',
  title: trKey('Saved replies'),
  order: 40,
  build(body) {
    const { el } = Settings;
    const { MAX_REPLIES, MAX_TITLE, MAX_TEXT } = REPLIES;
    body.append(el('p', 'set-intro', tr('Texts you use often, ready in every account. Press {shortcut} while you write a message, or right-click the message box and choose {command}. InboxHub never sends them by itself.', { shortcut: REPLY_KEYS, command: tr('Insert Saved Reply') })));
    const list = el('ol', 'reply-list');
    const live = el('p', 'inbox-sr');
    live.setAttribute('role', 'status');
    const add = Settings.action(tr('Add a saved reply'), () => edit(-1));
    const full = el('span', 'set-hint', tr('You have {n} saved replies, which is the most there can be.', { n: MAX_REPLIES }));
    const bottom = el('div', 'set-actions');
    bottom.append(add, full);
    body.append(list, bottom, live);

    let editing = null; // { at, form }: at -1 is a new one
    let shown = '';

    const save = (next) => {
      savedReplies = next;
      window.api.setSetting('savedReplies', next);
      render();
    };
    const focusOn = (at, what) => list.children[at]?.querySelector(`[data-do="${what}"]:not(:disabled), [data-do="edit"]`)?.focus();

    function move(at, step) {
      const next = [...savedReplies];
      const [one] = next.splice(at, 1);
      next.splice(at + step, 0, one);
      save(next);
      live.textContent = tr('{title}, now {n} of {total}', { title: one.title, n: at + step + 1, total: next.length });
      focusOn(at + step, step < 0 ? 'up' : 'down');
    }

    async function remove(at) {
      const one = savedReplies[at];
      const res = await ask({ title: tr('Delete \u201c{title}\u201d?', { title: one.title }), text: tr('The saved reply is deleted. Messages you sent with it stay.'), okLabel: tr('Delete'), danger: true });
      if (!res || savedReplies[at] !== one) return;
      save(savedReplies.filter((r) => r !== one));
      if (savedReplies.length) focusOn(Math.min(at, savedReplies.length - 1), 'edit');
      else add.focus();
    }

    function edit(at) {
      const one = at >= 0 ? savedReplies[at] : { title: '', text: '' };
      const form = el('form', 'reply-form');
      const field = (label, control, max) => {
        const wrap = el('label', 'reply-field');
        control.maxLength = max;
        control.dir = 'auto';
        wrap.append(el('span', '', label), control);
        return wrap;
      };
      const title = el('input');
      title.type = 'text';
      title.value = one.title;
      title.placeholder = tr('For example: Thanks, I\u2019ll get back to you');
      const text = el('textarea');
      text.rows = 6;
      text.value = one.text;
      const count = el('span', 'set-hint reply-count');
      const ok = Settings.action(tr('Save'), () => {}, 'primary');
      ok.type = 'submit';
      const check = () => {
        ok.disabled = !text.value.trim();
        count.textContent = text.value.length > MAX_TEXT * 0.8 ? tr('{n} of {total} characters', { n: text.value.length, total: MAX_TEXT }) : '';
      };
      text.oninput = check;
      check();
      const close = () => {
        editing = null;
        render(true);
        if (at >= 0) focusOn(at, 'edit');
        else add.focus();
      };
      form.onsubmit = (e) => {
        e.preventDefault();
        const reply = REPLIES.cleanReply({ title: title.value, text: text.value });
        if (!reply) return;
        editing = null;
        // Changed elsewhere meanwhile (a restored backup): then this is a new one.
        const where = savedReplies.indexOf(one);
        if (where < 0 && savedReplies.length >= MAX_REPLIES) return render(true);
        save(where >= 0 ? savedReplies.with(where, reply) : [...savedReplies, reply]);
        focusOn(where >= 0 ? where : savedReplies.length - 1, 'edit');
      };
      form.onkeydown = (e) => {
        if (e.key !== 'Escape' || e.isComposing) return;
        e.stopPropagation(); // Esc leaves the form, not the whole page
        close();
      };
      const actions = el('div', 'set-actions');
      actions.append(ok, Settings.action(tr('Cancel'), close), count);
      form.append(field(tr('Title'), title, MAX_TITLE), field(tr('Text'), text, MAX_TEXT), actions);
      editing = { at, form };
      render(true);
      title.focus();
      form.scrollIntoView({ block: 'nearest' });
    }

    function line(reply, at) {
      const li = el('li', 'reply-row');
      if (editing && editing.at === at) {
        li.append(editing.form);
        return li;
      }
      const text = el('div', 'set-text');
      const name = el('span', 'set-label', reply.title);
      const start = el('p', 'set-hint reply-start', reply.text);
      name.dir = start.dir = 'auto';
      text.append(name, start);
      const button = (what, label, mark, run, disabled = false) => {
        const b = Settings.action(mark, run);
        b.dataset.do = what;
        b.title = label;
        b.setAttribute('aria-label', tr('{name}: {note}', { name: label, note: reply.title }));
        b.disabled = disabled;
        return b;
      };
      const actions = el('div', 'reply-actions');
      actions.append(
        button('up', tr('Move up'), '\u2191', () => move(at, -1), at === 0),
        button('down', tr('Move down'), '\u2193', () => move(at, 1), at === savedReplies.length - 1),
        button('edit', tr('Edit'), tr('Edit'), () => edit(at)),
        button('delete', tr('Delete'), tr('Delete'), () => remove(at)),
      );
      actions.querySelectorAll('button').forEach((b) => { b.disabled ||= Boolean(editing); });
      li.append(text, actions);
      return li;
    }

    // Settings are sent again for many reasons; only a changed list is redrawn.
    function render(always = false) {
      const now = JSON.stringify(savedReplies);
      if (!always && shown === now) return;
      if (editing && editing.at >= savedReplies.length) editing.at = -1; // a shorter list came in: show it as a new one
      shown = now;
      list.replaceChildren(...savedReplies.map(line));
      if (editing && editing.at < 0) {
        const li = el('li', 'reply-row');
        li.append(editing.form);
        list.append(li);
      }
      add.hidden = Boolean(editing) || savedReplies.length >= MAX_REPLIES;
      full.hidden = savedReplies.length < MAX_REPLIES;
    }
    Settings.onRefresh(() => render());
    render(true);
  },
});
window.api.on('settings', (view) => {
  // The same list again stays as it is: a reply being edited is found in it.
  if (JSON.stringify(view.savedReplies) === JSON.stringify(savedReplies)) return;
  savedReplies = view.savedReplies;
  Settings.refresh();
});

async function manageReplies() {
  Settings.open();
  document.getElementById('settings-replies').scrollIntoView();
  document.querySelector('#settings-replies button:not([hidden]):not(:disabled)')?.focus({ preventScroll: true });
}

// ---------- the list to pick from ----------
const repliesDlg = document.getElementById('replies');
const repliesInput = document.getElementById('replies-input');
const repliesList = document.getElementById('replies-list');
const repliesEmpty = document.getElementById('replies-empty');
let replyPick = 0; // the highlighted line
let replyKey = ''; // the Inbox reply box to put it in, '' for the account's page
let replyPlace = 0; // which page that is: main.js's number for it

function highlightReply(i, { scroll = true } = {}) {
  const rows = [...repliesList.children];
  replyPick = rows.length ? (i + rows.length) % rows.length : 0;
  rows.forEach((row, at) => row.setAttribute('aria-selected', String(at === replyPick)));
  const row = rows[replyPick];
  if (!row) return repliesInput.removeAttribute('aria-activedescendant');
  repliesInput.setAttribute('aria-activedescendant', row.id);
  if (scroll) row.scrollIntoView({ block: 'nearest' });
}

function renderReplies() {
  const items = savedReplies.map((r, i) => ({ id: i, name: r.title, service: r.text }));
  // With nothing typed they are in your own order.
  const found = SWITCHING.findAccounts(items, repliesInput.value);
  repliesList.replaceChildren(...found.map(({ id }, i) => {
    const { title, text } = savedReplies[id];
    const row = make('div', 'switcher-item');
    row.id = `replies-item-${i}`;
    row.dataset.index = id;
    row.setAttribute('role', 'option');
    const label = make('span', 'switcher-label');
    const name = make('span', 'switcher-name');
    name.append(make('bdi', '', title));
    const start = make('span', 'switcher-about');
    start.append(make('bdi', '', text.replace(/\s+/g, ' ')));
    label.append(name, start);
    row.append(label);
    row.onclick = () => pickReply(id);
    row.onmousemove = () => highlightReply(i, { scroll: false });
    return row;
  }));
  repliesEmpty.hidden = found.length > 0;
  repliesEmpty.textContent = savedReplies.length ? tr('No saved reply matches your search.') : tr('You have no saved replies yet.');
  document.getElementById('replies-edit').textContent = savedReplies.length ? tr('Edit saved replies') : tr('Add a saved reply');
  highlightReply(0);
}

function openReplies(key, place) {
  if (repliesDlg.open) return highlightReply(replyPick + 1); // pressed again: the next one
  if (document.querySelector('dialog[open]')) return;
  const box = document.activeElement;
  replyKey = key || (box && box.closest('.inbox-reply') && box.dataset.focusKey) || '';
  replyPlace = place;
  MenuUI.close();
  repliesInput.value = '';
  renderReplies();
  repliesDlg.showModal();
  repliesInput.focus();
}

// At the cursor of a reply being written in the Inbox. False when it can't go there.
function insertInInbox(key, text) {
  const input = inboxList.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
  if (!input) return false;
  const { selectionStart: from, selectionEnd: to, value } = input;
  const said = input.tagName === 'INPUT' ? text.replace(/\s*\n\s*/g, ' ') : text; // one line only
  if (input.maxLength > 0 && value.length - (to - from) + said.length > input.maxLength) return false;
  input.focus();
  input.setRangeText(said, from, to, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

function pickReply(index) {
  const key = replyKey;
  repliesDlg.close();
  if (key) {
    if (insertInInbox(key, savedReplies[index].text)) return;
    window.api.copyText(savedReplies[index].text);
    toast(tr('InboxHub couldn\u2019t put it in this reply, so it\u2019s copied.'));
    return;
  }
  if (isPageOpen()) { // the account is out of sight
    window.api.copyText(savedReplies[index].text);
    toast(tr('Copied. Click in a message box and paste it.'));
    return;
  }
  views[activeId]?.focus(); // editors put the cursor back when they get the keyboard
  window.api.insertReply(index, replyPlace);
}

// A button for the reply box in the Inbox.
function savedReplyButton(entryKey) {
  if (!savedReplies.length) return [];
  const b = inboxButton('reply-pick', undefined, `${entryKey}:saved`, () => openReplies(`${entryKey}:text`));
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M4 5.5h16v11h-8.5L7.5 20v-3.5H4ZM8 9.5h8M8 12.7h5"/></svg>'; // static
  b.title = tr('Insert a saved reply ({shortcut})', { shortcut: REPLY_KEYS });
  b.setAttribute('aria-label', tr('Insert a saved reply'));
  return [b];
}

repliesInput.addEventListener('input', renderReplies);
repliesInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return; // Enter and arrows belong to the input method then
  if (e.key === 'ArrowDown') highlightReply(replyPick + 1);
  else if (e.key === 'ArrowUp') highlightReply(replyPick - 1);
  else if (e.key === 'Enter') {
    const row = repliesList.children[replyPick];
    if (row) pickReply(Number(row.dataset.index));
  } else return;
  e.preventDefault();
});
repliesDlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });
repliesList.addEventListener('mousedown', (e) => e.preventDefault()); // the search box keeps the keyboard
repliesDlg.addEventListener('click', (e) => { if (e.target === repliesDlg) repliesDlg.close(); });
repliesDlg.addEventListener('close', () => {
  if (document.activeElement === document.body && !isPageOpen()) views[activeId]?.focus();
});
document.getElementById('replies-edit').onclick = () => { repliesDlg.close(); manageReplies(); };
window.api.on('saved-replies', (what, place) => (what === 'manage' ? manageReplies() : openReplies('', place)));
