// The window's own title bar: the menus (Windows and Linux; a Mac has them in
// the system menu bar) and the account you're in. The system draws the window
// buttons over it, and the empty space drags the window.
const Titlebar = (() => {
  const isMac = window.api.platform === 'darwin';
  const bar = document.getElementById('menubar');
  const nameEl = document.getElementById('tb-name');
  const detailEl = document.getElementById('tb-detail');
  const dotEl = document.getElementById('tb-dot');
  let menus = [];
  let current = null; // the button whose menu is open
  let focusBefore = null; // what had the keyboard before the menu bar

  document.documentElement.classList.toggle('mac', isMac);
  window.api.on('full-screen', (on) => document.documentElement.classList.toggle('full-screen', Boolean(on)));

  // The account in the middle: name, service and group.
  function showAccount(acc) {
    const service = acc ? serviceName(acc) : '';
    nameEl.textContent = acc ? isolate(acc.name) : 'InboxHub';
    detailEl.textContent = acc ? [service === acc.name ? '' : service, acc.group].filter(Boolean).map(isolate).join(' · ') : '';
    dotEl.hidden = !acc;
    dotEl.style.background = acc ? acc.color : '';
  }

  // ---------- menus ----------
  const buttons = () => [...bar.children];

  // Copy, Paste, Undo and the like act on what had the keyboard before the menu
  // opened: a text field of the app, or else the chat page that is showing.
  function targetPage(el) {
    if (el?.matches?.('input, textarea')) return null;
    const page = el?.tagName === 'WEBVIEW' ? el : document.querySelector('#views webview.active');
    try { return page ? page.getWebContentsId() : null; } catch { return null; }
  }

  const toItems = (items) => items.map((i) => (i.type === 'separator' ? i : {
    ...i,
    submenu: i.submenu && toItems(i.submenu),
    run: (from) => window.api.runMenuItem(i.id, targetPage(from)),
  }));

  function openMenu(button, focusFirst) {
    const menu = menus.find((m) => m.id === button.dataset.id);
    if (!menu || !menu.submenu) return;
    if (!MenuUI.isOpen() && !bar.contains(document.activeElement)) focusBefore = document.activeElement;
    MenuUI.open(toItems(menu.submenu), { below: button }, {
      label: menu.label,
      focusFirst,
      owner: bar,
      returnFocus: focusBefore,
      onSide: (step) => openMenu(neighbour(button, step), true),
      onClose: () => {
        button.setAttribute('aria-expanded', 'false');
        if (current === button) current = null;
      },
    });
    button.setAttribute('aria-expanded', 'true');
    current = button;
  }

  function neighbour(button, step) {
    const all = buttons();
    return all[(all.indexOf(button) + step + all.length) % all.length];
  }

  // again: the same menus in another language.
  function renderBar(next, again = false) {
    const same = !again && next.map((m) => m.id).join() === menus.map((m) => m.id).join();
    menus = next;
    // An open menu stays as it is; items that no longer exist do nothing.
    if (same) return;
    bar.replaceChildren(...menus.map((m, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = m.id;
      b.textContent = m.label;
      b.tabIndex = i ? -1 : 0;
      b.setAttribute('role', 'menuitem');
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-expanded', 'false');
      // Keeps the keyboard where it is, so it's known what the menu acts on.
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => {
        if (current === b) MenuUI.close({ restore: 'always' });
        else openMenu(b, e.detail === 0);
      });
      b.addEventListener('pointerenter', () => { if (current && current !== b) openMenu(b, false); });
      return b;
    }));
  }

  function leaveBar() {
    MenuUI.restoreFocus(focusBefore);
    focusBefore = null;
  }

  bar.addEventListener('keydown', (e) => {
    const b = e.target.closest('button');
    if (!b || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) neighbour(b, document.dir === 'rtl' ? -step : step).focus();
    else if (e.key === 'Home') buttons()[0].focus();
    else if (e.key === 'End') buttons().at(-1).focus();
    else if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) openMenu(b, true);
    else if (e.key === 'Escape') leaveBar();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // Alt or F10: to the menus, and back again.
  window.api.on('focus-menu-bar', () => {
    if (MenuUI.isOpen()) return MenuUI.close({ restore: 'always' });
    if (bar.contains(document.activeElement)) return leaveBar();
    if (document.querySelector('dialog[open]') || !bar.firstElementChild) return;
    focusBefore = document.activeElement;
    bar.firstElementChild.focus();
  });

  if (isMac) bar.remove();
  else {
    window.api.on('app-menu', (next) => renderBar(next));
    window.api.appMenu().then((next) => renderBar(next));
  }

  return { showAccount, languageChanged: () => { if (!isMac) window.api.appMenu().then((next) => renderBar(next, true)); } };
})();
