// The real app starts, its window loads and the sidebar shows the accounts.
// The window is read over Chromium's debugging port, so the app itself runs
// exactly as it does for everyone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder, until } = require('../helpers/electron');

const ACCOUNTS = [
  { id: 'acc-1', name: 'Work chat', color: '#611F69', service: 'slack', mutedUntil: 0 },
  { id: 'acc-2', name: 'Family', color: '#2AABEE', service: 'telegram', mutedUntil: 0 },
];
const NAMES = ['Remove Work chat', 'Remove Family'];

function evaluate(url, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    socket.onerror = () => reject(new Error('Could not reach the window'));
    socket.onmessage = (e) => {
      const { id, result } = JSON.parse(e.data);
      if (id !== 1) return;
      socket.close();
      if (result.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text));
      else resolve(result.result.value);
    };
  });
}

// Starts the app and resolves to what its window shows once the accounts are there.
async function openApp(t, dir) {
  const app = startElectron(t, ['--remote-debugging-port=0', '.'], { dir });
  try {
    const port = await until('the app to start', () => (app.log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/) || [])[1]);
    const page = await until('the window', async () => {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return targets.find((p) => p.type === 'page' && p.url.endsWith('/src/index.html'));
    });
    return await until('the sidebar', () => evaluate(page.webSocketDebuggerUrl, `(() => {
      const tabs = [...document.querySelectorAll('#tabs .tab')];
      if (!tabs.length || !document.querySelector('#tabs .tab.active')) return null;
      const box = document.getElementById('sidebar').getBoundingClientRect();
      return {
        title: document.title,
        sidebar: box.width > 0 && box.height > 0,
        tabs: tabs.map((t) => t.querySelector('.close').title), // tabs show initials; this has the name
        toast: document.getElementById('toast').textContent,
        views: document.querySelectorAll('#views webview').length,
      };
    })()`));
  } catch (err) {
    err.message += `\nThe app's output:\n${app.log}`;
    throw err;
  } finally {
    await app.stop();
  }
}

test('first start shows one account', async (t) => {
  const dir = tempFolder(t);
  const shown = await openApp(t, dir);
  assert.equal(shown.title, 'InboxHub');
  assert.equal(shown.sidebar, true);
  assert.equal(shown.tabs.length, 1);
  assert.equal(shown.views, 1);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'accounts.json'), 'utf8'));
  assert.equal(saved[0].name, 'Account 1');
});

test('a damaged accounts.json: the accounts come back and the file is kept', async (t) => {
  const dir = tempFolder(t);
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'accounts.json'), '[{"id":"acc-1","na');
  fs.writeFileSync(path.join(data, 'accounts.json.bak'), JSON.stringify(ACCOUNTS));
  const shown = await openApp(t, dir);
  assert.deepEqual(shown.tabs, NAMES);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'accounts.json'), 'utf8')), ACCOUNTS);
  const kept = fs.readdirSync(data).filter((n) => n.startsWith('accounts.json.damaged-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(data, kept[0]), 'utf8'), '[{"id":"acc-1","na');
});

test('the accounts open even when their list can\u2019t be saved', async (t) => {
  const dir = tempFolder(t);
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(data, 'accounts.json.tmp'), { recursive: true }); // where the new file is written first
  fs.writeFileSync(path.join(data, 'accounts.json'), JSON.stringify(ACCOUNTS));
  const shown = await openApp(t, dir);
  assert.deepEqual(shown.tabs, NAMES);
  assert.match(shown.toast, /couldn\u2019t save/);
});

test('accounts from "Multi WhatsApp" still move over', { skip: process.platform !== 'linux' && 'needs a test home folder' }, async (t) => {
  const dir = tempFolder(t);
  const old = path.join(dir, 'config', 'Multi WhatsApp');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'accounts.json'), JSON.stringify(ACCOUNTS));
  const shown = await openApp(t, dir);
  assert.deepEqual(shown.tabs, NAMES);
});
