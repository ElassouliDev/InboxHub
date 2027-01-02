// Starts Electron for the tests in test/app, on a throwaway data folder and
// with no way to reach any site. On Linux without a screen, run them under
// xvfb-run.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electronPath = require('electron');

const ROOT = path.join(__dirname, '..', '..');

const running = new Map(); // app -> its folder

function tempFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inboxhub-app-'));
  // Node runs these in the order they were added, so this one comes before the
  // app's own: an app still writing here would make the delete fail.
  t.after(async () => {
    for (const [app, folder] of running) if (folder === dir) await app.stop();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  return dir;
}

// guide: leave "How to enable AI" to open by itself, as after installing. It would cover what a test looks at.
function startElectron(t, args, { dir, guide = false }) {
  if (!guide) {
    const file = path.join(dir, 'data', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    fs.writeFileSync(file, JSON.stringify({ ...settings, agentGuideShown: true }));
  }
  const env = {
    ...process.env,
    CHAT_MANAGER_DATA: path.join(dir, 'data'),
    XDG_CONFIG_HOME: path.join(dir, 'config'), // where an older version's accounts would be (Linux)
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronPath, [
    // Build machines and root can't use Chromium's own sandbox on Linux.
    // Pages and preloads behave the same without it.
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    ...args,
  ], { cwd: ROOT, env });
  child.log = '';
  const exited = new Promise((resolve) => child.once('exit', resolve));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { child.log += d; });
  child.stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(force);
  };
  child.exited = exited;
  running.set(child, dir);
  exited.then(() => running.delete(child));
  t.after(child.stop);
  return child;
}

async function until(what, check, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

module.exports = { ROOT, startElectron, tempFolder, until };
