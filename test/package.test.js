const test = require('node:test');
const assert = require('node:assert');
const { description } = require('../package.json');

// The Windows installer writes the description into the desktop and Start menu
// shortcuts. Past 260 characters Windows reads the rest of the shortcut wrong,
// and InboxHub shows as a blank page.
test('the description is short enough for a Windows shortcut', () => {
  assert.ok(description.length < 260, `${description.length} characters`);
});
