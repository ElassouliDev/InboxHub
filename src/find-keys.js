// The find shortcuts, as pressed inside a chat page: Ctrl+F, F3 and Shift+F3 on
// Windows, Cmd+F, Cmd+G and Cmd+Shift+G on a Mac. Returns 'open', 'next',
// 'previous' or '' for any other key.
function findShortcut(input, isMac) {
  if (input.type !== 'keyDown' || input.alt) return '';
  const command = isMac ? input.meta && !input.control : input.control && !input.meta;
  if (!isMac && input.key === 'F3' && !input.control && !input.meta) return input.shift ? 'previous' : 'next';
  if (!command) return '';
  // On an Arabic (or other non-Latin) keyboard the F key types another letter,
  // so go by the key's place then.
  const key = String(input.key || '');
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : /[^\x00-\x7f]/.test(key) ? (/^Key([A-Z])$/.exec(input.code) || ['', ''])[1].toLowerCase() : '';
  if (letter === 'f' && !input.shift) return 'open';
  if (isMac && letter === 'g') return input.shift ? 'previous' : 'next';
  return '';
}

module.exports = { findShortcut };
