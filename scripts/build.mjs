// Builds the static site in dist/ from data/notion.json (written by fetch-notion.mjs)
// plus the timeline order in config/. Run: node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { esc, stripTags, norm, slugify, safeAccent, paletteFor, splitPlaces } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'dist');
fs.rmSync(OUT, { recursive: true, force: true });
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const data = read('data/notion.json');
const { stops: stopConfig } = read('config/movements.json');
const overrides = read('config/overrides.json');
// Cartoons and art jokes. Kept apart from notion.json so rebuilding that file never drops them.
const humour = read('data/humour.json').items;
// "The language of art" section of the Notion page: one entry per toggle.
const terms = read('data/language.json').terms;
// Paintings with a labelled "who's who" picture.
const labelled = read('data/labelled.json').items;
const site = { title: 'The Art and the Artist', about: 'A growing notebook of the art and artists I’m learning about. Updated from Notion every day.' };

// ---------- Normalise ----------
const uniqueSlug = (() => {
  const used = new Set();
  return (base) => {
    let s = base, i = 2;
    while (used.has(s)) s = `${base}-${i++}`;
    used.add(s);
    return s;
  };
})();

// Merge rows with the same name (e.g. two "Edgar Degas" rows).
const artistMap = new Map();
for (const a of data.artists) {
  const name = stripTags(a.name).trim();
  if (!name) continue;
  const key = norm(name);
  const prev = artistMap.get(key);
  if (prev) {
    for (const k of ['tags', 'styles']) prev[k] = [...new Set([...prev[k], ...(a[k] || [])])];
    prev.place ||= a.place;
    prev.era ||= a.era;
    prev.body ||= a.body;
    prev.image ||= a.image;
    prev.accent ||= a.accent;
    if (a.created < prev.created) prev.created = a.created;
    continue;
  }
  artistMap.set(key, { ...a, name, tags: a.tags || [], styles: a.styles || [], place: (a.place || '').trim() });
}
const artists = [...artistMap.values()];
for (const a of artists) {
  a.slug = uniqueSlug(slugify(a.name));
  a.url = `artist/${a.slug}.html`;
  a.places = splitPlaces(a.place);
  const ov = overrides.artists?.[a.name] || {};
  a.accent = safeAccent(a.accent) || safeAccent(ov.accent) || safeAccent(a.imageAccent) || paletteFor(a.name);
}

const paintings = data.paintings
  .map((p) => ({ ...p, name: stripTags(p.name).trim(), painter: stripTags(p.painter).trim() }))
  .filter((p) => p.name);
for (const p of paintings) {
  const ov = overrides.paintings?.[p.name] || {};
  p.slug = uniqueSlug('p-' + slugify(p.name));
  p.url = `painting/${p.slug}.html`;
  p.year ??= ov.year ?? null;
  p.ovMovement = ov.movement;
  p.accent = safeAccent(p.accent) || safeAccent(ov.accent) || safeAccent(p.imageAccent) || paletteFor(p.name);
  // A row like "1949: Life magazine presents…" is a note, not a painting.
  p.isNote = /^\d{3,4}\s*:/.test(p.name);
}

// Match a painting's "Painter" text to an artist row: exact name, or a unique surname.
function findArtist(name) {
  const n = norm(name);
  if (!n) return null;
  const exact = artists.find((a) => norm(a.name) === n);
  if (exact) return exact;
  const last = n.split(' ').pop();
  const hits = artists.filter((a) => norm(a.name).split(' ').pop() === last);
  return hits.length === 1 ? hits[0] : null;
}
for (const p of paintings) {
  p.artist = findArtist(p.painter);
  if (p.artist) (p.artist.paintings ||= []).push(p);
}

for (const h of humour) {
  h.slug = slugify(h.title);
  h.url = `humour.html#${h.slug}`;
  for (const name of h.artists || []) {
    const a = findArtist(name);
    if (a) (a.humour ||= []).push(h);
  }
}

// Terms link to the paintings their text names (names of one word are too easy to match by accident).
for (const t of terms) {
  t.slug = slugify(t.title);
  const text = ` ${norm(stripTags(t.html))} `;
  t.paintings = paintings.filter((p) => !p.isNote && norm(p.name).includes(' ') && text.includes(` ${norm(p.name)} `));
  for (const p of t.paintings) (p.terms ||= []).push(t);
}
for (const p of paintings) p.labelled = labelled.find((l) => l.id === p.id);

// ---------- Movements / timeline ----------
const stops = stopConfig.map((s) => ({ ...s, names: s.artists || [], artists: [], extraNames: [], works: [], notion: [] }));
const stopById = Object.fromEntries(stops.map((s) => [s.id, s]));
const textMatches = (s, text) => {
  const t = norm(text);
  return s.match.some((m) => t.includes(norm(m))) && !(s.exclude || []).some((x) => t.includes(norm(x)));
};
const valueMatches = (s, v) => s.match.some((m) => norm(m) === norm(v));

// Notion movement list items: attach to a known stop, or make a new stop.
for (const m of data.movements || []) {
  const text = stripTags(m.text).replace(/https?:\/\/\S+/g, '').replace(/\s*-\s*$/, '').trim();
  let stop = stops.find((s) => textMatches(s, text));
  if (!stop) {
    const yr = /(1[0-9]{3}|20[0-9]{2})/.exec(text);
    const name = text.replace(/\(.*?\)/g, '').replace(/\b(art )?movement\b/gi, '').trim() || text;
    stop = { id: slugify(name), name, years: yr ? yr[1] : '', start: yr ? +yr[1] : 9999, idea: '', match: [norm(name)], names: [], artists: [], extraNames: [], works: [], notion: [], color: paletteFor(name) };
    stops.push(stop);
    stopById[stop.id] = stop;
  }
  stop.notion.push({ ...m, text });
}
stops.sort((a, b) => a.start - b.start);

for (const a of artists) {
  // A tag like "Pop Art" is a style, not a role: show it under Style.
  const styleTags = a.tags.filter((t) => stops.some((s) => valueMatches(s, t)));
  a.roles = a.tags.filter((t) => !styleTags.includes(t));
  a.allStyles = [...new Set([...a.styles, ...styleTags])];
  a.movements = stops.filter(
    (s) => [...a.styles, ...a.tags, a.era].some((v) => v && valueMatches(s, v)) || s.names.some((n) => findArtist(n) === a),
  );
  for (const s of a.movements) s.artists.push(a);
}
// Names in config that aren't in Notion are shown as plain text.
for (const s of stops) s.extraNames = s.names.filter((n) => !findArtist(n));
for (const p of paintings) {
  if (p.isNote) continue;
  let s = p.ovMovement && stopById[p.ovMovement];
  if (!s && p.artist?.movements?.length) s = p.artist.movements[0];
  p.movement = s || null;
  if (s) s.works.push(p);
}
for (const s of stops) {
  s.slug = s.id;
  s.url = `movement/${s.slug}.html`;
  s.color = safeAccent(s.color) || paletteFor(s.name);
  s.hero = s.works.find((w) => w.image) || s.artists.find((a) => a.image) || null;
}

// ---------- Page parts ----------
const fmtMonth = (iso) => new Date(iso).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const artistMeta = (a) => [(a.roles || a.tags).join(', '), a.place].filter(Boolean).join(' · ');
const paintingMeta = (p) => [p.artist?.name || p.painter, p.year, p.movement?.name].filter(Boolean).join(' · ');

// A picture, or a "plate" in the item's colour while there's no picture yet.
// Inside a link (cards, table rows, timeline) the credit is plain text: a link inside a link breaks the page.
function picture(item, b, { cls = '', label = item.name, sizes = '', creditLink = false } = {}) {
  if (item.image?.src) {
    const c = item.image.credit;
    const credit = !c ? '' : creditLink ? `<figcaption><a href="${esc(item.image.creditUrl || '#')}">${esc(c)}</a></figcaption>` : `<figcaption>${esc(c)}</figcaption>`;
    return `<figure class="pic ${cls}"><img src="${b}${esc(item.image.src)}" alt="${esc(label)}" loading="lazy"${sizes}>${credit}</figure>`;
  }
  return `<figure class="pic plate ${cls}" style="--plate:${esc(item.accent || item.color)}" role="img" aria-label="${esc(label)}"><span>${esc(label)}</span></figure>`;
}

// The labelled picture of a painting, with every name also written out as text.
const whosWho = (l, b) => `
<section class="wrap whos-who" id="whos-who">
  <h2>${esc(l.title)}</h2>
  <div class="ww-scroll" tabindex="0" role="group" aria-label="Labelled picture, scrolls sideways on small screens"><img src="${b}${esc(l.image)}" alt="${esc(l.alt)}" loading="lazy"></div>
  <p class="small"><span class="ww-hint">Swipe the picture sideways to see everyone. </span><a href="${b}${esc(l.image)}">Open the picture full size</a></p>
  <div class="ww-names">
    ${l.groups.map((g) => `<div><h3><i class="ww-key ${esc(g.level)}" aria-hidden="true"></i>${esc(g.label)}</h3><ul>${g.names.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`).join('')}
  </div>
  <p class="small">${esc([l.note, l.credit].filter(Boolean).join(' '))}</p>
</section>`;

// Browsers keep site.css and app.js for a while. The version in the address changes with the file,
// so a new page is never shown with an old stylesheet.
const asset = (f) => `assets/${f}?v=${createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'src', f))).digest('hex').slice(0, 10)}`;
const CSS = asset('site.css');
const JS = asset('app.js');

const NAV = [
  ['index.html', 'Home'],
  ['catalogue.html', 'Index'],
  ['timeline.html', 'Timeline'],
  ...(terms.length ? [['language.html', 'Language of art']] : []),
  ...(humour.length ? [['humour.html', 'Humour']] : []),
  ['index.html#reading', 'Reading'],
];
function page({ file, title, body, active, accent = '#111111', bodyClass = '', desc = site.about }) {
  const depth = file.split('/').length - 1;
  const b = '../'.repeat(depth);
  const nav = NAV.map(([href, label]) => `<a href="${b}${href}"${label === active ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title ? `${title} · ${site.title}` : site.title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap">
<link rel="stylesheet" href="${b}${CSS}">
<style>:root{--accent:${esc(accent)}}</style>
</head>
<body class="${bodyClass}">
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap top-in">
    <a class="mark" href="${b}index.html">The Art and the Artist</a>
    <nav aria-label="Main">${nav}</nav>
  </div>
</header>
<main id="main">
${body(b).replaceAll('{{base}}', b)}
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <p>${esc(site.about)}</p>
    <p class="small">Last updated ${esc(new Date(data.fetchedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }))}.</p>
  </div>
</footer>
<script src="${b}${JS}" defer></script>
</body>
</html>`;
  const out = path.join(OUT, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
}

const linkList = (items, b) => items.map((x) => (x.url ? `<a href="${b}${x.url}">${esc(x.name)}</a>` : `<span>${esc(x)}</span>`)).join(', ');

// ---------- Daily pick ----------
const pickPaintings = paintings.filter((p) => !p.isNote);
const pickArtists = artists.filter((a) => a.styles.length || a.paintings?.length || a.image);
const picks = [];
const n = Math.max(pickPaintings.length, pickArtists.length);
for (let i = 0; i < n; i++) {
  if (pickPaintings.length) picks.push(pickPaintings[i % pickPaintings.length]);
  if (pickArtists.length) picks.push(pickArtists[i % pickArtists.length]);
}
const pickData = picks.map((x) => {
  const isP = 'painter' in x;
  return {
    kind: isP ? 'Painting of the day' : 'Artist of the day',
    name: x.name,
    meta: isP ? paintingMeta(x) : [artistMeta(x), x.allStyles.join(', ')].filter(Boolean).join(' · '),
    blurb: stripTags(x.body || '').slice(0, 220),
    url: x.url,
    img: x.image?.src || null,
    accent: x.accent,
    more: isP && x.artist ? { label: `More by ${x.artist.name}`, url: x.artist.url } : x.movements?.[0] ? { label: `More ${x.movements[0].name}`, url: x.movements[0].url } : null,
  };
});
const dayNumber = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
const todayPick = pickData.length ? pickData[dayNumber(new Date()) % pickData.length] : null;

// ---------- Home ----------
const recent = [...artists.map((a) => ({ ...a, _k: 'a' })), ...paintings.filter((p) => !p.isNote).map((p) => ({ ...p, _k: 'p' }))]
  .sort((x, y) => y.created.localeCompare(x.created))
  .slice(0, 6);
const photographers = artists.filter((a) => a.tags.includes('Photographer'));
const counts = { artists: artists.length, paintings: pickPaintings.length, movements: stops.length, photographers: photographers.length };

page({
  file: 'index.html',
  title: '',
  active: 'Home',
  accent: todayPick?.accent,
  bodyClass: 'home',
  body: (b) => `
<section class="hero wrap" id="pick" data-picks="${esc(JSON.stringify(pickData))}">
  <div class="hero-pic" data-slot="pic">${todayPick ? (todayPick.img ? `<figure class="pic"><img src="${esc(todayPick.img)}" alt="${esc(todayPick.name)}"></figure>` : `<figure class="pic plate" style="--plate:${esc(todayPick.accent)}" role="img" aria-label="${esc(todayPick.name)}"><span>${esc(todayPick.name)}</span></figure>`) : ''}</div>
  <div class="hero-text">
    <p class="label"><span class="swatch" aria-hidden="true"></span><span data-slot="kind">${esc(todayPick?.kind || '')}</span> · <span data-slot="date"></span></p>
    <h1 data-slot="name">${esc(todayPick?.name || site.title)}</h1>
    <p class="meta" data-slot="meta">${esc(todayPick?.meta || '')}</p>
    <p class="blurb" data-slot="blurb">${esc(todayPick?.blurb || '')}</p>
    <div class="actions">
      <a class="btn primary" data-slot="url" href="${esc(todayPick?.url || 'catalogue.html')}">About this ${todayPick?.kind.startsWith('Painting') ? 'painting' : 'artist'}</a>
      <a class="btn" data-slot="more" href="${esc(todayPick?.more?.url || 'catalogue.html')}">${esc(todayPick?.more?.label || 'Browse the Index')}</a>
    </div>
  </div>
</section>

<section class="band wrap">
  <form class="search" action="catalogue.html" role="search">
    <label for="home-q" class="vh">Search the Index</label>
    <input id="home-q" name="q" type="search" placeholder="Search artists, places, styles" autocomplete="off">
    <button class="btn dark" type="submit">Search</button>
  </form>
</section>

<section class="band wrap">
  <h2>Browse by</h2>
  <div class="tiles">
    <a class="tile" href="catalogue.html?type=artist"><span class="num">${counts.artists}</span><span>Artists</span></a>
    <a class="tile" href="catalogue.html?type=painting"><span class="num">${counts.paintings}</span><span>Paintings</span></a>
    <a class="tile" href="catalogue.html?type=movement"><span class="num">${counts.movements}</span><span>Movements</span></a>
    <a class="tile" href="catalogue.html?who=Photographer"><span class="num">${counts.photographers}</span><span>Photographers</span></a>
  </div>
</section>

<section class="band wrap">
  <div class="head-row"><h2>Recently added</h2><a href="catalogue.html?sort=new">See everything new</a></div>
  <div class="recent">
    ${recent
      .map(
        (x) => `<a class="card" href="${x.url}">${picture(x, b, { cls: 'thumb' })}<span class="date">${fmtMonth(x.created)}</span><span class="name">${esc(x.name)}</span><span class="meta">${esc(x._k === 'a' ? artistMeta(x) || 'Artist' : paintingMeta(x))}</span></a>`,
      )
      .join('')}
  </div>
</section>

<section class="band wrap teaser">
  <div class="head-row"><h2>Walk the timeline</h2><a class="btn" href="timeline.html">Open the Timeline →</a></div>
  <p>${stops.length} movements, from the ${esc(stops[0]?.name || '')} to today.</p>
  <a class="strip" href="timeline.html" aria-label="Open the Timeline">
    ${stops.map((s) => `<span><i style="background:${esc(s.color)}"></i>${esc(s.name)}</span>`).join('')}
  </a>
</section>

${humour.length ? `<section class="band wrap joke-teaser">
  <a class="joke-pic" href="humour.html" tabindex="-1" aria-hidden="true"><img src="${esc(humour[0].image)}" alt="" loading="lazy"></a>
  <div>
    <h2>Art humour</h2>
    <p>${esc(humour[0].title)}, by ${esc(humour[0].credit || 'an artist I haven’t traced yet')}.</p>
    <a class="btn" href="humour.html">See the joke →</a>
  </div>
</section>

` : ''}<section class="band wrap cols" id="reading">
  <div>
    <h2>Reading list</h2>
    <ul class="links">${(data.reading || []).map((r) => `<li><a href="${esc(r.url)}">${esc(r.title)}</a></li>`).join('')}</ul>
  </div>
  <div>
    <h2>Explore further</h2>
    <ul class="links">${(data.elsewhere || []).map((r) => `<li><a href="${esc(r.url)}">${esc(r.title)}</a></li>`).join('')}</ul>
    ${data.quote ? `<blockquote><p>“${esc(data.quote.text)}”</p><cite>${esc(data.quote.by)}</cite></blockquote>` : ''}
  </div>
</section>`,
});

// ---------- Index (catalogue) ----------
const countBy = (arr) => {
  const m = new Map();
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
const whoVals = countBy(artists.flatMap((a) => a.roles));
const styleVals = countBy(artists.flatMap((a) => a.allStyles));
const whereVals = countBy(artists.flatMap((a) => a.places));
const attr = (arr) => esc(arr.join('|'));
const facet = (name, label, vals) => `
  <fieldset class="facet"><legend>${label}</legend>
    ${vals.map(([v, c]) => `<label><input type="checkbox" name="${name}" value="${esc(v)}"> <span>${esc(v)}</span> <span class="count">${c}</span></label>`).join('')}
  </fieldset>`;

page({
  file: 'catalogue.html',
  title: 'Index',
  active: 'Index',
  bodyClass: 'catalogue',
  body: (b) => `
<section class="wrap cat-head">
  <h1>The Index</h1>
  <form class="search" role="search" onsubmit="return false">
    <label for="q" class="vh">Search</label>
    <input id="q" name="q" type="search" placeholder="Search “Klimt”, “Paris”, “Baroque”" autocomplete="off">
  </form>
  <div class="tabs" role="tablist" aria-label="Show">
    <button type="button" role="tab" data-type="" aria-selected="true">All</button>
    <button type="button" role="tab" data-type="artist" aria-selected="false">Artists <span class="count">${artists.length}</span></button>
    <button type="button" role="tab" data-type="painting" aria-selected="false">Paintings <span class="count">${paintings.length}</span></button>
    <button type="button" role="tab" data-type="movement" aria-selected="false">Movements <span class="count">${stops.length}</span></button>
  </div>
  <div class="toolbar">
    <button type="button" class="btn filters-btn" aria-expanded="false" aria-controls="filters">Filters <span data-nfilters></span></button>
    <div class="chips" aria-live="polite"></div>
    <label class="sort">Sort <select id="sort"><option value="new">Newest added</option><option value="az">A to Z</option><option value="year">Year</option></select></label>
  </div>
</section>
<section class="wrap cat-body">
  <aside id="filters" class="filters" aria-label="Filters">
    <div class="sheet-head"><h2>Filters</h2><button type="button" class="btn dark" data-close>Done</button></div>
    ${facet('who', 'Who', whoVals)}
    ${facet('style', 'Style', styleVals)}
    ${facet('where', 'Where', whereVals)}
    <button type="button" class="btn" data-clear>Clear all</button>
    <p class="small">Filters come from your Notion “Tags”, “Painting Style” and “Place” columns.</p>
  </aside>
  <div class="results">
    <p class="showing" aria-live="polite"></p>
    <section data-group="artist"><h2>Artists, painters &amp; photographers</h2>
      <div class="grid">
      ${artists
        .map(
          (a) => `<a class="card item" href="${a.url}" data-type="artist" data-name="${esc(a.name)}" data-created="${esc(a.created)}" data-year="" data-who="${attr(a.roles)}" data-style="${attr([...a.allStyles, ...a.movements.map((m) => m.name)])}" data-where="${attr(a.places)}" data-text="${esc(norm([a.name, a.place, ...a.tags, ...a.styles, ...a.movements.map((m) => m.name)].join(' ')))}">${picture(a, b, { cls: 'thumb' })}<span class="name">${esc(a.name)}</span><span class="meta">${esc(artistMeta(a))}</span>${a.allStyles.length ? `<span class="meta">${esc(a.allStyles.join(', '))}</span>` : ''}</a>`,
        )
        .join('')}
      </div>
    </section>
    <section data-group="painting"><h2>Famous paintings</h2>
      <table class="ptable">
        <thead><tr><th scope="col">Painting</th><th scope="col">Painter</th><th scope="col" class="num">Year</th></tr></thead>
        <tbody>
        ${paintings
          .map(
            (p) => `<tr class="item" data-type="painting" data-name="${esc(p.name)}" data-created="${esc(p.created)}" data-year="${p.year ?? ''}" data-who="${attr(p.artist?.roles || [])}" data-style="${attr([...(p.artist?.allStyles || []), p.movement?.name].filter(Boolean))}" data-where="${attr(p.artist?.places || [])}" data-text="${esc(norm([p.name, p.painter, p.year, p.movement?.name].join(' ')))}"><td><a href="${p.url}">${picture(p, b, { cls: 'mini' })}<span>${esc(p.name)}</span></a></td><td>${p.artist ? `<a href="${p.artist.url}">${esc(p.painter)}</a>` : esc(p.painter || '—')}</td><td class="num">${p.year ?? '—'}</td></tr>`,
          )
          .join('')}
        </tbody>
      </table>
    </section>
    <section data-group="movement"><h2>Movements</h2>
      <ol class="mlist">
      ${stops
        .map(
          (s) => `<li class="item" data-type="movement" data-name="${esc(s.name)}" data-created="" data-year="${s.start < 9999 ? s.start : ''}" data-who="" data-style="${esc(s.name)}" data-where="" data-text="${esc(norm([s.name, s.years, s.idea, ...s.artists.map((a) => a.name), ...s.extraNames].join(' ')))}"><a href="${s.url}"><span class="years">${esc(s.years)}</span><span class="name">${esc(s.name)}</span><span class="meta">${esc(s.artists.map((a) => a.name).concat(s.extraNames).slice(0, 5).join(' · '))}</span></a></li>`,
        )
        .join('')}
      </ol>
    </section>
    <div class="empty" hidden><p>Nothing matches those filters.</p><button type="button" class="btn dark" data-clear>Clear filters</button></div>
  </div>
</section>`,
});

// ---------- Timeline ----------
page({
  file: 'timeline.html',
  title: 'Timeline',
  active: 'Timeline',
  bodyClass: 'timeline',
  body: (b) => `
<section class="wrap tl-intro">
  <p class="label">${stops.length} movements · ${esc(String(stops[0]?.start || ''))} to today</p>
  <h1>A walk through art history</h1>
  <p class="sub">From Venus to Klein Blue</p>
  <p>Scroll through every movement in my notes, one at a time. Each stop has one image, one idea, and the artists I’ve been reading about.</p>
</section>
<nav class="eras" aria-label="Movements">
  <div class="eras-in">${stops.map((s) => `<a href="#${s.slug}">${esc(s.name)}</a>`).join('')}</div>
</nav>
<div class="line wrap">
${stops
  .map((s, i) => {
    const heroItem = s.hero ? s.hero : { name: s.name, accent: s.color };
    return `<section class="stop ${i % 2 ? 'right' : 'left'}" id="${s.slug}">
    <div class="dot" aria-hidden="true"></div>
    <div class="stop-body">
      ${picture(heroItem, b, { cls: 'stop-pic', label: s.hero ? s.hero.name : s.name })}
      <p class="years">${esc(s.years)}</p>
      <h2><a href="${s.url}">${esc(s.name)}</a></h2>
      ${s.idea ? `<p class="idea">${esc(s.idea)}</p>` : ''}
      ${s.artists.length || s.extraNames.length ? `<p class="who">${[...s.artists.map((a) => `<a href="${a.url}">${esc(a.name)}</a>`), ...s.extraNames.map(esc)].join(' · ')}</p>` : ''}
      ${s.works.length ? `<p class="work">${s.works.map((w) => `<a href="${w.url}"><i>${esc(w.name)}</i>${w.year ? `, ${w.year}` : ''}</a>`).join(' · ')}</p>` : ''}
    </div>
  </section>`;
  })
  .join('\n')}
  <section class="stop end"><div class="dot" aria-hidden="true"></div><div class="stop-body"><h2>To be continued…</h2><p>New movements appear here automatically when I add them in Notion.</p><a class="btn dark" href="catalogue.html">Browse all artists in the Index →</a></div></section>
</div>`,
});

// ---------- Art humour ----------
if (humour.length) {
  page({
    file: 'humour.html',
    title: 'Art humour',
    active: 'Humour',
    accent: safeAccent(humour[0].accent) || undefined,
    desc: 'Cartoons and jokes about art and artists.',
    body: (b) => `
<section class="wrap humour-head">
  <h1>Art humour</h1>
  <p>Cartoons and jokes about art that made me smile.</p>
</section>
${humour
  .map((h) => {
    const people = (h.artists || []).map((n) => findArtist(n)).filter(Boolean);
    const credit = h.credit ? `Illustration by ${h.creditUrl ? `<a href="${esc(h.creditUrl)}">${esc(h.credit)}</a>` : esc(h.credit)}` : 'Original artist not known';
    return `<article class="wrap joke" id="${h.slug}">
  <img src="${b}${esc(h.image)}" alt="${esc(h.alt || h.title)}">
  <div class="joke-text">
    <h2>${esc(h.title)}</h2>
    ${h.caption ? `<p>${esc(h.caption)}</p>` : ''}
    <p class="small">${credit}.${h.creditNote ? ` ${esc(h.creditNote)}.` : ''}</p>
    ${people.length ? `<p class="small">In my notes: ${linkList(people, b)}</p>` : ''}
  </div>
</article>`;
  })
  .join('\n')}`,
  });
}

// ---------- The language of art ----------
if (terms.length) {
  page({
    file: 'language.html',
    title: 'The language of art',
    active: 'Language of art',
    desc: 'Words for talking about art, with paintings that show them.',
    body: (b) => `
<section class="wrap terms-head">
  <h1>The language of art</h1>
  <p>Words for talking about art, with paintings from my notes that show them.</p>
</section>
<div class="wrap terms">
${terms
  .map(
    (t) => `<section class="term" id="${t.slug}">
  <h2>${esc(t.title)}</h2>
  <div class="term-body">
    ${t.html ? `<div class="prose">${t.html}</div>` : ''}
    ${t.image ? `<img class="term-img" src="${b}${esc(t.image.src)}" alt="${esc(t.image.alt || t.title)}" loading="lazy">` : ''}
  </div>
  ${t.paintings.length ? `<div class="term-works">${t.paintings.map((p) => `<a class="card" href="${b}${p.url}">${picture(p, b)}<span class="name">${esc(p.name)}</span><span class="meta">${esc(paintingMeta(p))}</span></a>`).join('')}</div>` : ''}
</section>`,
  )
  .join('\n')}
</div>`,
  });
}

// ---------- Detail pages ----------
for (const a of artists) {
  page({
    file: a.url,
    title: a.name,
    active: 'Index',
    accent: a.accent,
    body: (b) => `
<article class="wrap detail">
  <div class="detail-pic">${picture(a, b, { creditLink: true })}</div>
  <div class="detail-text">
    <p class="label"><span class="swatch" aria-hidden="true"></span>${esc(a.roles.join(', ') || 'Artist')}</p>
    <h1>${esc(a.name)}</h1>
    <dl class="facts">
      ${a.place ? `<dt>Where</dt><dd>${esc(a.place)}</dd>` : ''}
      ${a.era ? `<dt>Era</dt><dd>${esc(a.era)}</dd>` : ''}
      ${a.allStyles.length ? `<dt>Style</dt><dd>${a.allStyles.map((s) => `<a href="${b}catalogue.html?style=${encodeURIComponent(s)}">${esc(s)}</a>`).join(', ')}</dd>` : ''}
      ${a.movements.length ? `<dt>On the timeline</dt><dd>${a.movements.map((m) => `<a href="${b}timeline.html#${m.slug}">${esc(m.name)}</a>`).join(', ')}</dd>` : ''}
    </dl>
    ${a.body ? `<div class="prose">${a.body}</div>` : ''}
    ${a.paintings?.length ? `<h2>Paintings</h2><ul class="links">${a.paintings.map((p) => `<li><a href="${b}${p.url}">${esc(p.name)}</a>${p.year ? `, ${p.year}` : ''}</li>`).join('')}</ul>` : ''}
    ${a.humour?.length ? `<h2>Art humour</h2>${a.humour.map((h) => `<a class="joke-link" href="${b}${h.url}"><img src="${b}${esc(h.image)}" alt="" loading="lazy"><span>${esc(h.title)}</span></a>`).join('')}` : ''}
    <p><a class="btn" href="${b}catalogue.html">← Back to the Index</a></p>
  </div>
</article>`,
  });
}
for (const p of paintings) {
  page({
    file: p.url,
    title: p.name,
    active: 'Index',
    accent: p.accent,
    body: (b) => `
<article class="wrap detail">
  <div class="detail-pic">${picture(p, b, { creditLink: true })}</div>
  <div class="detail-text">
    <p class="label"><span class="swatch" aria-hidden="true"></span>${p.isNote ? 'Note' : 'Painting'}</p>
    <h1>${esc(p.name)}</h1>
    <dl class="facts">
      ${p.painter ? `<dt>Painter</dt><dd>${p.artist ? `<a href="${b}${p.artist.url}">${esc(p.painter)}</a>` : esc(p.painter)}</dd>` : ''}
      ${p.year ? `<dt>Year</dt><dd>${p.year}</dd>` : ''}
      ${p.movement ? `<dt>Movement</dt><dd><a href="${b}${p.movement.url}">${esc(p.movement.name)}</a></dd>` : ''}
      ${p.terms ? `<dt>Language of art</dt><dd>${p.terms.map((t) => `<a href="${b}language.html#${t.slug}">${esc(t.title)}</a>`).join(', ')}</dd>` : ''}
    </dl>
    ${p.labelled ? `<p><a class="btn dark" href="#whos-who">${esc(p.labelled.title)} in the painting ↓</a></p>` : ''}
    ${p.body ? `<div class="prose">${p.body}</div>` : ''}
    <p><a class="btn" href="${b}catalogue.html?type=painting">← All paintings</a></p>
  </div>
</article>${p.labelled ? whosWho(p.labelled, b) : ''}`,
  });
}
for (const s of stops) {
  page({
    file: s.url,
    title: s.name,
    active: 'Timeline',
    accent: s.color,
    body: (b) => `
<article class="wrap detail">
  <div class="detail-pic">${picture(s.hero || { name: s.name, accent: s.color }, b, { creditLink: true })}</div>
  <div class="detail-text">
    <p class="label"><span class="swatch" aria-hidden="true"></span>Movement · ${esc(s.years)}</p>
    <h1>${esc(s.name)}</h1>
    ${s.idea ? `<p class="lede">${esc(s.idea)}</p>` : ''}
    ${s.notion
      .map(
        (m) => `${m.note ? `<div class="prose"><p>${esc(m.note)}</p></div>` : ''}${m.page ? `<h2>${esc(m.page.title)}</h2><div class="prose">${m.page.html}</div>` : ''}${m.link ? `<p><a href="${esc(m.link)}">Read more →</a></p>` : ''}`,
      )
      .join('')}
    ${s.artists.length || s.extraNames.length ? `<h2>Artists</h2><p>${[...s.artists.map((a) => `<a href="${b}${a.url}">${esc(a.name)}</a>`), ...s.extraNames.map(esc)].join(' · ')}</p>` : ''}
    ${s.works.length ? `<h2>Paintings</h2><ul class="links">${s.works.map((w) => `<li><a href="${b}${w.url}">${esc(w.name)}</a>${w.year ? `, ${w.year}` : ''}</li>`).join('')}</ul>` : ''}
    <p><a class="btn" href="${b}timeline.html#${s.slug}">← Back to the Timeline</a></p>
  </div>
</article>`,
  });
}

// ---------- Assets ----------
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of ['site.css', 'app.js']) fs.copyFileSync(path.join(ROOT, 'src', f), path.join(OUT, 'assets', f));
const imgDir = path.join(ROOT, 'public');
if (fs.existsSync(imgDir)) fs.cpSync(imgDir, OUT, { recursive: true });
// Photos taken from Notion by the scheduled sync are committed in photos/.
const photoDir = path.join(ROOT, 'photos');
if (fs.existsSync(photoDir)) fs.cpSync(photoDir, path.join(OUT, 'photos'), { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
const domain = read('config/site.json').domain;
if (domain) fs.writeFileSync(path.join(OUT, 'CNAME'), domain + '\n');

console.log(`Built ${artists.length} artists, ${paintings.length} paintings, ${stops.length} movements → dist/ (data: ${data.source}, ${data.fetchedAt})`);
