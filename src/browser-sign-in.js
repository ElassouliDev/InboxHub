// Google refuses to sign in inside apps ("This browser or app may not be
// secure"), and no disguise gets past it reliably. So the sign-in happens in a
// real browser instead: Chrome, Edge or Brave opens with a fresh, temporary
// profile on Google's sign-in page; once you are signed in there, the Google
// sign-in cookies are copied into the account's session, the browser closes,
// and the temporary profile is deleted.
//
// The browser is driven over a private pipe (--remote-debugging-pipe), so no
// network port is opened, and it only ever sees this one sign-in.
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
const SIGNED_IN_COOKIES = new Set(['SID', '__Secure-1PSID', '__Secure-3PSID']);
const GOOGLE_COOKIE_DOMAIN = /(^|\.)(google\.com|youtube\.com)$/;

const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' };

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
 * Resolves to 'signed-in', 'closed' (the browser was closed first),
 * 'no-browser', or 'failed'.
 */
function signInWithBrowser(ses, { workDir, startUrl = 'https://accounts.google.com/' }) {
  const browser = findBrowser();
  if (!browser) return Promise.resolve('no-browser');

  const profile = path.join(workDir, `profile-${Date.now()}`);
  fs.mkdirSync(profile, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn(
      browser.exe,
      [
        `--user-data-dir=${profile}`,
        '--remote-debugging-pipe',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--new-window',
        startUrl,
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
    );
    const toBrowser = child.stdio[3];
    const fromBrowser = child.stdio[4];

    let nextId = 1;
    const pending = new Map();
    let buffer = '';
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
        } catch {
          // not a message we need
        }
      }
    });
    const send = (method, params = {}) =>
      new Promise((done) => {
        const id = nextId++;
        pending.set(id, done);
        try {
          toBrowser.write(JSON.stringify({ id, method, params }) + '\0');
        } catch {
          pending.delete(id);
          done({ error: { message: 'browser closed' } });
        }
      });

    let finished = false;
    let timer = null;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      resolve(result);
    };
    const cleanUp = () => {
      // The temporary profile holds a Google sign-in, so it never stays behind.
      setTimeout(() => fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }, () => {}), 500);
    };

    child.on('error', () => {
      cleanUp();
      finish('failed');
    });
    child.on('exit', () => {
      cleanUp();
      finish('closed');
    });
    // Windows can leave the pipe broken before 'exit'; that is the same as closing.
    toBrowser.on('error', () => {});
    fromBrowser.on('error', () => {});

    let checking = false;
    timer = setInterval(async () => {
      if (checking || finished) return;
      checking = true;
      try {
        const { result } = await send('Storage.getCookies');
        const cookies = (result && result.cookies) || [];
        if (cookies.some((c) => SIGNED_IN_COOKIES.has(c.name) && GOOGLE_COOKIE_DOMAIN.test(c.domain.replace(/^\./, '')))) {
          clearInterval(timer);
          // Let Google finish setting the rest of its cookies.
          await new Promise((r) => setTimeout(r, 2500));
          const again = await send('Storage.getCookies');
          const all = (again.result && again.result.cookies) || cookies;
          const copied = await copyCookies(all, ses);
          finished = true; // the browser closing below is expected now
          resolve(copied > 0 ? 'signed-in' : 'failed');
          await send('Browser.close');
          setTimeout(() => {
            if (child.exitCode === null) child.kill();
          }, 3000);
        }
      } finally {
        checking = false;
      }
    }, 1500);
  });
}

module.exports = { findBrowser, signInWithBrowser };
