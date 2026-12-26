// Finds out whether a newer InboxHub is on GitHub Releases.
// The repository also has Android-only releases (an .apk and nothing else), so
// the newest release that has an installer for this computer is the one that counts.
const { net } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tr } = require('./i18n');

const RELEASES_API = 'https://api.github.com/repos/ElassouliDev/InboxHub/releases?per_page=20';

// "v1.11.1" -> [1, 11, 1]
function parseVersion(text) {
  const m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : null;
}

// > 0 when a is newer than b.
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

// The installer that suits this computer, from a release's files.
function installerFor(assets, platform = process.platform, arch = process.arch) {
  const names = assets.map((a) => a.name);
  let pick;
  if (platform === 'darwin') {
    pick = names.find((n) => n.endsWith(`-${arch}.dmg`)) || names.find((n) => n.endsWith('.dmg'));
  } else if (platform === 'win32') {
    pick = names.find((n) => /setup.*\.exe$/i.test(n)) || names.find((n) => n.endsWith('.exe'));
  }
  return pick ? assets.find((a) => a.name === pick) : null;
}

// Resolves to null when this version is the newest, otherwise
// { version, name, notes, page, download, file, size, sha256 }. Throws when GitHub can't be reached.
async function findUpdate(currentVersion) {
  const res = await net.fetch(RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `InboxHub/${currentVersion}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const releases = await res.json();
  let best = null;
  for (const r of releases) {
    if (r.draft || r.prerelease || !parseVersion(r.tag_name)) continue;
    const installer = installerFor(r.assets || []);
    if (!installer) continue;
    if (!best || compareVersions(r.tag_name, best.release.tag_name) > 0) best = { release: r, installer };
  }
  if (!best || compareVersions(best.release.tag_name, currentVersion) <= 0) return null;
  const { release, installer } = best;
  return {
    version: parseVersion(release.tag_name).join('.'),
    name: release.name || release.tag_name,
    notes: (release.body || '').trim(),
    page: release.html_url,
    download: installer.browser_download_url,
    file: installer.name,
    size: installer.size || 0,
    // GitHub publishes a checksum for each file ("sha256:…").
    sha256: /^sha256:[0-9a-f]{64}$/i.test(installer.digest || '') ? installer.digest.slice(7).toLowerCase() : '',
  };
}

// Downloads the update's installer into `dir` and checks that it arrived
// whole (size and GitHub's checksum). onProgress gets 0..1. Resolves to the file.
// `signal` stops it (Pause): what has arrived stays in the .part file, and the
// next call continues from there instead of starting over.
async function downloadUpdate(update, dir, onProgress = () => {}, { signal } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(update.file));
  const part = `${file}.part`;
  let have = 0;
  try {
    have = fs.statSync(part).size;
  } catch {}
  if (update.size && have >= update.size) {
    fs.rmSync(part, { force: true });
    have = 0;
  }
  const res = await net.fetch(update.download, { cache: 'no-store', signal, headers: have ? { Range: `bytes=${have}-` } : {} });
  if (!res.ok || !res.body) throw new Error(tr('The download failed ({status}).', { status: res.status }));
  if (have && res.status !== 206) have = 0; // the server sent the whole file again
  const hash = crypto.createHash('sha256');
  if (have) {
    await new Promise((resolve, reject) => {
      fs.createReadStream(part).on('data', (chunk) => hash.update(chunk)).on('end', resolve).on('error', reject);
    });
  }
  const total = update.size || have + Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
  const reader = res.body.getReader();
  let received = have;
  if (total) onProgress(Math.min(received / total, 1));
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.length;
      if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
      if (total) onProgress(Math.min(received / total, 1));
    }
  } finally {
    // Paused or a dropped connection: what arrived is kept for next time.
    await new Promise((resolve) => out.end(resolve));
  }
  const fail = (why) => {
    fs.rmSync(part, { force: true });
    throw new Error(why);
  };
  if (update.size && received !== update.size) fail(tr('The download was incomplete.'));
  if (update.sha256 && hash.digest('hex') !== update.sha256) fail(tr('The download was damaged.'));
  fs.rmSync(file, { force: true });
  fs.renameSync(part, file);
  return file;
}

module.exports = { findUpdate, downloadUpdate, compareVersions, installerFor };
