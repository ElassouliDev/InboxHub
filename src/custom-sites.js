// Accounts on a website InboxHub doesn't know ("Other website" on the Add
// account page). Such an account has service 'custom' and its own `url`. This
// file is the one place that turns an account into its service: serviceFor()
// gives a built-in one from services.js, or one made from the account's address.
// Loaded by the windows (after services.js) and by the main process (require).
(function () {
  const { tr, trKey } = typeof module !== 'undefined' && module.exports ? require('./i18n') : window;
  const { SERVICES } = typeof module !== 'undefined' && module.exports ? require('./services') : window;
  const CUSTOM = 'custom';
  const MAX_ADDRESS = 2000;
  const COLOR = '#607D8B';
  const GLOBE = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 0c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5ZM3.9 9.3h16.2M3.9 14.7h16.2"/></svg>';

  const PROBLEMS = {
    spaces: trKey('An address has no spaces in it, for example chat.example.com.'),
    whole: trKey('Type the whole address, for example chat.example.com.'),
    web: trKey('Only websites can be added. The address should start with https://.'),
    person: trKey('This has a user name or password in it, or is an email address. Type only the website\u2019s address; you sign in on its page.'),
    secure: trKey('Only secure websites (https) can be added.'),
    long: trKey('This address is too long.'),
  };

  // What somebody typed, or what a file holds -> { url, host, port } to open,
  // or { error } with a sentence to show ('' when there is nothing yet).
  // "example.com" becomes https://example.com/; http becomes https as well.
  function readAddress(typed) {
    let text = typeof typed === 'string' ? typed.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim() : '';
    if (!text) return { error: '' };
    if (text.length > MAX_ADDRESS) return { error: tr(PROBLEMS.long) };
    if (/\s/.test(text)) return { error: tr(PROBLEMS.spaces) };
    // "example.com:8443" has a port, not a scheme called "example.com".
    const withPort = /^[^/\\?#:@]+:\d{1,5}(?=[/\\?#]|$)/.test(text);
    if (/^https?:/i.test(text) && !withPort) {
      // as it is
    } else if (/^[^/\\?#]*@/.test(text)) {
      return { error: tr(PROBLEMS.person) };
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !withPort) {
      return { error: tr(PROBLEMS.web) };
    } else {
      text = `https://${text.replace(/^[/\\]+/, '')}`;
    }
    let u;
    try {
      u = new URL(text);
    } catch {
      return { error: tr(PROBLEMS.whole) };
    }
    if (u.username || u.password) return { error: tr(PROBLEMS.person) };
    if (u.protocol === 'http:') {
      if (u.port) return { error: tr(PROBLEMS.secure) }; // that port speaks http only
      u.protocol = 'https:';
    }
    if (u.protocol !== 'https:') return { error: tr(PROBLEMS.web) };
    if (u.hostname.endsWith('.')) u.hostname = u.hostname.slice(0, -1);
    const host = u.hostname;
    // "wiki", "localhost" and "a..b" aren't sites on the web.
    if (!host.startsWith('[') && (!host.includes('.') || host.split('.').includes(''))) return { error: tr(PROBLEMS.whole) };
    if (u.href.length > MAX_ADDRESS) return { error: tr(PROBLEMS.long) };
    return { url: u.href, host, port: u.port };
  }

  const bareHost = (host) => host.replace(/^www\.(?=.+\.)/, '');
  const within = (host, h) => host === h || host.endsWith(`.${h}`);

  // The hosts an account may move between: the site's domain and everything
  // under it. With a port, those hosts on that port as well.
  const siteHosts = (domain, port) => (port ? [domain, `${domain}:${port}`] : [domain]);

  // ---------- built-in services ----------
  // Addresses people know a service by, besides the ones it runs on.
  const KNOWN_AS = {
    whatsapp: ['whatsapp.com', 'wa.me'],
    telegram: ['telegram.org', 't.me'],
    teams: ['teams.com'],
    gmail: ['gmail.com'],
    outlook: ['outlook.com', 'hotmail.com'],
  };
  // Hosts a service only passes through to sign in.
  const VISITED = ['adobe.com', 'adobelogin.com', 'bitbucket.org'];

  // The built-in service an address belongs to, or ''.
  function builtInFor(host) {
    const site = bareHost(String(host || ''));
    const entries = Object.entries(SERVICES);
    const main = entries.find(([, s]) => within(site, s.hosts[0]));
    const other = entries.find(([key, s]) =>
      (KNOWN_AS[key] || []).includes(site) || s.hosts.slice(1).some((h) => !VISITED.includes(h) && within(site, h)));
    return (main || other || [''])[0];
  }

  // ---------- the service of an account ----------
  function customService(address) {
    const { url, host, port, error } = readAddress(address);
    const usable = error === undefined;
    const site = usable ? bareHost(host) : '';
    return {
      custom: true,
      label: site || tr('Website'),
      // Without a usable address nothing is loaded; "Change address…" repairs it.
      url: usable ? url : 'about:blank',
      color: COLOR,
      unread: ['title', 'badge'],
      // Until the main process has worked out the whole domain (site-domain.js).
      hosts: usable ? siteHosts(site, port) : [],
      site,
      port: port || '',
      keeps: trKey('Your account on that website is not affected.'),
      hint: trKey('sign in on the website\u2019s own page.'),
      icon: GLOBE,
    };
  }

  const isCustom = (acc) => acc.service === CUSTOM;

  // An unknown service (an account from a newer version) opens as WhatsApp, as always.
  const serviceFor = (acc) =>
    isCustom(acc) ? customService(acc.url) : Object.hasOwn(SERVICES, acc.service) ? SERVICES[acc.service] : SERVICES.whatsapp;

  const api = { CUSTOM, GLOBE, readAddress, bareHost, within, siteHosts, builtInFor, isCustom, serviceFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SITES = api;
})();
