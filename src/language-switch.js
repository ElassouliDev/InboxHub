// Settings > General > Language. The window changes where it stands: loading it
// again would load every account again, ending calls and losing messages you
// were writing. Texts from the page's own HTML and trLive() are changed by
// I18N.translatePage(); the rest is drawn again here, or the next time it opens
// (dialogs, menus, the Add account page and the Inbox).
window.api.on('language', (next) => {
  MenuUI.close();
  I18N.setLanguage(next);
  I18N.translatePage();
  Titlebar.languageChanged();
  Settings.rebuild();
  showTheme(theme);
  showMuteAll(muteAll);
  renderUpdate(updateState);
  renderInboxBadge();
  renderAgentPage();
  accounts.forEach(paintProblem);
  Object.keys(wakingEls).forEach((id) => {
    const acc = accounts.find((a) => a.id === id);
    removeWaking(id);
    if (acc) showWaking(acc);
  });
  renderTabs(); // also sends the menus and the tray their words
});
