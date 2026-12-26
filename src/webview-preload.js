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
    const title = clean(rawTitle);
    const body = clean(o.body);
    if (OVER.test(title)) return false;
    if (/^call_/.test(String(o.tag || ''))) return true; // Telegram's own mark for a ringing call
    if (INCOMING.test(title)) return on('telegram.org') || !OVER.test(body);
    // On Telegram the title is otherwise the chat's name and the text its message.
    if (on('telegram.org') || OVER.test(body)) return false;

    if (INCOMING.test(body)) return true;
    if (on('slack.com') && (HUDDLE.test(title) || HUDDLE.test(body))) return true;
    const inTitle = callerIn(title);
    // A group can be called "Jesus is calling"; its messages have a text of their own.
    if (inTitle && inTitle.name && (inTitle.you || !body || APP.test(body))) return true;
    const inBody = callerIn(body);
    if (!inBody) return false;
    if (!inBody.name) return inBody.you && Boolean(title);
    return !title || APP.test(title) || sameName(inBody.name, title);
  };
}

webFrame.executeJavaScript(`
  (() => {
    if (window.__chatMgr) return;
    window.__chatMgr = true;
    const post = (msg) => window.postMessage({ __chatMgr: msg }, '*');

    let muted = false;
    let locked = false; // InboxHub is locked: nothing may show a name or a text
    let ringingUntil = 0;
    // Any site shown in a frame here, or in a window this page opened, can post
    // messages too. Only the page's own window (where InboxHub posts) counts, or
    // such a site could make this page send a reply.
    const fromHost = (e) => (e.source === window && e.data && e.data.__chatMgrHost) || null;
    window.addEventListener('message', (e) => {
      const m = fromHost(e);
      if (m && typeof m.muted === 'boolean') muted = m.muted;
      if (m && typeof m.locked === 'boolean') {
        locked = m.locked;
        if (locked) [...onScreen].forEach((close) => close());
      }
    });

    const isCall = (${callDetector})(location.hostname);
    let callSeq = 0;
    const reportCall = (title, opts) => {
      ringingUntil = Date.now() + 60000;
      const id = ++callSeq;
      post({ type: 'call', id, title: String(title || ''), body: String((opts && opts.body) || '') });
      return id;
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
    let notifySeq = 0;
    const hold = (n, native = false) => {
      const id = ++notifySeq;
      pending.set(id, { n, native });
      if (pending.size > 100) {
        const oldest = pending.keys().next().value;
        pending.delete(oldest);
        post({ type: 'notify-gone', id: oldest });
      }
      // The page closed it (read elsewhere, or it timed out): it can't be opened from here any more.
      const close = n.close.bind(n);
      n.close = () => {
        if (pending.delete(id)) post({ type: 'notify-close', id });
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
        at: Date.now(), muted, canReply: canReply && id > 0,
      };
      (iconReady || iconFor(o.icon || o.image)).then((icon) => post({ ...msg, icon, id: pending.has(id) ? id : 0 }));
    };

    const showInApp = (title, opts) => {
      const n = standIn(title, opts);
      const id = hold(n);
      const o = opts || {};
      const iconReady = iconFor(o.icon || o.image);
      tellInbox(title, opts, id, iconReady);
      iconReady.then((icon) => {
        post({ type: 'notify', id, title: String(title || ''), body: String(o.body || ''), tag: String(o.tag || ''), icon, silent: Boolean(o.silent) });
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

    // Where each chat's message box and Send button are.
    const COMPOSER = [
      '#main footer [contenteditable="true"]', // WhatsApp
      '#editable-message-text', '.input-message-input[contenteditable="true"]', // Telegram
      '[data-qa="message_input"] [contenteditable="true"]', '.ql-editor[contenteditable="true"]', // Slack
      '[data-tid="ckeditor"][contenteditable="true"]', // Teams
      '[role="main"] [contenteditable="true"][role="textbox"]', // Messenger, Discord
      '[contenteditable="true"][role="textbox"][data-slate-editor="true"]', // Discord
      '[contenteditable="true"][role="textbox"]',
    ];
    const SEND = [
      'button[aria-label="Send"]', '[data-icon="send"]', '[data-icon="wds-ic-send-filled"]', // WhatsApp
      'button.btn-send', 'button.send', '.btn-send:not(.hide)', // Telegram
      '[data-qa="texty_send_button"]', // Slack
      '[data-tid="newMessageCommands-send"]', // Teams
      '[aria-label="Press enter to send"]', '[aria-label="Press Enter to send"]', // Messenger
    ];

    // The first kind on the list that is on screen; of several, the last one
    // (the chat's own box comes after search boxes and side panels).
    const firstShown = (selectors) => {
      for (const sel of selectors) {
        const shown = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0);
        if (shown.length) return shown[shown.length - 1];
      }
      return null;
    };
    const findComposer = () => firstShown(COMPOSER);
    const textOf = (el) => (el ? (el.value !== undefined && el.tagName === 'TEXTAREA' ? el.value : el.innerText) : '').trim();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function reply(id, text) {
      // A click or a key press in the page while the chat opens may have
      // switched to another chat: then nothing is typed.
      let touched = false;
      const onTouch = (e) => { if (e.isTrusted) touched = true; };
      window.addEventListener('pointerdown', onTouch, true);
      window.addEventListener('keydown', onTouch, true);
      try {
        return await typeReply(id, text, () => touched);
      } finally {
        window.removeEventListener('pointerdown', onTouch, true);
        window.removeEventListener('keydown', onTouch, true);
      }
    }

    async function typeReply(id, text, touched) {
      if (!clickNotification(id)) return { ok: false, reason: 'gone' };
      // Wait for the chat to open and its message box to appear.
      let box = null;
      const start = Date.now();
      while (Date.now() - start < 6000) {
        await sleep(300);
        box = findComposer();
        if (box && Date.now() - start > 900) break; // give the chat a moment to switch
      }
      if (touched()) return { ok: false, reason: 'busy' };
      if (!box) return { ok: false, reason: 'no-box' };
      box.focus();
      if (!document.execCommand('insertText', false, text) || !textOf(box)) return { ok: false, reason: 'no-type' };
      await sleep(150);
      if (touched()) return { ok: false, reason: 'not-sent' };
      const sendBtn = firstShown(SEND);
      if (sendBtn) {
        (sendBtn.closest('button, [role="button"]') || sendBtn).click();
      } else {
        const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        box.dispatchEvent(new KeyboardEvent('keydown', key));
        box.dispatchEvent(new KeyboardEvent('keypress', key));
        box.dispatchEvent(new KeyboardEvent('keyup', key));
      }
      await sleep(700);
      const box2 = findComposer();
      if (!box2) return { ok: false, reason: 'unsure' }; // nothing left to tell by
      return textOf(box2).includes(text.trim()) ? { ok: false, reason: 'not-sent' } : { ok: true };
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
        const { id, text, ref } = m.notifyReply;
        queue = queue.then(() => reply(id, String(text || ''))).then(
          (r) => post({ type: 'notify-reply-result', id, ref, ...r }),
          () => post({ type: 'notify-reply-result', id, ref, ok: false, reason: 'error' }),
        );
      }
    });

    // Closes the notifications the browser shows for this page, without the page
    // knowing: it didn't close them.
    const onScreen = new Set();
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
            n.close = () => {
              ringingUntil = 0;
              post({ type: 'call-ended', id: callId });
            };
            return n;
          }
          if (locked) {
            // The app shows it, without the text.
            post({ type: 'message' });
            return showInApp(title, opts);
          }
          super(title, opts);
          const closeThis = () => {
            onScreen.delete(closeThis);
            closeNative.call(this);
          };
          onScreen.add(closeThis);
          if (onScreen.size > 100) onScreen.delete(onScreen.values().next().value);
          super.addEventListener('close', () => onScreen.delete(closeThis));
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
              ringingUntil = 0;
              post({ type: 'call-ended', id: callId });
              close();
            };
          }
        }

        addEventListener(type, ...rest) {
          if (type === 'click') clickable.add(this);
          super.addEventListener(type, ...rest);
        }
      }
      Object.defineProperty(Wrapped, 'permission', { get: () => Native.permission });
      Object.defineProperty(Wrapped, 'maxActions', { get: () => Native.maxActions });
      Wrapped.requestPermission = (...args) => Native.requestPermission(...args);
      window.Notification = Wrapped;
    }

    // Notifications shown by a service worker bypass the page, so they could not
    // be muted or clicked through to the right account.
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
          } else {
            tellInbox(title, opts, 0);
            if (muted) return Promise.resolve();
            post({ type: 'message' });
          }
          if (locked) return Promise.resolve();
          return show.call(this, title, opts);
        };
      }
    }

    // Muted accounts make no sound: block audio the page starts by itself
    // (message beeps), but never call audio, a ringing call, or anything the
    // user started with a click, such as a voice message.
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      const userStarted = navigator.userActivation && navigator.userActivation.isActive;
      if (muted && !this.srcObject && !userStarted && Date.now() > ringingUntil) return Promise.resolve();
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
      md[method] = (...args) =>
        open(...args).then((stream) => {
          stream.getTracks().forEach((track) => keepWeakly(liveTracks, track));
          return stream;
        });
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
  if (msg.type === 'call') ipcRenderer.sendToHost('call', { id: msg.id, title: msg.title, body: msg.body });
  if (msg.type === 'call-ended') ipcRenderer.sendToHost('call-ended', { id: msg.id });
  const s = (v, n) => String(v || '').slice(0, n);
  if (msg.type === 'notify') {
    const icon = /^(data:image\/png;base64,|https:)/.test(msg.icon || '') ? s(msg.icon, 2000000) : '';
    ipcRenderer.sendToHost('notify', { id: msg.id | 0, load: PAGE_LOAD, title: s(msg.title, 300), body: s(msg.body, 2000), tag: s(msg.tag, 200), icon, silent: Boolean(msg.silent) });
  }
  if (msg.type === 'inbox' && inboxHasRoom()) {
    const icon = /^(data:image\/png;base64,|https:)/.test(msg.icon || '') && msg.icon.length <= 200000 ? String(msg.icon) : '';
    ipcRenderer.sendToHost('inbox', {
      id: msg.id | 0, load: PAGE_LOAD, title: s(msg.title, 300), body: s(msg.body, 2000), tag: s(msg.tag, 200), icon,
      at: Number(msg.at) || 0, muted: Boolean(msg.muted), canReply: Boolean(msg.canReply),
    });
  }
  if (msg.type === 'notify-gone') ipcRenderer.sendToHost('notify-gone', { id: msg.id | 0, load: PAGE_LOAD });
  if (msg.type === 'mic-silent') ipcRenderer.sendToHost('mic-silent');
  if (msg.type === 'notify-close') ipcRenderer.sendToHost('notify-close', { id: msg.id | 0, load: PAGE_LOAD });
  if (msg.type === 'notify-reply-result') ipcRenderer.sendToHost('notify-reply-result', { id: msg.id | 0, load: PAGE_LOAD, ref: msg.ref | 0, ok: Boolean(msg.ok), reason: s(msg.reason, 40) });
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
ipcRenderer.on('chat-mgr:notify-reply', (_e, { id, load, text, ref } = {}) => {
  if (load !== PAGE_LOAD) {
    return ipcRenderer.sendToHost('notify-reply-result', { id: id | 0, load: String(load || ''), ref: ref | 0, ok: false, reason: 'gone' });
  }
  window.postMessage({ __chatMgrHost: { notifyReply: { id: id | 0, ref: ref | 0, text: String(text || '').slice(0, 4000) } } }, '*');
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

function findCallButton(action) {
  let reply = null;
  for (const el of document.querySelectorAll('button, [role="button"]')) {
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent;
    if (!callButtonMatch(action, label) || !el.getClientRects().length) continue;
    // A bare "رد" may be a message's Reply button: only if nothing else fits.
    if (!/^\s*ردّ?\s*$/.test(label)) return el;
    reply ||= el;
  }
  return reply;
}

ipcRenderer.on('chat-mgr:call-action', (_e, action) => {
  if (action !== 'answer' && action !== 'decline') return;
  const started = Date.now();
  const tryPress = () => {
    const el = findCallButton(action);
    if (el) {
      el.click();
      ipcRenderer.sendToHost('call-action-result', { action, pressed: true });
    } else if (Date.now() - started < 4000) {
      setTimeout(tryPress, 250);
    } else {
      ipcRenderer.sendToHost('call-action-result', { action, pressed: false });
    }
  };
  tryPress();
});
