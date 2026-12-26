// The lock screen. It only passes on what is typed; app-lock.js decides.
const $ = (id) => document.getElementById(id);
const pin = $('pin');
const message = $('message');
let waitUntil = 0;
let timer = null;
let busy = false;

function waitText(ms) {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} second${s === 1 ? '' : 's'}` : `${Math.ceil(s / 60)} minute${s > 60 ? 's' : ''}`;
}

// After several wrong tries, no other for a while.
function paintWait() {
  const left = waitUntil - Date.now();
  const waiting = left > 0;
  pin.disabled = waiting;
  $('go').disabled = waiting;
  if (waiting) {
    const text = `Too many wrong tries. Try again in ${waitText(left)}.`;
    if (message.textContent !== text) message.textContent = text;
    return;
  }
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  message.textContent = '';
  if (!$('unlock').hidden) pin.focus();
}
function wait(ms) {
  if (!ms) return;
  waitUntil = Date.now() + ms;
  timer ||= setInterval(paintWait, 500);
  paintWait();
}

function showReset(on) {
  $('unlock').hidden = on;
  $('reset').hidden = !on;
  $('confirm').value = '';
  $('remove').disabled = true;
  $('reset-message').textContent = '';
  if (on) $('reset-title').focus();
  else pin.focus();
}

async function start() {
  pin.value = '';
  message.textContent = '';
  showReset(false);
  const { waitMs, touchId } = await window.lock.state();
  $('touch').hidden = !touchId;
  wait(waitMs);
}

$('unlock').onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !pin.value) return;
  busy = true;
  message.textContent = '';
  const { ok, waitMs } = await window.lock.unlock(pin.value).catch(() => ({ ok: false, waitMs: 0 }));
  busy = false;
  pin.value = '';
  if (ok) return;
  if (waitMs) return wait(waitMs);
  message.textContent = 'That isn\u2019t the right PIN.';
  pin.focus();
};

$('touch').onclick = async () => {
  message.textContent = '';
  const { ok } = await window.lock.touchId();
  if (ok || waitUntil > Date.now()) return;
  message.textContent = 'Touch ID didn\u2019t work. Type your PIN.';
  pin.focus();
};

$('forgot').onclick = () => showReset(true);
$('back').onclick = () => showReset(false);
$('confirm').oninput = () => { $('remove').disabled = $('confirm').value.trim().toUpperCase() !== 'REMOVE'; };
$('reset').onsubmit = async (e) => {
  e.preventDefault();
  if (busy || $('remove').disabled) return;
  busy = true;
  $('remove').disabled = true;
  $('back').disabled = true;
  $('reset-message').textContent = 'Removing your accounts\u2026';
  const { ok } = await window.lock.reset($('confirm').value).catch(() => ({ ok: false }));
  busy = false;
  $('back').disabled = false;
  $('remove').disabled = false;
  $('reset-message').textContent = ok ? '' : 'Not everything could be removed, so InboxHub stays locked. Try again.';
};
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('reset').hidden && !busy) showReset(false); });

window.lock.onLocked(start);
start();
