// The settings a person can change, and what a valid value for each looks like.
// Whatever comes from the window or from a backup file passes through here
// before it is used, and a key that isn't listed doesn't get in at all.
// A new setting is one line here, plus its setter in main.js (SETTING_SETTERS)
// and its value in settingsView().
const { cleanWorkHours } = require('./quiet');
const { cleanReplies } = require('./reply-list');

const onOff = (v) => (typeof v === 'boolean' ? v : undefined);
const oneOf = (...values) => (v) => (values.includes(v) ? v : undefined);

// backup: goes into a backup file, so onto another computer too. Leave it out
// for what belongs to this computer or this copy of the app. Things the app
// notes for itself (skippedVersion, trayHintShown, micCheckedOnce, agentGuideShown) aren't
// settings and are never listed.
const APP_SETTINGS = {
  language: { clean: oneOf('system', 'en', 'ar'), backup: true },
  theme: { clean: oneOf('system', 'light', 'dark'), backup: true },
  muteAll: { clean: onOff, backup: true },
  shakeOnMessage: { clean: onOff, backup: true },
  pauseVideos: { clean: onOff, backup: true },
  autoUpdateCheck: { clean: onOff, backup: true },
  autoInstallUpdates: { clean: onOff, backup: true },
  workHours: { clean: (v) => cleanWorkHours(v) || undefined, backup: true },
  savedReplies: { clean: cleanReplies, backup: true },
  // The app lock (app-lock.js) belongs to this computer. The PIN itself isn't a
  // setting: it is only changed with the current one, and never leaves main.js.
  lockOnSleep: { clean: onOff, backup: false },
  lockAfter: { clean: oneOf('off', '5', '15', '60'), backup: false },
  lockOnHide: { clean: onOff, backup: false },
  lockAtStart: { clean: onOff, backup: false },
  lockTouchId: { clean: onOff, backup: false },
  openAtLogin: { clean: onOff, backup: false }, // kept by Windows or macOS, not by us
};

// The value to use, or undefined when the key or the value isn't acceptable.
function cleanSetting(key, value) {
  return typeof key === 'string' && Object.hasOwn(APP_SETTINGS, key) ? APP_SETTINGS[key].clean(value) : undefined;
}

const BACKUP_SETTINGS = Object.keys(APP_SETTINGS).filter((key) => APP_SETTINGS[key].backup);

module.exports = { cleanSetting, BACKUP_SETTINGS };
