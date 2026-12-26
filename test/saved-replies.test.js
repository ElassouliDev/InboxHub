// Saved replies: what is kept, and their place in the right-click menu.
const test = require('node:test');
const assert = require('node:assert');
const { MAX_REPLIES, MAX_TITLE, MAX_TEXT, cleanReply, cleanReplies, mergeReplies } = require('../src/reply-list');
const { chatMenuGroups } = require('../src/chat-menu-items');

test('text stays as written: lines, Arabic and emoji', () => {
  const text = '\u0645\u0631\u062d\u0628\u0627\u060c\n\n\u0634\u0643\u0631\u0627\u064b \ud83d\udc4b\ud83c\udffd\tOK';
  assert.deepEqual(cleanReply({ title: ' Hi\nthere ', text }), { title: 'Hi there', text });
  assert.equal(cleanReply({ title: 'x', text: '\n a\r\nb\u0000\u001b[c\rd \n' }).text, ' a\nb[c\nd');
  assert.equal(cleanReply({ text: 'First line\nsecond' }).title, 'First line');
});

test('limits, without cutting an emoji in half', () => {
  const long = cleanReply({ title: `${'a'.repeat(MAX_TITLE - 1)}\ud83d\udc4b`, text: `${'b'.repeat(MAX_TEXT - 1)}\ud83d\udc4b` });
  assert.deepEqual([long.title, long.text], ['a'.repeat(MAX_TITLE - 1), 'b'.repeat(MAX_TEXT - 1)]);
  assert.equal(cleanReply({ text: 'a\ud83d' }).text.isWellFormed(), true);
  assert.equal(cleanReplies(Array(99).fill({ text: 'x' })).length, MAX_REPLIES);
  assert.deepEqual(cleanReplies([null, 5, { text: ' \n ' }, { title: 'no text' }, { text: 'ok', extra: 1 }]), [{ title: 'ok', text: 'ok' }]);
  for (const v of [undefined, {}, 'x']) assert.equal(cleanReplies(v), undefined);
});

test('a backup adds to your replies', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => ({ title: x, text: x }));
  assert.deepEqual(mergeReplies([a, b], [b, c]), [a, b, c]);
});

test('the right-click menu offers them only in a text box', () => {
  const replies = [{ title: 'Rates & terms', text: 'x' }];
  const find = (params, list = replies) => chatMenuGroups(params, list).flat().find((i) => i.id === 'replies');
  const item = find({ isEditable: true });
  assert.deepEqual(item.submenu.map((i) => [i.id, i.label]), [['insert-reply', 'Rates && terms'], ['separator', undefined], ['manage-replies', 'Edit Saved Replies…']]);
  assert.equal(find({ isEditable: true, formControlType: 'input-password' }), undefined);
  assert.equal(find({ selectionText: 'x', editFlags: { canCopy: true } }), undefined);
  assert.equal(find({ isEditable: true }, []), undefined);
});
