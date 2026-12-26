// Finds the texts in the app's own files, for translations.test.js: a small
// reader of JavaScript that knows strings, templates, comments and patterns,
// and one for the static HTML pages.

// Every string of a file: { value, line, before } where before is the code just
// in front of it. A template has its ${…} parts as separate strings; its value
// has {} in their place.
function stringsIn(source) {
  const found = [];
  let i = 0;
  let code = ''; // what came before, without comments and the insides of strings
  const lineAt = (at) => source.slice(0, at).split('\n').length;
  const unescape = (raw) => {
    try {
      return JSON.parse(`"${raw.replace(/\\(?!["\\/bfnrtu])/g, '').replace(/(^|[^\\])"/g, '$1\\"').replace(/(^|[^\\])"/g, '$1\\"').replace(/\n/g, '\\n')}"`);
    } catch {
      return raw;
    }
  };

  function template(at) {
    const before = code;
    let text = '';
    i += 1;
    while (i < source.length && source[i] !== '`') {
      if (source[i] === '\\') { text += source.slice(i, i + 2); i += 2; continue; }
      if (source.startsWith('${', i)) {
        i += 2;
        code = '${';
        run('}');
        i += 1;
        text += '{}';
        continue;
      }
      text += source[i++];
    }
    i += 1;
    found.push({ value: unescape(text), line: lineAt(at), before, template: true });
    code = `${before}""`;
  }

  // Reads code up to `end` at its own level.
  function run(end) {
    let depth = 0;
    while (i < source.length) {
      const c = source[i];
      if (end && c === end && depth === 0) return;
      if (source.startsWith('//', i)) { i = source.indexOf('\n', i); if (i < 0) i = source.length; continue; }
      if (source.startsWith('/*', i)) { i = source.indexOf('*/', i) + 2; continue; }
      if (c === "'" || c === '"') {
        const at = i;
        for (i += 1; source[i] !== c; i++) if (source[i] === '\\') i += 1;
        const raw = source.slice(at + 1, i);
        i += 1;
        found.push({ value: unescape(raw.replace(/\\'/g, "'")), line: lineAt(at), before: code, after: source.slice(i, i + 3) });
        code += '""';
        continue;
      }
      if (c === '`') { template(i); continue; }
      // A slash is a pattern where a value can't have just ended.
      if (c === '/' && /(^|[=(,:;!&|?{}[\]+\-*%<>~^]|=>|\breturn|\btypeof|\bcase)\s*$/.test(code)) {
        let inSet = false;
        for (i += 1; source[i] !== '/' || inSet; i++) {
          if (source[i] === '\\') i += 1;
          else if (source[i] === '[') inSet = true;
          else if (source[i] === ']') inSet = false;
        }
        i += 1;
        code += '0';
        continue;
      }
      if ('({['.includes(c)) depth += 1;
      if (')}]'.includes(c)) depth -= 1;
      code = (code + c).slice(-200);
      i += 1;
    }
  }
  run('');
  return found;
}

// The texts of a static page that I18N.translatePage() looks up, by its rules:
// attributes, elements with only inline tags in them, and other single texts.
const VOID = new Set(['meta', 'link', 'img', 'input', 'br', 'hr', 'path', 'circle', 'rect']);
const INLINE = new Set(['b', 'i', 'strong', 'small']);
const decode = (text) => text.replace(/&(amp|lt|gt|quot|nbsp);/g, (_all, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' }[name]));

function pageTexts(html) {
  const root = { tag: '', attrs: {}, children: [] };
  const open = [root];
  const body = html.replace(/<!--[^]*?-->|<!doctype[^>]*>/gi, '');
  for (const [part, text, close, tag, rest] of body.matchAll(/([^<]+)|<(\/?)([a-z0-9]+)((?:[^>"]|"[^"]*")*)>/gi)) {
    if (text !== undefined) open.at(-1).children.push(decode(text));
    else if (close) open.pop();
    else {
      const attrs = Object.fromEntries([...rest.matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)].map(([, name, value = '']) => [name, decode(value)]));
      const node = { tag, attrs, children: [] };
      open.at(-1).children.push(node);
      if (!VOID.has(tag) && !part.endsWith('/>')) open.push(node);
    }
  }
  const found = [];
  const words = (text) => /\p{L}/u.test(text);
  const tidy = (text) => text.replace(/\s+/g, ' ').trim();
  const markup = (node) => node.children.map((c) => (typeof c === 'string' ? c : `<${c.tag}>${markup(c)}</${c.tag}>`)).join('');
  const visit = (node) => {
    if (['script', 'style', 'svg'].includes(node.tag) || node.attrs.translate === 'no') return;
    for (const name of ['title', 'placeholder', 'aria-label']) if (words(node.attrs[name] || '')) found.push(node.attrs[name]);
    const inside = node.children.filter((c) => typeof c !== 'string');
    const texts = node.children.filter((c) => typeof c === 'string' && words(c));
    if (texts.length && inside.every((c) => INLINE.has(c.tag) && !c.attrs.id && !c.attrs.class)) {
      found.push(tidy(markup(node)));
      return;
    }
    texts.forEach((text) => found.push(tidy(text)));
    inside.forEach(visit);
  };
  visit(root);
  return found;
}

module.exports = { stringsIn, pageTexts };
