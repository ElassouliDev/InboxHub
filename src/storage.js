// Saving and loading accounts.json and settings.json so that a crash, a power
// cut or a full disk never costs anyone their accounts:
//  - a file is written under another name first and then swapped in, so it is
//    always either the old version or the new one, never half of one
//  - the last good version is also kept next to it, as <file>.bak
//  - a file that can't be read is never overwritten: it is kept aside as
//    <file>.damaged-<time> before anything takes its place
const fs = require('fs');
const path = require('path');
const { SERVICES } = require('./services');
const { CUSTOM, serviceFor } = require('./custom-sites');

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// No accounts at all is fine: that is what removing the last one leaves.
const isAccountList = (v) => Array.isArray(v) && v.every((a) => isObject(a) && typeof a.id === 'string' && a.id !== '');

// On Windows a virus scanner or a backup tool can hold a file for a moment.
// Wait a little and try again before calling it a failure.
function patiently(fn) {
  for (let tries = 0; ; tries++) {
    try {
      return fn();
    } catch (err) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code) || tries >= 4) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function flushToDisk(target, flags) {
  const fd = fs.openSync(target, flags);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function writeWhole(file, text) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, text);
  // Without this, a power cut can leave the new name pointing at an empty file.
  flushToDisk(temp, 'r+');
  patiently(() => fs.renameSync(temp, file));
  // Mac and Linux: make the swap itself survive a power cut too. Windows can't open folders.
  try {
    flushToDisk(path.dirname(file), 'r');
  } catch {}
}

// { state: 'ok', value }, { state: 'missing' } or { state: 'damaged' }
function readChecked(file, isValid) {
  let text;
  try {
    text = patiently(() => fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { state: err.code === 'ENOENT' ? 'missing' : 'damaged' };
  }
  try {
    const value = JSON.parse(text);
    if (isValid(value)) return { state: 'ok', value };
  } catch {}
  return { state: 'damaged' };
}

// Copied rather than moved, so the original stays in place until its
// replacement is ready. A file we may not read can still be moved.
function keepAside(file) {
  const aside = `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  try {
    fs.copyFileSync(file, aside, fs.constants.COPYFILE_EXCL);
  } catch {
    patiently(() => fs.renameSync(file, aside));
  }
  console.error(`${file} was damaged. Kept a copy as ${aside}`);
}

function createStore(file, isValid) {
  const backup = `${file}.bak`;

  // If the damaged file can't be kept, this throws and nothing is overwritten.
  const replace = (target, text) => {
    if (readChecked(target, isValid).state === 'damaged') keepAside(target);
    writeWhole(target, text);
  };

  const save = (value) => {
    // Never let something we couldn't load again replace a good file and its backup.
    if (!isValid(value)) throw new Error(`Refusing to save invalid data to ${file}`);
    const text = JSON.stringify(value, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    replace(file, text);
    // Only once the file itself is safely in place, so one of the two is always good.
    replace(backup, text);
  };

  // `whenDamaged` gives the value to go on with when both files are lost.
  const load = (whenNew, whenDamaged = whenNew) => {
    const main = readChecked(file, isValid);
    const saved = readChecked(backup, isValid);
    if (main.state === 'ok' && saved.state === 'ok') return main.value;
    let value;
    if (main.state === 'ok') value = main.value; // no backup yet
    else if (saved.state === 'ok') value = saved.value;
    else if (main.state === 'missing' && saved.state === 'missing') return whenNew();
    else value = whenDamaged();
    try {
      save(value);
    } catch (err) {
      console.error('Could not repair', file, err);
    }
    return value;
  };

  return { load, save };
}

// ---------- accounts from their session folders ----------
// Each account's sign-in lives in Partitions/<id>, whatever happens to
// accounts.json. The folder doesn't say which service it belongs to, but the
// sites that stored data in it do. Names, colours and groups are lost.

// The service's own sites, without those it shares with another service
// (Messenger also uses facebook.com, GitLab signs in through github.com).
const mainHosts = new Set(Object.values(SERVICES).map((s) => s.hosts[0]));
const ownHosts = (svc) => svc.hosts.filter((h, i) => i === 0 || !mainHosts.has(h));

function serviceOfFolder(dir) {
  let databases = [];
  try {
    // Folders such as https_web.telegram.org_0.indexeddb.leveldb
    databases = fs.readdirSync(path.join(dir, 'IndexedDB')).map((n) => (n.match(/^https_(.+)_\d+\.indexeddb/) || [])[1]).filter(Boolean);
  } catch {}
  let cookies = '';
  for (const file of ['Cookies', path.join('Network', 'Cookies')]) {
    try {
      // Site names are stored as plain text; only the cookie values are encrypted.
      cookies += fs.readFileSync(path.join(dir, file), 'latin1');
    } catch {}
  }
  const scores = new Map();
  for (const [key, svc] of Object.entries(SERVICES)) {
    let score = 0;
    for (const host of ownHosts(svc)) {
      if (databases.some((d) => d === host || d.endsWith(`.${host}`))) score += 1e6;
      // Not inside a longer name: "x.com" is also the end of "netflix.com".
      score += (cookies.match(new RegExp(`(?<![a-z0-9-])${host.replaceAll('.', '\\.')}`, 'g')) || []).length;
    }
    if (score) scores.set(key, score);
  }
  // Signs of both Messenger and Facebook mean Messenger: a Facebook account never opens messenger.com.
  for (const key of [...scores.keys()]) {
    const visited = [...scores.keys()].some((k) => k !== key && SERVICES[k].hosts.includes(SERVICES[key].hosts[0]));
    if (visited) scores.delete(key);
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([key]) => key)[0] || null;
}

// sites: what the settings know of accounts on other websites, { id: { url } }.
function rebuildAccounts(partitionsDir, sites = {}) {
  let folders = [];
  try {
    folders = fs.readdirSync(partitionsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {}
  const count = {};
  const accounts = [];
  for (const folder of folders) {
    let id = folder;
    try {
      id = decodeURIComponent(folder); // Chromium escapes unusual characters
    } catch {}
    if (Object.hasOwn(sites, id)) {
      const { url } = sites[id];
      const { label, color } = serviceFor({ service: CUSTOM, url });
      accounts.push({ id, name: label, color, service: CUSTOM, url, mutedUntil: 0 });
      continue;
    }
    // Removing an account empties its folder but leaves it behind, so a
    // folder no service left anything in is not brought back.
    const service = serviceOfFolder(path.join(partitionsDir, folder));
    if (!service) continue;
    count[service] = (count[service] || 0) + 1;
    const { label, color } = SERVICES[service];
    accounts.push({ id, name: count[service] > 1 ? `${label} ${count[service]}` : label, color, service, mutedUntil: 0 });
  }
  return accounts;
}

module.exports = { createStore, writeWhole, isAccountList, isObject, rebuildAccounts };
