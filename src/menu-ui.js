// The app's menus: the title bar's dropdowns and the right-click menus all come
// from MenuUI.open(), so they look and behave the same.
//
// An item is one of:
//   { label, icon, accel, danger, enabled, run }   icon: a name from MenuUI.ICONS
//   { ..., type: 'checkbox' | 'radio', checked }
//   { ..., submenu: [items] }
//   { type: 'separator' }
//   { type: 'header', title, detail, avatar }      avatar: an element, optional
const MenuUI = (() => {
  // Static SVGs, drawn with lines in the text's colour.
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    reload: svg('<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>'),
    rename: svg('<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Zm10.5-12.5 3 3"/>'),
    colour: svg('<path d="M12 3.5s6 6 6 10.5a6 6 0 0 1-12 0c0-4.5 6-10.5 6-10.5Z"/>'),
    mute: svg('<path d="M9.5 5.1A5.5 5.5 0 0 1 17.5 10c0 1.8.3 3.2.8 4.3M6.7 8.5c-.1.5-.2 1-.2 1.5 0 4-1.5 5.5-2.5 7h13M10 20.5h4M4 4l16 16"/>'),
    unmute: svg('<path d="M12 4.5A5.5 5.5 0 0 0 6.5 10c0 4-1.5 5.5-2.5 7h16c-1-1.5-2.5-3-2.5-7A5.5 5.5 0 0 0 12 4.5Zm0 0V3m-2 17.5h4"/>'),
    group: svg('<path d="M3.5 18.5v-12a1 1 0 0 1 1-1h5l2 2.5h8a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z"/>'),
    ungroup: svg('<path d="M3.5 18.5v-12a1 1 0 0 1 1-1h5l2 2.5h8a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1ZM9 13.7h6"/>'),
    move: svg('<path d="M8 20V4M4.5 7.5 8 4l3.5 3.5M16 4v16m-3.5-3.5L16 20l3.5-3.5"/>'),
    up: svg('<path d="M12 19V5m-6 6 6-6 6 6"/>'),
    top: svg('<path d="M12 20V8.5m-5.5 5.5L12 8.5l5.5 5.5M5 4.5h14"/>'),
    down: svg('<path d="M12 5v14m-6-6 6 6 6-6"/>'),
    bottom: svg('<path d="M12 4v11.5M6.5 10l5.5 5.5 5.5-5.5M5 19.5h14"/>'),
    signIn: svg('<path d="M13.5 4.5h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-4M4 12h10.5m-4-4 4 4-4 4"/>'),
    website: svg('<path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 0c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5ZM3.9 9.3h16.2M3.9 14.7h16.2"/>'),
    permissions: svg('<path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.4 7 9 4.1-1.6 7-4.7 7-9V6Zm-3 8.3 2.2 2.2 4-4.2"/>'),
    remove: svg('<path d="M4.5 7h15M9.5 7V4.5h5V7m3.5 0-.8 11.6a1.5 1.5 0 0 1-1.5 1.4H8.3a1.5 1.5 0 0 1-1.5-1.4L6 7m4 4v5m4-5v5"/>'),
    lock: svg('<path d="M6 10.5h12a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1Zm2 0V8a4 4 0 0 1 8 0v2.5"/>'),
    unlock: svg('<path d="M6 10.5h12a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1Zm2 0V8a4 4 0 0 1 7.7-1.5"/>'),
    sleep: svg('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>'),
    wake: svg('<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>'),
    add: svg('<path d="M12 5v14M5 12h14"/>'),
    silence: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Zm12 0 4.5 5m0-5-4.5 5"/>'),
    fold: svg('<path d="m6 15 6-6 6 6"/>'),
    unfold: svg('<path d="m6 9 6 6 6-6"/>'),
    notes: svg('<path d="M6 3.5h8l4.5 4.5v12.5H6ZM9.5 12.5h5.5M9.5 16h5.5"/>'),
    pause: svg('<path d="M9 5.5v13m6-13v13"/>'),
    resume: svg('<path d="M8 5.5v13l10.5-6.5Z"/>'),
    skip: svg('<path d="M6 5.5v13l9-6.5ZM18.5 5.5v13"/>'),
  };
  const CHECK = svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>');
  const RADIO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5" fill="currentColor"/></svg>';
  const ARROW = svg('<path d="m9.5 6 6 6-6 6"/>');

  const EDGE = 8; // space kept free around a menu
  const OPEN_DELAY = 120; // resting on an item before its submenu opens
  const AIM_DELAY = 300; // crossing other items on the way to an open submenu

  let levels = []; // open menus, the first one and its submenus: { el, trigger }
  let options = {};
  let returnTo = null; // what had the keyboard before the menu opened
  let timer = null;
  let trail = []; // the last pointer positions, to tell where it is heading

  const isOpen = () => levels.length > 0;
  const isRtl = () => getComputedStyle(document.documentElement).direction === 'rtl';
  const choices = (el) => [...el.querySelectorAll('.menu-item:not([aria-disabled="true"])')];
  const itemData = new WeakMap(); // element -> item

  // ---------- building ----------
  function buildHeader(item) {
    const head = document.createElement('div');
    head.className = 'menu-head';
    head.setAttribute('aria-hidden', 'true'); // the menu's own label says the same
    const text = document.createElement('div');
    text.className = 'menu-head-text';
    const title = document.createElement('div');
    title.className = 'menu-head-title';
    title.textContent = item.title;
    const detail = document.createElement('div');
    detail.className = 'menu-head-detail';
    detail.textContent = item.detail || '';
    text.append(title, detail);
    if (item.avatar) head.append(item.avatar);
    head.append(text);
    return head;
  }

  function buildItem(item) {
    const el = document.createElement('div');
    const checkable = item.type === 'checkbox' || item.type === 'radio';
    el.className = 'menu-item' + (item.danger ? ' danger' : '');
    el.tabIndex = -1;
    el.setAttribute('role', checkable ? `menuitem${item.type}` : 'menuitem');
    if (checkable) el.setAttribute('aria-checked', String(Boolean(item.checked)));
    if (item.enabled === false) el.setAttribute('aria-disabled', 'true');
    const icon = document.createElement('span');
    icon.className = 'menu-icon';
    icon.classList.toggle('flips', item.icon === 'signIn'); // its arrow goes the way you read
    // static SVGs defined above
    icon.innerHTML = checkable ? (item.checked ? (item.type === 'radio' ? RADIO : CHECK) : '') : ICONS[item.icon] || '';
    const label = document.createElement('span');
    label.className = 'menu-label';
    label.textContent = item.label;
    el.append(icon, label);
    if (item.accel) {
      const keys = document.createElement('span');
      keys.className = 'menu-keys';
      keys.dir = 'ltr';
      keys.textContent = item.accel;
      el.append(keys);
    }
    if (item.submenu) {
      el.setAttribute('aria-haspopup', 'menu');
      el.setAttribute('aria-expanded', 'false');
      const arrow = document.createElement('span');
      arrow.className = 'menu-arrow';
      arrow.innerHTML = ARROW; // static SVG defined above
      el.append(arrow);
    }
    itemData.set(el, item);
    return el;
  }

  function buildMenu(items, label) {
    const el = document.createElement('div');
    el.className = 'menu';
    el.tabIndex = -1;
    el.setAttribute('role', 'menu');
    if (label) el.setAttribute('aria-label', label);
    // The icon column is there for every item, or for none.
    el.classList.toggle('plain', !items.some((i) => i.icon || i.type === 'checkbox' || i.type === 'radio'));
    items.forEach((item) => {
      if (item.type === 'separator') {
        const line = document.createElement('div');
        line.className = 'menu-line';
        line.setAttribute('role', 'separator');
        el.append(line);
      } else {
        el.append(item.type === 'header' ? buildHeader(item) : buildItem(item));
      }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('click', (e) => {
      const target = e.target.closest('.menu-item');
      if (target) choose(target, false);
    });
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerleave', () => {
      // Leaving the menu clears the highlight, unless its submenu is open.
      const top = levels[levels.length - 1];
      if (top && top.el === el) {
        clearTimeout(timer);
        el.focus({ preventScroll: true });
      }
    });
    return el;
  }

  // ---------- placing ----------
  // Menus stay in the window and below the title bar, where the system draws
  // its window buttons over the page.
  function place(el, where) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const top = (document.getElementById('titlebar')?.getBoundingClientRect().bottom || 0) + 4;
    const maxX = window.innerWidth - EDGE - w;
    const maxY = window.innerHeight - EDGE - h;
    const rtl = isRtl();
    let x;
    let y;
    if (where.beside) {
      // A submenu: next to its item, or on the other side when there's no room.
      const r = where.beside.getBoundingClientRect();
      const m = where.beside.parentElement.getBoundingClientRect();
      const right = m.right - 3;
      const left = m.left + 3 - w;
      x = rtl ? (left >= EDGE ? left : right) : right <= maxX ? right : left;
      y = r.top - parseFloat(getComputedStyle(el).paddingTop) - 1;
    } else if (where.below) {
      const r = where.below.getBoundingClientRect();
      x = rtl ? r.right - w : r.left;
      y = r.bottom + 3;
    } else {
      x = rtl ? where.x - w : where.x;
      if (x > maxX) x = where.x - w;
      if (x < EDGE) x = where.x;
      y = where.y;
    }
    el.style.left = `${Math.max(EDGE, Math.min(x, maxX))}px`;
    el.style.top = `${Math.max(top, Math.min(y, maxY))}px`;
  }

  // ---------- opening and closing ----------
  // where: { x, y } or { below: element }. Options:
  //   label      what the menu is, for screen readers
  //   focusFirst highlight the first item (opened with the keyboard)
  //   owner      an element whose clicks don't close the menu
  //   returnFocus what gets the keyboard back (default: what has it now)
  //   onSide(±1) left and right arrows that no submenu used
  //   onClose    the menu closed
  function open(items, where, opts = {}) {
    const before = isOpen() ? returnTo : document.activeElement;
    closeLevels(0);
    const previous = options;
    options = opts;
    previous.onClose?.();
    returnTo = opts.returnFocus || before;
    trail = [];
    const el = buildMenu(items, opts.label);
    document.body.append(el);
    // The title bar and sidebar drag the window, which swallows clicks there.
    document.body.classList.add('menu-open');
    levels = [{ el, trigger: null }];
    place(el, where);
    focusIn(el, opts.focusFirst);
  }

  function openSubmenu(trigger, focusFirst) {
    clearTimeout(timer);
    const at = levels.findIndex((l) => l.el.contains(trigger));
    if (at < 0) return;
    if (levels[at + 1]?.trigger !== trigger) {
      closeLevels(at + 1);
      const el = buildMenu(itemData.get(trigger).submenu, itemData.get(trigger).label);
      document.body.append(el);
      levels.push({ el, trigger });
      trigger.setAttribute('aria-expanded', 'true');
      place(el, { beside: trigger });
    }
    if (focusFirst) focusIn(levels[at + 1].el, true);
  }

  function focusIn(el, first) {
    ((first && choices(el)[0]) || el).focus({ preventScroll: !first });
  }

  // Closes submenus down to this many open menus.
  function closeLevels(keep) {
    clearTimeout(timer);
    while (levels.length > keep) {
      const { el, trigger } = levels.pop();
      trigger?.setAttribute('aria-expanded', 'false');
      el.remove();
    }
  }

  // Gives the keyboard back, to the chat page as a rule. An icon that was
  // redrawn meanwhile is gone; then it goes to the page that is showing.
  function restoreFocus(el) {
    const to = el && el.isConnected && el !== document.body ? el : document.querySelector('#views webview.active');
    try { to?.focus({ preventScroll: true }); } catch {}
  }

  // restore: 'always', or 'if-free' when a click may be giving it to something else.
  function close({ restore = 'if-free' } = {}) {
    if (!isOpen()) return;
    const back = returnTo;
    const { onClose } = options;
    closeLevels(0);
    options = {};
    returnTo = null;
    document.body.classList.remove('menu-open');
    onClose?.();
    if (restore === 'always') restoreFocus(back);
    else {
      setTimeout(() => {
        if (!isOpen() && document.activeElement === document.body) restoreFocus(back);
      }, 0);
    }
  }

  // Runs an item, once the keyboard is back where it was.
  function choose(el, byKeyboard) {
    const item = itemData.get(el);
    if (item.enabled === false) return;
    if (item.submenu) {
      openSubmenu(el, byKeyboard);
      return;
    }
    const from = returnTo;
    close({ restore: 'always' });
    item.run?.(from);
  }

  // ---------- pointer ----------
  // Moving towards an open submenu often crosses the items below its own; the
  // submenu stays open while the pointer is heading for it.
  function headingFor(submenu) {
    const [from] = trail;
    const to = trail[trail.length - 1];
    if (!from || from === to) return false;
    const r = submenu.getBoundingClientRect();
    const edge = r.left >= to.x ? r.left : r.right <= to.x ? r.right : null;
    if (edge === null || (edge - from.x) * (to.x - from.x) <= 0) return false;
    // Where the line through the last positions meets the submenu's near side.
    const y = from.y + ((to.y - from.y) * (edge - from.x)) / (to.x - from.x);
    return y >= r.top - 20 && y <= r.bottom + 20;
  }

  function onPointerMove(e) {
    const last = trail[trail.length - 1];
    if (last && last.x === e.clientX && last.y === e.clientY) return;
    trail.push({ x: e.clientX, y: e.clientY });
    if (trail.length > 4) trail.shift();
    const at = levels.findIndex((l) => l.el === e.currentTarget);
    const el = e.target.closest('.menu-item');
    const next = levels[at + 1];
    if (next && next.trigger === el) return clearTimeout(timer);
    if (next && headingFor(next.el)) {
      clearTimeout(timer);
      timer = setTimeout(() => { if (el?.isConnected && el.matches(':hover')) highlight(at, el); }, AIM_DELAY);
      return;
    }
    if (el) highlight(at, el);
  }

  function highlight(at, el) {
    if (document.activeElement === el && levels.length === at + 1) return;
    closeLevels(at + 1);
    if (el.getAttribute('aria-disabled') === 'true') {
      levels[at].el.focus({ preventScroll: true });
      return;
    }
    el.focus({ preventScroll: true });
    if (itemData.get(el).submenu) timer = setTimeout(() => openSubmenu(el, false), OPEN_DELAY);
  }

  window.addEventListener('pointerdown', (e) => {
    if (!isOpen() || levels.some((l) => l.el.contains(e.target)) || options.owner?.contains(e.target)) return;
    close();
  }, true);
  // Also a click inside a chat page: the page gets it, this window only loses the keyboard.
  window.addEventListener('blur', () => close());
  window.addEventListener('resize', () => close());

  // ---------- keyboard ----------
  window.addEventListener('keydown', (e) => {
    if (!isOpen() || /^(Control|Shift|Alt|AltGraph|Meta)$/.test(e.key)) return;
    // Shortcuts (Ctrl+N, F1...) still work; the menu makes way for them.
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) {
      close({ restore: 'always' });
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    clearTimeout(timer);
    // The open menu with the keyboard, which a submenu opened by hovering isn't yet.
    const at = Math.max(0, levels.findIndex((l) => l.el.contains(document.activeElement)));
    const { el, trigger } = levels[at];
    const all = choices(el);
    const now = all.indexOf(document.activeElement);
    const go = (item) => {
      closeLevels(at + 1);
      item?.focus();
    };
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'ArrowDown') go(all[(now + 1) % all.length]);
    else if (e.key === 'ArrowUp') go(all[(now < 0 ? all.length : now) - 1] || all[all.length - 1]);
    else if (e.key === 'Home' || e.key === 'PageUp') go(all[0]);
    else if (e.key === 'End' || e.key === 'PageDown') go(all[all.length - 1]);
    else if (e.key === 'Enter' || e.key === ' ') { if (now >= 0 && !e.repeat) choose(all[now], true); }
    else if (e.key === forward && now >= 0 && itemData.get(all[now]).submenu) openSubmenu(all[now], true);
    else if (e.key === back && at > 0) { closeLevels(at); trigger.focus(); }
    else if (e.key === forward) options.onSide?.(1);
    else if (e.key === back) options.onSide?.(-1);
    else if (e.key === 'Escape' && at > 0) { closeLevels(at); trigger.focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') close({ restore: 'always' });
    else if (e.key.length === 1) {
      // A letter goes to the next item that starts with it.
      const key = e.key.toLowerCase();
      const order = [...all.slice(now + 1), ...all.slice(0, now + 1)];
      const hit = order.find((i) => itemData.get(i).label.trim().toLowerCase().startsWith(key));
      if (hit) go(hit);
    }
  }, true);

  return { open, close, isOpen, restoreFocus };
})();
