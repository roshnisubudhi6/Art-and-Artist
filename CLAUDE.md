# The Art and the Artist — how to update this site

Roshni's art notebook website, served by GitHub Pages at https://artandtheartist.roshnisubudhi.com/.
Roshni writes in Notion; a scheduled Claude sync copies her Notion content into `data/notion.json`
and pushes it. The GitHub Actions workflow (`.github/workflows/deploy.yml`) then builds and
publishes the site on every push and every night.

## Files
- `data/notion.json` — the site's copy of Notion. The sync rebuilds it.
- `data/humour.json` — the "Art humour" page (`humour.html`), also used for its home teaser and the
  links on artist pages. The sync may add to it (step 3a) but never removes or rewrites entries.
- `data/language.json` — the "Language of art" page (`language.html`). The sync rebuilds it from the
  "The language of art" section of the Notion page (step 3b).
- `data/labelled.json` — paintings with a labelled "Who's who" picture, matched by Notion page id.
  Not in Notion: don't change it or its pictures in a sync.
- `photos/` — pictures taken from Notion, JPEG, longest side 1400px, quality ~78, named
  `<artist-or-painting-slug>.jpg` (slug = lowercase name, accents removed, hyphens).
- `config/movements.json` — timeline order, dates and one-line ideas. Add a stop here only when
  Roshni adds a new movement to her Notion list and it has no stop yet (see step 4).
- `config/overrides.json` — accent colours and Wikipedia article names. Don't change it in a sync.
- `scripts/build.mjs` builds `dist/`. `scripts/fetch-notion.mjs` adds Wikipedia pictures in CI.
  Don't change code, styles or the design in a sync unless Roshni asks.

## Notion source (read only — never edit, add to or delete anything in Notion)
- Page "The Art and the Artist": `cc4b0cfdfc624aff9a69bce5363b2a6f`.
- Artists/Painters/Photographers: `collection://57ffea57-1975-4ccf-b00b-df875b78c5a8`
  (Name, Tags, Painting Style, Place, Era; optional Image, Accent colour, Show on site).
- Famous Paintings: `collection://6ab6d8d2-794f-44fb-a43e-34427de2f7ca`
  (Name, Painter, Year; optional Image, Accent colour, Show on site).
- On the page itself: the numbered list under "List of Famous Art and Art Movements" (each item,
  its link, its toggle note and its sub-page), the "Articles" links, the toggles under
  "The language of art", and the "others" section (the quote and the links).

## data/notion.json format
```json
{"source":"notion","fetchedAt":"<ISO time of this sync>",
 "artists":[{"id":"<page id, no dashes>","name":"","created":"<Notion created time>",
   "tags":[],"styles":[],"place":"","era":"","notion":"https://www.notion.so/<id>",
   "accent":"<Accent colour or ''>","image":null,"body":"<page body as simple HTML or ''>"}],
 "paintings":[{"id":"","name":"","painter":"","year":1931,"created":"","notion":"",
   "accent":"","image":null,"body":""}],
 "movements":[{"text":"Fauve Movement","link":null,"note":"","page":{"title":"About Fauvism","html":"<p>…</p>"}}],
 "reading":[{"title":"","url":""}],
 "elsewhere":[{"title":"","url":""}],
 "quote":{"text":"","by":""}}
```
- Keep Notion's text as Roshni wrote it (spelling included). Strip HTML tags from names.
- `body` / `page.html`: Notion page content as simple HTML (`<p>`, `<b>`, `<i>`, `<u>`, `<mark>`,
  `<a href>`, `<ul>/<ol>/<li>`, `<h3>`, `<blockquote>`, `<br>`). No scripts, styles or iframes.
- `image`: `null`, or `{"src":"photos/<slug>.jpg"}` when the row has an Image (or the page has a
  cover). Download it right away (signed URLs expire), resize, save to `photos/`.
- `pageImage` (optional): when the row has no Image column and no cover, the first picture pasted
  inside the Notion page. It is used only if Wikipedia has no picture either. Look at the picture
  first (`notion-get-file-content` shows it) and use it only if it really shows that artist or work.
  For a file uploaded to Notion (`notion-file-block://…`), `notion-get-file-content` saves it under
  `/tmp/claude-tool-results/`; convert it to JPEG (crop off screenshot buttons or overlays), save it to
  `photos/<slug>.jpg` and set `"pageImage":"photos/<slug>.jpg"`. For a pasted web image (`![](https://…)`),
  set `"pageImage"` to its address; the build downloads it. Keep an existing `pageImage`.
- Rows with a "Show on site" checkbox that is unticked are left out. Rows without the column stay in.

## Sync steps
1. Read both data sources (all rows), the main page, and the movement sub-pages with the Notion
   connector. Fetch each artist and painting page whose content you don't have yet, or whose
   Notion last-edited time is newer than `fetchedAt`, for its body and Image.
2. Rebuild `data/notion.json` from Notion in the format above: Notion is the source of truth, so
   new rows are added, edited rows updated and deleted rows removed. Keep an existing `image`
   and `body` when Notion's page hasn't changed. Set `source` to `"notion"` and `fetchedAt` to now.
3. New Image in Notion → save to `photos/`. Never delete a file from `photos/`; mention unused ones.
3a. Pictures in the "others" section: each `data/humour.json` item's `id` is the Notion image block
   id (no dashes). If an image there has no item yet and is clearly a cartoon or joke about art, add
   one at the top with `id`, `title`, `caption`, `image`, `alt`, `credit`, `creditUrl`, `creditNote`,
   `artists` (names as in Notion) and `accent`. Crop away any screenshot or tweet around the
   picture and save it to `photos/`. Fill `credit` only when a source names the original artist;
   otherwise leave it `""` and say so. If it isn't clearly art humour, leave it out and mention it.
3b. Rebuild `data/language.json` from the toggles under "The language of art", in Notion's order:
   `{"terms":[{"title":"<toggle heading>","html":"<its text as simple HTML, or ''>",
   "image":{"src":"photos/<slug>.jpg","alt":"<what it shows>"}}]}`. Leave `image` out when the toggle
   has no picture; keep the existing one when the picture hasn't changed. Keep her wording and
   spelling. The build itself links each term to the paintings its text names.
4. A new movement in the Notion list that matches no stop in `config/movements.json` still shows
   on the timeline (placed by any year in its text). Only if its era is clear, add a stop with
   `id`, `name`, `years`, `start`, a one-line `idea` and `match` words, in date order, and say so.
5. Check: `node scripts/build.mjs` runs without errors, and open `dist/index.html`,
   `dist/catalogue.html`, `dist/timeline.html`, `dist/language.html` and `dist/humour.html` in a headless browser with no script errors.
   Don't commit `dist/`.
6. Commit with a message listing what changed (e.g. "Add Yves Klein; 1 painting, 2 photos") and
   push to `main`. If nothing changed apart from `fetchedAt`, don't commit.
   **Commit author:** always commit as Roshni, never as "Claude" or `noreply@anthropic.com`:
   `git -c user.name="Roshni Subudhi" -c user.email="272141676+roshnisubudhi6@users.noreply.github.com" commit ...`
   Keep the `Co-Authored-By: Claude ...` trailer at the end of the message.
7. After the push, check that the "Build and publish" workflow run for that commit succeeded.
