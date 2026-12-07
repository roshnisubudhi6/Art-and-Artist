// Small progressive enhancements. Every page works without this script.
{
  document.documentElement.classList.add('js');
  // Sticky bits sit just under the header, whatever height it wraps to.
  const setHdr = () => {
    const top = document.querySelector('.top');
    const h = top && getComputedStyle(top).position === 'sticky' ? top.offsetHeight : 0;
    document.documentElement.style.setProperty('--hdr', h + 'px');
  };
  setHdr();
  addEventListener('resize', setHdr);
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // ---------- Home: painting or artist of the day ----------
  const hero = $('#pick');
  if (hero) {
    let picks = [];
    try { picks = JSON.parse(hero.dataset.picks || '[]'); } catch { picks = []; }
    const today = new Date();
    const dayNo = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
    let offset = 0;
    const slot = (n) => $(`[data-slot="${n}"]`, hero);
    const show = () => {
      if (!picks.length) return;
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
      const p = picks[((dayNo(d) % picks.length) + picks.length) % picks.length];
      document.documentElement.style.setProperty('--accent', p.accent);
      slot('kind').textContent = p.kind;
      slot('date').textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      slot('name').textContent = p.name;
      slot('meta').textContent = p.meta;
      slot('blurb').textContent = p.blurb;
      const url = slot('url');
      url.href = p.url;
      url.textContent = p.kind.startsWith('Painting') ? 'About this painting' : 'About this artist';
      const more = slot('more');
      more.href = p.more ? p.more.url : 'catalogue.html';
      more.textContent = p.more ? p.more.label : 'Browse the Index';
      slot('which').textContent = offset === 0 ? 'Today’s pick' : offset === -1 ? 'Yesterday’s pick' : offset === 1 ? 'Tomorrow’s pick' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
      const fig = document.createElement('figure');
      fig.className = 'pic' + (p.img ? '' : ' plate');
      if (p.img) {
        const img = document.createElement('img');
        img.src = p.img;
        img.alt = p.name;
        fig.append(img);
      } else {
        fig.style.setProperty('--plate', p.accent);
        fig.setAttribute('role', 'img');
        fig.setAttribute('aria-label', p.name);
        const s = document.createElement('span');
        s.textContent = p.name;
        fig.append(s);
      }
      slot('pic').replaceChildren(fig);
    };
    $$('[data-step]', hero).forEach((b) => b.addEventListener('click', () => { offset += +b.dataset.step; show(); }));
    show();
  }

  // ---------- Index: search, tabs, filters, sort ----------
  const results = $('.results');
  if (results) {
    const items = $$('.item', results);
    const q = $('#q');
    const sortSel = $('#sort');
    const tabs = $$('.tabs [data-type]');
    const groups = $$('[data-group]', results);
    const boxes = $$('.facet input');
    const sheet = $('#filters');
    const fbtn = $('.filters-btn');
    const params = new URLSearchParams(location.search);
    let type = params.get('type') || '';
    q.value = params.get('q') || '';
    if (params.get('sort')) sortSel.value = params.get('sort');
    for (const b of boxes) if (params.getAll(b.name).includes(b.value)) b.checked = true;
    const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ');

    const apply = () => {
      const words = fold(q.value).split(/\s+/).filter(Boolean);
      const active = { who: [], style: [], where: [] };
      for (const b of boxes) if (b.checked) active[b.name].push(b.value);
      let shown = 0;
      for (const it of items) {
        const vals = (k) => (it.dataset[k] || '').split('|').filter(Boolean);
        const ok =
          (!type || it.dataset.type === type) &&
          words.every((w) => it.dataset.text.includes(w)) &&
          Object.entries(active).every(([k, v]) => !v.length || v.some((x) => vals(k).includes(x)));
        it.hidden = !ok;
        if (ok) shown++;
      }
      for (const g of groups) g.hidden = !$$('.item', g).some((i) => !i.hidden);
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.type === type)));
      $('.empty').hidden = shown > 0;
      const total = type ? items.filter((i) => i.dataset.type === type).length : items.length;
      $('.showing').textContent = shown === total ? `Showing all ${total}` : `Showing ${shown} of ${total}`;
      const n = Object.values(active).flat().length;
      $('[data-nfilters]').textContent = n ? `(${n})` : '';
      const chips = $('.chips');
      chips.replaceChildren(
        ...boxes.filter((b) => b.checked).map((b) => {
          const c = document.createElement('button');
          c.type = 'button';
          c.className = 'chip';
          c.textContent = `${b.value} ✕`;
          c.setAttribute('aria-label', `Remove filter ${b.value}`);
          c.addEventListener('click', () => { b.checked = false; apply(); });
          return c;
        }),
      );
      // sort inside each group
      const key = sortSel.value;
      for (const g of groups) {
        const list = $('.grid, tbody, .mlist', g);
        const rows = $$('.item', list);
        rows.sort((a, b) => {
          if (key === 'az') return a.dataset.name.localeCompare(b.dataset.name);
          if (key === 'year') return (+a.dataset.year || 9999) - (+b.dataset.year || 9999) || a.dataset.name.localeCompare(b.dataset.name);
          return (b.dataset.created || '').localeCompare(a.dataset.created || '') || (+a.dataset.year || 0) - (+b.dataset.year || 0);
        });
        list.append(...rows);
      }
      const p = new URLSearchParams();
      if (q.value) p.set('q', q.value);
      if (type) p.set('type', type);
      if (key !== 'new') p.set('sort', key);
      for (const b of boxes) if (b.checked) p.append(b.name, b.value);
      try { history.replaceState(null, '', p.toString() ? `?${p}` : location.pathname); } catch { /* sandboxed */ }
    };

    q.addEventListener('input', apply);
    sortSel.addEventListener('change', apply);
    boxes.forEach((b) => b.addEventListener('change', apply));
    tabs.forEach((t) => t.addEventListener('click', () => { type = t.dataset.type; apply(); }));
    $$('[data-clear]').forEach((b) => b.addEventListener('click', () => { boxes.forEach((x) => (x.checked = false)); q.value = ''; type = ''; apply(); }));
    const close = () => { sheet.classList.remove('open'); fbtn.setAttribute('aria-expanded', 'false'); fbtn.focus(); };
    fbtn.addEventListener('click', () => { sheet.classList.add('open'); fbtn.setAttribute('aria-expanded', 'true'); $('input', sheet)?.focus(); });
    $('[data-close]', sheet).addEventListener('click', close);
    sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet.classList.contains('open')) close(); });
    apply();
  }

  // ---------- Timeline: fade stops in, light up the current era ----------
  const stops = $$('.stop[id]');
  if (stops.length) {
    const links = new Map($$('.eras a').map((a) => [a.getAttribute('href').slice(1), a]));
    if (!('IntersectionObserver' in window)) stops.forEach((s) => s.classList.add('seen'));
    else {
      const seenObs = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add('seen')), { rootMargin: '0px 0px -10% 0px' });
      const eraObs = new IntersectionObserver(
        (es) => {
          for (const e of es) {
            if (!e.isIntersecting) continue;
            links.forEach((a) => a.classList.remove('on'));
            const a = links.get(e.target.id);
            if (a) { a.classList.add('on'); const bar = a.parentElement; bar.scrollTo({ left: a.offsetLeft - bar.clientWidth / 2 + a.clientWidth / 2, behavior: 'smooth' }); }
          }
        },
        { rootMargin: '-45% 0px -50% 0px' },
      );
      stops.forEach((s) => { seenObs.observe(s); eraObs.observe(s); });
    }
  }
}
