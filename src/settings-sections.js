// The sections of the Settings page: General, Notifications, Updates, Backup.
// (settings-page.js says how to add one from another file.)
Settings.addSection({
  id: 'general',
  title: trKey('General'),
  order: 10,
  build(body) {
    body.append(
      Settings.choice({ key: 'theme', label: tr('Theme'), options: [['system', tr('System')], ['light', tr('Light')], ['dark', tr('Dark')]] }),
      Settings.choice({ key: 'language', label: tr('Language'), options: [['system', tr('Same as computer')], ['en', 'English'], ['ar', 'العربية']] }),
      Settings.toggle({
        key: 'openAtLogin',
        label: tr('Open at login'),
        hint: tr('InboxHub starts in the background when you sign in to your computer.'),
        show: (v) => v.canOpenAtLogin,
      }),
      Settings.toggle({
        key: 'pauseVideos',
        label: tr('Pause videos when you leave an account'),
        hint: tr('Videos such as reels stop when you open another account. Calls, voice messages and music go on. A speaker on the account\u2019s icon shows where sound is playing: click it to stop the sound.'),
      }),
    );
  },
});

Settings.addSection({
  id: 'notifications',
  title: trKey('Notifications'),
  order: 20,
  build(body) {
    body.append(
      Settings.toggle({ key: 'muteAll', label: tr('Mute all notifications'), hint: tr('No notifications, sounds or shaking from any account. Calls still come through.') }),
      Settings.toggle({ key: 'shakeOnMessage', label: tr('Shake on new messages'), hint: tr('The account\u2019s icon shakes, and the Dock or taskbar icon asks for attention when you\u2019re in another app.') }),
    );
    buildWorkHours(body); // work-hours.js
  },
});

let shownUpdate = { phase: 'idle' };
const setUpdate = (next) => { shownUpdate = next; Settings.refresh(); };
window.api.on('update-state', setUpdate);
window.api.updateState().then(setUpdate);

Settings.addSection({
  id: 'updates',
  title: trKey('Updates'),
  order: 80,
  build(body) {
    const { el } = Settings;
    const line = el('div', 'set-row');
    const text = el('div', 'set-text');
    const name = el('span', 'set-label');
    const state = el('p', 'set-hint');
    text.append(name, state);
    const button = Settings.action('', () => {
      const { phase } = shownUpdate;
      if (['available', 'failed', 'paused'].includes(phase)) window.api.startUpdate();
      else if (phase === 'downloading') window.api.pauseUpdate();
      else if (phase === 'ready') window.api.restartToUpdate();
      else window.api.checkUpdates();
    });
    line.append(text, button);
    body.append(
      line,
      Settings.toggle({ key: 'autoUpdateCheck', label: tr('Check for updates automatically') }),
      Settings.toggle({
        key: 'autoInstallUpdates',
        label: tr('Install updates automatically'),
        hint: tr('New versions download in the background and install when you quit or restart InboxHub.'),
        show: (v) => v.canInstallUpdates,
      }),
    );
    // The same steps as the button at the bottom of the sidebar.
    const paint = () => {
      const { phase, version, percent, inBrowser, preparing } = shownUpdate;
      name.textContent = `InboxHub ${appInfo.version}`;
      state.textContent = {
        available: tr('InboxHub {version} is available.', { version }),
        downloading: preparing ? tr('Checking InboxHub {version}\u2026', { version }) : tr('Downloading InboxHub {version}\u2026 {percent}%', { version, percent }),
        paused: tr('The InboxHub {version} download is paused at {percent}%.', { version, percent }),
        ready: tr('InboxHub {version} is ready to install.', { version }),
        installing: tr('Installing InboxHub {version}\u2026', { version }),
        failed: tr('The update to InboxHub {version} didn\u2019t finish.', { version }),
      }[phase] || '';
      button.textContent = {
        available: inBrowser ? tr('Download') : tr('Update'), downloading: tr('Pause'), paused: tr('Resume'), ready: tr('Restart to update'), installing: tr('Installing\u2026'), failed: tr('Try again'),
      }[phase] || tr('Check now');
      button.disabled = phase === 'installing' || (phase === 'downloading' && Boolean(preparing));
    };
    Settings.onRefresh(paint);
  },
});

// Adds the accounts of a backup next to the ones already here.
async function addRestoredAccounts(restored) {
  const before = accounts;
  accounts = [...accounts, ...restored];
  normalizeGroups();
  try {
    await persist(); // also gets each account's session ready, before its page loads
  } catch (err) {
    accounts = before;
    renderTabs();
    throw err;
  }
  restored.forEach((acc) => createView(acc));
  renderTabs();
}

Settings.addSection({
  id: 'backup',
  title: trKey('Backup'),
  order: 90,
  build(body) {
    const { el } = Settings;
    const SETTING_NAMES = {
      theme: tr('theme'), language: tr('language'), muteAll: tr('notifications'), shakeOnMessage: tr('notifications'), pauseVideos: tr('videos'),
      autoUpdateCheck: tr('updates'), autoInstallUpdates: tr('updates'), workHours: tr('work hours'), savedReplies: tr('saved replies'),
    };
    const intro = el('p', 'set-intro', tr('Save your list of accounts (names, services, website addresses, colours, groups, order and mutes) and your settings, with your saved replies, to a file. Restore it here or on another computer.'));
    const warning = el('p', 'set-intro');
    warning.append(el('strong', '', tr('Sign-ins are not in the file.')), ' ', tr('After restoring on another computer, you need to sign in to each account again. Messages and passwords aren\u2019t in it either.'));
    const exportBtn = Settings.action(tr('Export a backup\u2026'), async () => {
      const r = await window.api.exportBackup();
      if (r.canceled) return;
      say(r.error || trn(r.accounts, 'Saved {n} account and your settings to {file}.', 'Saved {n} accounts and your settings to {file}.', { file: r.file }));
    });
    const chooseBtn = Settings.action(tr('Restore from a backup\u2026'), async () => {
      const r = await window.api.chooseBackup();
      if (r.canceled) return;
      if (r.error) say(r.error);
      else preview(r);
    });
    const buttons = el('div', 'set-actions');
    buttons.append(exportBtn, chooseBtn);
    const result = el('div', 'backup-result');
    result.setAttribute('role', 'status');
    result.dataset.answer = '';
    body.append(intro, warning, buttons, result);

    const say = (text) => result.replaceChildren(el('p', 'backup-note', text));

    // What the chosen file would do. Nothing happens before "Restore".
    function preview({ file, add, same, unknown, unusable, settings }) {
      const box = el('div', 'backup-preview');
      box.tabIndex = -1;
      box.append(el('h3', '', tr('Restore from {file}?', { file })));
      const list = (title, items) => {
        if (!items.length) return;
        box.append(el('p', 'backup-title', title));
        const ul = el('ul');
        items.forEach((text) => ul.append(el('li', '', text)));
        box.append(ul);
      };
      const label = (a) => [a.name, serviceOf(a).label, a.group].filter(Boolean).map(isolate).join(' \u00b7 ');
      list(trn(add.length, '{n} account will be added:', '{n} accounts will be added:'), add.map(label));
      list(tr('Already in InboxHub, so skipped ({n}):', { n: same.length }), same.map(label));
      list(tr('Skipped, because this version of InboxHub doesn\u2019t have these services. Update InboxHub to add them:'), unknown.map((a) => `${isolate(a.name)} \u00b7 ${isolate(a.service)}`));
      list(tr('Skipped, because the address of these websites can\u2019t be opened:'), unusable);
      if (!add.length) box.append(el('p', '', tr('There are no new accounts in this file.')));
      let withSettings = null;
      if (settings.length) {
        const names = [...new Set(settings.map((k) => SETTING_NAMES[k] || k))].join(tr(', '));
        withSettings = el('input');
        withSettings.type = 'checkbox';
        withSettings.checked = true;
        const line = el('label', 'backup-settings');
        line.append(withSettings, tr('Use the settings in this file too ({names})', { names }));
        box.append(line);
      }
      box.append(el('p', 'set-hint', tr('Your current accounts stay as they are, signed in. You need to sign in to each added account.')));
      const restore = Settings.action(tr('Restore'), () => {
        restore.disabled = true;
        restoreNow(Boolean(withSettings && withSettings.checked));
      }, 'primary');
      const cancel = Settings.action(tr('Cancel'), () => { result.replaceChildren(); chooseBtn.focus(); });
      const canRestore = () => { restore.disabled = !add.length && !(withSettings && withSettings.checked); };
      if (withSettings) withSettings.onchange = canRestore;
      canRestore();
      const actions = el('div', 'set-actions');
      actions.append(restore, cancel);
      box.append(actions);
      result.replaceChildren(box);
      box.focus({ preventScroll: true });
      box.scrollIntoView({ block: 'nearest' });
    }

    async function restoreNow(settings) {
      try {
        const { accounts: added } = await window.api.restoreBackup({ settings });
        await addRestoredAccounts(added);
        const text = added.length ? trn(added.length, 'Added {n} account. Click it in the sidebar to sign in.', 'Added {n} accounts. Click each one in the sidebar to sign in.') : '';
        say([text, settings ? tr('Your settings were restored.') : ''].filter(Boolean).join(' '));
      } catch (err) {
        console.error('Restore failed:', err);
        say(tr('The accounts couldn\u2019t be saved, so none were added. Check that the disk isn\u2019t full and try again.'));
      }
      chooseBtn.focus({ preventScroll: true });
    }
  },
});
