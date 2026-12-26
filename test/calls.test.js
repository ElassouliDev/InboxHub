// Which notifications count as a ringing call (webview-preload.js).
const test = require('node:test');
const assert = require('node:assert');
const { loadPreload, openPage } = require('./helpers/preload');

const { callDetector } = loadPreload();
const HOSTS = {
  telegram: 'web.telegram.org',
  whatsapp: 'web.whatsapp.com',
  messenger: 'www.messenger.com',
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
  for (const body of ['Incoming call', 'Incoming voice call', 'Ann is calling you', 'is calling you', 'مكالمة صوتية واردة', 'يتصل بك']) {
    assert.equal(isCall('telegram', 'Ann', body, '9071'), false, body);
  }
  assert.equal(isCall('telegram', 'Ann is calling you', 'hi', '9071'), false);
  assert.equal(isCall('telegram', 'Missed Call', 'Ann', 'call_1'), false);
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
