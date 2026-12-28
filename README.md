# The Art and the Artist

A static website built from the Notion page **The Art and the Artist**. Notion stays the place you write; the site rebuilds itself from it every night.

## Pages

- **Home**: painting or artist of the day (rotates daily, alternating painting and artist), search, Browse by, Recently added, a timeline teaser and the reading list.
- **Index** (`catalogue.html`): every artist, painting and movement, with search, filters (Who, Style, Where from your Notion columns) and sorting.
- **Timeline**: the movements from the Renaissance to today, alternating left and right along a centre line on every screen size.
- **Language of art** (`language.html`): the terms under "The language of art" in Notion, linked to the paintings they mention.
- A page for each artist, painting and movement.

## How it stays up to date

A scheduled Claude task reads Notion with the Notion connector every few days, updates `data/notion.json` and `photos/`, and pushes (see `CLAUDE.md`). Each push, and a nightly run, rebuilds the site. The steps below also work with a `NOTION_TOKEN` secret instead.


1. `scripts/fetch-notion.mjs` reads Notion through the official API (read only; it never edits Notion) and writes `data/notion.json`. It also downloads pictures into `public/img/`.
2. `scripts/build.mjs` turns that into plain HTML in `dist/`.
3. `.github/workflows/deploy.yml` runs both every night at 06:00 India time, on every push, and when you press **Run workflow**, then publishes to GitHub Pages.

Without a `NOTION_TOKEN` the fetch step keeps the snapshot in `data/notion.json`, so the site always builds.

## What Notion columns are read

| Database | Column | Used for |
| --- | --- | --- |
| Artists/Painters/Photographers | Name, Tags, Painting Style, Place, Era | Cards, filters, timeline placement |
| Famous Paintings | Name, Painter, Year | Paintings list, linked to the artist by name |
| Both (optional) | **Image** (files) | The picture. Without one, a Wikipedia picture is used, else a colour plate |
| Both (optional) | **Accent colour** (text, e.g. `#002FA7`) | The day's accent colour when this is the pick |
| Both (optional) | **Show on site** (checkbox) | Once the column exists, unticked rows stay private |
| Page body | | Text on the artist or painting page |

Movements come from the numbered list on the main page (and their sub-pages). Their order and dates on the timeline live in `config/movements.json`; a movement you add in Notion that isn't listed there still appears, placed by any year in its text. Colours and Wikipedia article names for existing items are in `config/overrides.json`.

## Run it locally

```sh
npm install
NOTION_TOKEN=secret_xxx npm run all   # or just: npm run build (uses the snapshot)
npm run serve
```

## One-time setup

1. Notion: create an internal integration at <https://www.notion.so/profile/integrations> with **Read content** only, copy its secret, and on the page **The Art and the Artist** open ••• → Connections and add it.
2. GitHub: add the secret as `NOTION_TOKEN` under Settings → Secrets and variables → Actions, and set Settings → Pages → Source to **GitHub Actions**.
