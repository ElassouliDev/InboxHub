// Find in page: a small bar over the open account. Ctrl/Cmd+F opens it, Enter
// and Shift+Enter (or F3 and Shift+F3, Cmd+G and Cmd+Shift+G on a Mac) step
// through the matches, Esc closes it and goes back to the page.
// Uses `views`, `activeId` and `viewsEl` from renderer.js, loaded after this file.
const findBar = (() => {
  const TYPING_MS = 120; // wait for a pause in typing before searching a long chat

  const bar = document.createElement('div');
  bar.className = 'find-bar';
  bar.setAttribute('role', 'search');
  bar.hidden = true;
  // Static markup; what the user types only ever goes in the input box.
  bar.innerHTML = `<input class="find-text" type="text" autocomplete="off" spellcheck="false" dir="auto" />
    <span class="find-count" role="status"></span>
    <button type="button" class="find-previous"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m7.4 15.4 4.6-4.6 4.6 4.6L18 14l-6-6-6 6 1.4 1.4Z"/></svg></button>
    <button type="button" class="find-next"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6 1.4-1.4Z"/></svg></button>
    <button type="button" class="find-close"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.3 7.1 16.9 5.7 12 10.6 7.1 5.7 5.7 7.1l4.9 4.9-4.9 4.9 1.4 1.4 4.9-4.9 4.9 4.9 1.4-1.4-4.9-4.9 4.9-4.9Z"/></svg></button>`;
  const input = bar.querySelector('.find-text');
  const count = bar.querySelector('.find-count');
  const stepButtons = [bar.querySelector('.find-previous'), bar.querySelector('.find-next')];

  trLive(input, { placeholder: trKey('Find in page'), 'aria-label': trKey('Find in page') });
  trLive(stepButtons[0], { title: trKey('Previous (Shift+Enter)'), 'aria-label': trKey('Previous match') });
  trLive(stepButtons[1], { title: trKey('Next (Enter)'), 'aria-label': trKey('Next match') });
  trLive(bar.querySelector('.find-close'), { title: trKey('Close (Esc)'), 'aria-label': trKey('Close') });

  let page = null; // the <webview> being searched
  let searched = ''; // what is highlighted in it now
  let request = 0;
  let timer = null;
  const listening = new WeakSet();

  const shownPage = () => {
    const wv = views[activeId];
    return wv && wv.classList.contains('active') ? wv : null;
  };

  const tellPage = (wv, state) => {
    try { wv.send('chat-mgr:find', state); } catch {}
  };

  function showCount(text, { none = false } = {}) {
    count.textContent = text;
    bar.classList.toggle('none', none);
    stepButtons.forEach((b) => { b.disabled = !input.value || none; });
  }

  function listen(wv) {
    if (listening.has(wv)) return;
    listening.add(wv);
    wv.addEventListener('found-in-page', (e) => {
      const r = e.result;
      // Answers to an earlier word can still come in while typing.
      if (wv !== page || !searched || r.requestId !== request) return;
      if (r.matches > 0) showCount(tr('{n} of {total}', { n: r.activeMatchOrdinal, total: r.matches }));
      else if (r.finalUpdate) showCount(tr('No results'), { none: true });
    });
    // Another page in the same account: nothing is highlighted in it yet.
    wv.addEventListener('did-navigate', () => {
      if (wv !== page) return;
      searched = '';
      showCount('');
    });
  }

  function search(forward = true) {
    clearTimeout(timer);
    if (!page) return;
    const text = input.value;
    const isNew = text !== searched;
    try {
      if (text) {
        // findNext: true starts a new search, false steps through the current one.
        searched = text;
        request = page.findInPage(text, { forward, findNext: isNew });
      } else {
        searched = '';
        page.stopFindInPage('clearSelection');
        showCount('');
      }
    } catch {
      searched = ''; // the page hasn't loaded yet
    }
  }

  // Switching account, opening another page of the app or removing the account:
  // whichever way the page stops showing, the search is over.
  const watcher = new MutationObserver(() => {
    if (page && page !== shownPage()) {
      input.value = '';
      close({ focusPage: false });
    }
  });

  function show() {
    const wv = shownPage();
    if (!wv || document.querySelector('dialog[open]')) return false;
    if (page) return true;
    page = wv;
    listen(wv);
    tellPage(wv, 'start');
    searched = '';
    showCount('');
    bar.hidden = false;
    watcher.observe(viewsEl, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    return true;
  }

  function open() {
    if (!show()) return;
    input.focus();
    input.select();
    if (input.value && !searched) search();
  }

  function step(forward) {
    // Before anything was typed, F3 is a way to open the bar.
    if (!input.value) return open();
    if (show()) search(forward);
  }

  function close({ focusPage = true } = {}) {
    clearTimeout(timer);
    watcher.disconnect();
    bar.hidden = true;
    const wv = page;
    page = null;
    searched = '';
    if (!wv) return;
    try { wv.stopFindInPage('clearSelection'); } catch {}
    if (focusPage) wv.focus();
    tellPage(wv, 'end'); // the caret goes back to the message box, so you can type on
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(search, input.value ? TYPING_MS : 0);
  });
  bar.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // Enter and Esc belong to the keyboard's own word list
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      step(!e.shiftKey);
    }
  });
  stepButtons[0].onclick = () => step(false);
  stepButtons[1].onclick = () => step(true);
  bar.querySelector('.find-close').onclick = () => close();

  document.getElementById('views').appendChild(bar);
  window.api.on('find', (action) => {
    if (action === 'open') open();
    else if (action === 'next' || action === 'previous') step(action === 'next');
  });
  return { open, close };
})();
