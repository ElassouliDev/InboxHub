// Run by agent-guide.test.js in Electron: the real app without any account.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
require('../../src/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function run() {
  const win = await until('the window', () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')));
  const logged = [];
  win.webContents.on('console-message', (e) => logged.push(e.message));
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  await until('the start', () => ui(`typeof offerAgentGuide === 'function' && Boolean(appInfo.version)`).catch(() => false));
  await sleep(1500);
  const title = () => ui(`guideDlg.open ? document.getElementById('ai-guide-title').textContent : ''`);
  const done = () => ui(`[...guideDlg.querySelectorAll('li.done h4')].map((h) => h.firstChild.data)`);
  const r = { title: await title(), logged };
  const shot = async (name) => {
    if (process.env.AGENT_SHOTS) fs.writeFileSync(`${process.env.AGENT_SHOTS}/${name}.png`, (await win.webContents.capturePage()).toPNG());
  };
  if (r.title) {
    r.steps = await ui(`guideDlg.querySelectorAll('li').length`);
    r.done = await done();
    await shot('guide');
    await ui(`guideDlg.querySelector('.primary').click()`);
    await sleep(300);
    r.after = await ui(`({ open: guideDlg.open, settings: Settings.isOpen() })`);
    await ui(`window.api.changeAgent('info', 'We repair bicycles.')`);
    return r;
  }
  const open = `[...document.querySelectorAll('#settings-agent button')].find((b) => b.textContent === tr('How to enable AI')).click()`;
  await ui(`Settings.open('agent')`);
  await sleep(300);
  await ui(open);
  r.again = { title: await title(), done: await done() };
  await ui(`guideDlg.close(); window.api.setSetting('language', 'ar')`);
  await until('Arabic', () => ui(`document.documentElement.dir === 'rtl'`));
  await sleep(300);
  await ui(open);
  r.arabic = await ui('guideDlg.innerText');
  await sleep(300);
  await shot('guide-arabic');
  return r;
}

app.whenReady().then(() => Promise.race([run(), sleep(25000).then(() => { throw new Error('Too long'); })])).catch((err) => ({ error: String(err && err.stack), logged: [] })).then((result) => {
  process.stdout.write(`\nRESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
});
