// Reads "The Art and the Artist" from the Notion API and writes data/notion.json,
// downloading pictures into public/img/. Read-only: it never writes to Notion.
//
//   NOTION_TOKEN=secret_xxx node scripts/fetch-notion.mjs
//
// Without NOTION_TOKEN it keeps the existing data/notion.json (a snapshot), so the
// site still builds.
import fs from 'node:fs';
import path from 'node:path';
import { slugify, stripTags, esc } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/notion.json'), 'utf8'));
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/overrides.json'), 'utf8'));
const TOKEN = process.env.NOTION_TOKEN;
const IMG_DIR = path.join(ROOT, 'public/img');
const UA = 'ArtNotebookStaticSite/1.1 (personal static site build; https://github.com)';


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function notion(pathname, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`https://api.notion.com/v1/${pathname}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep((+res.headers.get('retry-after') || 2 ** attempt) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`Notion ${pathname}: ${res.status} ${await res.text()}`);
    await sleep(340); // stay under ~3 requests a second
    return res.json();
  }
  throw new Error(`Notion ${pathname}: gave up after retries`);
}

async function queryAll(dbId) {
  const rows = [];
  let cursor;
  do {
    const r = await notion(`databases/${dbId}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    rows.push(...r.results);
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return rows;
}

async function children(blockId) {
  const out = [];
  let cursor;
  do {
    const r = await notion(`blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return out;
}

// ---------- property readers ----------
const plain = (rt = []) => rt.map((t) => t.plain_text).join('');
function prop(page, ...names) {
  for (const n of names) {
    const p = page.properties?.[n];
    if (!p) continue;
    switch (p.type) {
      case 'title': return plain(p.title);
      case 'rich_text': return plain(p.rich_text);
      case 'select': return p.select?.name || '';
      case 'multi_select': return p.multi_select.map((o) => o.name);
      case 'number': return p.number;
      case 'checkbox': return p.checkbox;
      case 'url': return p.url || '';
      case 'files': return p.files.map((f) => f.file?.url || f.external?.url).filter(Boolean);
      case 'date': return p.date?.start || '';
      default: return null;
    }
  }
  return undefined;
}
const visible = (page) => prop(page, 'Show on site') !== false; // only hides rows once that checkbox exists

// ---------- rich text and blocks to HTML ----------
function rich(rt = []) {
  return rt
    .map((t) => {
      let s = esc(t.plain_text).replace(/\n/g, '<br>');
      const a = t.annotations || {};
      if (a.code) s = `<code>${s}</code>`;
      if (a.bold) s = `<b>${s}</b>`;
      if (a.italic) s = `<i>${s}</i>`;
      if (a.underline) s = `<u>${s}</u>`;
      if (a.strikethrough) s = `<s>${s}</s>`;
      if (a.color && a.color.endsWith('_background')) s = `<mark>${s}</mark>`;
      const href = t.href || t.text?.link?.url;
      if (href && /^https?:/.test(href)) s = `<a href="${esc(href)}">${s}</a>`;
      return s;
    })
    .join('');
}

async function blocksToHtml(blocks, slugBase) {
  let html = '';
  let list = null;
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  let imgN = 0;
  for (const b of blocks) {
    const t = b.type;
    const v = b[t] || {};
    const kids = b.has_children && t !== 'child_page' && t !== 'child_database' ? await blocksToHtml(await children(b.id), slugBase) : '';
    if (t === 'bulleted_list_item' || t === 'numbered_list_item') {
      const tag = t === 'bulleted_list_item' ? 'ul' : 'ol';
      if (list !== tag) { closeList(); html += `<${tag}>`; list = tag; }
      html += `<li>${rich(v.rich_text)}${kids}</li>`;
      continue;
    }
    closeList();
    if (t === 'paragraph') html += v.rich_text?.length ? `<p>${rich(v.rich_text)}</p>${kids}` : kids;
    else if (t.startsWith('heading_')) html += `<h3>${rich(v.rich_text)}</h3>${kids}`;
    else if (t === 'quote') html += `<blockquote><p>${rich(v.rich_text)}</p>${kids}</blockquote>`;
    else if (t === 'callout') html += `<p>${rich(v.rich_text)}</p>${kids}`;
    else if (t === 'toggle') html += `<details><summary>${rich(v.rich_text)}</summary>${kids}</details>`;
    else if (t === 'divider') html += '<hr>';
    else if (t === 'bookmark' || t === 'link_preview' || t === 'embed') html += v.url ? `<p><a href="${esc(v.url)}">${esc(plain(v.caption) || v.url)}</a></p>` : '';
    else if (t === 'image') {
      const src = v.file?.url || v.external?.url;
      const saved = src && (await download(src, `${slugBase}-${++imgN}`));
      if (saved) html += `<figure><img src="{{base}}${esc(saved)}" alt="${esc(plain(v.caption))}" loading="lazy"><figcaption>${rich(v.caption)}</figcaption></figure>`;
    } else if (t === 'column_list' || t === 'column' || t === 'synced_block') html += kids;
  }
  closeList();
  return html;
}

// ---------- images ----------
fs.mkdirSync(IMG_DIR, { recursive: true });
async function download(url, name) {
  try {
    let res;
    for (let attempt = 0; attempt < 5; attempt++) {
      res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (res.status !== 429 && res.status < 500) break;
      await sleep((+res.headers.get('retry-after') || 3 * 2 ** attempt) * 1000);
    }
    await sleep(url.includes('wikimedia') ? 1500 : 0); // be gentle with Wikimedia
    if (!res.ok) { console.log(`  picture not downloaded (${res.status}): ${name}`); return null; }
    if (!(res.headers.get('content-type') || '').startsWith('image/')) return null;
    const type = res.headers.get('content-type') || '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
    const file = `img/${slugify(name)}.${ext}`;
    fs.writeFileSync(path.join(ROOT, 'public', file), Buffer.from(await res.arrayBuffer()));
    return file;
  } catch {
    return null;
  }
}
// Last resort: a picture Roshni pasted inside the Notion page (data field `pageImage`).
// Either a photo the sync saved in photos/, or the web address of a pasted image.
async function pageImage(item, kind) {
  const src = item.pageImage;
  if (!src) return null;
  if (!/^https?:/.test(src)) return fs.existsSync(path.join(ROOT, src)) ? { src } : null;
  const file = await download(src, `page-${kind}-${stripTags(item.name).trim()}`);
  if (!file) console.log(`  pasted picture not downloaded: ${item.name}`);
  return file ? { src: file } : null;
}
async function wikipediaImage(title, name, anyLicense = false) {
  const cached = fs.readdirSync(IMG_DIR).find((f) => f.startsWith(`wiki-${slugify(name)}.`));
  if (cached) return { src: `img/${cached}`, credit: 'Wikipedia', creditUrl: `https://en.wikipedia.org/wiki/${title}` };
  try {
    const api = `https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=1200${anyLicense ? '&pilicense=any' : ''}&titles=${title}`;
    const r = await (await fetch(api, { headers: { 'User-Agent': UA } })).json();
    const page = Object.values(r.query?.pages || {})[0];
    const src = page?.thumbnail?.source;
    if (!src) { console.log(`  no free picture on Wikipedia: ${name}`); return null; }
    const file = await download(src, `wiki-${name}`);
    return file ? { src: file, credit: 'Wikipedia', creditUrl: `https://en.wikipedia.org/wiki/${title}` } : null;
  } catch {
    return null;
  }
}
// Optional: the main colour of a picture, used as its accent when Notion gives none.
let sharp = null;
try { sharp = (await import('sharp')).default; } catch { /* optional */ }
async function dominant(file) {
  if (!sharp || !file) return '';
  try {
    const { dominant: d } = await sharp([path.join(ROOT, 'public', file), path.join(ROOT, file)].find((f) => fs.existsSync(f))).stats();
    return '#' + [d.r, d.g, d.b].map((v) => v.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

async function enrich(item, page, kind) {
  const files = prop(page, 'Image', 'Images', 'Picture', 'Cover') || [];
  const cover = page.cover?.file?.url || page.cover?.external?.url;
  const src = files[0] || cover;
  if (src) {
    const file = await download(src, `${kind}-${item.name}`);
    if (file) item.image = { src: file };
  }
  const ov = overrides[kind === 'artist' ? 'artists' : 'paintings']?.[item.name];
  if (!item.image && cfg.wikipediaImages) {
    const title = ov?.wiki || encodeURIComponent(item.name.replace(/ /g, '_'));
    item.image = await wikipediaImage(title, item.name, !!ov?.anyLicense);
  }
  if (!item.image) item.image = await pageImage(item, kind);
  item.imageAccent = await dominant(item.image?.src);
  item.body = await blocksToHtml(await children(page.id), `${kind}-${item.name}`);
  return item;
}

// ---------- no token: keep the snapshot, but still add pictures ----------
if (!TOKEN) {
  console.log('NOTION_TOKEN not set: using the data/notion.json snapshot, adding pictures only.');
  const file = path.join(ROOT, 'data/notion.json');
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  let found = 0;
  for (const [kind, list] of [['artist', snap.artists], ['painting', snap.paintings]]) {
    for (const item of list) {
      if (item.image?.src && [path.join(ROOT, 'public', item.image.src), path.join(ROOT, item.image.src)].some((f) => fs.existsSync(f))) continue;
      const ov = overrides[kind === 'artist' ? 'artists' : 'paintings']?.[stripTags(item.name).trim()];
      item.image = null;
      if (cfg.wikipediaImages && !/^\d{3,4}\s*:/.test(item.name))
        item.image = await wikipediaImage(ov?.wiki || encodeURIComponent(stripTags(item.name).trim().replace(/ /g, '_')), stripTags(item.name).trim(), !!ov?.anyLicense);
      if (!item.image) item.image = await pageImage(item, kind);
      item.imageAccent = await dominant(item.image?.src);
      if (item.image) found++;
    }
  }
  fs.writeFileSync(file, JSON.stringify(snap, null, 1));
  console.log(`Pictures found for ${found} items.`);
  process.exit(0);
}

// ---------- main ----------
const artistsRaw = (await queryAll(cfg.artistsDatabase)).filter(visible);
const paintingsRaw = (await queryAll(cfg.paintingsDatabase)).filter(visible);
console.log(`Notion: ${artistsRaw.length} artists, ${paintingsRaw.length} paintings`);

const artists = [];
for (const p of artistsRaw) {
  const name = prop(p, 'Name')?.trim();
  if (!name) continue;
  artists.push(
    await enrich(
      {
        id: p.id.replace(/-/g, ''),
        name,
        created: p.created_time,
        tags: prop(p, 'Tags') || [],
        styles: prop(p, 'Painting Style') || [],
        place: (prop(p, 'Place') || '').trim(),
        era: [].concat(prop(p, 'Era') || []).join(', '),
        accent: prop(p, 'Accent colour', 'Accent color') || '',
        image: null,
      },
      p,
      'artist',
    ),
  );
}
const paintings = [];
for (const p of paintingsRaw) {
  const name = stripTags(prop(p, 'Name') || '').trim();
  if (!name) continue;
  paintings.push(
    await enrich(
      {
        id: p.id.replace(/-/g, ''),
        name,
        painter: (prop(p, 'Painter') || '').trim(),
        year: prop(p, 'Year') ?? null,
        created: p.created_time,
        accent: prop(p, 'Accent colour', 'Accent color') || '',
        image: null,
      },
      p,
      'painting',
    ),
  );
}

// The main page: the numbered movements list, the Articles links, and the "others" section.
const top = await children(cfg.rootPage);
const flat = [];
async function walk(blocks) {
  for (const b of blocks) {
    flat.push(b);
    if (['column_list', 'column'].includes(b.type) && b.has_children) await walk(await children(b.id));
  }
}
await walk(top);

const movements = [];
let section = '';
const reading = [];
const elsewhere = [];
let quote = null;
let pendingTitle = '';
for (const b of flat) {
  const v = b[b.type] || {};
  if (b.type.startsWith('heading_')) {
    const h = plain(v.rich_text).toLowerCase();
    if (b.type === 'heading_2') section = h.includes('movement') ? 'movements' : h.includes('article') ? 'reading' : h.includes('other') ? 'others' : section;
    if (b.type === 'heading_3') pendingTitle = plain(v.rich_text);
    continue;
  }
  if (section === 'movements' && b.type === 'numbered_list_item') {
    const m = { text: plain(v.rich_text), link: null, page: null, note: '' };
    m.link = (v.rich_text || []).map((t) => t.href).find(Boolean) || (/https?:\/\/\S+/.exec(m.text) || [])[0] || null;
    if (b.has_children) {
      for (const c of await children(b.id)) {
        if (c.type === 'bookmark') m.link ||= c.bookmark.url;
        if (c.type === 'child_page') m.page = { title: c.child_page.title.trim(), html: await blocksToHtml(await children(c.id), `movement-${m.text}`) };
        if (c.type === 'toggle') {
          const inner = await children(c.id);
          const sub = inner.find((x) => x.type === 'child_page');
          if (sub) m.page = { title: sub.child_page.title.trim(), html: await blocksToHtml(await children(sub.id), `movement-${m.text}`) };
          m.note = [plain(c.toggle.rich_text), ...inner.filter((x) => x.type === 'paragraph').map((x) => plain(x.paragraph.rich_text))].filter(Boolean).join(' ');
        }
      }
    }
    movements.push(m);
  }
  if (section === 'reading' || section === 'others') {
    if (b.type === 'paragraph' && plain(v.rich_text).trim()) pendingTitle = plain(v.rich_text).trim();
    if (b.type === 'bookmark') {
      (section === 'reading' ? reading : elsewhere).push({ title: pendingTitle.replace(/[!🤯]+/gu, '').trim() || v.url, url: v.url });
      pendingTitle = '';
    }
    if (b.type === 'quote' && !quote) {
      const text = plain(v.rich_text);
      const by = /sculptor\s+([^,.]+?)\s+once/i.exec(text)?.[1] || '';
      const q = /[“"](.+?)[”"]/.exec(text)?.[1] || text;
      quote = { text: q.replace(/[,.]\s*$/, '.'), by };
    }
  }
}

const out = { source: 'notion', fetchedAt: new Date().toISOString(), artists, paintings, movements, reading, elsewhere, quote };
fs.writeFileSync(path.join(ROOT, 'data/notion.json'), JSON.stringify(out, null, 1));
console.log(`Wrote data/notion.json: ${artists.length} artists, ${paintings.length} paintings, ${movements.length} movements.`);
