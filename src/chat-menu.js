// The right-click menu inside chat pages and the windows they open. Pages with
// a menu of their own (WhatsApp, Telegram and Discord on messages) stop the
// browser's right-click, and Electron then sends no 'context-menu' event, so
// only one of the two ever shows.
const { app, BrowserWindow, Menu, clipboard, shell } = require('electron');
const path = require('path');
const { chatMenuGroups, canOpen, saveName, searchUrl } = require('./chat-menu-items');

// Addresses being saved from the menu, so "Save … As" always asks where.
const saving = new WeakMap(); // session -> Set of addresses

function saveAs(contents, url) {
  const ses = contents.session;
  if (!saving.has(ses)) {
    saving.set(ses, new Set());
    ses.on('will-download', (_e, item) => {
      if (!saving.get(ses).delete(item.getURLChain()[0] || item.getURL())) return;
      const name = saveName({ url: item.getURL(), filename: item.getFilename(), mime: item.getMimeType() });
      item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), name) });
    });
  }
  saving.get(ses).add(url);
  // Downloaded with the account's own sign-in.
  contents.downloadURL(url);
}

const ACTIONS = {
  replace: (contents, item) => contents.replaceMisspelling(item.value),
  // For every account, not only this one.
  learn: (_contents, item, _params, sessions) => [...sessions()].forEach((ses) => ses.addWordToSpellCheckerDictionary(item.value)),
  'open-link': (_contents, item) => canOpen(item.value) && shell.openExternal(item.value),
  'copy-text': (_contents, item) => clipboard.writeText(item.value),
  'copy-image': (contents, _item, params) => contents.copyImageAt(params.x, params.y),
  save: (contents, item) => saveAs(contents, item.value),
  cut: (contents) => contents.cut(),
  copy: (contents) => contents.copy(),
  paste: (contents) => contents.paste(),
  'paste-plain': (contents) => contents.pasteAndMatchStyle(),
  'select-all': (contents) => contents.selectAll(),
  search: (_contents, item) => shell.openExternal(searchUrl(item.value)),
};

let open = null; // the menu that is showing
function closeChatMenu() {
  if (open) open.closePopup();
}

// isChat: whether the page belongs to an account. sessions: every account's session.
function attachChatMenu(contents, { isChat, sessions }) {
  contents.on('context-menu', (_e, params) => {
    if (!isChat()) return;
    const template = chatMenuGroups(params).flatMap((group, i) => [
      ...(i ? [{ type: 'separator' }] : []),
      ...group.map((item) => ({
        label: item.label,
        enabled: item.enabled !== false,
        click: () => {
          if (!contents.isDestroyed()) ACTIONS[item.id]?.(contents, item, params, sessions);
        },
      })),
    ]);
    if (!template.length) return;
    const window = BrowserWindow.fromWebContents(contents);
    if (!window) return;
    open = Menu.buildFromTemplate(template);
    open.popup({
      callback: () => { open = null; },
      window,
      frame: params.frame || undefined, // macOS adds its Writing Tools with this
      sourceType: params.menuSourceType,
      // The Menu key opens it at the text cursor; a mouse at the pointer.
      ...(params.menuSourceType === 'keyboard' ? { x: Math.round(params.x), y: Math.round(params.y) } : {}),
    });
  });
}

module.exports = { attachChatMenu, closeChatMenu };
