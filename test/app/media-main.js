// Run by media.test.js: the real app with stand-in sites that have players.
const { app, BrowserWindow, session } = require('electron');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Ten seconds of a tone, so that no media file is needed.
const RATE = 8000;
const wav = Buffer.alloc(44 + RATE * 10 * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < RATE * 10; i++) wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / RATE)), 44 + i * 2);
const TONE = `data:audio/wav;base64,${wav.toString('base64')}`;

const PAGE = `<!doctype html><title>Page</title><body>
<video id="reel" loop src="${TONE}"></video><video id="silent" loop muted src="${TONE}"></video>
<audio id="voice" loop src="${TONE}"></audio><video id="call"></video>
<script>
  const $ = (id) => document.getElementById(id);
  const loose = new Audio($('voice').src); loose.loop = true;
  const sound = new AudioContext();
  $('call').srcObject = sound.createMediaStreamDestination().stream;
  const state = () => Object.fromEntries([...['reel', 'silent', 'voice', 'call'].map((id) => [id, !$(id).paused]), ['loose', !loose.paused]]);
</script>`;
app.whenReady().then(() => {
  for (const id of ['acc-1', 'acc-2']) {
    session.fromPartition(`persist:${id}`).protocol.handle('https', (req) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/src/index.html'));
      if (req.url.endsWith('/hide')) win.close(); // stays in the tray
      if (req.url.endsWith('/show')) win.show();
      return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    });
  }
});
require('../../src/main.js');
