// Runs first in every page and every frame of an account, and in the windows
// they open (capture-guard.js registers it).
//
// Chromium still has an old way to record the screen: getUserMedia with
// { mandatory: { chromeMediaSource: 'desktop' } }. The page, not the person,
// says what is recorded, and the permission request looks the same as the one
// for getDisplayMedia. So the old way is refused here, and the app is told which
// request belongs to getDisplayMedia (see there); it refuses every other one.
// A frame this script didn't reach therefore can't record the screen at all.
const { contextBridge, ipcRenderer } = require('electron');

// Copied into the page's own world, so it can't use anything from outside
// itself. What it needs is taken before the page can replace it.
function guardCapture(expect, withdraw) {
  const devices = window.MediaDevices && window.MediaDevices.prototype;
  if (!devices) return; // not a secure page: it has neither
  const ownUserMedia = devices.getUserMedia;
  const { apply } = Reflect;
  const { then } = Promise.prototype;
  const { defineProperty } = Object;
  const { isArray } = Array;
  const Refusal = DOMException;
  const refusal = () => new Refusal('Permission denied', 'NotAllowedError');

  // A plain copy, so that what is checked is what the browser reads: a page's
  // own object could answer differently the second time.
  let old = false;
  const copy = (value, depth) => {
    if (value === null || typeof value !== 'object' || depth > 6) return typeof value === 'function' ? undefined : value;
    const out = isArray(value) ? [] : {};
    const put = (key) => {
      const v = copy(value[key], depth + 1);
      if (v !== undefined) defineProperty(out, key, { value: v, enumerable: true, configurable: true, writable: true });
    };
    for (const key in value) {
      if (key === 'chromeMediaSource' || key === 'chromeMediaSourceId') old = true;
      put(key);
    }
    // The browser reads these by name, also where a loop doesn't list them.
    if (!isArray(value)) for (const key of ['audio', 'video', 'mandatory', 'optional']) if (!(key in out) && key in value) put(key);
    return out;
  };
  // The constraints to go on with; throws for the old kind of screen recording.
  const checked = (constraints) => {
    old = false;
    const plain = copy(constraints, 0);
    if (old) throw refusal();
    return plain;
  };

  const replace = (proto, name, make) => {
    const own = proto && proto[name];
    if (typeof own !== 'function') return;
    const wrapped = make(own);
    defineProperty(wrapped, 'name', { value: name, configurable: true });
    defineProperty(wrapped, 'length', { value: own.length, configurable: true });
    defineProperty(proto, name, { value: wrapped, enumerable: true, configurable: true, writable: true });
  };

  replace(devices, 'getUserMedia', (own) => ({
    async getUserMedia(constraints) {
      return apply(own, this, [checked(constraints)]);
    },
  }).getUserMedia);
  for (const name of ['getUserMedia', 'webkitGetUserMedia']) {
    replace(window.Navigator.prototype, name, (own) => ({
      getUserMedia(constraints, done, failed) {
        let plain;
        try {
          plain = checked(constraints);
        } catch (err) {
          if (typeof failed === 'function') setTimeout(() => failed(err));
          return undefined;
        }
        return apply(own, this, [plain, done, failed]);
      },
    }).getUserMedia);
  }

  // A frame's requests go out one after the other. So right before the real one
  // we make one of the old kind, which the app refuses, and when that answer
  // comes the next request is the real one: nothing of the page's can be in
  // between, because none of its code runs between the two calls. That is why
  // the options are read first, and why nothing is awaited until both are made.
  const marker = { video: { mandatory: { chromeMediaSource: 'desktop' } } };
  replace(devices, 'getDisplayMedia', (own) => ({
    getDisplayMedia(options) {
      const plain = {};
      if (options !== null && typeof options === 'object') {
        for (const key in options) {
          const value = options[key];
          // controller is an object of the browser's own; the others are constraints, switches and words.
          plain[key] = key === 'controller' ? value : copy(value, 0);
        }
      }
      const first = apply(ownUserMedia, this, [marker]);
      const result = apply(own, this, [plain]);
      apply(then, first, [undefined, expect]);
      apply(then, result, [undefined, withdraw]); // refused, or never asked for
      return result;
    },
  }).getDisplayMedia);
}

contextBridge.executeInMainWorld({ func: guardCapture, args: [() => ipcRenderer.send('capture:display', true), () => ipcRenderer.send('capture:display', false)] });
