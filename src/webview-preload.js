// Runs inside each chat service's page and talks to the host window:
//  - reports notification clicks, so the app can jump to that account
//  - reports incoming calls, so the app can come forward even from the tray
//  - reports the unread count services publish through navigator.setAppBadge()
//  - silences notifications and sounds while the account is muted
//  - reports each message notification it lets through, so the app can shake
//  - hands chat message notifications to the app, which shows them with a
//    Reply box, and types and sends the replies in the chat
//  - reports the text of every message notification, muted ones too, for the
//    Inbox, which lists them
// It is for the page itself: in the frames inside it, where preloads run too
// (capture-guard.js), it does nothing.
const inFrame = typeof process !== 'undefined' && process.isMainFrame === false;
const { ipcRenderer, webFrame } = inFrame ? { ipcRenderer: { on() {}, sendToHost() {} }, webFrame: { executeJavaScript() {} } } : require('electron');

// Notifications are numbered from 1 again each time a page loads, so a number
// alone could mean another chat after a reload. Everything about a notification
// carries this mark of the page load it belongs to, and a click or reply with
// any other mark never reaches the page.
const PAGE_LOAD = Date.now().toString(36) + Math.random().toString(36).slice(2, 12).padEnd(10, '0');

// A website added by its address has to ask before it may notify (main.js).
const ASKS_FIRST = typeof process !== 'undefined' && (process.argv || []).includes('--inboxhub-website');

// Tells a ringing call from a message. A call opens the call popup and gets
// through mute, and a message can say anything ("video call at 5?", "Missed
// voice call"), so only wording that is the whole title or the whole text
// counts, never words found inside it.
// Copied into the page below as source text (this preload is sandboxed and
// can't load another file), so it can't use anything from outside itself.
function callDetector(hostname) {
  // Invisible direction marks, vowel marks and stretched letters (common in
  // Arabic), a phone emoji in front, and dots or "!" at the end don't matter.
  // A "?" does: "Incoming call?" is somebody asking.
  const clean = (v) =>
    String(v || '')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c\ufeff\u0640\u064b-\u065f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:📞|☎|📲|📹|🎥)\ufe0f? ?/u, '')
      .replace(/[ .…!]+$/, '');

  // "Incoming call", "Incoming group video call"; Arabic for incoming (voice / video) (group) call.
  const INCOMING = /^incoming( group)?( voice| video| audio)? call$|^مكالمة( صوتية| فيديو| مرئية)?( جماعية)? واردة$/i;
  const INCOMING_FROM = /^incoming(?: group)?(?: voice| video| audio)? call from ([^:]+)$|^مكالمة(?: صوتية| فيديو| مرئية)?(?: جماعية)? واردة من ([^:]+)$/i;
  // "Ann is calling you", or just "is calling you" under a title with the name. Arabic: يتصل بك / تتصل بك.
  const CALLING = /^(?:([^:]+) )?is (?:video )?calling( you)?$|^(?:([^:]+) )?[يت]تصل( بك)?(?: الآن)?$|^[يت]تصل( بك) ([^:]+)$/i;
  // Slack's invitation, but not "I never invited you to a huddle".
  const HUDDLE = /^((?!(i|he|she|they|we|you|who|nobody|someone)\b)[^:]+ )?(is inviting|has invited|invited) you to (a|join a|the) huddle( in [^:]+)?$|^huddle (invitation|invite)$/i;
  const OVER = /^(missed|ended|declined|rejected|cancell?ed|unanswered)\b.*\bcall|\bcall (was )?(missed|ended|declined|rejected|cancell?ed)$|^مكالمة .*(فائتة|منتهية|مرفوضة|ملغاة|ملغية)|^انتهت المكالمة/i;
  const APP = /^((facebook )?messenger|facebook|instagram|whatsapp|(microsoft )?teams|slack|discord|google chat)$/i;

  const host = String(hostname || '');
  const on = (h) => host === h || host.endsWith('.' + h);

  // Wording that only one service uses, and only its own pages may ring with.
  // Chat messages can look like it ("Mum is calling"), so the words in front
  // have to look like somebody's name.
  const messenger = on('messenger.com') || on('facebook.com');
  const teams = on('teams.microsoft.com') || on('teams.cloud.microsoft') || on('teams.live.com');
  const isName = (v) =>
    v.length <= 60 &&
    !/(^| )(i|he|she|it|they|we|you|who|that|this|never|just|not|already|no ?body|no one|some ?(one|body)|any ?(one|body)|every ?(one|body)|mum|mom|mummy|mommy|mother|dad|daddy|father|sis|bro|boss|my|your|his|her|our|their|the|when|if|because|think|says?|said|and|but|ok|hey|look|phone)( |$)/i.test(v);
  const capital = (v) => !/^\p{Ll}/u.test(v);
  const GROUP_CALL = /^([^:?]+) is (?:video )?calling ([^:?]+)$/i;
  const STARTED = /^([^:?]+) started a (?:(?:video |voice |audio )?call|video chat)$/i;
  const HUDDLE_STARTED = /^([^:?]+) started a huddle(?: in [^:?]+)?$/i;
  const VIDEO_AR = /^مكالمة واردة عبر (الفيديو|الصوت)$/;
  const ownWording = (title, body) => {
    const plain = !body || APP.test(body); // the title says it all
    if (messenger || teams) {
      // "Ann is calling the group", "Ann is calling Friends" in the chat called Friends.
      for (const [text, chat] of [[body, title], ...(plain ? [[title, '']] : [])]) {
        const m = text.match(GROUP_CALL);
        if (m && capital(m[1]) && isName(m[1]) && (/^the group$/i.test(m[2]) || (chat ? m[2].toLowerCase() === chat.toLowerCase() : /^\S.* group$/i.test(m[2])))) return true;
      }
    }
    if (messenger) {
      const m = body.match(STARTED) || body.match(/^([^:?]+) is (?:video )?calling$/i) || (plain && title.match(STARTED));
      if (m && capital(m[1]) && isName(m[1])) return true;
    }
    if (on('slack.com')) {
      if (plain && HUDDLE_STARTED.test(title) && isName(title.match(HUDDLE_STARTED)[1])) return true;
      if (/^(\[[^\]]+\] )?huddle in #?[^:?]+$/i.test(title) && /^([^:?]+ )?(invited|has invited|is inviting) you$/i.test(body)) return true;
      const m = body.match(HUDDLE_STARTED);
      // From a person, it is that person's huddle or else a message about another's.
      const from = title.match(/(?:^|\] |message )(?:from|من) (.+)$/i);
      if (m && isName(m[1]) && (from ? sameName(m[1], from[1]) : capital(m[1]))) return true;
    }
    return (on('whatsapp.com') || messenger) && VIDEO_AR.test(body);
  };

  // Who the text says is calling: a name, '' when it names nobody, null when it isn't about a call.
  const callerIn = (text) => {
    const from = text.match(INCOMING_FROM);
    if (from) return { name: from[1] || from[2], you: true };
    const m = text.match(CALLING);
    return m && { name: m[1] || m[3] || m[6] || '', you: Boolean(m[2] || m[4] || m[5]) };
  };
  // The name in the text fits the chat in the title: "Ann" under "Ann Smith".
  // Otherwise it is a message about somebody else's call ("Mum is calling you" from your sister).
  const sameName = (a, b) => {
    const [x, y] = [a.toLowerCase(), b.toLowerCase()];
    return x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ');
  };

  return (rawTitle, opts) => {
    const o = opts || {};
    // "Ann is calling you on Messenger" is Facebook's own way to say it.
    const said = (v) => (messenger ? clean(v).replace(/( calling you) on (facebook )?messenger$/i, '$1') : clean(v));
    const title = said(rawTitle);
    const body = said(o.body);
    if (OVER.test(title)) return false;
    if (/^call_/.test(String(o.tag || ''))) return true; // Telegram's own mark for a ringing call
    if (INCOMING.test(title)) return on('telegram.org') || !OVER.test(body);
    // On Telegram the title is otherwise the chat's name and the text its message.
    if (on('telegram.org') || OVER.test(body)) return false;

    if (INCOMING.test(body)) return true;
    if (on('slack.com') && (HUDDLE.test(title) || HUDDLE.test(body))) return true;
    if (ownWording(title, body)) return true;
    const inTitle = callerIn(title);
    // A group can be called "Jesus is calling"; its messages have a text of their own.
    if (inTitle && inTitle.name && (inTitle.you || !body || APP.test(body))) return true;
    const inBody = callerIn(body);
    if (!inBody) return false;
    if (!inBody.name) return inBody.you && Boolean(title);
    return !title || APP.test(title) || sameName(inBody.name, title);
  };
}

// Tells whether the open chat is the one a notification came from, by the name
// in the chat's header. A reply is only typed when it is, so anything unclear
// counts as no. Copied into the page as source text, like callDetector.
function chatNames(hostname) {
  const host = String(hostname || '');
  const on = (h) => host === h || host.endsWith('.' + h);
  const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}/gu;

  // Direction marks and other invisible characters, and kinds of spaces, don't matter.
  const clean = (v) =>
    String(v || '')
      .normalize('NFKC')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c\ufeff\ufe0e\ufe0f\u20e3\u00ad]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const words = (v) => clean(clean(v).replace(EMOJI, ' '));
  const emoji = (v) => (clean(v).match(EMOJI) || []).join('');
  // Spacing around emoji may differ, but not the emoji: "Ann 🌸" and "Ann 💼" are two people.
  const same = (a, b) => Boolean(clean(a)) && words(a) === words(b) && emoji(a) === emoji(b);

  // What a notification's title says about its chat: { name, kind, place }.
  // place: the workspace or server, where the name alone could be in another one.
  const target = (rawTitle) => {
    let title = clean(rawTitle).replace(/^\(\d+\+?\) |^[•●] ?/, ''); // unread marks in front
    if (on('telegram.org')) title = title.replace(/ ?🔕$/u, ''); // Telegram's mark for a silent message
    if (on('slack.com')) {
      const [, place = '', rest] = title.match(/^(?:\[([^\]]+)\] )?(.*)$/);
      const m = rest.match(/^(?:new message |رسالة جديدة )?(?:from .+ in (#.+)|(?:from|من) (.+)|(?:in|في) (.+))$/i);
      if (!m) return { name: rest.replace(/^#/, ''), kind: rest.startsWith('#') ? 'channel' : '', place };
      if (m[2]) return { name: m[2], kind: 'person', place };
      const chat = m[1] || m[3];
      return { name: chat.replace(/^#/, ''), kind: chat.startsWith('#') ? 'channel' : '', place };
    }
    if (on('discord.com')) {
      // "Ann (#general, My Server)". Nearly every server has a #general, so
      // without the server's name there is no telling which one it is.
      const m = title.match(/^.+ \(#(.+?)(?:, (.+))?\)$/);
      if (m) return m[2] ? { name: m[1], kind: 'channel', place: m[2] } : null;
      return { name: title, kind: 'person', place: '' };
    }
    return { name: title, kind: '', place: '' };
  };

  // headers: the name in each chat header on screen. While one chat makes way
  // for the next there can be two, and then it isn't settled yet.
  const shows = (title, headers, pageTitle) => {
    const t = target(title);
    if (!t || !t.name || !headers.length) return false;
    const parts = clean(pageTitle).split(on('discord.com') ? ' | ' : ' - ').map(clean);
    if (t.place && !parts.some((p) => same(p, t.place))) return false;
    if (on('discord.com') && t.kind === 'person' && parts.some((p) => p.startsWith('#'))) return false;
    return headers.every((h) => {
      const isChannel = (on('slack.com') || on('discord.com')) && clean(h).startsWith('#');
      if (isChannel && t.kind === 'person') return false;
      return same(isChannel ? clean(h).slice(1) : h, t.name);
    });
  };
  const nameOf = (title) => (target(title) || { name: '' }).name;
  // For the AI agent: the chat's name, and its kind when the service says so:
  // 'direct', 'group', 'channel', or '' when there is no telling. WhatsApp marks
  // its notifications with the chat's id, which ends differently for groups.
  const about = (title, tag) => {
    const { name, kind } = target(title) || { name: '', kind: '' };
    const id = String(tag || '');
    if (on('whatsapp.com')) return { name, kind: id.includes('@g.us') ? 'group' : id.includes('@c.us') || id.includes('@lid') ? 'direct' : '' };
    return { name, kind: { person: 'direct', channel: 'channel' }[kind] || '' };
  };
  return { shows, same, nameOf, about, words, clean };
}

webFrame.executeJavaScript(`
  (() => {
    if (window.__chatMgr) return;
    window.__chatMgr = true;
    const post = (msg) => window.postMessage({ __chatMgr: msg }, '*');

    let muted = false;
    let locked = false; // InboxHub is locked: nothing may show a name or a text
    let ringingUntil = 0;
    let ringingCall = 0; // the call that is about: the last one reported
    // Any site shown in a frame here, or in a window this page opened, can post
    // messages too. Only the page's own window (where InboxHub posts) counts, or
    // such a site could make this page send a reply.
    const fromHost = (e) => (e.source === window && e.data && e.data.__chatMgrHost) || null;
    window.addEventListener('message', (e) => {
      const m = fromHost(e);
      if (m && typeof m.muted === 'boolean') muted = m.muted;
      if (m && typeof m.locked === 'boolean') {
        locked = m.locked;
        if (locked) [...openNotes].forEach((close) => close());
      }
    });

    const isCall = (${callDetector})(location.hostname);
    let callSeq = 0;
    const reportCall = (title, opts) => {
      ringingUntil = Date.now() + 60000;
      const id = ++callSeq;
      ringingCall = id;
      post({ type: 'call', id, title: String(title || ''), body: String((opts && opts.body) || '') });
      return id;
    };
    // An older one that closes says nothing about a newer one, which may be the same call shown again.
    const callEnded = (id) => {
      if (id === ringingCall) ringingUntil = 0;
      post({ type: 'call-ended', id });
    };

    // Calls always get through; other notifications are dropped while muted.
    // The page still gets an object that behaves like a notification.
    const standIn = (title, opts) => {
      const n = new EventTarget();
      Object.assign(n, {
        title: String(title || ''), body: (opts && opts.body) || '', tag: (opts && opts.tag) || '',
        data: opts && opts.data, onclick: null, onshow: null, onclose: null, onerror: null, close() {},
      });
      n.addEventListener = (type, ...rest) => {
        if (type === 'click') clickable.add(n);
        EventTarget.prototype.addEventListener.call(n, type, ...rest);
      };
      return n;
    };
    const clickable = new WeakSet(); // notifications the page added a click listener to

    // Chats you can answer from the notification itself: InboxHub shows these
    // message notifications with a Reply box. The page keeps a stand-in, so a
    // click or a reply on the notification reaches the page as a click on its
    // own notification (which opens that chat), and the reply is then typed and
    // sent there.
    const REPLY_HOSTS = /(^|\\.)(web\\.whatsapp\\.com|web\\.telegram\\.org|messenger\\.com|discord\\.com|slack\\.com|teams\\.microsoft\\.com|teams\\.cloud\\.microsoft|teams\\.live\\.com)$/;
    const canReply = REPLY_HOSTS.test(location.hostname);
    const pending = new Map(); // id -> { n: notification or stand-in the page holds, native }
    const kept = new Set(); // ids that stay when the page closes them: see voice
    let notifySeq = 0;
    const hold = (n, native = false) => {
      const id = ++notifySeq;
      pending.set(id, { n, native });
      if (pending.size > 100) {
        const oldest = pending.keys().next().value;
        pending.delete(oldest);
        kept.delete(oldest);
        post({ type: 'notify-gone', id: oldest });
      }
      // The page closed it (read elsewhere, or it timed out): it can't be opened from here any more.
      const close = n.close.bind(n);
      n.close = () => {
        if (!kept.has(id) && pending.delete(id)) post({ type: 'notify-close', id });
        close();
      };
      return id;
    };

    // The notification's picture as a data: address the app can show. Pages
    // use blob: and data: pictures, or their own servers' (left to the app).
    const iconFor = (src) =>
      new Promise((resolve) => {
        if (!src) return resolve('');
        let url;
        try { url = new URL(String(src), location.href); } catch { return resolve(''); }
        if (url.protocol !== 'blob:' && url.protocol !== 'data:') return resolve(url.protocol === 'https:' ? url.href : '');
        const img = new Image();
        const timer = setTimeout(() => resolve(''), 1500);
        img.onload = () => {
          clearTimeout(timer);
          try {
            const c = document.createElement('canvas');
            c.width = c.height = 96;
            c.getContext('2d').drawImage(img, 0, 0, 96, 96);
            resolve(c.toDataURL('image/png'));
          } catch { resolve(''); }
        };
        img.onerror = () => { clearTimeout(timer); resolve(''); };
        img.src = url.href;
      });

    // Tells the Inbox about a message. id 0: it can't be opened from the app
    // (a service worker's notification).
    const tellInbox = (title, opts, id, iconReady) => {
      const o = opts || {};
      const msg = {
        type: 'inbox', title: String(title || ''), body: String(o.body || ''), tag: String(o.tag || ''),
        at: Date.now(), muted, canReply: canReply && id > 0, chat: chat.about(title, o.tag),
      };
      (iconReady || iconFor(o.icon || o.image)).then((icon) => post({ ...msg, icon, id: pending.has(id) ? id : 0 }));
      notified = [...notified, { tag: msg.tag, title: msg.title, at: msg.at }].slice(-50);
    };
    let notified = []; // for watchOpenChat: what the page itself told of

    // fromWorker: the page won't hear of a click, so it can only bring up the account.
    const showInApp = (title, opts, fromWorker = false) => {
      const n = standIn(title, opts);
      const id = hold(n);
      const o = opts || {};
      const iconReady = iconFor(o.icon || o.image);
      tellInbox(title, opts, fromWorker ? 0 : id, iconReady);
      iconReady.then((icon) => {
        post({ type: 'notify', id, title: String(title || ''), body: String(o.body || ''), tag: String(o.tag || ''), icon, silent: Boolean(o.silent), canReply: canReply && !fromWorker });
        setTimeout(() => {
          const ev = new Event('show');
          n.dispatchEvent(ev);
          if (typeof n.onshow === 'function') n.onshow(ev);
        });
      });
      return n;
    };

    // The notification was clicked (or replied to): the page's own click handler
    // opens the chat. False when that can't happen, because the page dropped the
    // notification or never listened for a click on it: whatever chat is open
    // then is some other one.
    const clickNotification = (id) => {
      const { n, native } = pending.get(id) || {};
      if (!n || (typeof n.onclick !== 'function' && !clickable.has(n))) return false;
      const ev = new Event('click', { cancelable: true });
      n.dispatchEvent(ev);
      if (!native && typeof n.onclick === 'function') n.onclick(ev); // a real notification calls it itself
      return true;
    };

    // Where each service has its message box and Send button, the name of the
    // open chat (the first one inside each header), and the names in the chat
    // list. Only that service's own places are looked at. When a site changes
    // and one no longer fits, replies are refused rather than sent on a guess.
    const PLACES = {
      'whatsapp.com': {
        box: ['#main footer [contenteditable="true"]'],
        send: ['button[aria-label="Send"]', '[data-icon="send"]', '[data-icon="wds-ic-send-filled"]'],
        sendIcon: 'ic-send-filled', // the icon's own title, the same in every language
        header: '#main header', name: 'span[dir="auto"]',
        row: '#pane-side [role="listitem"], #pane-side [role="row"]', rowName: 'span[title]',
        // A message on screen: see messagesShown.
        message: '#main [data-id]', text: '[data-pre-plain-text] .selectable-text',
        playIcon: 'ic-play-arrow-filled', downloadIcon: 'ic-download',
        list: '#pane-side', sentIcon: /^(wds-)?ic-(sent|delivered|read|schedule|check|done|done-all)\\b/,
      },
      'telegram.org': {
        box: ['#editable-message-text', '.input-message-input[contenteditable="true"]:not(.input-field-input-fake)'],
        send: ['button.btn-send', 'button.send', '.btn-send:not(.hide)'],
        header: '.MiddleHeader .ChatInfo, #column-center .chat-info', name: '.fullName, .peer-title',
        row: '.chat-list .ListItem, .chatlist .chatlist-chat', rowName: '.fullName, .peer-title',
      },
      'slack.com': {
        box: ['[data-qa="message_input"] [contenteditable="true"]', '.ql-editor[contenteditable="true"]'],
        send: ['[data-qa="texty_send_button"]'],
        header: '.p-view_header, [data-qa="channel_header"]', name: '[data-qa="channel_name"], .p-view_header__channel_title',
        row: '[data-qa="channel-sidebar-channel"], .p-channel_sidebar__channel', rowName: '.p-channel_sidebar__name',
      },
      'messenger.com': {
        box: ['[role="main"] [contenteditable="true"][role="textbox"]'],
        send: ['[aria-label="Press enter to send"]', '[aria-label="Press Enter to send"]'],
        header: '[role="main"]', name: 'h1, h2',
        row: '[role="navigation"] [role="row"], [role="navigation"] [role="listitem"]', rowName: 'span[dir="auto"]',
      },
      'discord.com': {
        box: ['[contenteditable="true"][role="textbox"][data-slate-editor="true"]'],
        send: [],
        header: 'section[aria-label="Channel header"]', name: 'h1, h2, h3',
        row: '[class*="privateChannels"] li', rowName: '[class*="name"]',
      },
      teams: {
        box: ['[data-tid="ckeditor"][contenteditable="true"]'],
        send: ['[data-tid="newMessageCommands-send"]'],
        header: '[data-tid="chat-header"], [data-tid="chat-pane-header"]', name: '[data-tid="chat-title"], h1, h2',
        row: '[data-tid="chat-list-item"]', rowName: '[data-tid="chat-list-item-title"]',
      },
    };
    const place = PLACES[Object.keys(PLACES).find((h) => location.hostname.endsWith(h)) || 'teams'];
    const IN_CONVERSATION = '[role="log"], [role="grid"], [role="article"], [contenteditable="true"]';
    const chat = (${chatNames})(location.hostname);

    const onScreen = (el) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    // Sites draw emoji as pictures, with the emoji as their alternative text.
    const nameIn = (el) => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('img').forEach((img) => img.replaceWith(img.alt || ''));
      return copy.textContent.trim();
    };
    const openChatNames = () =>
      [...document.querySelectorAll(place.header)].filter(onScreen).map((header) =>
        [...header.querySelectorAll(place.name)].filter((el) => onScreen(el) && !el.closest(IN_CONVERSATION)).map(nameIn).find(Boolean) || '');
    const rightChat = (title) => chat.shows(title, openChatNames(), document.title);
    // Several chats of this name in the list: the header can't tell which one is open.
    const sharedName = (title) => {
      const name = chat.nameOf(title);
      const rows = [...document.querySelectorAll(place.row)].filter((row) =>
        [...row.querySelectorAll(place.rowName)].some((el) => chat.same(nameIn(el), name)));
      return rows.filter((row) => !rows.some((other) => other !== row && row.contains(other))).length > 1;
    };

    // The chat's message box. With two on screen (a thread beside the chat, a
    // message being edited) there is no telling which is meant: none.
    const findComposer = () => {
      for (const sel of place.box) {
        const shown = [...document.querySelectorAll(sel)].filter(onScreen);
        if (shown.length) return shown.length === 1 ? shown[0] : null;
      }
      return null;
    };
    const withIcon = (el, icon) =>
      (icon ? [...el.querySelectorAll('button svg title')].filter((t) => t.textContent === icon).map((t) => t.closest('button')) : []);
    // The Send button nearest to the box.
    const findSend = (box) => {
      if (!place.send.length) return null;
      for (let el = box.parentElement; el; el = el.parentElement) {
        const byIcon = withIcon(el, place.sendIcon);
        const shown = [...el.querySelectorAll(place.send.join(', ')), ...byIcon].filter(onScreen);
        if (shown.length) return shown[shown.length - 1];
      }
      return null;
    };
    // What is in the box, without the hint sites show in an empty one.
    const boxContent = (box) => {
      const copy = box.cloneNode(true);
      copy.querySelectorAll('[data-slate-placeholder]').forEach((el) => el.remove());
      return { text: chat.words(copy.textContent).replaceAll(' ', ''), empty: !copy.querySelector('img, video, canvas') && !chat.clean(copy.textContent) };
    };
    // Exactly this text and nothing else. Emoji may have become pictures, so they aren't compared.
    const holdsOnly = (box, text) => {
      const c = boxContent(box);
      return !c.empty && c.text === chat.words(text).replaceAll(' ', '');
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Some editors (WhatsApp's is one) take the text and only show it a moment
    // later, so the box can't be judged right after typing or deleting.
    const boxTurns = async (box, empty) => {
      const start = Date.now();
      while (boxContent(box).empty !== empty && Date.now() - start < 1000) await sleep(50);
      return boxContent(box).empty === empty;
    };

    // ---------- messages on screen (for the AI agent) ----------
    // WhatsApp's whole id of a message, as its notifications have it:
    // true_ (yours) or false_, the chat, and the message's own id. A row on
    // the page has only that last part, and nothing else there says for sure
    // whose message it is, so the rest is read from what the page drew it from.
    const WHOLE_ID = /^(true|false)_[^_]+@/;
    const drawnFrom = (el, id) => {
      const link = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      let from = link && el[link];
      for (let i = 0; from && i < 40; i++, from = from.return) {
        const p = from.memoizedProps || {};
        const key = [p.msg && p.msg.id, p.values && p.values.id, p.msgKey].find((k) => k && k.id === id && typeof k.fromMe === 'boolean');
        if (key) return { key: String(key), message: p.msg || p.values || {} };
      }
      return { key: '', message: {} };
    };
    const wholeId = (el, id) => {
      const whole = WHOLE_ID.test(id) ? id : drawnFrom(el, id).key;
      return WHOLE_ID.test(whole) ? whole : '';
    };
    const ownId = (id) => String(id || '').split('_')[2] || ''; // the chat's part may be a number in one place and not in another
    const messagesShown = () => {
      const rows = new Map(); // a row may say its id twice: the outer one counts
      if (place.message) {
        document.querySelectorAll(place.message).forEach((el) => {
          const id = wholeId(el, el.getAttribute('data-id'));
          if (id && !rows.has(id)) rows.set(id, el);
        });
      }
      return [...rows].map(([id, el]) => ({ id, el, mine: id.startsWith('true_'), chat: id.split('_')[1] }));
    };
    const textIn = (el) => {
      const parts = [...el.querySelectorAll(place.text)].filter((p) => !p.parentElement.closest('.selectable-text'));
      return parts.length ? nameIn(parts[parts.length - 1]) : ''; // a quoted message comes first
    };
    const playButton = (el) => withIcon(el, place.playIcon)[0];
    const lengthIn = (el) => [...el.querySelectorAll('div, span')].map((x) => (x.childElementCount ? '' : x.textContent.trim())).find((x) => /^\\p{Nd}+(:\\p{Nd}{2})+$/u.test(x)) || '';
    // A voice message as its notification says it, or ''. One that isn't
    // downloaded yet shows no length, so that is read from the message.
    const voiceIn = (el) => {
      if (playButton(el) && lengthIn(el)) return '\\u{1F3A4} ' + lengthIn(el);
      if (!withIcon(el, place.downloadIcon)[0]) return '';
      const { message: m } = drawnFrom(el, el.getAttribute('data-id'));
      if (m.type !== 'ptt') return '';
      const seconds = Math.round(Number(m.duration || (m.mediaData && m.mediaData.duration)) || 0);
      return '\\u{1F3A4} ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    };
    let typed = []; // what InboxHub sent here lately
    // Whether you answered by yourself: the newest message is yours, and not InboxHub's.
    const answered = () => {
      const last = messagesShown().pop();
      return Boolean(last && last.mine && !typed.includes(chat.words(textIn(last.el))));
    };

    let touchedAt = 0;
    ['pointerdown', 'keydown', 'wheel'].forEach((type) =>
      window.addEventListener(type, (e) => { if (e.isTrusted) touchedAt = Date.now(); }, { capture: true, passive: true }));
    window.__chatMgrIdle = () => Date.now() - touchedAt;

    // A site shows no notification for a message in the chat you are looking
    // at, so the agent would never hear of it. Watched only when you asked for that.
    // While you scroll, the page draws old messages anew. So only what comes
    // after the newest one counts, and only at the end of the chat.
    const atEnd = (el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p.scrollHeight - p.scrollTop - p.clientHeight < 300;
      }
      return true;
    };
    const MOST_AT_ONCE = 5; // more in a second is the page loading history
    let watchTimer = 0;
    let watched = { chat: '', last: '' };
    const watchOpenChat = () => {
      const rows = messagesShown();
      const last = rows[rows.length - 1];
      if (!last || !atEnd(last.el)) { watched = { chat: '', last: '' }; return; }
      const from = rows.findIndex((r) => r.id === watched.last);
      const fresh = last.chat === watched.chat && from >= 0 ? rows.slice(from + 1) : []; // another chat: start from here
      watched = { chat: last.chat, last: last.id };
      if (fresh.length > MOST_AT_ONCE || !document.hasFocus()) return; // without focus the site tells by itself
      const names = openChatNames();
      if (names.length !== 1 || !names[0]) return;
      fresh.filter((r) => !r.mine).forEach(({ id: tag, el }) => {
        if (notified.some((n) => (ownId(tag) && ownId(n.tag) === ownId(tag)) || (n.title === names[0] && Date.now() - n.at < 3000))) return;
        const body = voiceIn(el) || textIn(el);
        if (!body) return; // a picture or a file: you see it yourself
        const n = standIn(names[0], { body, tag });
        n.onclick = () => {}; // it is open already; if not any more, the reply is refused
        post({ type: 'inbox', open: true, title: names[0], body, tag, icon: '', at: Date.now(), muted, canReply, chat: chat.about(names[0], tag), id: hold(n) });
      });
    };
    const setWatching = (on) => {
      if (on === Boolean(watchTimer)) return;
      clearInterval(watchTimer);
      watched = { chat: '', last: '' };
      watchTimer = on && place.message ? setInterval(watchOpenChat, 1000) : 0;
    };

    // ---------- the recording of a voice message ----------
    // The page's own Play button fetches it. Just before it would sound, it is
    // taken instead, so nothing plays and the sender isn't told that you listened.
    let takeRecording = null;
    const recordings = new Map(); // the page's blob: addresses of sounds -> the sound
    const makeUrl = URL.createObjectURL;
    if (place.message && makeUrl) {
      URL.createObjectURL = function (thing) {
        const url = makeUrl.call(URL, thing);
        if (thing instanceof Blob && /^audio\\//.test(thing.type)) {
          recordings.set(url, thing);
          if (recordings.size > 40) recordings.delete(recordings.keys().next().value);
        }
        return url;
      };
    }
    async function voice(id, touched) {
      const tag = pending.has(id) ? String(pending.get(id).n.tag || '') : '';
      const body = pending.has(id) ? String(pending.get(id).n.body || '') : '';
      // Opening the chat makes its messages read, so the page closes their
      // notifications. They are still needed, to send the answer with.
      const who = pending.has(id) ? pending.get(id).n.title : null;
      pending.forEach(({ n }, other) => { if (n.title === who) kept.add(other); });
      const { reason } = await openChat(id, touched);
      if (reason) return { ok: false, reason };
      const length = (body.match(/\\p{Nd}+(:\\p{Nd}{2})+/u) || [''])[0];
      const find = () => {
        const el = ownId(tag) && [...document.querySelectorAll(place.message)].find((x) => [tag, ownId(tag)].includes(x.getAttribute('data-id')));
        if (el) return { el };
        const rows = messagesShown().filter((r) => !r.mine);
        return rows.filter((r) => length && playButton(r.el) && lengthIn(r.el) === length).pop();
      };
      // It may still be loading. WhatsApp doesn't fetch every voice message by
      // itself: not from someone it doesn't trust yet, such as a new client
      // who isn't in your contacts. Those have a Download button first.
      let button = null;
      let row = null;
      let asked = false;
      const start = Date.now();
      while (!button && !touched() && Date.now() - start < (asked ? 25000 : 12000)) {
        row = find();
        button = row && playButton(row.el);
        const download = row && !button && withIcon(row.el, place.downloadIcon)[0];
        if (download && !asked && Date.now() - start > 1000) { asked = true; download.click(); }
        if (!button) await sleep(200);
      }
      if (touched()) return { ok: false, reason: 'busy' };
      if (!button) return { ok: false, reason: !row ? 'no-message' : asked ? 'no-download' : 'no-button' };
      const url = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(''), 10000);
        takeRecording = (u) => { clearTimeout(timer); resolve(u); };
        button.click();
      });
      takeRecording = null;
      if (!url) return { ok: false, reason: 'no-play' };
      const sound = recordings.get(url) || await fetch(url).then((r) => r.blob()).catch(() => null);
      if (!sound || !sound.size || sound.size > 10 * 1024 * 1024) return { ok: false, reason: 'no-sound' };
      return { ok: true, sound: await sound.arrayBuffer(), kind: sound.type };
    }

    // ---------- earlier messages (for the AI agent) ----------
    const spanWith = (el, text) => [...el.querySelectorAll('span')].some((x) => !x.childElementCount && x.textContent === text);
    // The chats in the list that are drawn now, from the top.
    const chatsShown = () => {
      if (!place.list) return [];
      const rows = [...document.querySelectorAll(place.row)];
      return rows.filter((row) => !rows.some((other) => other !== row && other.contains(row))).map((row) => {
        const titled = [...row.querySelectorAll(place.rowName)];
        const last = titled.length > 1 ? titled[titled.length - 1] : null; // the newest message
        const count = [...row.querySelectorAll('[data-testid*="unread-count"], [aria-label]')].map((x) => x.textContent.trim()).find((x) => /^\\p{Nd}+\\+?$/u.test(x));
        return {
          row, name: titled.length ? nameIn(titled[0]) : '', preview: last ? chat.clean(last.getAttribute('title') || nameIn(last)) : '', unread: count || '',
          mine: [...row.querySelectorAll('svg title')].some((x) => place.sentIcon.test(x.textContent)),
          group: spanWith(row, ':\\u00a0'), // who wrote it, before the message
        };
      }).filter((c) => c.name);
    };
    const MOST_CHATS = 60;
    const listedAt = new Map(); // name -> how far down the list its row was
    // A page out of sight may hear of it late, so it is told, and waited for
    // until it has drawn the chats that are there.
    async function scrollList(list, top) {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
      const view = list.getBoundingClientRect();
      const filled = () => {
        const rows = chatsShown().map((c) => c.row.getBoundingClientRect());
        return rows.some((r) => r.top <= view.top + 90 && r.bottom > view.top) && rows.some((r) => r.bottom >= view.bottom - 90 && r.top < view.bottom);
      };
      await sleep(120);
      for (let i = 0; i < 10 && !filled(); i++) await sleep(100);
    }
    // The list draws only what you see of it, so all: scroll through it, and back.
    async function chatsListed(all) {
      const list = document.querySelector(place.list || 'x-none');
      if (!list) return [];
      const found = new Map();
      const before = list.scrollTop;
      if (all) await scrollList(list, 0);
      for (let i = 0; i < 30; i++) {
        const seen = new Set();
        chatsShown().forEach(({ row, ...c }) => {
          const key = chat.words(c.name);
          const known = found.get(key);
          const top = Math.round(row.getBoundingClientRect().top + list.scrollTop);
          // Two rows of one name at once, or far apart: two chats, and no telling which one would open.
          if (known && (seen.has(key) || Math.abs(known.top - top) > 200)) known.twice = true;
          seen.add(key);
          if (!known) { found.set(key, { ...c, top, twice: false }); listedAt.set(key, list.scrollTop); }
        });
        if (!all || found.size >= MOST_CHATS || list.scrollTop + list.clientHeight >= list.scrollHeight - 2) break;
        await scrollList(list, list.scrollTop + Math.max(100, list.clientHeight * 0.7));
      }
      if (all) await scrollList(list, before);
      return [...found.values()].slice(0, MOST_CHATS).map(({ top, ...c }) => c);
    }

    // Opens a chat from the list, as a click on it would.
    async function openRow(name) {
      const find = () => chatsShown().find((c) => chat.same(c.name, name));
      const list = document.querySelector(place.list);
      if (!find() && list) await scrollList(list, listedAt.get(chat.words(name)) || 0);
      const found = find();
      if (!found) return;
      const at = found.row.querySelector(place.rowName);
      ['mouseover', 'mousedown', 'mouseup', 'click'].forEach((type) => at.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 })));
    }

    // The newest messages of a chat in the list. What the client wrote since
    // your last one can be answered from the Inbox, as if it had just come.
    async function readChat(name, touched) {
      const refuse = (reason) => ({ ok: false, reason });
      const opener = (body, tag) => {
        const n = standIn(name, { body, tag });
        n.onclick = () => { if (!rightChat(name)) openRow(name); };
        return hold(n);
      };
      const first = opener('', '');
      const { reason } = await openChat(first, touched);
      pending.delete(first);
      if (reason) return refuse(reason);
      // It may open at the first unread message: go to the end, and wait until nothing more comes.
      let last = '';
      let since = Date.now();
      for (const start = Date.now(); Date.now() - start < 8000 && (!last || Date.now() - since < 900);) {
        const end = messagesShown().pop();
        if (end) {
          for (let p = end.el.parentElement; p; p = p.parentElement) {
            if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) { p.scrollTop = p.scrollHeight; break; }
          }
        }
        const now = end ? end.id : '';
        if (now !== last) { last = now; since = Date.now(); }
        await sleep(150);
        if (touched()) return refuse('busy');
      }
      const rows = messagesShown().slice(-12);
      if (!rows.length || !rightChat(name)) return refuse('no-chat');
      if (rows.some((r) => r.chat !== rows[0].chat)) return refuse('no-chat'); // still changing over
      const unanswered = rows.length - rows.findLastIndex((r) => r.mine) - 1;
      if (!unanswered) return refuse('answered');
      const messages = rows.map(({ id: tag, el, mine }, i) => {
        const text = voiceIn(el) || textIn(el);
        return { mine, text, tag, id: i >= rows.length - Math.min(unanswered, 5) ? opener(text, tag) : 0 };
      });
      return { ok: true, chat: chat.about(name, rows[0].id), messages };
    }

    async function untouched(run) {
      // A click or a key press in the page while the chat opens may have
      // switched to another chat: then nothing is typed.
      let touched = false;
      const onTouch = (e) => { if (e.isTrusted) touched = true; };
      window.addEventListener('pointerdown', onTouch, true);
      window.addEventListener('keydown', onTouch, true);
      try {
        return await run(() => touched);
      } finally {
        window.removeEventListener('pointerdown', onTouch, true);
        window.removeEventListener('keydown', onTouch, true);
      }
    }

    // Opens the chat of a notification: { title, box }, or { reason } why it isn't certain.
    async function openChat(id, touched) {
      const title = pending.has(id) ? String(pending.get(id).n.title || '') : '';
      if (!clickNotification(id)) return { reason: 'gone' };
      const refuse = (reason) => ({ reason });

      // Wait until the page shows the right chat, with the same message box,
      // for a moment without a change. Time passing proves nothing by itself.
      let box = null;
      let since = 0;
      let named = false;
      const start = Date.now();
      while (Date.now() - start < 6000) {
        await sleep(150);
        named = rightChat(title);
        const now = named ? findComposer() : null;
        if (now !== box) { box = now; since = Date.now(); }
        if (box && Date.now() - since >= 600) break;
      }
      if (touched()) return refuse('busy');
      if (!named) return refuse('no-chat');
      if (!box || Date.now() - since < 600) return refuse('no-box');
      if (sharedName(title)) return refuse('same-name');
      return { title, box };
    }

    // byItself: the AI agent sends it without your asking, so your own answer comes first.
    async function typeReply(id, text, touched, byItself) {
      const refuse = (reason) => ({ ok: false, reason });
      const { title, box, reason } = await openChat(id, touched);
      if (reason) return refuse(reason);
      if (!boxContent(box).empty) return refuse('draft');
      if (byItself && answered()) return refuse('answered');

      // Such an editor also needs a moment to notice that it has the cursor:
      // text that comes sooner is dropped.
      box.focus();
      await sleep(150);
      if (touched()) return refuse('busy');
      if (!rightChat(title) || findComposer() !== box) return refuse('no-chat');
      if (!boxContent(box).empty) return refuse('draft');
      if (document.activeElement !== box) return refuse('no-type'); // it would be typed somewhere else
      document.execCommand('insertText', false, text);
      if (!(await boxTurns(box, false))) return refuse(box.isConnected ? 'no-type' : 'left-typed');
      await sleep(150);

      // Once more, right before sending.
      if (!rightChat(title) || findComposer() !== box) {
        // Another chat took over: take the text out again if it's still all there is.
        if (box.isConnected && holdsOnly(box, text)) {
          box.focus();
          document.getSelection().selectAllChildren(box);
          if (document.activeElement === box) document.execCommand('delete');
          if (await boxTurns(box, true)) return refuse('no-chat');
        }
        return refuse('left-typed');
      }
      if (!holdsOnly(box, text)) return refuse('mixed'); // a draft turned up after all
      if (touched()) return refuse('not-sent');
      typed = [...typed, chat.words(text)].slice(-20);
      const sendBtn = findSend(box);
      if (sendBtn) {
        (sendBtn.closest('button, [role="button"]') || sendBtn).click();
      } else {
        const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        box.dispatchEvent(new KeyboardEvent('keydown', key));
        box.dispatchEvent(new KeyboardEvent('keypress', key));
        box.dispatchEvent(new KeyboardEvent('keyup', key));
      }
      await sleep(700);
      const after = findComposer();
      if (!after || !rightChat(title)) return refuse('unsure'); // nothing left to tell by
      if (boxContent(after).empty) return { ok: true };
      return refuse(holdsOnly(after, text) ? 'not-sent' : 'unsure');
    }

    // One at a time: a second reply or click would switch the chat while the
    // first reply is still being typed.
    let queue = Promise.resolve();
    window.addEventListener('message', (e) => {
      const m = fromHost(e);
      if (!m) return;
      if (m.notifyClick) {
        const id = m.notifyClick;
        queue = queue.then(() => clickNotification(id)).then(
          (opened) => { if (!opened) post({ type: 'notify-gone', id }); },
          () => {}, // the page's own click handler failed
        );
      }
      if (m.notifyReply) {
        const { id, text, ref, byItself } = m.notifyReply;
        queue = queue.then(() => untouched((touched) => typeReply(id, String(text || ''), touched, byItself))).then(
          (r) => post({ type: 'notify-reply-result', id, ref, ...r }),
          () => post({ type: 'notify-reply-result', id, ref, ok: false, reason: 'error' }),
        );
      }
      if (m.notifyVoice) {
        const { id, ref } = m.notifyVoice;
        queue = queue.then(() => untouched((touched) => voice(id, touched))).then(
          (r) => post({ type: 'notify-voice-result', id, ref, ...r }),
          () => post({ type: 'notify-voice-result', id, ref, ok: false, reason: 'error' }),
        );
      }
      if (typeof m.watch === 'boolean') setWatching(m.watch);
      if (m.chats) {
        const { ref, all } = m.chats;
        queue = queue.then(() => chatsListed(all)).then(
          (chats) => post({ type: 'page-answer', ref, ok: true, chats }),
          () => post({ type: 'page-answer', ref, ok: false, reason: 'error' }),
        );
      }
      if (m.readChat) {
        const { ref, name } = m.readChat;
        queue = queue.then(() => untouched((touched) => readChat(String(name), touched))).then(
          (r) => post({ type: 'page-answer', ref, ...r }),
          () => post({ type: 'page-answer', ref, ok: false, reason: 'error' }),
        );
      }
    });

    // Closes the notifications the browser shows for this page, without the page
    // knowing: it didn't close them.
    const openNotes = new Set();
    const Native = window.Notification;
    if (Native) {
      const closeNative = Native.prototype.close;
      class Wrapped extends Native {
        constructor(title, opts) {
          const call = isCall(title, opts);
          const callId = call ? reportCall(title, opts) : 0;
          if (!call && muted) {
            const n = standIn(title, opts);
            tellInbox(title, opts, hold(n));
            return n;
          }
          if (!call && canReply) {
            post({ type: 'message' });
            return showInApp(title, opts);
          }
          if (call && locked) {
            // The call popup shows it, without the name.
            const n = standIn(title, opts);
            n.close = () => callEnded(callId);
            return n;
          }
          if (locked) {
            // The app shows it, without the text.
            post({ type: 'message' });
            return showInApp(title, opts);
          }
          super(title, opts);
          const closeThis = () => {
            openNotes.delete(closeThis);
            closeNative.call(this);
          };
          openNotes.add(closeThis);
          if (openNotes.size > 100) openNotes.delete(openNotes.values().next().value);
          super.addEventListener('close', () => openNotes.delete(closeThis));
          const id = call ? 0 : hold(this, true);
          super.addEventListener('click', () => post({ type: 'notification-click', id }));
          if (!call) {
            post({ type: 'message' });
            tellInbox(title, opts, id);
          }
          if (call) {
            // Services close the call notification when the call is answered,
            // declined, or missed: that is our signal to close the call popup.
            const close = this.close.bind(this);
            this.close = () => {
              callEnded(callId);
              close();
            };
          }
        }

        addEventListener(type, ...rest) {
          if (type === 'click') clickable.add(this);
          super.addEventListener(type, ...rest);
        }
      }
      // Electron knows only yes and no, so before anybody was asked it says
      // "denied", and a page that sees that never asks.
      let asked = !${ASKS_FIRST};
      Object.defineProperty(Wrapped, 'permission', { get: () => (Native.permission === 'denied' && !asked ? 'default' : Native.permission) });
      Object.defineProperty(Wrapped, 'maxActions', { get: () => Native.maxActions });
      Wrapped.requestPermission = (...args) => Native.requestPermission(...args).finally(() => { asked = true; });
      window.Notification = Wrapped;
    }

    // Notifications shown by a service worker bypass the page, so they could not
    // be muted or clicked through to the right account. Electron never shows
    // them at all, so the app does. (Only those the page asks for: what the
    // worker shows by itself doesn't come past here.)
    const SWR = window.ServiceWorkerRegistration;
    if (SWR && SWR.prototype.showNotification) {
      if (location.host === 'web.telegram.org') {
        // Telegram checks for this method and uses page notifications without it.
        delete SWR.prototype.showNotification;
      } else {
        const show = SWR.prototype.showNotification;
        SWR.prototype.showNotification = function (title, opts) {
          if (isCall(title, opts)) {
            reportCall(title, opts);
            return locked ? Promise.resolve() : show.call(this, title, opts);
          }
          if (!Native || Native.permission !== 'granted') return show.call(this, title, opts); // refused, as in a browser
          if (muted) {
            tellInbox(title, opts, 0);
          } else {
            post({ type: 'message' });
            showInApp(title, opts, true);
          }
          return Promise.resolve();
        };
      }
    }

    // Muted accounts make no sound: block audio the page starts by itself
    // (message beeps), but never call audio, a ringing call, or anything the
    // user started with a click, such as a voice message.
    const play = HTMLMediaElement.prototype.play;
    let players = []; // the last ones used, for media.js: a voice message often plays outside the page's own elements
    window.__chatMgrPlayed = () => players.map((ref) => ref.deref()).filter(Boolean);
    HTMLMediaElement.prototype.play = function (...args) {
      const source = this.currentSrc || this.src;
      if (takeRecording && /^blob:/.test(source) && !(window.HTMLVideoElement && this instanceof HTMLVideoElement)) {
        const take = takeRecording;
        takeRecording = null;
        take(source);
        return Promise.reject(new DOMException('Not played', 'AbortError'));
      }
      const userStarted = navigator.userActivation && navigator.userActivation.isActive;
      if (muted && !this.srcObject && !userStarted && Date.now() > ringingUntil) return Promise.resolve();
      if (!this.isConnected) players = [...players.filter((ref) => ref.deref() && ref.deref() !== this), new WeakRef(this)].slice(-20);
      return play.apply(this, args);
    };

    // "Share" buttons that use the Web Share API open InboxHub's account picker.
    // Files can't be passed on, so pages offering files use their own menu.
    navigator.share = (data) => {
      const d = data || {};
      let url = '';
      try {
        url = d.url ? new URL(String(d.url), location.href).href : '';
      } catch {}
      post({ type: 'share', title: String(d.title || ''), text: String(d.text || ''), url });
      return Promise.resolve();
    };
    navigator.canShare = (data) => Boolean(data) && !(data.files && data.files.length) && Boolean(data.url || data.text || data.title);

    navigator.setAppBadge = (count) => {
      post({ type: 'badge', count: typeof count === 'number' ? count : 0 });
      return Promise.resolve();
    };
    navigator.clearAppBadge = () => {
      post({ type: 'badge', count: 0 });
      return Promise.resolve();
    };

    // Windows hands out a silent microphone when its privacy settings block
    // desktop apps. If a recording stays completely silent for its first few
    // seconds, tell the app, which explains where to turn the microphone on.
    // Checked once per page, on a copy of the track.
    const md = navigator.mediaDevices;
    if (md && md.getUserMedia && /Windows/.test(navigator.userAgent)) {
      const getUserMedia = md.getUserMedia.bind(md);
      let micChecked = false;
      const checkSilence = (stream) => {
        const track = stream.getAudioTracks()[0];
        if (micChecked || !track || !window.AudioContext) return;
        micChecked = true;
        let ctx;
        try {
          const copy = track.clone();
          ctx = new AudioContext();
          const analyser = ctx.createAnalyser();
          ctx.createMediaStreamSource(new MediaStream([copy])).connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          let heard = false;
          const timer = setInterval(() => {
            analyser.getByteTimeDomainData(data);
            if (data.some((v) => v !== 128)) heard = true;
          }, 100);
          setTimeout(() => {
            clearInterval(timer);
            const stillOn = track.readyState === 'live' && track.enabled && !track.muted;
            copy.stop();
            ctx.close().catch(() => {});
            if (!heard && stillOn) post({ type: 'mic-silent' });
          }, 2500);
        } catch {
          try { ctx && ctx.close(); } catch {}
        }
      };
      md.getUserMedia = (constraints) =>
        getUserMedia(constraints).then((stream) => {
          try { checkSilence(stream); } catch {}
          return stream;
        });
    }

    // Is this page in a call, or using the microphone, camera or screen? Asked
    // by sleep-check.js before the account is put to sleep. Held weakly, so a
    // microphone the page forgot about is still released.
    const liveTracks = new Set();
    const connections = new Set();
    const keepWeakly = (set, x) => {
      for (const ref of set) if (!ref.deref()) set.delete(ref);
      if (![...set].some((ref) => ref.deref() === x)) set.add(new WeakRef(x));
    };
    for (const method of ['getUserMedia', 'getDisplayMedia']) {
      const open = md && md[method] && md[method].bind(md);
      if (!open) continue;
      md[method] = (...args) => {
        // Opened by a click while a call rings: that is the call being answered here.
        const answering = method === 'getUserMedia' && Date.now() < ringingUntil && Boolean(navigator.userActivation && navigator.userActivation.isActive);
        return open(...args).then((stream) => {
          if (answering) post({ type: 'call-answered' });
          stream.getTracks().forEach((track) => keepWeakly(liveTracks, track));
          return stream;
        });
      };
    }
    const Track = window.MediaStreamTrack;
    if (Track) {
      const clone = Track.prototype.clone;
      Track.prototype.clone = function () {
        const copy = clone.call(this);
        if ([...liveTracks].some((ref) => ref.deref() === this)) keepWeakly(liveTracks, copy);
        return copy;
      };
    }
    // A call you only listen to uses no microphone, but it has a connection.
    const Peer = window.RTCPeerConnection;
    if (Peer) {
      const setLocal = Peer.prototype.setLocalDescription;
      Peer.prototype.setLocalDescription = function (...args) {
        keepWeakly(connections, this);
        return setLocal.apply(this, args);
      };
    }
    window.__chatMgrInCall = () =>
      Date.now() < ringingUntil ||
      [...liveTracks].some((ref) => ref.deref()?.readyState === 'live') ||
      [...connections].some((ref) => ['connecting', 'connected'].includes(ref.deref()?.connectionState));

    // "Download the app" prompts: InboxHub already is the desktop app. Links
    // to app stores and download pages are hidden, along with the small panel
    // around them ("Download WhatsApp for Windows", "Get the app"). Links in
    // chat messages are left alone.
    const DOWNLOAD_LINK = [
      'get.microsoft.com', 'apps.microsoft.com', 'microsoft.com/store', 'ms-windows-store:', 'apps.apple.com', 'itunes.apple.com',
      'play.google.com/store/apps', 'whatsapp.com/download', 'desktop.telegram.org', 'telegram.org/apps', 'telegram.org/dl',
      'slack.com/download', 'discord.com/download', 'discord.com/api/download', 'dl.discordapp.net', 'aka.ms/getteams',
      'microsoft-teams/download-app', 'messenger.com/desktop',
    ];
    const DOWNLOAD_WORDS = /download|get the app|desktop app|install|تنزيل|تحميل|ثبّت|تثبيت/i;
    const IN_MESSAGES = [
      '[role="row"]', '[role="listitem"]', '[role="article"]', '.message-list-item', '.Message', '.bubble', '.bubbles',
      '[data-qa="message_container"]', '[id^="chat-messages"]', '[data-tid="chat-pane-message"]', '[data-id^="true_"]', '[data-id^="false_"]',
    ].join(', ');
    const BANNER_CSS = [
      '[aria-label="Download Apps"]', // Discord's sidebar button
      ...DOWNLOAD_LINK.map((p) => 'a[href*="' + p + '"]'),
    ].join(',\\n');
    const isDownloadLink = (a) => {
      const href = (a.getAttribute('href') || '').toLowerCase();
      return DOWNLOAD_LINK.some((p) => href.includes(p));
    };
    const hide = (el) => el.style.setProperty('display', 'none', 'important');

    // The panel around a download link: the largest few levels up that only
    // talk about getting the app (short text, no other links, no input boxes).
    const bannerOf = (a, words = DOWNLOAD_WORDS) => {
      let best = a;
      let el = a.parentElement;
      for (let up = 0; el && el !== document.body && up < 6; up++, el = el.parentElement) {
        const text = (el.innerText || '').trim();
        if (text.length > 220) break;
        if (el.querySelector('input, textarea, [contenteditable="true"], video, canvas')) break;
        const links = [...el.querySelectorAll('a[href]')].filter((l) => !isDownloadLink(l));
        if (links.length) break;
        if (words.test(text)) best = el;
      }
      return best;
    };

    // Prompts with a plain "Download" button (WhatsApp's "Download WhatsApp
    // for Windows" panel): only when the panel around it names the app, so a
    // file's Download button never counts.
    const DOWNLOAD_BUTTON = /^(download|get( the)? app|get it|install( now)?|تنزيل|تحميل|ثبّت|تثبيت)$/i;
    const APP_PROMPT = /download (whatsapp|telegram|slack|teams|discord|messenger|the( desktop)? app)|get the (desktop )?app|desktop app|تنزيل (واتساب|تيليجرام)/i;

    const hideDownloadPrompts = () => {
      for (const a of document.querySelectorAll('a[href]')) {
        if (a.__chatMgrHidden || !isDownloadLink(a) || a.closest(IN_MESSAGES)) continue;
        a.__chatMgrHidden = true;
        hide(bannerOf(a));
      }
      for (const b of document.querySelectorAll('button, [role="button"]')) {
        if (b.__chatMgrHidden || !DOWNLOAD_BUTTON.test((b.innerText || '').trim()) || b.closest(IN_MESSAGES)) continue;
        const banner = bannerOf(b, APP_PROMPT);
        if (banner === b) continue; // nothing around it names the app
        b.__chatMgrHidden = true;
        hide(banner);
      }
    };
    let hideQueued = false;
    const queueHide = () => {
      if (hideQueued) return;
      hideQueued = true;
      setTimeout(() => {
        hideQueued = false;
        hideDownloadPrompts();
      }, 400);
    };
    const startHiding = () => {
      const style = document.createElement('style');
      // Links in messages keep showing: the rule only hides them outside chats.
      style.textContent = BANNER_CSS.split(',\\n').map((sel) => sel + ':not(' + IN_MESSAGES + ' *)').join(',\\n') + ' { display: none !important; }';
      (document.head || document.documentElement).appendChild(style);
      hideDownloadPrompts();
      new MutationObserver(queueHide).observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHiding, { once: true });
    else startHiding();
  })();
`);

// The calls that ring in this page. A service doesn't always close its call
// notification when you answer or decline on the page itself, so that is watched
// for here (below), and the call popup goes at once.
const RING_MS = 60 * 1000;
const SAME_CALL_MS = 4 * 1000; // a service may show the notification again just after you answered
let ringingCalls = [];
let answeredCall = null;
function callRings({ id, title, body }) {
  const now = Date.now();
  if (answeredCall && now < answeredCall.until && answeredCall.title === title && answeredCall.body === body) return;
  ringingCalls = [...ringingCalls.filter((c) => c.until > now), { id: id | 0, title, body, until: now + RING_MS }];
  ipcRenderer.sendToHost('call', { id: id | 0, load: PAGE_LOAD, title, body });
}
function callHandled(action) {
  const now = Date.now();
  const calls = ringingCalls.filter((c) => c.until > now);
  ringingCalls = [];
  if (!calls.length) return;
  if (action === 'answer') answeredCall = { ...calls.at(-1), until: now + SAME_CALL_MS };
  calls.forEach(({ id }) => ipcRenderer.sendToHost('call-ended', { id, load: PAGE_LOAD }));
}

// A page may notify in bursts, but not flood the Inbox: 60 at once, then 2 a second.
let inboxAllowance = 60;
let inboxCheckedAt = Date.now();
function inboxHasRoom() {
  const now = Date.now();
  inboxAllowance = Math.min(60, inboxAllowance + Math.max(0, now - inboxCheckedAt) / 500);
  inboxCheckedAt = now;
  if (inboxAllowance < 1) return false;
  inboxAllowance -= 1;
  return true;
}

window.addEventListener('message', (e) => {
  if (e.source !== window) return; // from a frame or another window, not from the script above
  const msg = e.data && e.data.__chatMgr;
  if (!msg) return;
  if (msg.type === 'notification-click') ipcRenderer.sendToHost('notification-click', { id: msg.id | 0, load: PAGE_LOAD });
  if (msg.type === 'message') ipcRenderer.sendToHost('message');
  if (msg.type === 'badge') ipcRenderer.sendToHost('badge', Math.max(0, msg.count | 0));
  if (msg.type === 'call') callRings(msg);
  if (msg.type === 'call-answered') callHandled('answer');
  if (msg.type === 'call-ended') ipcRenderer.sendToHost('call-ended', { id: msg.id | 0, load: PAGE_LOAD });
  const s = (v, n) => String(v || '').slice(0, n);
  if (msg.type === 'notify') {
    const icon = /^(data:image\/png;base64,|https:)/.test(msg.icon || '') ? s(msg.icon, 2000000) : '';
    ipcRenderer.sendToHost('notify', { id: msg.id | 0, load: PAGE_LOAD, title: s(msg.title, 300), body: s(msg.body, 2000), tag: s(msg.tag, 200), icon, silent: Boolean(msg.silent), canReply: Boolean(msg.canReply) });
  }
  if (msg.type === 'inbox' && inboxHasRoom()) {
    const icon = /^(data:image\/png;base64,|https:)/.test(msg.icon || '') && msg.icon.length <= 200000 ? String(msg.icon) : '';
    ipcRenderer.sendToHost('inbox', {
      id: msg.id | 0, load: PAGE_LOAD, title: s(msg.title, 300), body: s(msg.body, 2000), tag: s(msg.tag, 200), icon,
      at: Number(msg.at) || 0, muted: Boolean(msg.muted), canReply: Boolean(msg.canReply), open: msg.open === true,
      chat: s(msg.chat && msg.chat.name, 300), kind: s(msg.chat && msg.chat.kind, 10),
    });
  }
  if (msg.type === 'notify-gone') ipcRenderer.sendToHost('notify-gone', { id: msg.id | 0, load: PAGE_LOAD });
  if (msg.type === 'mic-silent') ipcRenderer.sendToHost('mic-silent');
  if (msg.type === 'notify-close') ipcRenderer.sendToHost('notify-close', { id: msg.id | 0, load: PAGE_LOAD });
  if (msg.type === 'notify-reply-result') ipcRenderer.sendToHost('notify-reply-result', { id: msg.id | 0, load: PAGE_LOAD, ref: msg.ref | 0, ok: Boolean(msg.ok), reason: s(msg.reason, 40) });
  if (msg.type === 'page-answer') {
    const list = (v, max) => (Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : []);
    ipcRenderer.sendToHost('page-answer', {
      ref: msg.ref | 0, load: PAGE_LOAD, ok: Boolean(msg.ok), reason: s(msg.reason, 40),
      chats: list(msg.chats, 60).map((c) => ({ name: s(c.name, 300), preview: s(c.preview, 300), unread: s(c.unread, 10), mine: Boolean(c.mine), group: Boolean(c.group), twice: Boolean(c.twice) })),
      chat: s(msg.chat && msg.chat.name, 300), kind: s(msg.chat && msg.chat.kind, 10),
      messages: list(msg.messages, 12).map((m) => ({ id: m.id | 0, mine: Boolean(m.mine), text: s(m.text, 2000), tag: s(m.tag, 200) })),
    });
  }
  if (msg.type === 'notify-voice-result') {
    const ok = Boolean(msg.ok) && msg.sound instanceof ArrayBuffer && msg.sound.byteLength <= 10 * 1024 * 1024;
    ipcRenderer.sendToHost('notify-voice-result', { ref: msg.ref | 0, ok, reason: s(msg.reason, 40), ...(ok ? { sound: new Uint8Array(msg.sound), kind: s(msg.kind, 100) } : {}) });
  }
  if (msg.type === 'share') {
    const s = (v) => String(v || '').slice(0, 4000);
    ipcRenderer.sendToHost('share', { title: s(msg.title), text: s(msg.text), url: s(msg.url) });
  }
});

ipcRenderer.on('chat-mgr:muted', (_e, muted) => {
  window.postMessage({ __chatMgrHost: { muted: Boolean(muted) } }, '*');
});

ipcRenderer.on('chat-mgr:locked', (_e, locked) => {
  window.postMessage({ __chatMgrHost: { locked: Boolean(locked) } }, '*');
});

// Clicks and replies on the notifications InboxHub showed for this page. Those
// for a page that was here before (see PAGE_LOAD) go no further: the same
// number may be another chat's now.
ipcRenderer.on('chat-mgr:notify-click', (_e, { id, load } = {}) => {
  if (load !== PAGE_LOAD) return ipcRenderer.sendToHost('notify-gone', { id: id | 0, load: String(load || '') });
  window.postMessage({ __chatMgrHost: { notifyClick: id | 0 } }, '*');
});
ipcRenderer.on('chat-mgr:notify-voice', (_e, { id, load, ref } = {}) => {
  if (load !== PAGE_LOAD) return ipcRenderer.sendToHost('notify-voice-result', { ref: ref | 0, ok: false, reason: 'gone' });
  window.postMessage({ __chatMgrHost: { notifyVoice: { id: id | 0, ref: ref | 0 } } }, '*');
});
ipcRenderer.on('chat-mgr:chats', (_e, { ref, all } = {}) => {
  window.postMessage({ __chatMgrHost: { chats: { ref: ref | 0, all: Boolean(all) } } }, '*');
});
ipcRenderer.on('chat-mgr:read-chat', (_e, { ref, name } = {}) => {
  window.postMessage({ __chatMgrHost: { readChat: { ref: ref | 0, name: String(name || '').slice(0, 300) } } }, '*');
});
ipcRenderer.on('chat-mgr:watch', (_e, on) => {
  window.postMessage({ __chatMgrHost: { watch: Boolean(on) } }, '*');
});
ipcRenderer.on('chat-mgr:notify-reply', (_e, { id, load, text, ref, byItself } = {}) => {
  if (load !== PAGE_LOAD) {
    return ipcRenderer.sendToHost('notify-reply-result', { id: id | 0, load: String(load || ''), ref: ref | 0, ok: false, reason: 'gone' });
  }
  window.postMessage({ __chatMgrHost: { notifyReply: { id: id | 0, ref: ref | 0, text: String(text || '').slice(0, 4000), byItself: byItself === true } } }, '*');
});

// Find in page (find.js) takes the caret out of the message box while it
// highlights its matches. Remember where it was, and put it back at the end.
let caretBeforeFind = null;
ipcRenderer.on('chat-mgr:find', (_e, state) => {
  const selection = window.getSelection();
  const active = document.activeElement;
  if (state === 'start') {
    caretBeforeFind = active && active !== document.body
      ? { el: active, range: active.isContentEditable && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null }
      : null;
    return;
  }
  const { el, range } = caretBeforeFind || {};
  caretBeforeFind = null;
  // Gone (another chat is open), or you have clicked somewhere else since.
  if (!el || !el.isConnected || (active && active !== document.body && active !== el)) return;
  el.focus({ preventScroll: true });
  if (range && el.contains(range.startContainer)) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
});

// Answer or Decline from the call popup: press the service's own button.
// Labels cover WhatsApp, Telegram, Teams, Messenger, Slack and Discord in
// English and Arabic. If no button turns up within a few seconds, the window
// shows the account so the call can be handled there.
// A label counts when it starts with one of these words, whole: \b only knows
// Latin letters, so the end of a word is checked by hand, and vowel marks may
// follow it ("ردّ"). "رد" is also Reply, so "رد على" counts only for a call.
function callButtonMatch(action, label) {
  const WORDS = {
    answer: 'accept|answer|join|pick up|قبول|الرد|رد(?! على (?!(?:ال)?(?:مكالمة|اتصال)))|انضمام',
    decline: 'decline|reject|ignore|dismiss call|end call|hang up|رفض|تجاهل|إنهاء',
  }[action];
  return Boolean(WORDS) && new RegExp(`^(?:${WORDS})\\p{M}*(?![\\p{L}\\p{M}\\p{N}_])`, 'iu').test(String(label || '').trim());
}

const buttonLabel = (el) => el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent;
const BARE_REPLY = /^\s*ردّ?\s*$/;

function findCallButton(action) {
  let reply = null;
  for (const el of document.querySelectorAll('button, [role="button"]')) {
    const label = buttonLabel(el);
    if (!callButtonMatch(action, label) || !el.getClientRects().length) continue;
    // A bare "رد" may be a message's Reply button: only if nothing else fits.
    if (!BARE_REPLY.test(label)) return el;
    reply ||= el;
  }
  return reply;
}

// You pressed the service's own button.
window.addEventListener('click', (e) => {
  if (!e.isTrusted || !ringingCalls.length || !(e.target instanceof Element)) return;
  const el = e.target.closest('button, [role="button"]');
  if (!el) return;
  const label = buttonLabel(el);
  const action = ['answer', 'decline'].find((a) => callButtonMatch(a, label));
  // A bare "رد" is the call's only when no other button is.
  if (action && (!BARE_REPLY.test(label) || findCallButton(action) === el)) callHandled(action);
}, true);

ipcRenderer.on('chat-mgr:call-action', (_e, action) => {
  if (action !== 'answer' && action !== 'decline') return;
  const started = Date.now();
  const tryPress = () => {
    const el = findCallButton(action);
    if (el) {
      el.click();
      callHandled(action);
      ipcRenderer.sendToHost('call-action-result', { action, pressed: true });
    } else if (Date.now() - started < 4000) {
      setTimeout(tryPress, 250);
    } else {
      ipcRenderer.sendToHost('call-action-result', { action, pressed: false });
    }
  };
  tryPress();
});
