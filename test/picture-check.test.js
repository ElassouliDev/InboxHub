// Pictures for notifications are measured before they are unpacked (picture-check.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pictureSize, isSafePicture, readAtMost, MAX_BYTES } = require('../src/picture-check');

function png(width, height) {
  const b = Buffer.alloc(40);
  b.write('\x89PNG\r\n\x1a\n', 'latin1');
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const part = (kind, body) => Buffer.concat([Buffer.from([0xff, kind, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
const frame = (width, height) => Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0, 0]);
const jpeg = (...parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts]);

test('the size is read from the first bytes', () => {
  assert.deepEqual(pictureSize(png(96, 50)), { width: 96, height: 50 });
  const thumbnail = part(0xe1, jpeg(part(0xc0, frame(16, 16)))); // a small picture inside doesn't count
  for (const kind of [0xc0, 0xc2]) {
    assert.deepEqual(pictureSize(jpeg(thumbnail, part(0xc4, Buffer.alloc(9)), Buffer.from([0xff]), part(kind, frame(640, 480)))), { width: 640, height: 480 });
  }
  const icon = fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', 'icon.png'));
  assert.equal(isSafePicture(icon), true);
});

test('too big, unknown or unclear: refused', () => {
  assert.equal(isSafePicture(png(2048, 2048)), true);
  const start = Buffer.from([0xff, 0xda, 0, 4, 1, 1]);
  for (const bad of [
    png(11000, 11000), png(1, 2049), png(0, 5), png(5, 5).subarray(0, 20), jpeg(part(0xc0, frame(11000, 11000))), jpeg(part(0xe0, Buffer.alloc(4))),
    jpeg(start, part(0xc0, frame(5, 5))), jpeg(Buffer.from([0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), jpeg(Buffer.from('junk'), part(0xc0, frame(5, 5))),
    Buffer.from('GIF89a\x05\x00\x05\x00 and more of it to be long enough', 'latin1'), Buffer.from('RIFF\x20\x00\x00\x00WEBPVP8 and more of it', 'latin1'),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.alloc(0), Buffer.concat([png(5, 5), Buffer.alloc(MAX_BYTES)]),
  ]) assert.equal(isSafePicture(bad), false);
});

test('a download stops at the limit', async () => {
  let sent = 0;
  let stopped = false;
  const endless = new ReadableStream({
    pull(c) { sent += 1000; c.enqueue(new Uint8Array(1000)); },
    cancel() { stopped = true; },
  });
  assert.equal(await readAtMost(new Response(endless), 5000), null);
  assert.equal(stopped, true);
  assert.ok(sent < 20000);
  assert.equal(await readAtMost(new Response('x', { headers: { 'content-length': '9999' } }), 5000), null);
  assert.equal((await readAtMost(new Response('hello'), 5000)).toString(), 'hello');
  assert.equal(await readAtMost(new Response(null), 5000), null);
});
