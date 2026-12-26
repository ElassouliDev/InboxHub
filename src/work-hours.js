// Work hours in the window: notes such as "Quiet until Mon 09:00", turning
// notifications on until the next work period, and the hours on the Settings
// page. Whether an account is quiet is decided in quiet.js.
let workHours = Quiet.noWorkHours();
const workHoursOf = (acc) => Quiet.hoursState(acc, workHours, Date.now());

// "17:00", "Mon 09:00", or with the date when the day alone could mean today.
function whenText(ms) {
  const t = new Date(ms);
  const now = new Date();
  const time = { hour: '2-digit', minute: '2-digit' };
  if (t.toDateString() === now.toDateString()) return t.toLocaleTimeString(I18N.locale, time);
  const nextWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const day = t < nextWeek ? { weekday: 'short' } : { weekday: 'short', day: 'numeric', month: 'short' };
  return `${t.toLocaleDateString(I18N.locale, day)} ${t.toLocaleTimeString(I18N.locale, time)}`;
}

function workHoursNote({ quiet, turnedOn, until }) {
  const time = until === null ? '' : whenText(until);
  if (quiet) return time ? tr('Quiet until {time}', { time }) : tr('Quiet until you change the work hours');
  if (!turnedOn) return '';
  return time ? tr('Notifications on until {time}', { time }) : tr('Notifications on until you change the work hours');
}
// A note after something else on the same line.
const afterColon = (note) => `${note.charAt(0).toLowerCase()}${note.slice(1)}`;

// All accounts in one line, for the menus, the tray and the Settings page.
// action: what can be done about it, 'on' (until the next period) or 'follow'.
function workHoursStatus() {
  const states = accounts.map(workHoursOf);
  const quiet = states.filter((s) => s.quiet);
  const shown = quiet.length ? quiet : states.filter((s) => s.turnedOn);
  if (!shown.length) return null;
  const sameTime = shown.every((s) => s.until === shown[0].until);
  let note = sameTime ? workHoursNote(shown[0]) : quiet.length ? tr('Quiet outside work hours') : tr('Notifications on until the next work period');
  if (shown.length < states.length) note = tr('{n} of {total} accounts: {note}', { n: shown.length, total: states.length, note: afterColon(note) });
  return { note, action: quiet.length ? 'on' : 'follow' };
}

function saveWorkHours(next) {
  workHours = next;
  window.api.setSetting('workHours', next);
  renderTabs();
}

// Every account: on until its next work period, or back to the hours.
async function turnOnUntilWork(on) {
  const single = accounts.filter((a) => a.hoursOnSince);
  if (!on) single.forEach((a) => { delete a.hoursOnSince; });
  saveWorkHours({ ...workHours, onSince: on ? Date.now() : 0 });
  const status = workHoursStatus();
  if (status) toast(`${status.note}.`);
  if (!on && single.length) await persist();
}

// One account, from its menu.
async function turnOnAccountUntilWork(acc, on) {
  if (on) acc.hoursOnSince = Date.now();
  else delete acc.hoursOnSince;
  renderTabs();
  const note = workHoursNote(workHoursOf(acc));
  if (note) toast(tr('{name}: {note}.', { name: acc.name, note: afterColon(note) }));
  await persist();
}

// The lines about work hours in an account's right-click menu.
function workHoursMenu(acc) {
  const state = workHoursOf(acc);
  const text = workHoursNote(state);
  if (!text) return [];
  const note = { label: text, enabled: false };
  if (state.quiet) return [note, { label: tr('Turn on until next work period'), icon: 'unmute', run: () => turnOnAccountUntilWork(acc, true) }];
  return acc.hoursOnSince ? [note, { label: tr('Follow work hours again'), icon: 'mute', run: () => turnOnAccountUntilWork(acc, false) }] : [note];
}

// Work hours start and end by themselves. Looking at the clock every few
// seconds, instead of waiting for one far-off moment, also covers sleep, a
// clock that is set, daylight saving time and a new time zone.
let lastHours = '';
function recheckWorkHours() {
  // The day is part of it: "Mon 09:00" becomes "09:00" at midnight.
  const now = JSON.stringify([new Date().toDateString(), accounts.map((a) => workHoursOf(a))]);
  if (now === lastHours) return;
  lastHours = now;
  renderTabs(); // also tells the pages, the menus and the Settings page
}
setInterval(recheckWorkHours, 5 * 1000);

window.api.on('recheck-work-hours', recheckWorkHours);
window.api.on('work-hours-on', turnOnUntilWork);
window.api.on('settings', (view) => {
  if (JSON.stringify(view.workHours) === JSON.stringify(workHours)) return;
  workHours = view.workHours;
  renderTabs();
});

// ---------- on the Settings page ----------
// The week starts, and the weekend falls, where the computer's region has them.
const week = () => {
  let info = {};
  try {
    const locale = new Intl.Locale(I18N.locale);
    info = (locale.getWeekInfo ? locale.getWeekInfo() : locale.weekInfo) || {};
  } catch {}
  const first = (info.firstDay || 1) % 7;
  const weekend = (info.weekend || [6, 7]).map((d) => d % 7);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => (first + i) % 7);
  return { days, workdays: days.filter((d) => !weekend.includes(d)).sort() };
};
const dayName = (d, weekday) => new Date(2024, 0, 7 + d).toLocaleDateString(I18N.locale, { weekday }); // 7 January 2024 was a Sunday

// The days and times of one schedule. forWhom is read out with each control.
function hoursEditor(forWhom, onChange) {
  const { el } = Settings;
  const box = el('div', 'hours-editor');
  let shown = Quiet.defaultHours();
  const change = (patch) => onChange({ ...shown, ...patch });

  const days = el('div', 'hours-days');
  days.setAttribute('role', 'group');
  days.setAttribute('aria-label', tr('Work days for {name}', { name: forWhom }));
  const dayButtons = week().days.map((d) => {
    const b = el('button', 'hours-day', dayName(d, 'short'));
    b.type = 'button';
    b.setAttribute('aria-label', dayName(d, 'long'));
    b.onclick = () => change({ days: shown.days.includes(d) ? shown.days.filter((x) => x !== d) : [...shown.days, d].sort() });
    days.append(b);
    return [d, b];
  });

  const times = el('div', 'hours-times');
  const timeInput = (key, text) => {
    const label = el('label', '', text);
    const input = el('input');
    input.type = 'time';
    input.setAttribute('aria-label', tr('{label} ({name})', { label: text, name: forWhom }));
    input.onchange = () => { if (input.value) change({ [key]: input.value }); };
    // Left half filled in: show the time that still applies.
    input.onblur = () => { input.value = shown[key]; };
    label.append(input);
    times.append(label);
    return input;
  };
  const from = timeInput('from', tr('From'));
  const to = timeInput('to', tr('To'));
  const note = el('span', 'hours-note');
  note.setAttribute('role', 'status');
  times.append(note);
  box.append(days, times);

  return {
    box,
    show(schedule) {
      shown = schedule;
      dayButtons.forEach(([d, b]) => b.setAttribute('aria-pressed', String(schedule.days.includes(d))));
      // Only when it differs, or typing a time would start over at every digit.
      if (from.value !== schedule.from) from.value = schedule.from;
      if (to.value !== schedule.to) to.value = schedule.to;
      const text = !schedule.days.length ? tr('No days chosen, so it is always quiet.')
        : schedule.from === schedule.to ? tr('A full day, until the same time the next day.')
        : schedule.to < schedule.from ? tr('Ends the next day.') : '';
      if (note.textContent !== text) note.textContent = text;
    },
  };
}

function buildWorkHours(body) {
  const { el } = Settings;
  const change = (patch) => saveWorkHours({ ...workHours, ...patch, onSince: 0 });

  const onBox = Settings.switchBox((on) => {
    // Turned on for the first time: start from this region's usual work week.
    const untouched = JSON.stringify({ ...workHours.all, on: false }) === JSON.stringify(Quiet.defaultHours());
    change({ all: { ...workHours.all, ...(on && untouched ? { days: week().workdays } : {}), on } });
  });
  const editor = hoursEditor(tr('all accounts'), (all) => change({ all }));
  const status = el('div', 'hours-status');
  const statusText = el('span');
  statusText.setAttribute('role', 'status');
  const statusButton = Settings.action('', () => {
    turnOnUntilWork(workHoursStatus()?.action === 'on');
    if (statusButton.hidden) onBox.focus();
  });
  status.append(statusText, statusButton);
  const groups = el('div', 'hours-groups');
  body.append(
    Settings.row({
      label: tr('Work hours'),
      hint: tr('Notifications are on during these hours and quiet the rest of the time. Calls always come through.'),
      control: onBox,
    }),
    editor.box, status, groups,
  );

  // One line per group, rebuilt only when the groups change.
  let groupRows = [];
  let shownGroups = '';
  function buildGroups(names) {
    const title = el('h3', '', tr('Hours for a group'));
    if (!names.length) {
      groups.replaceChildren(title, el('p', 'set-hint', tr('A group can have hours of its own. To make one, right-click an account in the sidebar and choose \u201c{group}\u201d, then \u201c{newGroup}\u201d.', { group: tr('Group'), newGroup: tr('New group\u2026') })));
      groupRows = [];
      return;
    }
    groupRows = names.map((name) => {
      const setGroupHours = (schedule) => {
        const others = workHours.groups.filter((g) => g.group !== name);
        change({ groups: schedule ? [...others, { group: name, ...schedule }] : others });
      };
      const pick = el('select');
      [['same', tr('Same as all accounts')], ['own', tr('Its own hours')], ['always', tr('Always on')]].forEach(([value, text]) => {
        const option = el('option', '', text);
        option.value = value;
        pick.append(option);
      });
      pick.onchange = () => {
        const { on, days, from, to } = Quiet.scheduleFor(workHours, name);
        if (pick.value === 'same') setGroupHours(null);
        else setGroupHours({ days, from, to, on: pick.value === 'own' });
      };
      const own = hoursEditor(name, ({ on, days, from, to }) => setGroupHours({ on, days, from, to }));
      const show = () => {
        const mine = workHours.groups.find((g) => g.group === name);
        pick.value = !mine ? 'same' : mine.on ? 'own' : 'always';
        own.box.hidden = !(mine && mine.on);
        if (mine) own.show(mine);
      };
      return { nodes: [Settings.row({ label: name, control: pick }), own.box], show };
    });
    groups.replaceChildren(title, ...groupRows.flatMap((r) => r.nodes));
  }

  Settings.onRefresh(() => {
    const names = groupNames();
    if (JSON.stringify(names) !== shownGroups) {
      shownGroups = JSON.stringify(names);
      buildGroups(names);
    }
    onBox.checked = workHours.all.on;
    editor.box.hidden = !workHours.all.on;
    editor.show(workHours.all);
    const now = workHoursStatus();
    status.hidden = !now;
    if (now) {
      if (statusText.textContent !== `${now.note}.`) statusText.textContent = `${now.note}.`;
      statusButton.textContent = now.action === 'on' ? tr('Turn on until next work period') : tr('Follow work hours again');
    }
    groupRows.forEach((r) => r.show());
  });
}
