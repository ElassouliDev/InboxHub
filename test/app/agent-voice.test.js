// The AI agent in the real app: voice messages, and the chat you have open.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

test('the AI agent answers voice messages, and in the open chat when it may', { timeout: 150000 }, async (t) => {
  const electron = startElectron(t, [path.join(__dirname, 'agent-voice-main.js')], { dir: tempFolder(t) });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  assert.deepEqual(r.whenOff, { recordings: 0, taken: 0 });
  assert.match(r.wrongKey, /didn’t accept the key/);
  assert.match(r.rightKey, /^Connected/);
  assert.deepEqual(r.saved, []); // only encrypted

  assert.deepEqual(r.voice.recordings.map((x) => x.sound), ['ann', 'ann2']);
  assert.deepEqual(r.voice.recordings[0], { url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3', name: 'voice.ogg', type: 'audio/ogg', sound: 'ann' });
  assert.deepEqual(r.voice.sent, ['Ann: Re: (voice message) words of ann + (voice message) words of ann2']);
  assert.equal(r.voice.entry.heard, 'words of ann2');
  assert.equal(r.voice.played, 0);
  assert.deepEqual(new Set(r.shown), new Set(['Voice message: “words of ann”', 'Voice message: “words of ann2”']));
  assert.equal(r.noWords, 'voice-words');
  assert.deepEqual(r.slow, ['Sam: Re: Are you there? + (voice message) words of slow', true]); // read, but not by you
  const get = 'The agent couldn’t get this voice message from the chat. Listen to it yourself.';
  assert.deepEqual(r.where, [`${get} (no-message)`, get, 'Set up voice messages in Settings, under AI agent.']);
  assert.equal(r.downloaded, 'Uma: Re: (voice message) words of uma');

  assert.equal(r.silent, true);
  assert.equal(r.open.sent, 'Ann: Re: How much?');
  assert.deepEqual([r.open.entry.open, r.open.entry.seen], [true, true]); // no badge for what you see
  assert.equal(r.openVoice, 'Ann: Re: (voice message) words of open');
  assert.equal(r.openDownloaded, 'Ann: Re: (voice message) words of late');
  assert.equal(r.old, null);
  assert.equal(r.answered, 'answered');
  assert.deepEqual(r.begun, ['draft', 'Let me']);
  assert.deepEqual(r.waits, [3, 'Ann']);
  assert.equal(r.other, 'Ben: Re: Hello');
  assert.deepEqual(r.logged, []);
});
