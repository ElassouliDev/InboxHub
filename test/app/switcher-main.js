// Run by switcher.test.js: the real app, except that every site is a small
// stand-in page. Some keep Ctrl+K for themselves, as Slack does.
const { app, BrowserWindow } = require('electron');

const page = (host) => `<!doctype html><title>(3) ${host}</title>
  <p>${host}</p><textarea></textarea><input type="search"><div contenteditable="true" style="min-height:20px"><br></div>
  <script>
    window.keys = [];
    addEventListener('keydown', (e) => {
      if (e.key.length === 1 || e.key === 'Tab') keys.push(e.key);
      if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || (e.key === 'k' && ${host.endsWith('slack.com')}))) e.preventDefault();
    });
  </script>`;

app.on('session-created', (ses) => {
  ses.protocol.handle('https', async (req) => {
    const { host, pathname, searchParams } = new URL(req.url);
    // What the main process says when a notification or the call popup is clicked.
    if (pathname === '/tell-window') {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/src/index.html'));
      win.webContents.send(searchParams.get('channel'), JSON.parse(searchParams.get('data')));
    }
    return new Response(page(host), { headers: { 'content-type': 'text/html' } });
  });
});

require('../../src/main.js');
