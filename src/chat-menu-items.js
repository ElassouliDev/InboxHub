// What the right-click menu of a chat page offers, worked out from what was
// clicked. No Electron in here, so the tests can run it; chat-menu.js shows the
// menu and does the work.
const { tr } = require('./i18n');

const MAX_SUGGESTIONS = 5;
const MAX_LABEL = 30;
const MAX_SEARCH = 500;

const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();
// In a menu a single "&" marks the shortcut letter instead of showing.
const menuText = (text) => text.replace(/&/g, '&&');

function shorten(text, max) {
  const chars = [...text]; // whole characters: never half an emoji
  return chars.length > max ? `${chars.slice(0, max).join('').trimEnd()}…` : text;
}

const canOpen = (url) => /^(https?|mailto):/i.test(url);

// Groups of { id, label, enabled, value, submenu }; a line is drawn between the
// groups. replies: your saved replies ({ title, text }).
function chatMenuGroups(params, replies = []) {
  const p = { editFlags: {}, mediaFlags: {}, dictionarySuggestions: [], ...params };
  const flags = p.editFlags;
  const link = String(p.linkURL || '');
  const src = String(p.srcURL || '');
  const groups = [];

  if (p.isEditable && p.misspelledWord) {
    const words = p.dictionarySuggestions.slice(0, MAX_SUGGESTIONS);
    groups.push(
      words.length
        ? words.map((word) => ({ id: 'replace', label: menuText(word), value: word }))
        : [{ id: 'none', label: tr('No Spelling Suggestions'), enabled: false }],
      [{ id: 'learn', label: tr('Add to Dictionary'), value: p.misspelledWord }],
    );
  }

  if (canOpen(link)) {
    const mail = /^mailto:/i.test(link);
    groups.push([
      { id: 'open-link', label: mail ? tr('Open in Mail App') : tr('Open Link in Browser'), value: link },
      { id: 'copy-text', label: mail ? tr('Copy Email Address') : tr('Copy Link Address'), value: mail ? mailAddress(link) : link },
    ]);
  }

  // blob: and data: pictures (most chat photos) save like any other.
  const canFetch = /^(https?|blob|data):/i.test(src);
  if (p.mediaType === 'image' && p.hasImageContents) {
    groups.push([
      { id: 'copy-image', label: tr('Copy Image') },
      ...(canFetch ? [{ id: 'save', label: tr('Save Image As…'), value: src }] : []),
    ]);
  } else if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.mediaFlags.canSave && canFetch) {
    groups.push([{ id: 'save', label: p.mediaType === 'video' ? tr('Save Video As…') : tr('Save Audio As…'), value: src }]);
  }

  const selection = flags.canCopy && p.formControlType !== 'input-password' ? oneLine(p.selectionText) : '';
  if (p.isEditable) {
    groups.push(
      [
        { id: 'cut', label: tr('Cut'), enabled: Boolean(flags.canCut) },
        { id: 'copy', label: tr('Copy'), enabled: Boolean(flags.canCopy) },
        { id: 'paste', label: tr('Paste'), enabled: Boolean(flags.canPaste) },
        // In a plain text box both pastes do the same.
        ...(flags.canEditRichly ? [{ id: 'paste-plain', label: tr('Paste as Plain Text'), enabled: Boolean(flags.canPaste) }] : []),
      ],
      [{ id: 'select-all', label: tr('Select All'), enabled: Boolean(flags.canSelectAll) }],
    );
    if (replies.length && p.formControlType !== 'input-password') {
      groups.push([{
        id: 'replies',
        label: tr('Insert Saved Reply'),
        submenu: [
          ...replies.map((r) => ({ id: 'insert-reply', label: menuText(r.title), value: r })),
          { id: 'separator' },
          { id: 'manage-replies', label: tr('Edit Saved Replies…') },
        ],
      }]);
    }
  } else if (selection) {
    groups.push([{ id: 'copy', label: tr('Copy') }]);
  }
  if (selection) {
    groups.push([{ id: 'search', label: tr('Search Google for “{text}”', { text: menuText(shorten(selection, MAX_LABEL)) }), value: selection }]);
  }
  return groups;
}

function mailAddress(link) {
  const address = link.replace(/^mailto:/i, '').split('?')[0];
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

const searchUrl = (text) => `https://www.google.com/search?q=${encodeURIComponent([...oneLine(text)].slice(0, MAX_SEARCH).join('').toWellFormed())}`;

const EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/wav': 'wav',
};

// The name offered when saving. Chat photos are blob: addresses, whose own name
// is a long random number.
function saveName({ url, filename, mime }) {
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  const ext = EXTENSIONS[type];
  const kind = type.split('/')[0];
  const random = /^(blob|data):/i.test(url);
  const name = random || !filename ? (['image', 'video', 'audio'].includes(kind) ? kind : 'file') : filename;
  if (/\.[a-z0-9]{2,5}$/i.test(name)) return name;
  const own = (/\.([a-z0-9]{2,5})$/i.exec(filename || '') || [])[1];
  return ext || own ? `${name}.${ext || own}` : name;
}

module.exports = { chatMenuGroups, canOpen, saveName, searchUrl };
