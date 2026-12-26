// The list of accounts when they don't all fit: smaller icons, and an arrow at
// the end where there are more. There is no scrollbar: on Windows it takes 17 of
// the sidebar's 72 pixels, which cut the icons off. renderer.js draws the
// accounts and calls update() after it.
const Sidebar = (() => {
  const bar = document.getElementById('sidebar');
  const list = document.getElementById('tabs');
  const arrows = { up: document.getElementById('tabs-up'), down: document.getElementById('tabs-down') };
  const EDGE = 24; // the arrow and the fade cover this much of the list (styles.css)

  // Accounts and folded groups out of sight at that end, the nearest first.
  function outOfSight(way) {
    const box = list.getBoundingClientRect();
    const items = [...list.querySelectorAll('.tab, .group-folded')].filter((el) => {
      const r = el.getBoundingClientRect();
      const middle = r.top + r.height / 2;
      return way === 'up' ? middle < box.top + EDGE : middle > box.bottom - EDGE;
    });
    return way === 'up' ? items.reverse() : items;
  }

  const isUnread = (el) => {
    const badge = el.querySelector('.badge');
    return !el.classList.contains('muted') && (badge.textContent !== '' || badge.classList.contains('dot'));
  };

  function showArrows() {
    const room = list.scrollHeight - list.clientHeight;
    const more = { up: list.scrollTop > 1, down: list.scrollTop < room - 1 };
    for (const [way, arrow] of Object.entries(arrows)) {
      arrow.hidden = !more[way];
      list.classList.toggle(`more-${way}`, more[way]);
      if (!more[way]) continue;
      const news = outOfSight(way).some(isUnread);
      arrow.classList.toggle('news', news);
      arrow.title = way === 'up'
        ? (news ? tr('Unread messages in accounts above') : tr('More accounts above'))
        : (news ? tr('Unread messages in accounts below') : tr('More accounts below'));
      arrow.setAttribute('aria-label', arrow.title);
    }
  }

  // Always measured at the full size, so it can't switch back and forth.
  function update() {
    const top = list.scrollTop;
    bar.classList.remove('compact');
    bar.classList.toggle('compact', list.scrollHeight > list.clientHeight + 1);
    list.scrollTop = top;
    showArrows();
  }

  const behavior = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  for (const [way, arrow] of Object.entries(arrows)) {
    const sign = way === 'up' ? -1 : 1;
    // To the next account with something new, or else about a page further.
    arrow.onclick = () => {
      const next = outOfSight(way).find(isUnread);
      if (next) next.scrollIntoView({ block: 'center', behavior: behavior() });
      else list.scrollBy({ top: sign * Math.max(60, list.clientHeight - 2 * EDGE - 40), behavior: behavior() });
    };
    // An account dragged onto the arrow: scroll on, to drop it further along.
    arrow.addEventListener('dragover', () => { list.scrollTop += sign * 12; });
  }

  list.addEventListener('scroll', showArrows, { passive: true });
  // The window, or the Update button that comes and goes.
  const sizes = new ResizeObserver(update);
  sizes.observe(bar);
  sizes.observe(document.getElementById('tabs-box'));

  return {
    update,
    // The account that was opened, also with the keyboard or from a notification.
    show(id) {
      list.querySelector(`.tab[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
      showArrows();
    },
  };
})();
