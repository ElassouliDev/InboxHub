// The words in the app's own menus (menu bar, tray and title bar).
const I18N = require('./i18n');

const { tr, trKey } = I18N;

// An entry's text. The English stays with it as its name, so that app-menu.js
// finds the same entry in every language.
const named = (name, params) => ({ name, label: tr(name, params) });

// Entries the system provides (Copy, Minimize...) come with their own words,
// which are English or the computer's language. In another language the app
// has to say them itself.
const ROLES = {
  undo: trKey('Undo'), redo: trKey('Redo'), cut: trKey('Cut'), copy: trKey('Copy'), paste: trKey('Paste'),
  pasteAndMatchStyle: trKey('Paste and Match Style'), delete: trKey('Delete'), selectAll: trKey('Select All'),
  showSubstitutions: trKey('Show Substitutions'), toggleSmartQuotes: trKey('Smart Quotes'), toggleSmartDashes: trKey('Smart Dashes'),
  toggleTextReplacement: trKey('Text Replacement'), startSpeaking: trKey('Start Speaking'), stopSpeaking: trKey('Stop Speaking'),
  about: trKey('About InboxHub'), services: trKey('Services'), hide: trKey('Hide InboxHub'), hideOthers: trKey('Hide Others'),
  unhide: trKey('Show All'), quit: trKey('Quit InboxHub'), minimize: trKey('Minimize'), zoom: trKey('Zoom'), front: trKey('Bring All to Front'),
  close: trKey('Close'), toggleDevTools: trKey('Toggle Developer Tools'), togglefullscreen: trKey('Toggle Full Screen'),
  editMenu: trKey('Edit'), windowMenu: trKey('Window'), help: trKey('Help'),
};

function withRoleWords(items) {
  if (I18N.language === 'en') return items;
  return items.map((item) => ({
    ...(ROLES[item.role] ? { label: tr(ROLES[item.role]) } : {}),
    ...item,
    ...(Array.isArray(item.submenu) ? { submenu: withRoleWords(item.submenu) } : {}),
  }));
}

module.exports = { named, withRoleWords };
