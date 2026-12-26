// Puts a saved reply in the box you are typing in, at the cursor. It never
// sends anything: no Enter is pressed and no button is clicked.
//
// Line breaks are the delicate part, because Enter sends in most chats. The
// text goes in as a paste, which chat editors take whole, with its lines. A
// page that leaves the paste alone (a plain box) gets the text typed instead,
// with the kind of line break that Shift+Enter makes.
const { clipboard } = require('electron');
const ANSWER_MS = 3000;

// Runs in the page. A box inside a frame of the page loses its cursor when the
// keyboard goes to the list of replies, so it is remembered here.
function rememberInPage() {
  let box = document.activeElement;
  while (box && box.shadowRoot && box.shadowRoot.activeElement) box = box.shadowRoot.activeElement;
  const picked = window.getSelection();
  window[Symbol.for('inboxhub.box')] = {
    box: box && box !== document.body ? new WeakRef(box) : null,
    range: box && box.isContentEditable && picked.rangeCount ? picked.getRangeAt(0).cloneRange() : null,
  };
}

// Runs in the page. 'inserted'; 'no-box' when no text box has the cursor;
// 'failed' when the box didn't take the text.
async function insertInPage(text) {
  let box = document.activeElement;
  while (box && box.shadowRoot && box.shadowRoot.activeElement) box = box.shadowRoot.activeElement;
  const seen = window[Symbol.for('inboxhub.box')];
  delete window[Symbol.for('inboxhub.box')];
  if ((!box || (box === document.body && !box.isContentEditable)) && seen && seen.box) {
    box = seen.box.deref();
    if (!box || !box.isConnected) return 'no-box';
    box.focus();
    if (seen.range) {
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(seen.range);
    }
  }
  if (!box) return 'no-box';
  const line = box.tagName === 'INPUT' && /^(text|search|email|url|tel)$/.test(box.type);
  const field = line || box.tagName === 'TEXTAREA';
  if (field ? box.disabled || box.readOnly : !box.isContentEditable) return 'no-box';
  const said = line ? text.replace(/\s*\n\s*/g, ' ') : text;
  const content = () => (field ? box.value : box.innerHTML);
  const before = content();

  const at = field ? null : window.getSelection().anchorNode;
  const target = at && box.contains(at) ? (at.nodeType === Node.ELEMENT_NODE ? at : at.parentElement) : box;
  const data = new DataTransfer();
  data.setData('text/plain', said);
  const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true });
  if (target.dispatchEvent(paste)) {
    if (field) document.execCommand('insertText', false, said);
    else {
      said.split('\n').forEach((part, i) => {
        if (i) document.execCommand('insertLineBreak');
        if (part) document.execCommand('insertText', false, part);
      });
    }
  }
  // Editors draw their text a moment later. Not typed a second time if nothing
  // shows: it may be on its way, and twice is worse than not at all.
  for (let i = 0; i < 20; i++) {
    if (content() !== before) return 'inserted';
    await new Promise((r) => setTimeout(r, 50));
  }
  return 'failed';
}

// Before the list opens. A page too busy to answer doesn't hold the list up.
async function rememberBox(frame) {
  await Promise.race([
    frame.executeJavaScript(`(${rememberInPage})()`).catch(() => {}),
    new Promise((r) => setTimeout(r, 300)),
  ]);
}

// frame: the part of the page with the cursor. Resolves to 'inserted', or to
// 'no-box' or 'failed' after copying the text, so that it can be pasted by hand.
async function insertReply(frame, text) {
  let result = 'no-box';
  try {
    if (frame && !frame.isDestroyed()) {
      result = await Promise.race([
        frame.executeJavaScript(`(${insertInPage})(${JSON.stringify(text)})`, true),
        new Promise((r) => setTimeout(r, ANSWER_MS, 'failed')),
      ]);
    }
  } catch {
    result = 'failed'; // the page went away, or doesn't allow it
  }
  if (result === 'inserted') return result;
  clipboard.writeText(text);
  return result === 'no-box' ? result : 'failed';
}

module.exports = { insertReply, rememberBox };
