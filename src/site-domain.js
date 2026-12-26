// The whole site an address belongs to: "example.co.uk" for chat.example.co.uk,
// but "me.github.io" for me.github.io, because github.io is shared by many
// people. Telling the two apart takes a long public list, which Chromium has
// built in: it refuses cookies for a shared ending. So this tries to set one,
// in a session of its own that is never saved or used for anything else.
const { session } = require('electron');

const known = new Map(); // host -> its site

// What is known right now; the host alone until findDomain has answered.
const domainNow = (host) => known.get(host) || host;

async function findDomain(host) {
  if (!host || known.has(host)) return domainNow(host);
  let domain = host;
  if (!/^[\d.]+$/.test(host) && !host.startsWith('[')) { // not for bare IP addresses
    const { cookies } = session.fromPartition('site-domain-check');
    const labels = host.split('.');
    for (let n = 2; n < labels.length; n++) {
      const candidate = labels.slice(-n).join('.');
      try {
        await cookies.set({ url: `https://${host}/`, name: 'check', value: '1', domain: candidate, secure: true });
        domain = candidate;
        break;
      } catch {} // a shared ending such as co.uk
    }
  }
  known.set(host, domain);
  return domain;
}

module.exports = { domainNow, findDomain };
