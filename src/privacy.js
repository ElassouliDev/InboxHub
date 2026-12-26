// The Privacy section of the Settings page: the app lock. The PIN is checked and
// kept by the main process (app-lock.js); this only sends what is typed.
Settings.addSection({
  id: 'privacy',
  title: 'Privacy',
  order: 30,
  build(body) {
    const { el } = Settings;
    const mod = window.api.platform === 'darwin' ? '\u2318L' : 'Ctrl+L';
    const line = el('div', 'set-row');
    const text = el('div', 'set-text');
    text.append(
      el('span', 'set-label', 'App lock'),
      el('p', 'set-hint', 'Asks for a PIN or passphrase before showing your accounts. It keeps people at your computer from reading your chats; it doesn\u2019t encrypt the files on the disk.'),
    );
    const buttons = el('div', 'set-actions');
    const setUp = Settings.action('Set a PIN\u2026', () => openForm('set'), 'primary');
    const lockNow = Settings.action(`Lock now (${mod})`, () => window.api.lockNow());
    const change = Settings.action('Change PIN\u2026', () => openForm('change'));
    const remove = Settings.action('Remove PIN\u2026', () => openForm('remove'));
    buttons.append(setUp, lockNow, change, remove);
    line.append(text);
    const place = el('div');
    const note = el('p', 'pin-note');
    note.setAttribute('role', 'status');

    const say = (words, wrong = false) => {
      note.textContent = words;
      note.classList.toggle('wrong', wrong);
    };
    const minutes = (ms) => (ms < 60000 ? `${Math.ceil(ms / 1000)} seconds` : `${Math.ceil(ms / 60000)} minutes`);

    function openForm(kind) {
      say('');
      const form = el('form', 'pin-form');
      const field = (label) => {
        const box = el('label', '', label);
        const input = el('input');
        input.type = 'password';
        input.autocomplete = 'off';
        input.maxLength = 200;
        box.append(input);
        form.append(box);
        return input;
      };
      const current = kind === 'set' ? null : field('Current PIN');
      const next = kind === 'remove' ? null : field('New PIN or passphrase (at least 4 characters)');
      const again = next && field('The same again');
      const ok = el('button', 'set-btn primary', { set: 'Set PIN', change: 'Change PIN', remove: 'Remove PIN' }[kind]);
      const close = () => {
        form.remove();
        const back = [setUp, change].find((b) => !b.hidden);
        if (back) back.focus({ preventScroll: true });
      };
      const actions = el('div', 'set-actions');
      actions.append(ok, Settings.action('Cancel', () => { say(''); close(); }));
      form.append(actions);
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (ok.disabled) return;
        const wrong = (words, input) => {
          say(words, true);
          input.focus();
          input.select();
        };
        if (next && [...next.value].length < 4) return wrong('Use at least 4 characters.', next);
        if (next && next.value !== again.value) return wrong('The two don\u2019t match.', again);
        ok.disabled = true;
        const r = await (kind === 'remove' ? window.api.removePin(current.value) : window.api.setPin(current ? current.value : '', next.value))
          .catch(() => ({ ok: false }));
        ok.disabled = false;
        if (!r.ok) {
          if (r.error === 'wrong') return wrong(r.waitMs ? `Too many wrong tries. Try again in ${minutes(r.waitMs)}.` : 'That isn\u2019t your current PIN.', current);
          return say(r.error === 'short' ? 'Use at least 4 characters.' : 'The PIN couldn\u2019t be saved. Try again.', true);
        }
        close();
        say({
          set: `The app lock is on. Lock with ${mod}. If you forget the PIN, the only way in is to remove all accounts from this computer.`,
          change: 'Your PIN was changed.',
          remove: 'The app lock is off.',
        }[kind]);
      };
      place.replaceChildren(form);
      form.querySelector('input').focus();
    }

    const options = [
      Settings.toggle({ key: 'lockOnSleep', label: 'Lock when the computer locks or sleeps', show: (v) => v.hasPin }),
      Settings.toggle({ key: 'lockOnHide', label: 'Lock when the window is closed or minimised', show: (v) => v.hasPin }),
      Settings.toggle({ key: 'lockAtStart', label: 'Lock when InboxHub starts', hint: 'If it was locked when it closed, it always starts locked.', show: (v) => v.hasPin }),
      Settings.toggle({ key: 'lockTouchId', label: 'Unlock with Touch ID', hint: 'Anyone whose fingerprint is on this Mac can then unlock InboxHub.', show: (v) => v.hasPin && v.canTouchId }),
    ];
    const after = Settings.choice({
      key: 'lockAfter',
      label: 'Lock when the computer isn\u2019t used',
      options: [['off', 'Never'], ['5', '5 min'], ['15', '15 min'], ['60', '1 hour']],
    });
    const afterHint = el('p', 'set-hint', 'It waits while you are in a call.');
    after.querySelector('legend').append(afterHint);
    body.append(line, buttons, place, note, options[0], after, ...options.slice(1));

    Settings.onRefresh((v) => {
      setUp.hidden = v.hasPin;
      [lockNow, change, remove].forEach((b) => { b.hidden = !v.hasPin; });
      after.hidden = !v.hasPin;
    });
  },
});
