// Which spelling dictionaries the chat pages use on Windows (and Linux). Only
// the Mac works out the language by itself; elsewhere the app has to choose:
// the languages this computer is set to, plus English and Arabic, as far as
// Electron has a dictionary for them.
const MAX_LANGUAGES = 5;

function findLanguage(wanted, available) {
  const tag = String(wanted || '').replace(/_/g, '-').toLowerCase();
  const base = tag.split('-')[0];
  if (!base) return '';
  const has = (t) => available.find((a) => a.toLowerCase() === t);
  return (
    has(tag) ||
    // "English (Egypt)" and the like: the usual English.
    (base === 'en' && has('en-us')) ||
    has(base) ||
    has(`${base}-${base}`) ||
    available.find((a) => a.toLowerCase().startsWith(`${base}-`)) ||
    ''
  );
}

function pickLanguages(preferred, available) {
  const picked = new Set(preferred.map((p) => findLanguage(p, available)).filter(Boolean).slice(0, MAX_LANGUAGES));
  for (const always of ['en-US', 'ar']) {
    const covered = [...picked].some((p) => p.toLowerCase().split('-')[0] === always.split('-')[0]);
    const found = covered ? '' : findLanguage(always, available);
    if (found) picked.add(found);
  }
  return [...picked];
}

const ready = new WeakSet();

// Accounts are set up again on every save; the dictionaries only need it once.
function setUpSpelling(ses, { preferred, isMac }) {
  if (ready.has(ses)) return;
  ready.add(ses);
  ses.setSpellCheckerEnabled(true);
  if (isMac) return;
  try {
    const languages = pickLanguages(preferred, ses.availableSpellCheckerLanguages);
    if (languages.length) ses.setSpellCheckerLanguages(languages);
  } catch (err) {
    console.error('Could not choose the spelling languages:', err);
  }
}

module.exports = { pickLanguages, setUpSpelling };
