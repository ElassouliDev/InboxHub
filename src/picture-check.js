// The pictures pages name for their notifications come from anywhere on the
// web, and a file of a few kilobytes can unpack to a gigabyte. So a picture is
// only unpacked after its first bytes say how big it is.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 2048; // pixels; it is shown at 96

// Width and height from the start of a PNG or JPEG, the only kinds nativeImage
// reads. null for anything else, or when it can't be told for certain.
function pictureSize(data) {
  if (data.length >= 24 && data.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') {
    if (data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') return null;
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  // A JPEG is a row of parts, each with its length; one of the SOF parts has the size.
  let at = 2;
  while (at + 9 <= data.length && data[at] === 0xff) {
    const kind = data[at + 1];
    if (kind === 0xff) { at += 1; continue; } // filling
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
    }
    // The picture itself starts before any size was given, or a part has no length.
    if (kind < 0xc0 || (kind >= 0xd0 && kind <= 0xda)) return null;
    const length = data.readUInt16BE(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function isSafePicture(data) {
  const size = data.length <= MAX_BYTES && pictureSize(data);
  return Boolean(size) && size.width > 0 && size.height > 0 && size.width <= MAX_SIDE && size.height <= MAX_SIDE;
}

// The body of a Response, or null as soon as it turns out longer than max.
async function readAtMost(res, max = MAX_BYTES) {
  if (!res.body || Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel();
    return null;
  }
  const parts = [];
  let length = 0;
  for await (const part of res.body) { // leaving the loop stops the download
    length += part.length;
    if (length > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

module.exports = { pictureSize, isSafePicture, readAtMost, MAX_BYTES, MAX_SIDE };
