// Mutes and work hours (quiet.js), at given times in given time zones.
const test = require('node:test');
const assert = require('node:assert');
const Quiet = require('../src/quiet');

const { workStretch, hoursState, quietState, cleanWorkHours, renameGroup, keepGroups, noWorkHours } = Quiet;
const HOUR = 60 * 60 * 1000;
const WEEKDAYS = [1, 2, 3, 4, 5];
const hours = (days, from, to, on = true) => ({ on, days, from, to });
const office = hours(WEEKDAYS, '09:00', '17:00');
const plan = (all, groups = [], onSince = 0) => ({ all, groups, onSince });
const acc = (more = {}) => ({ id: 'a', mutedUntil: 0, ...more });

function inZone(t, zone) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
}
// Local time in the zone the test runs in. January 2026: the 5th is a Monday.
const at = (text) => new Date(text).getTime();
const stretch = (schedule, text) => {
  const { on, until } = workStretch(schedule, at(text));
  if (until === null) return [on, null];
  const d = new Date(until);
  const two = (n) => String(n).padStart(2, '0');
  return [on, `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`];
};

test('office hours: on from the first minute to the last', (t) => {
  inZone(t, 'UTC');
  assert.deepEqual(stretch(office, '2026-01-05T08:59:59'), [false, '2026-01-05T09:00']);
  assert.deepEqual(stretch(office, '2026-01-05T09:00'), [true, '2026-01-05T17:00']);
  assert.deepEqual(stretch(office, '2026-01-05T16:59:59'), [true, '2026-01-05T17:00']);
  assert.deepEqual(stretch(office, '2026-01-05T17:00'), [false, '2026-01-06T09:00']);
});

test('the weekend is quiet until Monday, also over the new year', (t) => {
  inZone(t, 'UTC');
  assert.deepEqual(stretch(office, '2026-01-09T17:00'), [false, '2026-01-12T09:00']);
  assert.deepEqual(stretch(office, '2026-01-11T23:59'), [false, '2026-01-12T09:00']);
  assert.deepEqual(stretch(office, '2025-12-31T18:00'), [false, '2026-01-01T09:00']);
});

test('one day a week: quiet for almost a week', (t) => {
  inZone(t, 'UTC');
  const monday = hours([1], '09:00', '17:00');
  assert.deepEqual(stretch(monday, '2026-01-05T17:00'), [false, '2026-01-12T09:00']);
  assert.deepEqual(stretch(monday, '2026-01-05T08:00'), [false, '2026-01-05T09:00']);
});

test('a night belongs to the day it starts on', (t) => {
  inZone(t, 'UTC');
  const friday = hours([5], '22:00', '06:00');
  assert.deepEqual(stretch(friday, '2026-01-09T21:59'), [false, '2026-01-09T22:00']);
  assert.deepEqual(stretch(friday, '2026-01-09T23:00'), [true, '2026-01-10T06:00']);
  assert.deepEqual(stretch(friday, '2026-01-10T05:59'), [true, '2026-01-10T06:00']);
  assert.deepEqual(stretch(friday, '2026-01-10T06:00'), [false, '2026-01-16T22:00']);
  assert.deepEqual(stretch(friday, '2026-01-09T03:00'), [false, '2026-01-09T22:00']); // Thursday's night isn't chosen
  assert.deepEqual(stretch(hours([6], '22:00', '06:00'), '2026-01-11T01:00'), [true, '2026-01-11T06:00']); // Saturday into Sunday
});

test('until midnight, and a whole day', (t) => {
  inZone(t, 'UTC');
  assert.deepEqual(stretch(hours([1], '18:00', '00:00'), '2026-01-05T23:59'), [true, '2026-01-06T00:00']);
  const wholeDays = hours([1, 2], '00:00', '00:00');
  assert.deepEqual(stretch(wholeDays, '2026-01-05T12:00'), [true, '2026-01-07T00:00']); // two days in a row are one stretch
  assert.deepEqual(stretch(wholeDays, '2026-01-07T00:00'), [false, '2026-01-12T00:00']);
});

test('no days is always quiet, around the clock is always on', (t) => {
  inZone(t, 'UTC');
  assert.deepEqual(stretch(hours([], '09:00', '17:00'), '2026-01-05T12:00'), [false, null]);
  const always = hours([0, 1, 2, 3, 4, 5, 6], '09:00', '09:00');
  for (const time of ['2026-01-05T08:59', '2026-01-05T09:00', '2026-01-10T00:00']) assert.deepEqual(stretch(always, time), [true, null]);
  // Six whole days are not.
  assert.deepEqual(stretch(hours([1, 2, 3, 4, 5, 6], '00:00', '00:00'), '2026-01-05T00:00'), [true, '2026-01-11T00:00']);
});

test('the clock changes: 09:00 stays 09:00 (Berlin)', (t) => {
  inZone(t, 'Europe/Berlin');
  // Forward on Sunday 29 March, back on Sunday 25 October 2026.
  assert.deepEqual(stretch(office, '2026-03-27T17:00'), [false, '2026-03-30T09:00']);
  assert.equal(workStretch(office, at('2026-03-27T17:00')).until - at('2026-03-27T17:00'), 63 * HOUR);
  assert.deepEqual(stretch(office, '2026-10-23T17:00'), [false, '2026-10-26T09:00']);
  assert.equal(workStretch(office, at('2026-10-23T17:00')).until - at('2026-10-23T17:00'), 65 * HOUR);
  // A night shift over the change is an hour shorter or longer, and ends on time.
  const night = hours([6], '22:00', '06:00');
  assert.equal(workStretch(night, at('2026-03-28T22:00')).until - at('2026-03-28T22:00'), 7 * HOUR);
  assert.equal(workStretch(night, at('2026-10-24T22:00')).until - at('2026-10-24T22:00'), 9 * HOUR);
});

test('the clock changes: times that are skipped or happen twice', (t) => {
  inZone(t, 'Europe/Berlin');
  const early = hours([0], '02:30', '05:00');
  assert.deepEqual(stretch(early, '2026-03-29T01:59'), [false, '2026-03-29T03:30']); // there is no 02:30
  assert.deepEqual(stretch(early, '2026-03-29T03:30'), [true, '2026-03-29T05:00']);
  // A period inside the hour that is skipped: that day has none.
  assert.deepEqual(stretch(hours([0], '02:30', '03:15'), '2026-03-29T01:00'), [false, '2026-04-05T02:30']);
  // 02:30 comes twice in October; the period runs from the first one.
  const first = Date.UTC(2026, 9, 25, 0, 30);
  assert.equal(workStretch(early, first - 1).until, first);
  assert.equal(workStretch(early, first + HOUR).on, true);
});

test('a day without a midnight (Cairo, the clock changes at 00:00)', (t) => {
  inZone(t, 'Africa/Cairo');
  assert.deepEqual(stretch(hours([5], '00:00', '12:00'), '2026-04-23T23:59'), [false, '2026-04-24T01:00']);
  assert.deepEqual(stretch(hours([4], '18:00', '00:00'), '2026-04-23T20:00'), [true, '2026-04-24T01:00']);
});

test('the same moment follows the time zone of the computer', (t) => {
  const now = Date.UTC(2026, 0, 5, 8, 0);
  inZone(t, 'UTC');
  assert.equal(workStretch(office, now).on, false);
  process.env.TZ = 'Asia/Hebron';
  assert.equal(workStretch(office, now).on, true); // 10:00
  process.env.TZ = 'America/New_York';
  assert.equal(workStretch(office, now).on, false); // 03:00
  process.env.TZ = 'Asia/Kolkata';
  assert.equal(workStretch(office, now).until, Date.UTC(2026, 0, 5, 11, 30));
});

test('every minute of a fortnight agrees with a plain look at the clock', (t) => {
  inZone(t, 'Europe/Berlin');
  const night = hours([1, 6], '21:15', '04:45');
  const start = at('2026-03-23T00:00');
  for (let now = start; now < start + 14 * 24 * HOUR; now += 60 * 1000) {
    const d = new Date(now);
    const minutes = d.getHours() * 60 + d.getMinutes();
    const expected = (night.days.includes(d.getDay()) && minutes >= 21 * 60 + 15) || (night.days.includes((d.getDay() + 6) % 7) && minutes < 4 * 60 + 45);
    const { on, until } = workStretch(night, now);
    assert.equal(on, expected, d.toString());
    assert.ok(until > now);
    if (now % (HOUR * 6) === 0) assert.equal(workStretch(night, until).on, !on); // it really changes then
  }
});

test('a group can have its own hours, or none', (t) => {
  inZone(t, 'UTC');
  const w = plan(office, [{ group: 'Night', ...hours(WEEKDAYS, '20:00', '23:00') }, { group: 'Family', ...hours([], '09:00', '17:00', false) }]);
  const evening = at('2026-01-05T21:00');
  assert.equal(hoursState(acc(), w, evening).quiet, true);
  assert.equal(hoursState(acc({ group: 'Other' }), w, evening).quiet, true);
  assert.equal(hoursState(acc({ group: 'Night' }), w, evening).quiet, false);
  assert.equal(hoursState(acc({ group: 'Night' }), w, at('2026-01-05T12:00')).quiet, true);
  assert.equal(hoursState(acc({ group: 'Family' }), w, evening).quiet, false);
  // Hours for one group only.
  const one = plan({ ...office, on: false }, [{ group: 'Work', ...office }]);
  assert.equal(hoursState(acc(), one, evening).quiet, false);
  assert.equal(hoursState(acc({ group: 'Work' }), one, evening).quiet, true);
});

test('"on until the next work period" ends with that period', (t) => {
  inZone(t, 'UTC');
  const since = at('2026-01-09T18:00'); // Friday evening
  const monday = at('2026-01-12T09:00');
  for (const [a, w] of [[acc(), plan(office, [], since)], [acc({ hoursOnSince: since }), plan(office)]]) {
    assert.deepEqual(hoursState(a, w, since - 1), { quiet: true, turnedOn: false, until: monday });
    assert.deepEqual(hoursState(a, w, since), { quiet: false, turnedOn: true, until: monday });
    assert.equal(hoursState(a, w, at('2026-01-11T12:00')).turnedOn, true);
    assert.deepEqual(hoursState(a, w, monday), { quiet: false, turnedOn: false, until: at('2026-01-12T17:00') });
    assert.equal(hoursState(a, w, at('2026-01-12T17:00')).quiet, true); // not on again that evening
  }
  // Of no use to a group whose hours began in between.
  const w = plan(office, [{ group: 'Weekend', ...hours([6], '09:00', '12:00') }], since);
  assert.equal(hoursState(acc({ group: 'Weekend' }), w, at('2026-01-10T13:00')).quiet, true);
  // With no next period it lasts.
  assert.deepEqual(hoursState(acc(), plan(hours([], '09:00', '17:00'), [], since), monday), { quiet: false, turnedOn: true, until: null });
});

test('one answer from the mutes and the hours together', (t) => {
  inZone(t, 'UTC');
  const noon = at('2026-01-05T12:00');
  const night = at('2026-01-05T22:00');
  const ask = (a, now, muteAll = false) => {
    const { quiet, counted, byHand } = quietState(a, { muteAll, workHours: plan(office) }, now);
    return { quiet, counted, byHand };
  };
  assert.deepEqual(ask(acc(), noon), { quiet: false, counted: true, byHand: false });
  assert.deepEqual(ask(acc(), night), { quiet: true, counted: false, byHand: false });
  assert.deepEqual(ask(acc({ mutedUntil: -1 }), noon), { quiet: true, counted: false, byHand: true });
  assert.deepEqual(ask(acc({ mutedUntil: noon + 1 }), noon), { quiet: true, counted: false, byHand: true });
  assert.deepEqual(ask(acc({ mutedUntil: noon }), noon), { quiet: false, counted: true, byHand: false });
  // Mute All keeps the counts, as before.
  assert.deepEqual(ask(acc(), noon, true), { quiet: true, counted: true, byHand: false });
  // Turning the hours off for the evening doesn't unmute a muted account.
  assert.equal(ask(acc({ mutedUntil: -1, hoursOnSince: night }), night).quiet, true);
  assert.equal(ask(acc({ hoursOnSince: night }), night).quiet, false);
});

test('only real work hours are accepted', () => {
  assert.deepEqual(cleanWorkHours(noWorkHours()), noWorkHours());
  assert.deepEqual(cleanWorkHours({ all: { ...office, days: [5, 1, 1], extra: 1 }, groups: [], onSince: 'x', extra: 1 }),
    plan(hours([1, 5], '09:00', '17:00')));
  const bad = [
    null, [], 'x', {}, { all: office }, plan(null), plan({ ...office, on: 1 }), plan({ ...office, days: [7] }), plan({ ...office, days: ['1'] }),
    plan({ ...office, days: 'x' }), plan({ ...office, from: '9:00' }), plan({ ...office, from: '24:00' }), plan({ ...office, to: '09:60' }),
    plan({ ...office, to: 900 }), plan(office, [office]), plan(office, [{ group: '', ...office }]), plan(office, [null]),
  ];
  bad.forEach((v) => assert.equal(cleanWorkHours(v), null, JSON.stringify(v)));
  const twice = plan(office, [{ group: 'A', ...office }, { group: 'A', ...office, on: false }]);
  assert.deepEqual(cleanWorkHours(twice).groups, [{ group: 'A', ...office }]);
});

test('hours follow a renamed group and go with a removed one', () => {
  const w = plan(office, [{ group: 'Work', ...office }, { group: 'Home', ...office, on: false }]);
  assert.deepEqual(renameGroup(w, 'Work', 'Office').groups.map((g) => g.group), ['Office', 'Home']);
  assert.deepEqual(renameGroup(w, 'Work', 'Home').groups, [w.groups[1]]);
  assert.deepEqual(keepGroups(w, ['Home', undefined]).groups, [w.groups[1]]);
  assert.deepEqual(keepGroups(w, []).all, office);
});
