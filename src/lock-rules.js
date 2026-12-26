// The rules of the app lock, without Electron so the tests can run them.
// app-lock.js does the locking.
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

// ---------- the PIN ----------
const MIN_PIN = 4;
const MAX_PIN = 200;
// About 50 ms and 32 MB for each try, here and for anybody guessing with a copy of the file.
const COST = { N: 2 ** 15, r: 8, p: 1 };
const KEY_BYTES = 32;

// The same PIN however it was typed: ١٢٣٤ on an Arabic keyboard is 1234, and
// an accented letter is the same letter however the keyboard puts it together.
function cleanPin(pin) {
  if (typeof pin !== 'string' || pin.length > MAX_PIN) return '';
  const same = pin.normalize('NFKC')
    .replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660)
    .replace(/[\u06f0-\u06f9]/g, (d) => d.charCodeAt(0) - 0x6f0);
  return [...same].length >= MIN_PIN ? same : '';
}

const derive = (pin, salt) => scrypt(pin, salt, KEY_BYTES, { ...COST, maxmem: 64 * 1024 * 1024 });

// What settings.json keeps. The PIN can't be read back from it.
async function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('base64'), hash: (await derive(pin, salt)).toString('base64') };
}

// A record that makes no sense (edited by hand) fits no PIN: the app stays locked.
async function pinFits(pin, record) {
  const clean = cleanPin(pin);
  const [salt, hash] = ['salt', 'hash'].map((k) => Buffer.from(String((record && record[k]) || ''), 'base64'));
  if (!clean || salt.length < 16 || hash.length !== KEY_BYTES) return false;
  return crypto.timingSafeEqual(await derive(clean, salt), hash);
}

// ---------- wrong tries ----------
// A few typing mistakes are free; then each wrong try costs more waiting.
const WAITS_S = [0, 0, 0, 0, 30, 60, 2 * 60, 5 * 60, 15 * 60, 60 * 60];
const waitAfter = (tries) => WAITS_S[Math.max(0, Math.min(tries, WAITS_S.length) - 1)] * 1000;

// Kept in settings.json, so quitting doesn't start the count again.
const cleanTries = (t) => ({
  count: t && Number.isInteger(t.count) && t.count > 0 ? t.count : 0,
  at: t && Number.isFinite(t.at) ? t.at : 0,
});
const addTry = (tries, now) => ({ count: cleanTries(tries).count + 1, at: now });
// How long until the next try. A clock that was set back never makes the wait longer than it was.
function waitLeft(tries, now) {
  const { count, at } = cleanTries(tries);
  const wait = waitAfter(count);
  return Math.max(0, Math.min(wait, at + wait - now));
}

// ---------- what still gets through while locked ----------
// Messages from the windows that are answered while locked: what the pages need
// to keep running, and the call popup. Every other one is refused, also any
// added later, unless it is listed here.
const WHILE_LOCKED = new Set([
  'accounts:load', 'accounts:save', // starting up; only automatic changes are saved (onlyAutomaticChanges)
  'account:shown', 'account:busy-with', 'badge:set', 'inbox:icon', 'settings:get', 'menu:get', 'update:state',
  'call:incoming', 'call:ended', 'call:action', 'notify:show', 'notify:close', 'attention',
  'window:focus', // brings up the lock screen
]);
// Messages to the main window that are sent while locked. None of them shows or opens anything.
const TO_WINDOW_WHILE_LOCKED = new Set(['update-state', 'recheck-work-hours', 'full-screen', 'settings', 'theme', 'mute-all', 'call-action', 'site-notify']);

// Makes every handler registered from now on follow WHILE_LOCKED.
function guardMessages(ipcMain, isLocked) {
  const { on, handle } = ipcMain;
  const refused = (channel) => isLocked() && !WHILE_LOCKED.has(channel);
  ipcMain.on = (channel, fn) => on.call(ipcMain, channel, (...args) => { if (!refused(channel)) fn(...args); });
  ipcMain.handle = (channel, fn) => handle.call(ipcMain, channel, (...args) => {
    if (refused(channel)) throw new Error('InboxHub is locked');
    return fn(...args);
  });
}

// Whether a new account list differs only in what changes by itself: a timed
// mute that ended, or the unread count of an account that fell asleep.
function onlyAutomaticChanges(before, after) {
  if (!Array.isArray(after) || after.length !== before.length) return false;
  const rest = (a) => {
    const { mutedUntil, asleepUnread, group, ...others } = a;
    return JSON.stringify(Object.entries({ ...others, ...(group ? { group } : {}) }).sort(([x], [y]) => (x < y ? -1 : 1)));
  };
  return after.every((a) => {
    const old = a && before.find((b) => b.id === a.id);
    return Boolean(old) && rest(old) === rest(a) && ((a.mutedUntil || 0) === (old.mutedUntil || 0) || a.mutedUntil === 0);
  }) && new Set(after.map((a) => a.id)).size === after.length;
}

// ---------- locking by itself ----------
// A page that only looks as if it is in a call can't keep the app open for ever.
const CALL_MAX_MS = 3 * 60 * 60 * 1000;
// after: the setting in minutes, or 'off'. 'call': only if no call is going on.
function idleVerdict(after, idleMs) {
  const limit = Number(after) * 60 * 1000;
  if (!limit || idleMs < limit) return 'no';
  return idleMs >= limit + CALL_MAX_MS ? 'lock' : 'call';
}

// ---------- the reset ----------
const RESET_WORD = 'REMOVE';
const confirmsReset = (text) => typeof text === 'string' && text.trim().toUpperCase() === RESET_WORD;

module.exports = {
  MIN_PIN, RESET_WORD, WHILE_LOCKED, TO_WINDOW_WHILE_LOCKED,
  cleanPin, hashPin, pinFits, waitAfter, addTry, waitLeft, guardMessages, onlyAutomaticChanges, idleVerdict, confirmsReset,
};
