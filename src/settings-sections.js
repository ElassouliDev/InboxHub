// The sections of the Settings page: General, Notifications, Updates, Backup.
// (settings-page.js says how to add one from another file.)
Settings.addSection({
  id: 'general',
  title: 'General',
  order: 10,
  build(body) {
    body.append(
      Settings.choice({ key: 'theme', label: 'Theme', options: [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] }),
      Settings.toggle({
        key: 'openAtLogin',
        label: 'Open at login',
        hint: 'InboxHub starts in the background when you sign in to your computer.',
        show: (v) => v.canOpenAtLogin,
      }),
    );
  },
});

Settings.addSection({
  id: 'notifications',
  title: 'Notifications',
  order: 20,
  build(body) {
    body.append(
      Settings.toggle({ key: 'muteAll', label: 'Mute all notifications', hint: 'No notifications, sounds or shaking from any account. Calls still come through.' }),
      Settings.toggle({ key: 'shakeOnMessage', label: 'Shake on new messages', hint: 'The account\u2019s icon shakes, and the Dock or taskbar icon asks for attention when you\u2019re in another app.' }),
    );
    buildWorkHours(body); // work-hours.js
  },
});

Settings.addSection({
  id: 'updates',
  title: 'Updates',
  order: 80,
  build(body) {
    const { el } = Settings;
    const line = el('div', 'set-row');
    const text = el('div', 'set-text');
    const name = el('span', 'set-label');
    const state = el('p', 'set-hint');
    text.append(name, state);
    const button = Settings.action('', () => {
      const { phase } = update;
      if (['available', 'failed', 'paused'].includes(phase)) window.api.startUpdate();
      else if (phase === 'downloading') window.api.pauseUpdate();
      else if (phase === 'ready') window.api.restartToUpdate();
      else window.api.checkUpdates();
    });
    line.append(text, button);
    body.append(
      line,
      Settings.toggle({ key: 'autoUpdateCheck', label: 'Check for updates automatically' }),
      Settings.toggle({
        key: 'autoInstallUpdates',
        label: 'Install updates automatically',
        hint: 'New versions download in the background and install when you quit or restart InboxHub.',
        show: (v) => v.canInstallUpdates,
      }),
    );
    // The same steps as the button at the bottom of the sidebar.
    let update = { phase: 'idle' };
    const paint = () => {
      const { phase, version: v, percent, inBrowser, preparing } = update;
      name.textContent = `InboxHub ${appInfo.version}`;
      state.textContent = {
        available: `InboxHub ${v} is available.`,
        downloading: preparing ? `Checking InboxHub ${v}\u2026` : `Downloading InboxHub ${v}\u2026 ${percent}%`,
        paused: `The InboxHub ${v} download is paused at ${percent}%.`,
        ready: `InboxHub ${v} is ready to install.`,
        installing: `Installing InboxHub ${v}\u2026`,
        failed: `The update to InboxHub ${v} didn\u2019t finish.`,
      }[phase] || '';
      button.textContent = {
        available: inBrowser ? 'Download' : 'Update', downloading: 'Pause', paused: 'Resume', ready: 'Restart to update', installing: 'Installing\u2026', failed: 'Try again',
      }[phase] || 'Check now';
      button.disabled = phase === 'installing' || (phase === 'downloading' && Boolean(preparing));
    };
    const show = (next) => { update = next; paint(); };
    window.api.on('update-state', show);
    window.api.updateState().then(show);
    Settings.onRefresh(paint);
  },
});

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
  title: 'Backup',
  order: 90,
  build(body) {
    const { el } = Settings;
    const SETTING_NAMES = {
      theme: 'theme', muteAll: 'notifications', shakeOnMessage: 'notifications',
      autoUpdateCheck: 'updates', autoInstallUpdates: 'updates', workHours: 'work hours', savedReplies: 'saved replies',
    };
    const intro = el('p', 'set-intro', 'Save your list of accounts (names, services, website addresses, colours, groups, order and mutes) and your settings, with your saved replies, to a file. Restore it here or on another computer.');
    const warning = el('p', 'set-intro');
    warning.append(el('strong', '', 'Sign-ins are not in the file. '), 'After restoring on another computer, you need to sign in to each account again. Messages and passwords aren\u2019t in it either.');
    const exportBtn = Settings.action('Export a backup\u2026', async () => {
      const r = await window.api.exportBackup();
      if (r.canceled) return;
      say(r.error || `Saved ${plural(r.accounts, 'account')} and your settings to ${r.file}.`);
    });
    const chooseBtn = Settings.action('Restore from a backup\u2026', async () => {
      const r = await window.api.chooseBackup();
      if (r.canceled) return;
      if (r.error) say(r.error);
      else preview(r);
    });
    const buttons = el('div', 'set-actions');
    buttons.append(exportBtn, chooseBtn);
    const result = el('div', 'backup-result');
    result.setAttribute('role', 'status');
    body.append(intro, warning, buttons, result);

    const say = (text) => result.replaceChildren(el('p', 'backup-note', text));

    // What the chosen file would do. Nothing happens before "Restore".
    function preview({ file, add, same, unknown, unusable, settings }) {
      const box = el('div', 'backup-preview');
      box.tabIndex = -1;
      box.append(el('h3', '', `Restore from ${file}?`));
      const list = (title, items) => {
        if (!items.length) return;
        box.append(el('p', 'backup-title', title));
        const ul = el('ul');
        items.forEach((text) => ul.append(el('li', '', text)));
        box.append(ul);
      };
      const label = (a) => `${a.name} \u00b7 ${serviceOf(a).label}${a.group ? ` \u00b7 ${a.group}` : ''}`;
      list(`${plural(add.length, 'account')} will be added:`, add.map(label));
      list(`Already in InboxHub, so skipped (${same.length}):`, same.map(label));
      list('Skipped, because this version of InboxHub doesn\u2019t have these services. Update InboxHub to add them:', unknown.map((a) => `${a.name} \u00b7 ${a.service}`));
      list('Skipped, because the address of these websites can\u2019t be opened:', unusable);
      if (!add.length) box.append(el('p', '', 'There are no new accounts in this file.'));
      let withSettings = null;
      if (settings.length) {
        const names = [...new Set(settings.map((k) => SETTING_NAMES[k] || k))].join(', ');
        withSettings = el('input');
        withSettings.type = 'checkbox';
        withSettings.checked = true;
        const line = el('label', 'backup-settings');
        line.append(withSettings, `Use the settings in this file too (${names})`);
        box.append(line);
      }
      box.append(el('p', 'set-hint', 'Your current accounts stay as they are, signed in. You need to sign in to each added account.'));
      const restore = Settings.action('Restore', () => {
        restore.disabled = true;
        restoreNow(Boolean(withSettings && withSettings.checked));
      }, 'primary');
      const cancel = Settings.action('Cancel', () => { result.replaceChildren(); chooseBtn.focus(); });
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
        const text = added.length ? `Added ${plural(added.length, 'account')}. Click each one in the sidebar to sign in.` : '';
        say([text, settings ? 'Your settings were restored.' : ''].filter(Boolean).join(' '));
      } catch (err) {
        console.error('Restore failed:', err);
        say('The accounts couldn\u2019t be saved, so none were added. Check that the disk isn\u2019t full and try again.');
      }
      chooseBtn.focus({ preventScroll: true });
    }
  },
});
