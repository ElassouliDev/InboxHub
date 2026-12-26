// The application menu, handed to the window's own title bar (Windows, Linux).
// Menu.setApplicationMenu stays the one place that defines the menus: it also
// makes every keyboard shortcut work. The title bar draws a copy of it, and a
// click there comes back as an item id and runs the real item here.
const { Menu } = require('electron');

// Visits every visible item with an id that stays the same when the menu is
// rebuilt: the item's own id, or its place in the menus ("View/Theme/Dark").
// name is the English text of an item whose label is translated.
function walk(menu, parent, visit) {
  const seen = new Map();
  return menu.items.filter((item) => item.visible !== false).map((item) => {
    let id = item.id || `${parent}${item.role || item.name || item.label}`;
    const n = (seen.get(id) || 0) + 1;
    seen.set(id, n);
    if (n > 1) id += `#${n}`;
    return visit(item, id, () => (item.submenu ? walk(item.submenu, `${id}/`, visit) : undefined));
  });
}

// "CmdOrCtrl+Shift+M" as people read it: Ctrl+Shift+M, or ⇧⌘M on a Mac.
const KEY_NAMES = { plus: '+', return: 'Enter', escape: 'Esc', delete: 'Del', up: '↑', down: '↓', left: '←', right: '→' };
function acceleratorText(accelerator, platform = process.platform) {
  if (!accelerator) return '';
  const mac = platform === 'darwin';
  const mods = new Set();
  let key = '';
  String(accelerator).split('+').forEach((part) => {
    const p = part.toLowerCase();
    if (/^(cmdorctrl|commandorcontrol)$/.test(p)) mods.add(mac ? 'cmd' : 'ctrl');
    else if (/^(cmd|command|super|meta)$/.test(p)) mods.add('cmd');
    else if (/^(ctrl|control)$/.test(p)) mods.add('ctrl');
    else if (/^(alt|option)$/.test(p)) mods.add('alt');
    else if (p === 'shift') mods.add('shift');
    else key = KEY_NAMES[p] || (part.length === 1 ? part.toUpperCase() : part);
  });
  const names = mac
    ? { ctrl: '⌃', alt: '⌥', shift: '⇧', cmd: '⌘' }
    : { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', cmd: platform === 'win32' ? 'Win' : 'Super' };
  const shown = Object.keys(names).filter((m) => mods.has(m)).map((m) => names[m]);
  return [...shown, key].join(mac ? '' : '+');
}

// The whole menu as plain data for the window.
function serializeMenu() {
  const menu = Menu.getApplicationMenu();
  if (!menu) return [];
  return walk(menu, '', (item, id, children) => {
    if (item.type === 'separator') return { type: 'separator' };
    return {
      id,
      label: item.label,
      type: item.type,
      checked: Boolean(item.checked),
      enabled: item.enabled !== false,
      accel: acceleratorText(item.accelerator),
      submenu: children(),
    };
  });
}

// Runs an item of the current menu, as a click in the system menu bar would.
// Anything that isn't the id of an enabled item is ignored. target: the page
// that Copy, Paste, Undo and the like act on.
function runMenuItem(id, win, target) {
  const menu = Menu.getApplicationMenu();
  if (!menu || typeof id !== 'string') return;
  let found = null;
  walk(menu, '', (item, itemId, children) => {
    if (itemId === id) found = item;
    children();
  });
  if (!found || found.type === 'separator' || found.type === 'submenu' || found.enabled === false) return;
  found.click({ triggeredByAccelerator: false }, win, target);
}

// Alt (pressed and released by itself) and F10 go to the title bar's menus,
// also while a chat page has the keyboard. Alt+Shift switches the keyboard
// language on Windows, so any other key in between means it wasn't for us.
function watchMenuBarKeys(contents, focusMenuBar) {
  let altAlone = false;
  contents.on('before-input-event', (e, input) => {
    const plain = !input.control && !input.shift && !input.meta;
    if (input.type === 'keyUp') {
      if (input.key === 'Alt' && altAlone && plain) focusMenuBar();
      altAlone = false;
    } else if (input.key === 'Alt') {
      altAlone = plain && (altAlone || !input.isAutoRepeat);
    } else {
      altAlone = false;
      if (input.key === 'F10' && plain && !input.alt) {
        e.preventDefault();
        if (!input.isAutoRepeat) focusMenuBar();
      }
    }
  });
  // Alt+click and Alt+Tab aren't for the menus either.
  contents.on('before-mouse-event', (_e, mouse) => { if (mouse.type === 'mouseDown') altAlone = false; });
  contents.on('blur', () => { altAlone = false; });
}

module.exports = { serializeMenu, runMenuItem, watchMenuBarKeys, acceleratorText };
