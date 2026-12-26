// "Export a backup…" and "Restore from a backup…" on the Settings page: the
// file dialogs around backup.js. A chosen file is read and checked first and
// waits here while the window shows what is in it; nothing changes until the
// person confirms.
const { dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { tr } = require('./i18n');
const { writeWhole } = require('./storage');
const { mergeReplies } = require('./reply-list');
const { makeBackup, readBackup, planRestore, withNewIds, mergeWorkHours, MAX_BYTES } = require('./backup');

const filters = () => [{ name: tr('InboxHub backup'), extensions: ['json'] }];
const twoDigits = (n) => String(n).padStart(2, '0');

function readChosenFile(file) {
  const fd = fs.openSync(file, 'r');
  try {
    // Never more than this is read, whatever the file is.
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    for (let n = 1; n && size < buffer.length; size += n) n = fs.readSync(fd, buffer, size, buffer.length - size, null);
    return buffer.toString('utf8', 0, size);
  } finally {
    fs.closeSync(fd);
  }
}

// getWindow: the window the dialogs belong to. accounts / settings: what the app
// has now. applySetting(key, value) changes one setting as the page would.
function setUpBackup({ getWindow, folder, version, accounts, settings, applySetting }) {
  let chosen = null; // the checked backup the window is showing

  ipcMain.handle('backup:export', async () => {
    const now = new Date();
    const name = `InboxHub-backup-${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}.json`;
    const { canceled, filePath } = await dialog.showSaveDialog(getWindow(), {
      title: tr('Export a backup'), defaultPath: path.join(folder(), name), filters: filters(),
    });
    if (canceled || !filePath) return { canceled: true };
    try {
      const backup = makeBackup({ accounts: accounts(), settings: settings(), version, now: now.getTime() });
      writeWhole(filePath, `${JSON.stringify(backup, null, 2)}\n`);
      return { file: path.basename(filePath), accounts: backup.accounts.length };
    } catch (err) {
      console.error('Could not save the backup:', err);
      fs.rmSync(`${filePath}.tmp`, { force: true });
      return { error: tr('The backup couldn\u2019t be saved there. Choose another folder and try again.') };
    }
  });

  ipcMain.handle('backup:choose', async () => {
    chosen = null;
    const { canceled, filePaths } = await dialog.showOpenDialog(getWindow(), {
      title: tr('Restore from a backup'), defaultPath: folder(), filters: filters(), properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return { canceled: true };
    let text;
    try {
      text = readChosenFile(filePaths[0]);
    } catch (err) {
      console.error('Could not read the backup:', err);
      return { error: tr('This file couldn\u2019t be opened.') };
    }
    try {
      chosen = readBackup(text, Date.now());
    } catch (err) {
      return { error: err.message };
    }
    const { add, same, unknown, unusable, settings: found } = planRestore(chosen, accounts());
    return { file: path.basename(filePaths[0]), add, same, unknown, unusable, settings: Object.keys(found) };
  });

  // Returns the accounts to add, with new ids. The window adds and saves them,
  // as it does for every other change to the list.
  ipcMain.handle('backup:restore', (_e, options) => {
    if (!chosen) return { accounts: [] };
    const plan = planRestore(chosen, accounts());
    chosen = null;
    if (options && options.settings === true) {
      const { workHours, savedReplies, ...rest } = plan.settings;
      if (workHours) applySetting('workHours', mergeWorkHours(settings().workHours, workHours));
      if (savedReplies) applySetting('savedReplies', mergeReplies(settings().savedReplies, savedReplies));
      Object.entries(rest).forEach(([key, value]) => applySetting(key, value));
    }
    return { accounts: withNewIds(plan.add, accounts()) };
  });
}

module.exports = { setUpBackup };
