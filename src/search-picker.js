// A list to choose from that you can search by typing: for lists too long for
// an ordinary one. Works like a <select>: value, onchange, setOptions().
let searchPickers = 0;
function searchPicker({ label = '', none = '' } = {}) {
  const id = `search-picker-${searchPickers += 1}`;
  const box = document.createElement('div');
  const input = document.createElement('input');
  const list = document.createElement('div');
  box.className = 'search-picker';
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');
  if (label) input.setAttribute('aria-label', label);
  list.id = id;
  list.className = 'search-picker-list';
  list.setAttribute('role', 'listbox');
  if (label) list.setAttribute('aria-label', label);
  list.hidden = true;
  box.append(input, list);

  let options = []; // [value, text]
  let value = '';
  let at = 0; // the highlighted line
  const textOf = (v) => (options.find(([o]) => o === v) || ['', ''])[1];
  const plain = (v) => v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const rows = () => [...list.querySelectorAll('[role="option"]')];

  function highlight(i) {
    const all = rows();
    if (!all.length) return input.removeAttribute('aria-activedescendant');
    at = (i + all.length) % all.length;
    all.forEach((row, n) => row.classList.toggle('at', n === at));
    input.setAttribute('aria-activedescendant', all[at].id);
    all[at].scrollIntoView({ block: 'nearest' });
  }
  function draw(search) {
    const words = plain(search).split(/\s+/).filter(Boolean);
    const found = options.filter(([, text]) => words.every((w) => plain(text).includes(w)));
    list.replaceChildren(...found.map(([v, text], i) => {
      const row = document.createElement('div');
      row.id = `${id}-${i}`;
      row.className = 'search-picker-item';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(v === value));
      row.dir = 'auto';
      row.textContent = text;
      row.onmousedown = (e) => e.preventDefault(); // the box keeps the keyboard
      row.onclick = (e) => { e.preventDefault(); choose(v); };
      return row;
    }));
    if (!found.length) {
      const empty = document.createElement('p');
      empty.className = 'set-hint';
      empty.textContent = none;
      list.append(empty);
    }
    highlight(Math.max(0, found.findIndex(([v]) => v === value)));
  }
  function open(search = '') {
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    draw(search);
  }
  // What was typed but not chosen goes: the box always shows what is chosen.
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    input.value = textOf(value);
  }
  function choose(v) {
    const changed = v !== value;
    value = v;
    close();
    if (changed && box.onchange) box.onchange();
  }

  input.onfocus = () => input.select();
  input.onclick = () => { if (list.hidden) open(); };
  input.onblur = close;
  input.oninput = (e) => { e.stopPropagation(); open(input.value); };
  input.addEventListener('change', (e) => e.stopPropagation()); // typing alone chooses nothing
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) open();
      else highlight(at + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (list.hidden) open();
      else rows()[at]?.click();
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault(); // only the list closes, not the page
      close();
    }
  };

  Object.defineProperty(box, 'value', { get: () => value, set: (v) => { value = v; if (list.hidden) input.value = textOf(v); } });
  box.setOptions = (next) => { options = next; close(); };
  box.input = input;
  return box;
}
