// The decisions behind the screen-share picker, without Electron so the tests
// can run them. screen-share.js opens the picker.

const { tr } = require('./i18n');

const isScreen = (id) => /^screen:/.test(String(id));

// What the picker lists. skip: the picker's own window.
function describeSources(sources, { primaryDisplay = '', skip = '' } = {}) {
  const windowNumber = (id) => String(id).split(':').slice(0, 2).join(':');
  const screens = sources.filter((s) => isScreen(s.id));
  return [
    ...screens.map((s, i) => ({
      id: s.id,
      kind: 'screen',
      name: screens.length === 1 ? tr('Entire screen')
        : s.display_id && String(s.display_id) === String(primaryDisplay) ? tr('Screen {n} (main)', { n: i + 1 }) : tr('Screen {n}', { n: i + 1 }),
    })),
    ...sources
      .filter((s) => !isScreen(s.id) && (!skip || windowNumber(s.id) !== windowNumber(skip)))
      .map((s) => ({ id: s.id, kind: 'window', name: String(s.name || '').trim() || tr('Untitled window') })),
  ];
}

// Computer sound: only Windows can share it, only if the call asked for sound,
// and always the whole computer's, so it goes with a screen and not a window.
const canShareSound = ({ isWin, audioRequested }) => Boolean(isWin && audioRequested);

// The picker's answer as Electron wants it, or null if it isn't something that
// was offered.
function chosenStreams(choice, offered, sound) {
  const source = choice && offered.find((s) => s.id === choice.id);
  if (!source) return null;
  const video = { id: source.id, name: source.name };
  return sound && choice.sound === true && source.kind === 'screen' ? { video, audio: 'loopback' } : { video };
}

// "Work · Slack", and the site itself when it isn't one of the service's own
// (a meeting shown inside a chat).
function whoIsAsking(account, origin, isOwnSite) {
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {}
  const name = account ? [account.name, account.label].filter(Boolean).join(' · ') : '';
  return { name: name || host || tr('A page'), site: name && host && !isOwnSite ? host : '' };
}

// One picker at a time: when another page asks meanwhile, it waits its turn.
function createTurns() {
  let last = Promise.resolve();
  return (ask) => {
    last = last.then(ask).catch((err) => {
      console.error('Screen sharing failed:', err);
      return null;
    });
    return last;
  };
}

module.exports = { canShareSound, chosenStreams, createTurns, describeSources, whoIsAsking };
