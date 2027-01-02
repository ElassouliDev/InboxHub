// "Other website" in the window: its card on the Add account page, and the
// address and permissions in the account's right-click menu. What a valid
// address is, is decided in custom-sites.js; what the site may do, in the main
// process (site-permissions.js). Loaded before renderer.js.
const addAddressField = document.getElementById('add-address-field');
const addAddress = document.getElementById('add-address');

const ADD_SITE = { get label() { return tr('Other website'); }, color: '#607D8B', icon: SITES.GLOBE };

// ---------- adding one ----------
// The address typed on the Add account page: { url, name } or { error }.
function addedSite() {
  const site = SITES.readAddress(addAddress.value);
  return site.url ? { ...site, name: SITES.bareHost(site.host) } : site;
}

function chooseWebsite() {
  // An address typed in the search box is what you came to add.
  const looked = addSearch.value.trim();
  if (!addAddress.value && SITES.readAddress(looked).url) addAddress.value = looked;
  chooseService(SITES.CUSTOM);
  addAddress.focus();
}

// The line under "Other website": what would be opened, or what is wrong.
function showSiteNote(el) {
  const { url, host, error } = addedSite();
  el.id = 'add-site-note';
  el.classList.toggle('site-problem', Boolean(error));
  addAddress.setAttribute('aria-invalid', String(Boolean(error)));
  const known = url ? SITES.builtInFor(host) : '';
  if (known) {
    const { label } = SERVICES[known];
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'site-suggest';
    use.textContent = tr('Use {service}', { service: label });
    use.onclick = () => { chooseService(known); addName.focus(); addName.select(); };
    el.append(tr('InboxHub already has {service}, which works better.', { service: label }), ' ', use);
  } else {
    el.textContent = url ? tr('Opens {url}', { url }) : error || tr('Type the address of the website. You sign in on its own page.');
  }
}

document.getElementById('add-chosen').setAttribute('aria-live', 'polite');
addAddress.addEventListener('input', () => {
  if (!nameEdited) addName.value = suggestedName(SITES.CUSTOM);
  renderAddForm();
});
addAddress.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) confirmAdd(); });

// ---------- what its page may tell the app ----------
let siteNotify = []; // accounts whose website may show notifications
window.api.on('site-notify', (ids) => { siteNotify = ids; });

// A page can pretend to have shown a notification or to ring. For a website
// that counts only once you have let it notify you; until then it can't shake
// its icon, fill the Inbox, open the call popup or bring the window forward.
// 'notify': the app shows the notification, as it does for a site with a chat
// service's address and, while locked, for every site.
const ABOUT_NOTIFYING = new Set([
  'notification-click', 'message', 'inbox', 'call', 'call-ended', 'call-action-result', 'notify', 'notify-close', 'notify-gone', 'notify-reply-result', 'notify-voice-result', 'page-answer',
]);
function siteMayNot(acc, channel) {
  if (channel === 'share') return acc.id !== activeId || isPageOpen();
  return ABOUT_NOTIFYING.has(channel) && !siteNotify.includes(acc.id);
}

// ---------- the account's right-click menu ----------
async function changeAddress(acc) {
  const about = tr('If it is another website, you sign in there anew, and it asks again before it may use your microphone, notifications and so on.');
  let typed = acc.url || '';
  let text = about;
  for (;;) {
    const res = await ask({ title: tr('Change address'), text, value: typed, okLabel: tr('Save') });
    if (!res) return;
    typed = res.value;
    const { url, error } = SITES.readAddress(typed);
    if (url) {
      if (url === acc.url || !accounts.includes(acc)) return;
      acc.url = url;
      await persist(); // the main process now knows which site belongs to this account
      renderTabs();
      views[acc.id]?.loadURL(url).catch(() => {}); // a page that fails shows its own notice
      return;
    }
    text = error || tr('Type the address of the website.');
  }
}

const siteDlg = document.createElement('dialog');
siteDlg.className = 'site-perms';
siteDlg.setAttribute('aria-labelledby', 'site-perms-title');
document.body.append(siteDlg);
siteDlg.addEventListener('click', (e) => { if (e.target === siteDlg) siteDlg.close(); });
siteDlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });

const SITE_KINDS = [
  ['notifications', trKey('Notifications')], ['microphone', trKey('Microphone')], ['camera', trKey('Camera')],
  ['screen', trKey('Screen sharing')], ['clipboard', trKey('Reading the clipboard')],
];

async function openSitePermissions(acc) {
  const sites = await window.api.sitePermissions(acc.id);
  const { el, row } = Settings;
  const title = el('h3', '', tr('What {name} may use', { name: acc.name }));
  title.id = 'site-perms-title';
  const parts = [title, el('p', '', tr('With \u201c{ask}\u201d, InboxHub asks you the first time the website wants it.', { ask: tr('Ask') }))];
  if (!sites.length) parts.push(el('p', '', tr('This account has no usable address yet. Choose \u201c{command}\u201d in its menu.', { command: tr('Change address\u2026') })));
  for (const { origin, answers } of sites) {
    const { host } = new URL(origin);
    const box = el('div', 'site-origin');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', host);
    box.append(el('h4', '', host));
    for (const [kind, label] of SITE_KINDS) {
      const pick = el('select');
      pick.append(new Option(tr('Ask'), 'ask'), new Option(tr('Allow'), 'allow'), new Option(tr('Block'), 'block'));
      pick.value = answers[kind] === true ? 'allow' : answers[kind] === false ? 'block' : 'ask';
      pick.onchange = () => window.api.setSitePermission(acc.id, origin, kind, pick.value);
      box.append(row({ label: tr(label), control: pick }));
    }
    parts.push(box);
  }
  const actions = el('div', 'dlg-actions');
  const reload = el('button', '', tr('Close and reload'));
  reload.type = 'button';
  reload.title = tr('A page may notice a change only after it is reloaded');
  reload.onclick = () => { siteDlg.close(); views[acc.id]?.reload(); };
  const done = el('button', 'primary', tr('Done'));
  done.type = 'button';
  done.onclick = () => siteDlg.close();
  actions.append(...(sites.length ? [reload] : []), done);
  siteDlg.replaceChildren(...parts, actions);
  if (!siteDlg.open) siteDlg.showModal();
}

const siteMenuItems = (acc) => (SITES.isCustom(acc) ? [
  { label: tr('Change address\u2026'), icon: 'website', run: () => changeAddress(acc) },
  { label: tr('Website permissions\u2026'), icon: 'permissions', run: () => openSitePermissions(acc) },
] : []);
