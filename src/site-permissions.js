// What a website added by its address may use. The built-in services get the
// microphone, notifications and so on without a question; a site InboxHub knows
// nothing about has to ask, and the answer is remembered for that account.
//
// An answer belongs to one origin (https://chat.example.com). Only the page
// itself can ask: never a frame from elsewhere inside it, and never another
// site the account happens to be on, such as a sign-in page. The request and
// the check handler in main.js both go through here, so they always agree.
//
// Kept in settings.json as customSites: { accountId: { url, answers } }, and
// not with the account, so that a backup can't carry an answer along. The
// address is there too: it also brings the account back if accounts.json is lost.
// No Electron in here, so the tests can run it.
const { readAddress, isCustom, within } = require('./custom-sites');
const { createTurns } = require('./screen-share-rules');

const KINDS = ['notifications', 'microphone', 'camera', 'screen', 'clipboard'];
// Harmless, or only possible right after a click in the page, as in a browser.
const NO_QUESTION = new Set(['fullscreen', 'clipboard-sanitized-write', 'speaker-selection', 'mediaKeySystem']);
const MAX_ORIGINS = 20;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function originOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.origin : '';
  } catch {
    return '';
  }
}

// What a permission is called here. null: never, for a site like this.
function kindsOf(permission, details = {}) {
  if (NO_QUESTION.has(permission)) return [];
  if (permission === 'notifications') return ['notifications'];
  if (permission === 'clipboard-read') return ['clipboard'];
  if (permission === 'display-capture') return ['screen'];
  if (permission !== 'media') return null;
  const types = details.mediaTypes || [];
  const kinds = [...(types.includes('audio') ? ['microphone'] : []), ...(types.includes('video') ? ['camera'] : [])];
  return kinds.length ? kinds : ['microphone', 'camera'];
}

// The origin that asks, or '' when it may not ask at all. page: the address of
// the whole page, '' when there is none (a service worker).
function askingOrigin({ requesting, page, embedding }, hosts) {
  const origin = originOf(requesting);
  if (!origin || (page && originOf(page) !== origin) || (embedding && originOf(embedding) !== origin)) return '';
  if (!page && !embedding) return '';
  return hosts.some((h) => within(new URL(origin).host, h)) ? origin : '';
}

// Whatever is in settings.json -> only what makes sense.
function cleanSites(raw) {
  const out = {};
  for (const [id, site] of Object.entries(isObject(raw) ? raw : {})) {
    const { url } = readAddress(isObject(site) ? site.url : '');
    if (!url) continue;
    const answers = {};
    for (const [origin, given] of Object.entries(isObject(site.answers) ? site.answers : {}).slice(0, MAX_ORIGINS)) {
      if (originOf(origin) !== origin || !isObject(given)) continue;
      const kept = KINDS.filter((k) => typeof given[k] === 'boolean').map((k) => [k, given[k]]);
      if (kept.length) answers[origin] = Object.fromEntries(kept);
    }
    out[id] = { url, answers };
  }
  return out;
}

// The accounts changed: new ones start without answers, removed ones are
// forgotten, and an address on another origin starts over.
function sitesOfAccounts(sites, accounts) {
  const out = {};
  for (const acc of accounts.filter(isCustom)) {
    const { url } = readAddress(acc.url);
    if (!url) continue;
    const before = Object.hasOwn(sites, acc.id) ? sites[acc.id] : null;
    out[acc.id] = { url, answers: before && originOf(before.url) === originOf(url) ? before.answers : {} };
  }
  return out;
}

// read() / write(sites): what is in the settings.
// ask({ id, origin, kinds, contents }) -> 'allow', 'block' or 'later'; null when it got no answer.
// canAsk(contents, id): whether the page is on screen. A page in the
// background waits with its question until you open it.
function createSitePermissions({ read, write, ask, canAsk }) {
  const inTurn = createTurns(); // one question at a time
  const later = new Set(); // "Not now": not asked again until InboxHub restarts
  const laterKey = (id, origin, kind) => `${id} ${origin} ${kind}`;
  let waiting = [];

  const site = (id) => (Object.hasOwn(read(), id) ? read()[id] : null);
  const answer = (id, origin, kind) => ((site(id) || { answers: {} }).answers[origin] || {})[kind];

  function set(id, origin, kind, value) {
    const sites = read();
    if (!site(id) || !KINDS.includes(kind)) return;
    later.delete(laterKey(id, origin, kind));
    const answers = { ...sites[id].answers, [origin]: { ...sites[id].answers[origin] } };
    if (typeof value === 'boolean') answers[origin][kind] = value;
    else delete answers[origin][kind];
    if (!Object.keys(answers[origin]).length) delete answers[origin];
    write({ ...sites, [id]: { ...sites[id], answers } });
  }

  // true, false, or null when there is no answer yet.
  function decided(id, origin, kinds) {
    if (!site(id) || kinds.some((k) => answer(id, origin, k) === false)) return false;
    if (kinds.every((k) => answer(id, origin, k) === true)) return true;
    return kinds.some((k) => later.has(laterKey(id, origin, k))) ? false : null;
  }

  // Asks again whether waiting pages can be shown a question now.
  function recheck() {
    const now = waiting;
    waiting = [];
    for (const w of now) {
      if (w.contents.isDestroyed()) w.done(false);
      else if (canAsk(w.contents, w.id)) w.done(true);
      else waiting.push(w);
    }
  }

  function onScreen(contents, id, about) {
    if (contents.isDestroyed()) return false;
    if (canAsk(contents, id)) return true;
    // Asked again by a page that loaded anew: the older question goes.
    waiting = waiting.filter((w) => {
      const same = w.contents === contents && w.about === about;
      if (same) w.done(false);
      return !same;
    });
    return new Promise((done) => waiting.push({ contents, id, about, done }));
  }

  async function request({ id, origin, kinds, contents }) {
    if (!origin || !kinds) return false;
    if (!kinds.length) return true;
    const quick = decided(id, origin, kinds);
    if (quick !== null) return quick;
    if (!(await onScreen(contents, id, kinds.join()))) return false;
    return (await inTurn(async () => {
      // Things may have changed while it waited its turn.
      if (contents.isDestroyed() || originOf(contents.getURL()) !== origin) return false;
      const known = decided(id, origin, kinds);
      if (known !== null) return known;
      const address = originOf(site(id).url);
      const open = kinds.filter((k) => answer(id, origin, k) === undefined);
      const said = await ask({ id, origin, kinds: open, contents });
      // Removed, or moved to another site, while the question was open.
      if (!site(id) || originOf(site(id).url) !== address) return false;
      if (said === 'allow' || said === 'block') open.forEach((k) => set(id, origin, k, said === 'allow'));
      else if (said === 'later') open.forEach((k) => later.add(laterKey(id, origin, k)));
      return decided(id, origin, kinds) === true;
    })) === true;
  }

  // The same answer without asking: undecided counts as no.
  function check({ id, origin, permission, mediaType }) {
    if (!origin) return false;
    // Chromium also asks about "media" as a whole; each device is asked for by itself anyway.
    if (permission === 'media' && !['audio', 'video'].includes(mediaType)) {
      return answer(id, origin, 'microphone') === true || answer(id, origin, 'camera') === true;
    }
    const kinds = kindsOf(permission, { mediaTypes: [mediaType] });
    return Boolean(kinds) && Boolean(site(id)) && kinds.every((k) => answer(id, origin, k) === true);
  }

  // For the window: the answers per origin, with the page's own origin even
  // when it hasn't asked for anything.
  function list(id, page) {
    if (!site(id)) return [];
    const { url, answers } = site(id);
    const origins = new Set([...(page ? [page] : []), ...Object.keys(answers)]);
    if (!origins.size) origins.add(originOf(url));
    return [...origins].map((origin) => ({ origin, answers: { ...answers[origin] } }));
  }

  const mayNotify = (id) => Boolean(site(id)) && Object.values(site(id).answers).some((a) => a.notifications === true);

  return { request, check, set, list, mayNotify, recheck };
}

module.exports = { KINDS, kindsOf, askingOrigin, originOf, cleanSites, sitesOfAccounts, createSitePermissions };
