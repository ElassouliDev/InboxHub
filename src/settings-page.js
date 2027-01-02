// The Settings page fills the main area, like the Add account page. This file
// is only the frame; the sections come from other files, which are loaded
// after this one and before renderer.js:
//
//   Settings.addSection({ id: 'language', title: trKey('Language'), order: 15, build(body) {
//     body.append(Settings.toggle({ key: 'someSetting', label: tr('…'), hint: tr('…') }));
//   } });
//
// The menu beside them opens one section at a time. A long one can have pages of
// its own: pages: [['hours', trKey('…')], …], and each of its parts says
// where it belongs with data-page="hours".
//
// build runs the first time the page opens, and again when the language changes.
// `key` is a setting listed in app-settings.js; a control tied to it changes it
// straight away and follows changes made in the menus, the tray or the sidebar.
// For anything else, call Settings.onRefresh((view) => …) in build: it runs when
// the page opens and whenever a setting or the accounts change. view is
// settingsView() from main.js.
const Settings = (() => {
  const page = document.getElementById('settings-page');
  const button = document.getElementById('settings');
  const heading = page.querySelector('h1');
  const sections = [];
  let refreshers = []; // { id: section, fn }
  const built = new Map(); // section id -> { section, language }
  let building = ''; // the section being built
  let view = {};
  let count = 0; // of the controls, for their ids
  let shown = ''; // what the menu has open: 'general', or 'agent/voice'
  const menu = document.getElementById('settings-menu');
  const inOrder = () => [...sections].sort((a, b) => a.order - b.order);
  const place = (id, page) => (page ? `${id}/${page}` : id);

  const isOpen = () => !page.hidden;

  function el(tag, cls = '', text = '') {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  const onRefresh = (fn) => refreshers.push({ id: building, fn });

  function buildSection({ id, title, build: fill }) {
    building = id;
    const section = el('section', 'set-section');
    const head = el('h2', '', tr(title));
    section.id = `settings-${id}`;
    head.id = `settings-${id}-title`;
    section.setAttribute('aria-labelledby', head.id);
    const body = el('div', 'set-card');
    section.append(head, body);
    fill(body);
    const old = built.get(id);
    if (old) old.section.replaceWith(section);
    else document.getElementById('settings-sections').append(section);
    built.set(id, { section, language: I18N.language });
  }

  // Every section, in the current language. One with a half-written text in it
  // stays as it is (data-saved: what is in it is kept already); with keepAnswers so does one that shows how something went, in
  // an element with data-answer (a restored backup can bring another language).
  const inUse = (section, keepAnswers) => [...section.querySelectorAll('textarea, input[type="text"], input[type="password"]')].some((f) => f.value && f.value !== f.dataset.saved)
    || (keepAnswers && [...section.querySelectorAll('[data-answer]')].some((s) => s.textContent));
  function build({ keepAnswers = false } = {}) {
    inOrder().forEach((s) => {
      const old = built.get(s.id);
      if (old && (old.language === I18N.language || inUse(old.section, keepAnswers))) return;
      refreshers = refreshers.filter((r) => r.id !== s.id);
      buildSection(s);
    });
    show(shown);
  }

  // Shows one section, or one page of it ('agent/voice'), and marks it in the menu.
  function show(where = '') {
    const [id, wanted] = where.split('/');
    const section = sections.find((s) => s.id === id) || inOrder()[0];
    const pages = (section.pages || []).map(([page]) => page);
    const page = pages.includes(wanted) ? wanted : pages[0];
    shown = place(section.id, page);
    built.forEach((b, key) => {
      b.section.hidden = key !== section.id;
      if (key === section.id && page) b.section.querySelectorAll('[data-page]').forEach((part) => { part.classList.toggle('off-page', part.dataset.page !== page); });
    });
    drawMenu(section.id);
  }

  function drawMenu(open) {
    const focused = menu.contains(document.activeElement) && document.activeElement.id;
    const item = (where, title, cls = '') => {
      const b = el('button', cls, tr(title));
      b.type = 'button';
      b.id = `settings-menu-${where.replace('/', '-')}`;
      if (where === shown) b.setAttribute('aria-current', 'page');
      b.onclick = () => { show(where); page.scrollTop = 0; };
      return b;
    };
    menu.replaceChildren(...inOrder().map((s) => {
      const li = el('li');
      const first = item(s.pages ? place(s.id, s.pages[0][0]) : s.id, s.title, s.id === open ? 'on' : '');
      li.append(first);
      if (!s.pages) return li;
      first.id = `settings-menu-${s.id}`;
      first.setAttribute('aria-expanded', String(s.id === open));
      if (s.id !== open) return li;
      first.removeAttribute('aria-current'); // its page below is the one
      const list = el('ul');
      list.append(...s.pages.map(([p, title]) => { const line = el('li'); line.append(item(place(s.id, p), title)); return line; }));
      li.append(list);
      return li;
    }));
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  }

  // Another language, chosen here: the page keeps its place and the keyboard.
  function rebuild() {
    if (!isOpen()) return; // built when it opens
    const top = page.scrollTop;
    const { id } = document.activeElement;
    build({ keepAnswers: true });
    refresh();
    page.scrollTop = top;
    if (id) document.getElementById(id)?.focus({ preventScroll: true });
  }

  function refresh() {
    if (isOpen()) refreshers.forEach(({ fn }) => fn(view));
  }

  // The latest settings, from the main process.
  function update(next) {
    view = next;
    refresh();
  }

  // section: where to go (goTo).
  async function open(section) {
    if (isOpen()) return goTo(section);
    MenuUI.close();
    closeAddPage();
    closeInbox();
    closeAgentPage();
    if (typeof section === 'string') shown = section;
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

  // where: 'privacy', or a page of a section: 'agent/voice'.
  function goTo(where) {
    if (typeof where !== 'string' || !sections.some((s) => s.id === where.split('/')[0])) return;
    show(where);
    page.scrollTop = 0;
    const parts = [...built.get(where.split('/')[0]).section.querySelectorAll('button, input')];
    parts.find((c) => c.getClientRects().length && !c.disabled)?.focus({ preventScroll: true });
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
    onRefresh((v) => {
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
      radio.id = `set-${key}-${value}`;
      radio.onchange = () => window.api.setSetting(key, value);
      option.append(radio, el('span', '', text));
      list.append(option);
      return radio;
    });
    line.append(name, list);
    onRefresh((v) => radios.forEach((r) => { r.checked = r.value === v[key]; }));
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

  return { addSection: (s) => sections.push(s), onRefresh, open, close, leave, isOpen, refresh, rebuild, update, el, row, switchBox, toggle, choice, action };
})();
