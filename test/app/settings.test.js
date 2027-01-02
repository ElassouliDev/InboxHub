// The Settings page in the real app: it and the menus stay in step, work hours
// make accounts quiet, and a backup comes back without touching what is there.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startElectron, tempFolder } = require('../helpers/electron');

const ACCOUNTS = [
  { id: 'acc-1', name: 'Team', color: '#611F69', service: 'slack', mutedUntil: 0, group: 'Job' },
  { id: 'acc-2', name: 'Family', color: '#2AABEE', service: 'telegram', mutedUntil: 0 },
  { id: 'acc-3', name: 'Phone', color: '#25D366', service: 'whatsapp', mutedUntil: 0 },
];

test('settings, work hours and backup', { timeout: 90000 }, async (t) => {
  const dir = tempFolder(t);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'accounts.json'), JSON.stringify(ACCOUNTS));
  const electron = startElectron(t, [path.join(__dirname, 'settings-main.js')], { dir });
  await electron.exited;
  const line = electron.log.split('\n').find((l) => l.startsWith('RESULT '));
  assert.ok(line, `No result. Output:\n${electron.log}`);
  const r = JSON.parse(line.slice('RESULT '.length));
  assert.equal(r.error, undefined);

  await t.test('one page at a time', () => {
    assert.deepEqual(r.opened, { settings: true, add: false, view: 0 });
    const { first, agent, when, voice } = r.menu;
  assert.deepEqual([first.shown, first.current, first.menu], [['General'], 'General', ['General', 'Notifications', 'Privacy', 'Saved replies', 'AI agent', 'Updates', 'Backup']]);
  assert.deepEqual([agent.shown, agent.parts, agent.current], [['AI agent'], ['AI service'], 'AI service']);
  assert.deepEqual(agent.menu.slice(5, 11), ['AI service', 'Accounts', 'When it answers', 'Voice messages', 'Your business', 'Teach the agent']);
  assert.deepEqual([when.parts, when.current], [['While the chat is open', 'When the internet was away'], 'When it answers']);
  assert.deepEqual([voice.parts, voice.current], [['Voice messages'], 'Voice messages']);
  assert.deepEqual(r.sections, ['General', 'Notifications', 'Privacy', 'Saved replies', 'AI agent', 'Updates', 'Backup']);
    assert.deepEqual(r.addOpened, { settings: false, add: true, view: 0 });
    assert.deepEqual(r.settingsAgain, { settings: true, add: false, view: 0 });
    assert.deepEqual(r.closed, { settings: false, add: false, view: 1 });
    assert.deepEqual(r.inboxOverSettings, ['inbox-page']);
    assert.deepEqual(r.settingsOverInbox, ['settings-page']);
  });

  await t.test('the page, the menus and the sidebar stay in step', () => {
    assert.deepEqual(r.muteFromPage, { menu: true, bell: 'true' });
    assert.equal(r.muteFromMenu, false);
    assert.deepEqual(r.themeFromPage, { menu: true, saved: 'light' });
    assert.equal(r.themeFromSidebar, true);
    assert.equal(r.refused.skippedVersion, undefined);
    assert.equal(r.refused.theme, 'dark');
    assert.equal(r.refused.workHours, undefined);
  });

  await t.test('outside work hours an account is quiet and not counted', () => {
    assert.match(r.titleBefore, /^\(6\)/);
    assert.deepEqual(r.quiet, { quiet: [true, true, true], muted: 3, told: [true, true, true] });
    assert.equal(r.titleQuiet, 'InboxHub');
    assert.match(r.menuNote, /^Quiet until \S+ .*9:00/);
    assert.match(r.tooltip, /Quiet until/);
    assert.deepEqual(r.groupOn, { quiet: [false, true, true], muted: 2, told: [false, true, true] });
    assert.match(r.titleGroupOn, /^\(2\)/);
    assert.deepEqual(r.renamed.map((g) => [g.group, g.on]), [['Office', false]]);
    assert.deepEqual(r.renamedState, r.groupOn);
    assert.deepEqual(r.turnedOn, { quiet: [false, false, false], muted: 0, told: [false, false, false] });
    assert.match(r.turnedOnNote, /notifications on until/);
    assert.deepEqual(r.followed, r.groupOn);
    assert.deepEqual(r.ungrouped, []);
  });

  await t.test('a backup is added to what is there', () => {
    assert.doesNotMatch(JSON.stringify(r.backup), /acc-\d/);
    assert.deepEqual(r.leftovers, ['backup.json']);
    assert.match(r.preview, /2 accounts will be added/);
    assert.match(r.preview, /skipped \(3\)/);
    assert.match(r.preview, /Later · futurechat/);
    assert.equal(r.beforeRestore, 3);
    const { accounts, settings, views, page } = r.restored;
    assert.deepEqual(accounts.map((a) => a.name), ['Team', 'Family', 'Phone', 'New 1', 'New 2']);
    assert.deepEqual(accounts.slice(0, 3).map((a) => a.id), ACCOUNTS.map((a) => a.id));
    assert.equal(new Set(accounts.map((a) => a.id)).size, 5);
    assert.equal(views, 5);
    assert.equal(page.settings, true);
    assert.equal(settings.theme, 'light');
    assert.deepEqual(settings.workHours.groups.map((g) => g.group), ['Fresh']); // "Office" no longer exists here
    assert.match(r.restoredNote, /Added 2 accounts.*sign in/);
    assert.match(r.damagedNote, /isn’t an InboxHub backup, or it is damaged/);
  });
});
