// The speech model for voice messages: downloaded in full or not at all.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { createLocalVoice } = require('../src/local-voice');
const { VOICE_MODELS } = require('../src/agent-services');

const small = Buffer.from('{}');
const big = crypto.randomBytes(300000);
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');
VOICE_MODELS.test = { repo: 'some/model', revision: 'abc', files: [{ name: 'config.json', size: small.length, sha256: sum(small) }, { name: 'onnx/model.onnx', size: big.length, sha256: sum(big) }] };

async function setUp(t, serve) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'inboxhub-voice-'));
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push([req.url, req.headers.range]);
    if (req.url.endsWith('config.json')) return res.end(small);
    return serve(req, res, asked.length);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  t.mock.method(console, 'error', () => {});
  const voice = createLocalVoice({ folder, source: `http://127.0.0.1:${server.address().port}` });
  return { voice, asked, folder, view: () => voice.view().find((m) => m.id === 'test') };
}
const inFull = (_req, res) => res.end(big);

test('a download that is cut off goes on from there', async (t) => {
  let broken = true;
  const w = await setUp(t, (req, res) => {
    if (broken) { res.writeHead(200, { 'content-length': big.length }); res.write(big.subarray(0, 100000), () => setTimeout(() => res.destroy(), 100)); return; }
    const from = Number(/\d+/.exec(req.headers.range)[0]);
    res.writeHead(206); res.end(big.subarray(from));
  });
  assert.equal(await w.voice.download('test'), false);
  assert.deepEqual([w.view().state, w.view().error, w.voice.isReady('test')], ['', 'offline', false]);
  const { got } = w.view();
  assert.ok(got > small.length && got <= 100000 + small.length);
  broken = false;
  assert.equal(await w.voice.download('test'), true);
  assert.deepEqual(w.asked.at(-1), ['/some/model/resolve/abc/onnx/model.onnx', `bytes=${got - small.length}-`]);
  assert.deepEqual(w.view(), { id: 'test', size: big.length + small.length, got: big.length + small.length, state: 'ready', error: '' });
  assert.ok(fs.readFileSync(path.join(w.folder, 'test', 'onnx', 'model.onnx')).equals(big));
  w.voice.remove('test');
  assert.equal(fs.existsSync(path.join(w.folder, 'test')), false);
});

test('a server that starts over is fine too', async (t) => {
  const w = await setUp(t, inFull);
  fs.mkdirSync(path.join(w.folder, 'test', 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(w.folder, 'test', 'onnx', 'model.onnx.part'), 'half');
  assert.equal(await w.voice.download('test'), true);
  assert.equal(w.view().got, big.length + small.length);
});

test('another file than the expected one is never used', async (t) => {
  const wrong = [Buffer.alloc(big.length), Buffer.concat([big, big])];
  const w = await setUp(t, (_req, res) => res.end(wrong.shift() || big));
  for (let i = 0; i < 2; i++) {
    assert.equal(await w.voice.download('test'), false);
    assert.deepEqual([w.view().error, w.voice.isReady('test')], ['damaged', false]);
  }
  assert.equal(await w.voice.download('test'), true);
  await assert.rejects(w.voice.hear('small', new Uint8Array(1)), { code: 'no-model' });
  for (const id of ['constructor', '../x', undefined]) assert.equal(await w.voice.download(id), false);
});

test('a download can be paused and thrown away', async (t) => {
  const w = await setUp(t, (_req, res) => { res.writeHead(200); res.write(big.subarray(0, 50000)); });
  const begun = async () => { while (w.view().got < 50000) await new Promise((ok) => setTimeout(ok, 10)); };
  let done = w.voice.download('test');
  await begun();
  assert.equal(w.view().state, 'downloading');
  w.voice.stop('test');
  assert.equal(await done, false);
  assert.deepEqual([w.view().state, w.view().error], ['', '']);
  assert.ok(w.view().got >= 50000);
  done = w.voice.download('test');
  w.voice.remove('test');
  await done;
  assert.equal(w.view().got, 0);
});
