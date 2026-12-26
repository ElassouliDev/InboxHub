// What goes into a backup file and what comes out of one. (Choosing the file is
// in backup-files.js.)
//
// A backup lists the accounts and the app's settings, never anything that would
// open an account: no sign-ins, no cookies, and not even the accounts' ids,
// which name the folders their sign-ins are kept in. Both ways only the fields
// listed here are copied, so nothing else can slip in or out.
//
// Restoring only ever adds accounts. The ones already in the app stay, signed in.
const crypto = require('crypto');
const { tr } = require('./i18n');
const { SERVICES } = require('./services');
const { CUSTOM, readAddress, isCustom, serviceFor } = require('./custom-sites');
const { cleanSetting, BACKUP_SETTINGS } = require('./app-settings');
const { MUTE_FOREVER } = require('./quiet');

const APP = 'InboxHub';
// Raised only when older versions could no longer read the file properly. New
// optional fields don't need it: a version that doesn't know them skips them.
const FORMAT = 1;
const MAX_BYTES = 4 * 1024 * 1024; // room for the longest saved replies
const MAX_ACCOUNTS = 200;
const MAX_NAME = 200;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// A name on one line, without invisible control characters, at a sane length.
const cleanName = (v) => (typeof v === 'string' ? [...v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()].slice(0, MAX_NAME).join('').trim() : '');

// A website's address without what comes after ? or #: that can be a personal
// link, which opens the account for whoever has it.
function plainAddress(v) {
  const { url } = readAddress(v);
  return url && url.replace(/[?#].*$/, '');
}

// An account's own options, besides its name and service. Each function gets
// the stored value (and the account and time) and returns what to keep, or
// undefined for nothing. A new per-account option is one line here.
const ACCOUNT_OPTIONS = {
  // The address of an "Other website" account. What that site may use is not
  // here on purpose: it is asked again on every computer.
  url: (v, { account }) => (isCustom(account) ? plainAddress(v) : undefined),
  color: (v, { account }) => (/^#[0-9a-f]{6}$/i.test(v) ? v : serviceFor(account).color),
  group: (v) => cleanName(v) || undefined,
  sleep: (v) => (v === true ? true : undefined),
  // Still muted, for good or until a time that hasn't passed.
  mutedUntil: (v, { now }) => (v === MUTE_FOREVER || (Number.isFinite(v) && v > now) ? v : 0),
};

function cleanAccount(a, now) {
  const out = { name: cleanName(a.name) || serviceFor(a).label, service: a.service };
  for (const [key, clean] of Object.entries(ACCOUNT_OPTIONS)) {
    const value = clean(a[key], { account: a, now });
    if (value !== undefined) out[key] = value;
  }
  return out;
}

const knownService = (key) => key === CUSTOM || Object.hasOwn(SERVICES, key);
// A website account whose address can't be opened is not restored.
const usable = (a) => !isCustom(a) || Boolean(readAddress(a.url).url);

// Group names are cleaned the same way as on the accounts, so they still match.
// "Turn on until the next work period" was for that evening only.
function cleanHours(workHours) {
  const groups = workHours.groups.map((g) => ({ ...g, group: cleanName(g.group) })).filter((g) => g.group);
  return { all: workHours.all, groups };
}

function cleanSettings(settings) {
  const out = {};
  for (const key of BACKUP_SETTINGS) {
    if (!Object.hasOwn(settings, key)) continue;
    const value = cleanSetting(key, settings[key]);
    if (value !== undefined) out[key] = key === 'workHours' ? cleanHours(value) : value;
  }
  return out;
}

function makeBackup({ accounts, settings, version, now }) {
  return {
    app: APP,
    format: FORMAT,
    version,
    created: new Date(now).toISOString(),
    note: 'Accounts and settings only. Sign-ins are not included: after restoring on another computer, sign in to each account again.',
    // An older version's account may have no service: that means WhatsApp.
    accounts: accounts.map((a) => cleanAccount({ ...a, service: knownService(a.service) ? a.service : 'whatsapp' }, now)),
    settings: cleanSettings(settings),
  };
}

// The text of a backup file -> { accounts, settings, unknown, unusable }, where
// unknown lists accounts of services this version doesn't have, and unusable
// the names of websites whose address is no good. Throws an Error whose
// message can be shown when the file can't be used; nothing is half read.
function readBackup(text, now) {
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error(tr('This file is too big to be an InboxHub backup.'));
  let data;
  try {
    data = JSON.parse(text.replace(/^\ufeff/, '')); // some editors add a mark at the start
  } catch {
    throw new Error(tr('This file isn\u2019t an InboxHub backup, or it is damaged.'));
  }
  if (!isObject(data) || data.app !== APP || !Number.isInteger(data.format) || data.format < 1) {
    throw new Error(tr('This file isn\u2019t an InboxHub backup.'));
  }
  if (data.format > FORMAT) throw new Error(tr('This backup was made by a newer version of InboxHub. Update InboxHub, then try again.'));
  const { accounts, settings = {} } = data;
  const whole = Array.isArray(accounts) && isObject(settings)
    && accounts.every((a) => isObject(a) && typeof a.service === 'string' && typeof a.name === 'string');
  if (!whole) throw new Error(tr('This backup is damaged, so nothing was restored.'));
  if (accounts.length > MAX_ACCOUNTS) throw new Error(tr('This backup lists more than {n} accounts, so it can\u2019t be restored.', { n: MAX_ACCOUNTS }));
  return {
    accounts: accounts.filter((a) => knownService(a.service) && usable(a)).map((a) => cleanAccount(a, now)),
    unknown: accounts.filter((a) => !knownService(a.service)).map((a) => ({ name: cleanName(a.name), service: cleanName(a.service) })),
    unusable: accounts.filter((a) => !usable(a)).map((a) => cleanName(a.name)),
    settings: cleanSettings(settings),
  };
}

// Which accounts to add: those the app doesn't have yet, going by service (or
// website) and name. Counted, because two accounts may share both: a backup with two
// "WhatsApp" restores two, and restoring it again adds none.
function planRestore(backup, current) {
  const key = (a) => `${a.service}\n${(isCustom(a) && plainAddress(a.url)) || ''}\n${cleanName(a.name)}`;
  const have = new Map();
  current.forEach((a) => have.set(key(a), (have.get(key(a)) || 0) + 1));
  const add = [];
  const same = [];
  for (const acc of backup.accounts) {
    const left = have.get(key(acc)) || 0;
    if (left) have.set(key(acc), left - 1);
    (left ? same : add).push(acc);
  }
  return { add, same, unknown: backup.unknown, unusable: backup.unusable, settings: backup.settings };
}

// A restored account always gets a new id, and so an empty folder to sign in to.
// Random, because a whole list is added within the same millisecond.
function withNewIds(accounts, current) {
  const taken = new Set(current.map((a) => a.id));
  return accounts.map((acc) => {
    let id;
    do id = `acc-${crypto.randomUUID()}`; while (taken.has(id));
    taken.add(id);
    return { id, ...acc };
  });
}

// The work hours to go on with: those from the file, keeping the hours of
// groups the file doesn't mention.
function mergeWorkHours(current, restored) {
  const mine = current.groups.filter((g) => !restored.groups.some((r) => r.group === g.group));
  return { all: restored.all, groups: [...restored.groups, ...mine], onSince: 0 };
}

module.exports = { makeBackup, readBackup, planRestore, withNewIds, mergeWorkHours, MAX_BYTES };
