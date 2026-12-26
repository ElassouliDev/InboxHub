// Decides whether an account is quiet right now: no notifications, sounds or
// shaking, and its unread messages left out of the totals. Calls always get
// through. Everything that needs to know asks here, so that the sidebar, the
// chat pages and the counts can't disagree. An account is quiet when
//  - "Mute All Notifications" is on (the counts stay as they are then), or
//  - the account itself is muted, or
//  - it is outside its work hours.
//
// Loaded by the window (as `Quiet`) and by Node (require). Nothing here reads
// the clock: the time always comes in as `now`, in milliseconds.
//
// Work hours, as stored in settings.json:
//   { all: { on, days, from, to },               for every account
//     groups: [{ group, on, days, from, to }],   instead of `all` for a group
//     onSince }                                  "turn on until the next work period"
// days are the days a period starts on (0 = Sunday). A `to` that isn't later
// than `from` ends the next day: 22:00-06:00 is a night, 09:00-09:00 a full
// day. on: false means no work hours, so notifications are always on.
(function () {
  const MUTE_FOREVER = -1;
  const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

  // ---------- work periods ----------
  const at = (time) => TIME.exec(time).slice(1).map(Number);

  // The periods that start from yesterday to two weeks ahead, as [start, end].
  // Built from the calendar and the wall clock of the computer's time zone, not
  // by adding 24 hours, so 09:00 stays 09:00 when the clock changes. A time the
  // change skips (02:30 in spring) moves forward with the clock.
  function periodsAround(schedule, now) {
    const day = new Date(now);
    const [fromH, fromM] = at(schedule.from);
    const [toH, toM] = at(schedule.to);
    const overnight = schedule.to <= schedule.from ? 1 : 0;
    const periods = [];
    for (let i = -1; i <= 15; i++) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i, fromH, fromM);
      const weekday = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i, 12).getDay();
      if (!schedule.days.includes(weekday)) continue;
      const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i + overnight, toH, toM);
      if (end <= start) continue; // the clock change swallowed it
      const last = periods[periods.length - 1];
      // One that starts as the last one ends carries on with it.
      if (last && start.getTime() <= last[1]) last[1] = Math.max(last[1], end.getTime());
      else periods.push([start.getTime(), end.getTime()]);
    }
    return periods;
  }

  // { on, until }: whether `now` is in a work period, and when that changes.
  // until is null when it never does (no days, or around the clock).
  function workStretch(schedule, now) {
    const periods = periodsAround(schedule, now);
    const current = periods.find(([start, end]) => start <= now && now < end);
    if (current) return { on: true, until: current[1] - now > 9 * 24 * 60 * 60 * 1000 ? null : current[1] };
    const next = periods.find(([start]) => start > now);
    return { on: false, until: next ? next[0] : null };
  }

  function nextStart(schedule, now) {
    const next = periodsAround(schedule, now).find(([start]) => start > now);
    return next ? next[0] : null;
  }

  // ---------- accounts ----------
  function scheduleFor(workHours, group) {
    return (group && workHours.groups.find((g) => g.group === group)) || workHours.all;
  }

  const mutedByHand = (acc, now) => acc.mutedUntil === MUTE_FOREVER || acc.mutedUntil > now;

  // What work hours say about an account:
  //   quiet     outside its work hours
  //   turnedOn  would be quiet, but notifications were turned on until the next period
  //   until     when that ends (null = not by itself)
  function hoursState(acc, workHours, now) {
    const schedule = scheduleFor(workHours, acc.group);
    if (!schedule.on) return { quiet: false, turnedOn: false, until: null };
    const { on, until } = workStretch(schedule, now);
    if (on) return { quiet: false, turnedOn: false, until };
    // Kept as the moment it was turned on, not as an end time, so it still
    // ends with the next period after the hours or the time zone change.
    const turnedOn = [workHours.onSince, acc.hoursOnSince].some((since) => {
      if (!(since > 0) || since > now) return false;
      const start = nextStart(schedule, since);
      return start === null || start > now;
    });
    return { quiet: !turnedOn, turnedOn, until };
  }

  // The one answer. quiet: no notifications, sounds or shaking.
  // counted: its unread messages are part of the totals.
  function quietState(acc, { muteAll, workHours }, now) {
    const byHand = mutedByHand(acc, now);
    const hours = hoursState(acc, workHours, now);
    const muted = byHand || hours.quiet;
    return { quiet: Boolean(muteAll) || muted, counted: !muted, byHand, hours };
  }

  // ---------- stored work hours ----------
  const defaultHours = () => ({ on: false, days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' });
  const noWorkHours = () => ({ all: defaultHours(), groups: [], onSince: 0 });

  const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  function cleanSchedule(v) {
    if (!isObject(v) || typeof v.on !== 'boolean' || !Array.isArray(v.days)) return null;
    if (!v.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
    if (![v.from, v.to].every((t) => typeof t === 'string' && TIME.test(t))) return null;
    return { on: v.on, days: [...new Set(v.days)].sort(), from: v.from, to: v.to };
  }

  // A tidy copy, or null when anything in it isn't work hours.
  function cleanWorkHours(v) {
    if (!isObject(v) || !Array.isArray(v.groups)) return null;
    const all = cleanSchedule(v.all);
    if (!all) return null;
    const groups = [];
    for (const g of v.groups) {
      const schedule = cleanSchedule(g);
      if (!schedule || typeof g.group !== 'string' || !g.group) return null;
      if (!groups.some((other) => other.group === g.group)) groups.push({ group: g.group, ...schedule });
    }
    return { all, groups, onSince: Number.isFinite(v.onSince) && v.onSince > 0 ? v.onSince : 0 };
  }

  // A renamed group keeps its hours. Renamed to a group that has its own, the
  // two merge and that group's hours stay.
  function renameGroup(workHours, from, to) {
    const taken = workHours.groups.some((g) => g.group === to);
    const groups = workHours.groups
      .filter((g) => !(taken && g.group === from))
      .map((g) => (g.group === from ? { ...g, group: to } : g));
    return { ...workHours, groups };
  }

  // Forgets the hours of groups that no longer exist.
  const keepGroups = (workHours, names) => ({ ...workHours, groups: workHours.groups.filter((g) => names.includes(g.group)) });

  const api = {
    MUTE_FOREVER, workStretch, scheduleFor, mutedByHand, hoursState, quietState,
    noWorkHours, defaultHours, cleanWorkHours, renameGroup, keepGroups,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Quiet = api;
})();
