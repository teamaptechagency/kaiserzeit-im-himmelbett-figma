# KAISERZEIT im Himmelbett

The website, generated from the Figma design file and wrapped in a layer that
lets the client fill in their own photos, wording and section backgrounds on a
real URL — with everything they change coming back into this repo.

16 routes in English and German, plus the phone designs, built from
`Kaiserzeit.fig` (13 canvases, ~84,500 nodes, 1 GB).

---

## The one rule

**The generated files under `public/` are never hand-edited.** Re-run `npm run
generate` and they are replaced wholesale. Every client change is an *override* applied at
runtime and stored server-side, so a new drop from the designer is a rebuild
rather than a merge, and the client's work is never entangled with markup.

---

## Regenerating from the .fig

```bash
npm install && npm run generate
```

Four steps, each runnable on its own:

| Step | What it does |
|---|---|
| `tools/extract.mjs` | Decodes the `.fig` and writes a per-screen IR under `build/ir/` |
| `tools/assets.mjs` | Pulls the referenced photos and the hero clip out of the archive |
| `tools/optimize.mjs` | Resizes photos to what the design draws them at; transcodes the video |
| `tools/render.mjs` | Emits the HTML and one shared stylesheet into `public/` |

The decoder is in `tools/figkiwi.mjs`. A `.fig` is a ZIP holding `canvas.fig`,
which is `fig-kiwi` — a kiwi-encoded document behind a schema block. In current
files the document block is **zstd**, not deflate, which is where parsers that
assume deflate stop.

Assets: 218 MB of camera-resolution originals become **8.8 MB** of WebP, and a
24 MB 4K hero clip becomes **2.0 MB** of 1080p H.264. `optimize.mjs` needs
`ffmpeg` for the video; without it the clip ships unchanged and everything else
still works.

### What the extractor has to get right

- **Instances carry no children.** All 1,197 of them are expanded from their
  symbol.
- **Overrides address nodes by `overrideKey`, not by guid.** A local copy of a
  component has fresh guids but keeps the original's keys — miss this and every
  nav item reads "Home".
- **The transform's linear part matters.** A mirrored rectangle stores
  `m00 = -1` with its translate pointing at the far corner; drop the flip and
  the box lands a full width off-screen, taking the section background with it.
- **A paint's own `opacity` multiplies its colour's alpha.** Ignore it and a
  20% tint becomes an opaque slab over the hero.
- **A text node's fill is the glyph colour**, not a background.

### How the design becomes layout

Auto-layout frames become flexbox; everything else is absolutely positioned at
the coordinates Figma recorded. The design is fixed-width, so each screen is
drawn at its native size (1440 desktop, 390 phone) and scaled to the window.
Text boxes keep the height Figma measured — letting them grow to the browser's
own wrapping would push a paragraph over the buttons beneath it — and the few
blocks that need marginally more room are nudged down in size at runtime
instead of spilling.

---

## What the client can do

Click **Edit** in the bottom-left corner and enter the key. The browser
remembers it, so from then on the site is editable from its ordinary public URL.
`?edit=1` opens the prompt directly. Anyone without the key sees a normal
read-only site, so the same link can be shared for review.

| | How |
|---|---|
| **Copy** | Double-click any wording, type, press Enter |
| **Photos** | Click or drop an image onto any photo |
| **Backgrounds** | Click a section: colour, a dark or light overlay with adjustable strength, photo opacity, or a new background image |
| **Comments** | Click anywhere to drop a pin, with replies, resolve and delete |

The toolbar follows the site's own DE/EN switch. Links are inert while editing —
link wording is editable text, so a stray click would otherwise navigate away
mid-edit — and the page picker in the toolbar is how you move around instead.
`hrefs` are never rewritten.

### How changes are keyed

| Kind | Key |
|---|---|
| Copy | `page \| language \| the original wording` |
| Backgrounds | `page \| element number` |
| Photos | `page-elementnumber` |
| Comments | generated id, anchored to an element plus a fraction of its box |

Keying copy on the wording the design shipped with — captured before anything
is applied — means an edit survives the designer reordering a page, the same
wording in the desktop header and the phone menu changes together, and a German
edit cannot leak into English.

Style values are validated **server-side**, both the key and the value: they are
interpolated into a stylesheet every later visitor loads, so `/api/content`
accepts only a hex colour, a known overlay name, clamped numbers, an upload URL,
and a key of the shape `page|number`. A value like `red;} body{display:none} .x{`
is dropped rather than stored.

---

## Running it locally

```bash
npm run dev
```

<http://localhost:8788/?edit=1> — key `local`. This runs the real `api/`
handlers against a folder on disk instead of Vercel Blob, so uploading photos,
editing copy and setting backgrounds all behave exactly as they do in
production. Uploads land in `.local-store/`, which is gitignored.

## Checking it

```bash
npm run check
```

Opens all 32 pages in headless Chrome and reports what actually drew on each —
elements, text, images, failed requests. A handoff can list files it does not
ship; this is the check that catches seven blank screens before anyone quotes
the work.

```bash
KZ_NO_API=1 PORT=8799 npm run dev   # then: node tools/check.mjs http://localhost:8799
```

is the shape of a fresh clone with no backend at all. Both runs currently pass
32/32.

`node tools/shoot.mjs <url> <out.png> [width] [heightCap] [--clip=x,y,w,h]`
screenshots a page; `node tools/probe.mjs <url> "<js>"` evaluates an expression
in a real page and prints the result.

---

## Deploying

1. Import the repo into Vercel.
2. Add a **Blob** store (Storage → Create → Blob). This sets
   `BLOB_READ_WRITE_TOKEN` automatically.
3. Add an environment variable **`EDIT_KEY`** — any passphrase. It is the only
   thing between the internet and the upload endpoint.
4. Deploy.

There is **no build step**. The site in `public/` is generated and committed, so
Vercel installs `@vercel/blob` and publishes the folder. `npm run generate` is
deliberately not called `build`: Vercel runs a script by that name automatically,
and this one needs the 1 GB `.fig`, which is not in the repo.

Three serverless functions (`state`, `upload`, `content`), well inside the Hobby
plan's twelve-function cap. Adding an environment variable does not affect the
running deployment — redeploy, or it looks exactly like a broken feature.

## Getting the client's work back

```bash
powershell -ExecutionPolicy Bypass -File scripts\pull.ps1 -Site https://<your-site>.vercel.app
```

Downloads every uploaded photo into `public/assets/uploads/` and writes a
`state.json` beside them, rewriting URLs to local paths. From that point the
repo renders the client's final version with no backend at all — `store.js`
falls back to that file when `/api/state` is absent.

PowerShell rather than Node so it runs on a bare Windows machine. It decodes the
response from raw bytes because Windows PowerShell 5.1 assumes ISO-8859-1 when a
response carries no charset, which silently turns every `Jörg` into `JÃ¶rg`.

---

## Known limits

- **German phone screens.** The designer drew the phone layouts in English only,
  so German pages show the English phone design below 900px. The desktop screens
  are fully translated.
- **Three screens have no phone design at all** (`booking-signed-in`,
  `sign-up`, `forgot-password`). Those keep the desktop screen scaled down
  rather than going blank.
- **`/de/forgot-password` uses the English screen** — the German canvas has no
  forgot-password frame. Better than breaking the language switch with a 404.
- **`SF Pro` is not on Google Fonts** and falls back to the system UI stack; it
  is used on 17 nodes, all in the phone status bar.
- **Repeated wording on a page shares one key**, so editing "Check Availability"
  in one place changes every instance of it on that page. Usually what you want.
- **Two people editing at once can lose one change** — the copy and background
  overrides are one JSON document with read-modify-write. Comments are keyed by
  their own id and merge cleanly.
- Availability, payments and sign-in are the design's screens, not a working
  booking system.
