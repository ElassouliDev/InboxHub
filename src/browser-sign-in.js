// Google refuses to sign in inside apps ("This browser or app may not be
// secure"), and no disguise gets past it reliably. So the sign-in happens in a
// real browser instead: Chrome, Edge or Brave opens normally, with a fresh,
// temporary profile, on Google's sign-in page. Once you are signed in there,
// the browser is closed, the Google sign-in cookies are read from that profile
// and copied into the account's session, and the temporary profile is deleted.
//
// The window you sign in with is a plain browser with no remote control at
// all: Google refuses browsers that are under automation. Only afterwards,
// with Google done, the browser is started once more, invisibly, to read the
// cookies (it decrypts them itself) over a private pipe; no port is opened.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function browserCandidates() {
  if (process.platform === 'darwin') {
    const apps = [
      ['Google Chrome', 'Google Chrome'],
      ['Microsoft Edge', 'Microsoft Edge'],
      ['Brave Browser', 'Brave Browser'],
      ['Chromium', 'Chromium'],
    ];
    const roots = ['/Applications', path.join(os.homedir(), 'Applications')];
    return roots.flatMap((root) => apps.map(([app, bin]) => ({ name: app, exe: path.join(root, `${app}.app`, 'Contents', 'MacOS', bin) })));
  }
  if (process.platform === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    const apps = [
      ['Google Chrome', ['Google', 'Chrome', 'Application', 'chrome.exe']],
      ['Microsoft Edge', ['Microsoft', 'Edge', 'Application', 'msedge.exe']],
      ['Brave Browser', ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']],
    ];
    return apps.flatMap(([name, parts]) => roots.map((root) => ({ name, exe: path.join(root, ...parts) })));
  }
  return ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'brave-browser', 'chromium', 'chromium-browser'].map(
    (bin) => ({ name: bin, exe: path.join('/usr/bin', bin) }),
  );
}

/** The first installed browser that can do the sign-in, or null. */
function findBrowser() {
  return browserCandidates().find((b) => fs.existsSync(b.exe)) || null;
}

// Signed in to Google once these cookies exist.
const SIGNED_IN_COOKIES = ['SID', '__Secure-1PSID', '__Secure-3PSID'];
const GOOGLE_COOKIE_DOMAIN = /(^|\.)(google\.com|youtube\.com)$/;

const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reads only cookie names from the profile's cookie file, which is fine while
// the browser has it open (immutable = no locks). Values stay encrypted there.
function hasSignedInCookie(profile) {
  const file = ['Default/Network/Cookies', 'Default/Cookies'].map((f) => path.join(profile, f)).find((f) => fs.existsSync(f));
  if (!file) return false;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const uri = 'file:' + encodeURI(file.split(path.sep).join('/')).replace(/\?/g, '%3F').replace(/#/g, '%23');
    db = new DatabaseSync(`${uri}?immutable=1`, { readOnly: true });
    const marks = SIGNED_IN_COOKIES.map(() => '?').join(',');
    const row = db
      .prepare(`select 1 from cookies where (host_key = '.google.com' or host_key = 'google.com') and name in (${marks}) limit 1`)
      .get(...SIGNED_IN_COOKIES);
    return Boolean(row);
  } catch {
    return false; // file being written; try again on the next round
  } finally {
    try {
      db && db.close();
    } catch {}
  }
}

// Newer Chrome locks the cookie file while it runs, so the check above only
// works once the browser is closed. Chrome also lists the Google accounts
// signed in on the web in its Preferences file, which it rewrites whole every
// few seconds and never locks; an account there means the sign-in is done.
function hasGoogleAccount(profile) {
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8'));
    return Boolean(prefs.gaia_cookie && prefs.gaia_cookie.last_list_accounts_binary_data);
  } catch {
    return false; // not written yet, or caught mid-write; try again on the next round
  }
}

// The sign-in window starts here; once the sign-in succeeds, Google sends it on
// to `continue` (Google Account), which it never opens for a signed-out window.
const SIGN_IN_URL = `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent('https://myaccount.google.com/')}`;

// Chrome's network log (an ordinary switch, not remote control, so Google
// doesn't see an automated browser) lists each request as it happens. A
// request for Google Account, or Google's CheckCookie step, only comes after a
// successful sign-in: seconds before Chrome saves its cookies or settings.
// The match needs the address to start a value ("url":"https://...), because
// Google repeats the continue address inside its sign-in page addresses.
const AFTER_SIGN_IN = /":"https:\/\/(myaccount\.google\.com\/|accounts\.google\.com\/CheckCookie)/;

function netLogWatcher(file) {
  let offset = 0;
  let tail = '';
  return () => {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const size = fs.fstatSync(fd).size;
      if (size <= offset) return false;
      const buf = Buffer.alloc(size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      offset = size;
      const text = tail + buf.toString('utf8');
      tail = text.slice(-300); // a match split across two reads
      return AFTER_SIGN_IN.test(text);
    } catch {
      return false; // not written yet
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  };
}

const exited = (child) =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', () => resolve());
  });

// Asks the browser to quit the normal way, so it saves its cookies; forces it after a while.
async function quitBrowser(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    // taskkill without /F closes the windows like the user would.
    spawn('taskkill', ['/PID', String(child.pid), '/T'], { stdio: 'ignore' }).on('error', () => {});
  } else {
    child.kill('SIGTERM');
  }
  const done = await Promise.race([exited(child).then(() => true), sleep(15000).then(() => false)]);
  if (!done) {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {});
    else child.kill('SIGKILL');
    await Promise.race([exited(child), sleep(5000)]);
  }
}

// Starts the browser invisibly on the profile and returns all its cookies, decrypted.
function readCookies(exe, profile) {
  return new Promise((resolve) => {
    const child = spawn(exe, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', 'about:blank'], {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    });
    const toBrowser = child.stdio[3];
    const fromBrowser = child.stdio[4];
    let buffer = '';
    let nextId = 1;
    const pending = new Map();
    let done = false;
    const finish = (cookies) => {
      if (done) return;
      done = true;
      resolve({ cookies, child });
    };
    fromBrowser.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let end;
      while ((end = buffer.indexOf('\0')) >= 0) {
        const raw = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          const msg = JSON.parse(raw);
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
        } catch {}
      }
    });
    toBrowser.on('error', () => {});
    fromBrowser.on('error', () => {});
    child.on('error', () => finish(null));
    child.on('exit', () => finish(null));
    const send = (method, params = {}) =>
      new Promise((r) => {
        const id = nextId++;
        pending.set(id, r);
        try {
          toBrowser.write(JSON.stringify({ id, method, params }) + '\0');
        } catch {
          pending.delete(id);
          r({});
        }
      });
    setTimeout(() => finish(null), 30000);
    send('Storage.getCookies').then(async (msg) => {
      const cookies = (msg.result && msg.result.cookies) || null;
      await send('Browser.close');
      finish(cookies);
    });
  });
}

async function copyCookies(cookies, ses) {
  let copied = 0;
  for (const c of cookies) {
    const host = c.domain.replace(/^\./, '');
    if (!GOOGLE_COOKIE_DOMAIN.test(host)) continue;
    const details = {
      url: `https://${host}${c.path || '/'}`,
      name: c.name,
      value: c.value,
      path: c.path || '/',
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: SAME_SITE[c.sameSite] || 'unspecified',
    };
    // Host-only cookies (and __Host- ones) must not name a domain.
    if (c.domain.startsWith('.')) details.domain = c.domain;
    if (!c.session && c.expires > 0) details.expirationDate = c.expires;
    try {
      await ses.cookies.set(details);
      copied++;
    } catch {
      // A cookie the session refuses is skipped; the rest still sign you in.
    }
  }
  await ses.cookies.flushStore().catch(() => {});
  return copied;
}

/**
 * Opens the browser for a Google sign-in and copies the result into `ses`.
 * Resolves to 'signed-in', 'closed' (the browser was closed or the time ran
 * out first), 'no-browser', or 'failed'.
 */
async function signInWithBrowser(ses, { workDir, startUrl = SIGN_IN_URL, timeoutMs = 20 * 60 * 1000 }) {
  const browser = findBrowser();
  if (!browser) return 'no-browser';

  const profile = path.join(workDir, `profile-${Date.now()}`);
  fs.mkdirSync(profile, { recursive: true });
  try {
    const netLog = path.join(profile, 'net-log.json');
    const child = spawn(
      browser.exe,
      [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', `--log-net-log=${netLog}`, '--new-window', startUrl],
      { stdio: 'ignore' },
    );
    const sawSignIn = netLogWatcher(netLog);
    let failed = false;
    child.on('error', () => (failed = true));

    // Wait for the sign-in: the network log shows it within a second; the
    // cookie and settings files (saved every 10-30 seconds) are the fallback.
    const started = Date.now();
    let signedIn = false;
    for (let round = 0; !failed && Date.now() - started < timeoutMs; round++) {
      await sleep(500);
      if (sawSignIn() || (round % 4 === 3 && (hasSignedInCookie(profile) || hasGoogleAccount(profile)))) {
        signedIn = true;
        break;
      }
      if (child.exitCode !== null || child.signalCode !== null) break;
    }
    if (failed) return 'failed';
    if (signedIn) await sleep(1500); // let Google finish setting the rest of its cookies
    await quitBrowser(child);
    // Closed, the browser has saved its cookies: they decide. This also covers
    // a sign-in finished just before the window was closed.
    if (!hasSignedInCookie(profile)) return signedIn ? 'failed' : 'closed';

    const { cookies, child: reader } = await readCookies(browser.exe, profile);
    await Promise.race([exited(reader), sleep(10000)]);
    if (reader.exitCode === null && reader.signalCode === null) reader.kill('SIGKILL');
    if (!cookies || !cookies.some((c) => SIGNED_IN_COOKIES.includes(c.name) && GOOGLE_COOKIE_DOMAIN.test(c.domain.replace(/^\./, '')))) {
      return 'failed';
    }
    return (await copyCookies(cookies, ses)) > 0 ? 'signed-in' : 'failed';
  } finally {
    // The temporary profile holds a Google sign-in, so it never stays behind.
    fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }, () => {});
  }
}

module.exports = { findBrowser, signInWithBrowser, SIGNED_IN_COOKIES };
