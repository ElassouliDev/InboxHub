// Which notifications count as a ringing call (webview-preload.js).
const test = require('node:test');
const assert = require('node:assert');
const { loadPreload, openPage } = require('./helpers/preload');

const { callDetector } = loadPreload();
const HOSTS = {
  telegram: 'web.telegram.org',
  whatsapp: 'web.whatsapp.com',
  messenger: 'www.messenger.com',
  facebook: 'www.facebook.com',
  teams: 'teams.microsoft.com',
  slack: 'app.slack.com',
  discord: 'discord.com',
};
const isCall = (service, title, body, tag) => callDetector(HOSTS[service])(title, { body, tag });

const CALLS = [
  ['telegram', 'Incoming Call', 'Ann Smith', 'call_5012345'],
  ['telegram', 'مكالمة واردة', 'سارة', 'call_5012345'],
  ['telegram', 'Llamada entrante', 'Ann', 'call_5012345'], // any language, by its tag
  ['telegram', 'Incoming call', 'Ann Smith'],
  ['telegram', 'Incoming Call', 'Missed Calls Dept'], // the text is the caller's name
  ['whatsapp', 'Ann', 'Incoming voice call'],
  ['whatsapp', 'Ann', 'Incoming video call…'],
  ['whatsapp', 'Family', 'Incoming group video call'],
  ['whatsapp', 'Ann', '📞 Incoming voice call'],
  ['whatsapp', 'سارة', 'مكالمة صوتية واردة'],
  ['whatsapp', 'سارة', '\u200fمكالمة فيديو واردة\u200f'],
  ['whatsapp', 'سارة', 'مكالمة صوتيّة واردة...'],
  ['whatsapp', 'العائلة', 'مكالمة فيديو جماعية واردة'],
  ['messenger', 'Ann Smith', 'Ann is calling you'],
  ['messenger', 'Messenger', 'Ann Smith is calling you…'],
  ['messenger', 'Ann Smith is calling', ''],
  ['messenger', 'Incoming video call from Ann Smith', 'Click to answer'],
  ['messenger', 'سارة أحمد', 'سارة تتصل بك'],
  ['messenger', 'Messenger', 'يتصل بك محمد'],
  ['teams', 'Ann Smith is calling you', 'Microsoft Teams'],
  ['teams', 'Ann Smith', 'is calling you'],
  ['teams', 'Ann Smith', 'Incoming call'],
  ['slack', 'Acme', 'Ann Smith is inviting you to a huddle'],
  ['slack', 'Ann Smith invited you to a huddle', ''],
  ['slack', 'Huddle invitation', 'Ann Smith'],
  ['discord', 'Ann', 'Incoming Call'],
  // Wording of one service.
  ['messenger', 'Friends', 'Ann is calling'],
  ['messenger', 'Friends', 'Ann Smith started a video call'],
  ['messenger', 'Ann started a call', ''],
  ['messenger', 'Friends group', 'Ann is calling Friends group'],
  ['messenger', 'Ann is calling Friends group', 'Messenger'],
  ['messenger', 'Friends', 'Ann is calling the group'],
  ['messenger', 'سارة', 'مكالمة واردة عبر الفيديو'],
  ['facebook', 'Ann Smith is calling you on Messenger', ''],
  ['facebook', 'Ann Smith', 'Ann is calling you on Messenger'],
  ['teams', 'Project', 'Ann Smith is calling the group'],
  ['slack', 'Ann started a huddle', ''],
  ['slack', 'New message from ann.smith', 'ann.smith started a huddle'],
  ['slack', '[Acme] in #general', 'Ann started a huddle in #general'],
  ['slack', 'Huddle in #general', 'Ann invited you'],
  ['whatsapp', 'سارة', 'مكالمة واردة عبر الفيديو'],
];

const EVERYWHERE = Object.keys(HOSTS);
const MESSAGES = [
  // Words about calls inside ordinary messages.
  ['Ann', 'Can we do a video call at 5?'],
  ['Ann', 'video call'],
  ['Ann', 'Voice call?'],
  ['Ann', 'Incoming call?'],
  ['Ann', "I'm calling the bank now"],
  ['Ann', 'calling you'],
  ['Ann', 'Calling…'],
  ['Ann', 'who is calling you'],
  ['Ann', 'I got an incoming call from the office, brb'],
  ['Ann', 'Incoming call from the office'],
  ['Ann', 'Incoming voice call\nthat is what my phone said'],
  ['Ann', "Let's huddle at 3"],
  ['Ann', 'I never invited you to a huddle'],
  ['Ann', 'Mum is calling you'],
  ['سارة', 'عندي مكالمة فيديو الساعة خمسة'],
  ['سارة', 'مكالمة'],
  ['سارة', 'مكالمة فيديو؟'],
  ['سارة', 'ممكن مكالمة صوتية بعد شوي؟'],
  ['سارة', 'محمد يتصل بك'],
  ['سارة', 'أحمد يتصل فيك من الصبح ليش ما ترد'],
  ['سارة', 'وصلتني مكالمة صوتية واردة من رقم غريب'],
  // Calls that are over.
  ['Ann', 'Missed voice call'],
  ['Ann', '📞 Missed video call'],
  ['Ann', 'Missed call from Ann'],
  ['Missed call', 'Ann'],
  ['Ann', 'Call ended'],
  ['Ann', 'Declined call'],
  ['Ann', 'Cancelled Call'],
  ['Incoming call', 'Missed call', 'whatsapp'],
  ['سارة', 'مكالمة صوتية فائتة'],
  ['سارة', 'مكالمة فيديو لم يُرد عليها'],
  ['سارة', 'انتهت المكالمة'],
  // Groups put the sender in front.
  ['Family', 'Ann: calling you'],
  ['Family', 'Ann: Incoming call'],
  ['Family', 'Ann: Bob is calling you'],
  ['Family', 'Bob is calling you'],
  ['العائلة', 'سارة: مكالمة صوتية واردة'],
  // Typed messages that look like the wording of one service.
  ['Ann', 'Mum is calling'],
  ['Ann', 'my boss is calling'],
  ['Ann', 'Is Bob is calling?'],
  ['Ann', 'She is calling the group'],
  ['Ann', 'Bob is calling the office'],
  ['Ann', 'Bob is calling the group?'],
  ['Friends', 'Ann: Bob is calling the group'],
  ['Ann', 'I started a video call'],
  ['Ann', 'They just started a call'],
  ['Ann', 'Bob started a video call about the rent'],
  ['Family', 'Ann: Bob started a video call'],
  ['Ann', 'Mum is calling you on Messenger'],
  ['Ann', 'who started a huddle'],
  ['New message from Ann', 'Bob started a huddle'],
  ['[Acme] in #general', 'Ann: Bob started a huddle'],
  ['Huddle in #general', 'Ann: see you there'],
  ['Ann', 'Ann invited you'],
  ['سارة', 'وصلتني مكالمة واردة عبر الفيديو'],
  ['سارة', 'مكالمة واردة عبر الفيديو؟'],
  // A log entry or a typed word: nothing tells it from a ringing call.
  ['Ann', 'Voice call'],
  ['Ann', 'Video call'],
  // Names that contain the words.
  ['London Calling', 'See you tonight'],
  ['Jesus is calling', 'Service starts at 10'],
  ['Video Call Support', 'Your ticket was answered'],
  ['Huddle', 'Lunch?'],
  ['Ann (calling only)', 'hi'],
  ['', ''],
  [undefined, undefined],
];

test('real calls are recognised', () => {
  for (const [service, title, body, tag] of CALLS) {
    assert.equal(isCall(service, title, body, tag), true, `${service}: ${title} / ${body}`);
  }
});

test('messages and finished calls are not calls', () => {
  for (const [title, body, only] of MESSAGES) {
    for (const service of only ? [only] : EVERYWHERE) {
      assert.equal(isCall(service, title, body, '12345'), false, `${service}: ${title} / ${body}`);
    }
  }
});

test('Telegram never goes by the text, which is a chat message', () => {
  for (const body of ['Incoming call', 'Incoming voice call', 'Ann is calling you', 'is calling you', 'مكالمة صوتية واردة', 'يتصل بك', 'Ann is calling', 'Ann is calling the group', 'Ann started a video call',
    'Ann started a huddle', 'مكالمة واردة عبر الفيديو']) {
    assert.equal(isCall('telegram', 'Ann', body, '9071'), false, body);
  }
  assert.equal(isCall('telegram', 'Ann is calling you', 'hi', '9071'), false);
  assert.equal(isCall('telegram', 'Missed Call', 'Ann', 'call_1'), false);
});

test('the wording of one service means nothing on another', () => {
  for (const [service, title, body] of [
    ['whatsapp', 'Friends', 'Ann is calling'], ['whatsapp', 'Friends', 'Ann started a video call'], ['slack', 'Friends', 'Ann is calling the group'],
    ['messenger', 'Friends', 'Ann started a huddle'], ['discord', 'سارة', 'مكالمة واردة عبر الفيديو'], ['teams', 'Friends', 'Ann is calling'],
  ]) assert.equal(isCall(service, title, body), false, `${service}: ${title} / ${body}`);
});

test('works without options', () => {
  assert.equal(callDetector('discord.com')('Ann'), false);
  assert.equal(callDetector('discord.com')('Incoming call'), true);
});

// The script as it runs in the page, where a mistake in copying it would show.
test('page notifications: muted messages are not shown, muted calls ring', () => {
  const page = openPage('web.telegram.org');
  page.hostSays({ muted: true });
  new page.window.Notification('Ann', { body: 'Missed voice call. Video call later?' });
  assert.deepEqual(page.types(), []);
  new page.window.Notification('Incoming Call', { body: 'Ann', tag: 'call_1' });
  assert.deepEqual(page.types(), ['call']);
  assert.equal(page.shown.length, 1);
});

test('service worker notifications follow the same rule', async () => {
  const page = openPage('web.whatsapp.com');
  const worker = new page.window.ServiceWorkerRegistration();
  await worker.showNotification('Ann', { body: 'video call at 5?' });
  assert.deepEqual(page.types(), ['message']);
  page.hostSays({ muted: true });
  await worker.showNotification('Ann', { body: 'Missed voice call' });
  assert.deepEqual(page.types(), ['message']);
  await worker.showNotification('Ann', { body: 'Incoming voice call' });
  assert.deepEqual(page.types(), ['message', 'call']);
});

test('the app shows a service worker notification, once and only when allowed', async () => {
  const page = openPage('web.whatsapp.com');
  const worker = new page.window.ServiceWorkerRegistration();
  await worker.showNotification('Ann', { body: 'hello' });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(page.shown, []); // Electron would drop it
  assert.equal(page.posted('message').length, 1);
  assert.deepEqual(page.posted('notify').map((n) => [n.title, n.body, n.canReply]), [['Ann', 'hello', false]]);
  assert.deepEqual(page.posted('inbox').map((n) => [n.id, n.canReply]), [[0, false]]);
  page.hostSays({ muted: true });
  await worker.showNotification('Ann', { body: 'quiet' });
  page.hostSays({ muted: false });
  page.window.Notification.__proto__.permission = 'denied';
  await worker.showNotification('Ann', { body: 'not allowed' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.posted('notify').length, 1);
  assert.deepEqual(page.posted('inbox').map((n) => n.body), ['hello', 'quiet']);
  assert.equal(page.posted('message').length, 1);
  assert.equal(page.shown.length, 1); // left to the browser, which refuses it
});

test('each call ends by its own number', () => {
  const page = openPage('web.whatsapp.com');
  const ring = (who) => new page.window.Notification(who, { body: 'Incoming voice call' });
  const first = ring('Ann');
  const second = ring('Ann');
  first.close();
  assert.equal(page.window.__chatMgrInCall(), true); // the newer one still rings
  second.close();
  assert.equal(page.window.__chatMgrInCall(), false);
  assert.deepEqual(page.posted('call').map((c) => c.id), [1, 2]);
  assert.deepEqual(page.posted('call-ended').map((c) => c.id), [1, 2]);
});

test('the page ignores what other windows post to it', () => {
  const page = openPage('web.whatsapp.com');
  new page.window.Notification('Ann', { body: 'hello' });
  page.hostSays({ muted: true }, { from: {} });
  new page.window.Notification('Ann', { body: 'still here' });
  assert.deepEqual(page.types(), ['message', 'message']);
});

// The labels of the service's own buttons that Answer and Decline press.
test('Answer and Decline find the call buttons in English and Arabic', () => {
  const { callButtonMatch } = loadPreload();
  const press = {
    answer: ['Accept', 'Answer', 'accept video call', 'Join', ' Pick up ', 'قبول', 'قبول المكالمة', 'رد', 'ردّ', 'الرد', 'الرد على المكالمة', 'رد على المكالمة', 'رد على مكالمة الفيديو', 'انضمام'],
    decline: ['Decline', 'Reject call', 'Hang up', 'رفض', 'رفض المكالمة', 'تجاهل', 'إنهاء', 'إنهاء المكالمة'],
  };
  const leave = {
    answer: ['Joined', 'Answers', 'Accepted', 'ردود', 'ردٌود', 'ردود الفعل', 'رد على الرسالة', 'رد على سارة', 'قبولات', 'الردود', 'رفض', 'أضف رد', '', undefined],
    decline: ['Ignored', 'Rejected', 'رفضت', 'تجاهلت', 'إنهاءات', 'Accept', 'قبول'],
  };
  for (const [action, labels] of Object.entries(press)) for (const l of labels) assert.equal(callButtonMatch(action, l), true, `${action}: ${l}`);
  for (const [action, labels] of Object.entries(leave)) for (const l of labels) assert.equal(callButtonMatch(action, l), false, `${action}: ${l}`);
  assert.equal(callButtonMatch('open', 'Open'), false);
});
