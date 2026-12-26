// The Settings page fills the main area, like the Add account page. This file
// is only the frame; the sections come from other files, which are loaded
// after this one and before renderer.js:
//
//   Settings.addSection({ id: 'language', title: 'Language', order: 15, build(body) {
//     body.append(Settings.toggle({ key: 'someSetting', label: '…', hint: '…' }));
//   } });
//
// build runs once, the first time the page opens. `key` is a setting listed in
// app-settings.js; a control tied to it changes it straight away and follows
// changes made in the menus, the tray or the sidebar. For anything else, use
// Settings.onRefresh((view) => …), called when the page opens and whenever a
// setting or the accounts change. view is settingsView() from main.js.
const Settings = (() => {
  const page = document.getElementById('settings-page');
  const button = document.getElementById('settings');
  const heading = page.querySelector('h1');
  const sections = [];
  const refreshers = [];
  let built = false;
  let view = {};

  const isOpen = () => !page.hidden;

  function el(tag, cls = '', text = '') {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function build() {
    if (built) return;
    built = true;
    const list = document.getElementById('settings-sections');
    [...sections].sort((a, b) => a.order - b.order).forEach(({ id, title, build: fill }) => {
      const section = el('section', 'set-section');
      const head = el('h2', '', title);
      section.id = `settings-${id}`;
      head.id = `settings-${id}-title`;
      section.setAttribute('aria-labelledby', head.id);
      const body = el('div', 'set-card');
      section.append(head, body);
      list.append(section);
      fill(body);
    });
  }

  function refresh() {
    if (isOpen()) refreshers.forEach((fn) => fn(view));
  }

  // The latest settings, from the main process.
  function update(next) {
    view = next;
    refresh();
  }

  // section: the id of a section to go to.
  async function open(section) {
    if (isOpen()) return goTo(section);
    MenuUI.close();
    closeAddPage();
    closeInbox();
    build();
    page.hidden = false;
    button.classList.add('on');
    button.setAttribute('aria-pressed', 'true');
    Object.values(views).forEach((wv) => wv.classList.remove('active'));
    renderTabs(); // refreshes the page too
    page.scrollTop = 0;
    heading.focus();
    update(await window.api.getSettings());
    goTo(section);
  }

  function goTo(section) {
    const el = typeof section === 'string' && document.getElementById(`settings-${section}`);
    if (!el) return;
    el.scrollIntoView();
    el.querySelector('button, input')?.focus({ preventScroll: true });
  }

  // Hides the page; whoever calls this shows something else.
  function close() {
    if (!isOpen()) return;
    page.hidden = true;
    button.classList.remove('on');
    button.setAttribute('aria-pressed', 'false');
  }

  // Back to the account that was open before, or to the start screen without any.
  function leave() {
    if (!isOpen()) return;
    if (accounts.length) activate(accounts.some((a) => a.id === activeId) ? activeId : accounts[0].id);
    else openAddPage();
  }

  // ---------- controls ----------
  // A line with a label (and a hint) on one side and a control on the other.
  let count = 0;
  function row({ label, hint = '', control }) {
    const line = el('div', 'set-row');
    const text = el('div', 'set-text');
    control.id ||= `set-${++count}`;
    const name = el('label', 'set-label', label);
    name.htmlFor = control.id;
    text.append(name);
    if (hint) {
      const more = el('p', 'set-hint', hint);
      more.id = `${control.id}-hint`;
      control.setAttribute('aria-describedby', more.id);
      text.append(more);
    }
    line.append(text, control);
    return line;
  }

  function switchBox(onChange) {
    const box = el('input', 'set-switch');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.onchange = () => onChange(box.checked);
    return box;
  }

  // An on/off setting. show(view): false hides the line.
  function toggle({ key, label, hint, show = () => true }) {
    const box = switchBox((on) => window.api.setSetting(key, on));
    const line = row({ label, hint, control: box });
    refreshers.push((v) => {
      box.checked = v[key] === true;
      line.hidden = !show(v);
    });
    return line;
  }

  // A choice between a few values: options is [[value, label], …].
  function choice({ key, label, options }) {
    const line = el('fieldset', 'set-row set-choice');
    const name = el('legend', 'set-label', label);
    const list = el('div', 'set-options');
    const radios = options.map(([value, text]) => {
      const option = el('label');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = `set-${key}`;
      radio.value = value;
      radio.onchange = () => window.api.setSetting(key, value);
      option.append(radio, el('span', '', text));
      list.append(option);
      return radio;
    });
    line.append(name, list);
    refreshers.push((v) => radios.forEach((r) => { r.checked = r.value === v[key]; }));
    return line;
  }

  function action(label, onClick, cls = '') {
    const b = el('button', `set-btn ${cls}`.trim(), label);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  }

  button.onclick = open;
  document.getElementById('settings-close').onclick = leave;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen() && !document.querySelector('dialog[open]') && !MenuUI.isOpen() && !e.defaultPrevented) leave();
  }); // an open menu takes Esc for itself first (menu-ui.js)
  // Coming back from the system's settings, where "Open at login" can change too.
  window.addEventListener('focus', async () => { if (isOpen()) update(await window.api.getSettings()); });
  window.api.on('open-settings', open);
  window.api.on('settings', update);

  return { addSection: (s) => sections.push(s), onRefresh: (fn) => refreshers.push(fn), open, close, leave, isOpen, refresh, update, el, row, switchBox, toggle, choice, action };
})();
