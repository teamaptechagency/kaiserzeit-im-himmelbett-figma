// Walk the IR and emit one HTML file per route per language, plus a single
// shared stylesheet. Every element gets a stable data-kz-el number so the
// override layer can address it without the markup ever being edited again.
import fs from 'node:fs';
import path from 'node:path';
import { fillsToCss, effectsToCss, textToCss, layoutToCss, radiusToCss, rgba, px, fontFamily, fontStyle } from './css.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.slice(1));
const IR = path.join(here, '..', 'build', 'ir');
const PUB = path.join(here, '..', 'public');

// route -> which frame to use on each canvas. Frames not listed here are
// components and alternates, not pages.
const ROUTES = [
  { url: 'index', title: 'KAISERZEIT im Himmelbett', nav: 'Home', slug: 'landing' },
  { url: 'apartments', title: 'Apartments', nav: 'Apartments', slug: 'apartments' },
  { url: 'residenz', title: 'Residenz', slug: 'apartments-residenz-2' },
  { url: 'nest-am-kanal', title: 'Nest am Kanal', slug: 'apartments-nest-am-kanal', fallback: 'apartments-residenz-2' },
  { url: 'about', title: 'About Us', nav: 'About', slug: 'about-us' },
  { url: 'contact', title: 'Contact', nav: 'Contact', slug: 'contact' },
  { url: 'ratings', title: 'Ratings', nav: 'Reviews', slug: 'ratings' },
  { url: 'reviews', title: 'Guest Reviews', slug: 'apartments-review' },
  { url: 'booking', title: 'Booking', slug: 'booking' },
  { url: 'booking-payment', title: 'Payment', slug: 'booking-payments' },
  { url: 'booking-confirmed', title: 'Booking confirmed', slug: 'booking-successful' },
  { url: 'booking-signed-in', title: 'Booking', slug: 'booking-logged-in' },
  { url: 'sign-in', title: 'Sign in', slug: 'booking-sign-in' },
  { url: 'sign-up', title: 'Sign up', slug: 'booking-sign-ip' },
  { url: 'forgot-password', title: 'Reset password', slug: 'booking-sign-in-forgot-password-2' },
  { url: 'my-bookings', title: 'Your Bookings', slug: 'your-bookings' },
];

const LANGS = [
  { id: 'en', canvas: 'en', dir: '' },
  { id: 'de', canvas: 'de', dir: 'de' },
];

const assets = {
  img: JSON.parse(fs.readFileSync(path.join(IR, 'images.json'), 'utf8')),
  video: fs.existsSync(path.join(IR, 'videos.json')) ? JSON.parse(fs.readFileSync(path.join(IR, 'videos.json'), 'utf8')) : {},
};
const { manifest } = JSON.parse(fs.readFileSync(path.join(IR, 'manifest.json'), 'utf8'));
const has = (canvas, slug) => manifest.some(m => m.page === canvas && m.slug === slug);
const load = (canvas, slug) => JSON.parse(fs.readFileSync(path.join(IR, canvas, slug + '.json'), 'utf8'));

// --- stylesheet ------------------------------------------------------------

const classes = new Map();
function cls(decls) {
  const body = Object.entries(decls)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}:${v}`)
    .sort()
    .join(';');
  if (!body) return '';
  if (!classes.has(body)) classes.set(body, 'k' + classes.size.toString(36));
  return classes.get(body);
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => esc(s).replace(/"/g, '&quot;');

const fontsUsed = new Set();

// --- one node --------------------------------------------------------------

function heading(size, state) {
  if (size >= 44 && !state.h1) { state.h1 = true; return 'h1'; }
  if (size >= 40) return 'h2';
  if (size >= 28) return 'h3';
  if (size >= 20) return 'h4';
  return 'p';
}

function textContent(t) {
  const chars = t.chars || '';
  if (!t.runs || !t.runs.length) return esc(chars);
  let out = '', at = 0;
  for (const r of t.runs) {
    if (r.start > at) out += esc(chars.slice(at, r.start));
    const c = cls(textToCss(r.style));
    const inner = esc(chars.slice(r.start, r.end));
    out += c ? `<span class="${c}">${inner}</span>` : inner;
    if (r.style && r.style.family) fontsUsed.add(r.style.family);
    at = r.end;
  }
  if (at < chars.length) out += esc(chars.slice(at));
  return out;
}

function svgFor(n) {
  const w = n.w || 1, h = n.h || 1;
  const parts = [];
  let defs = '';
  let gi = 0;
  const paintFor = list => {
    const solid = (list || []).find(f => f.type === 'SOLID');
    if (solid) return rgba(solid.color, solid.opacity);
    const grad = (list || []).find(f => f.type && f.type.startsWith('GRADIENT'));
    if (grad) {
      const id = `g${n.id.replace(/[^0-9]/g, '')}_${gi++}`;
      const st = (grad.stops || []).map(s => `<stop offset="${Math.round(s.pos * 1000) / 1000}" stop-color="${rgba(s.color, grad.opacity)}"/>`).join('');
      defs += `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0">${st}</linearGradient>`;
      return `url(#${id})`;
    }
    return 'currentColor';
  };
  const fillPaint = paintFor(n.fills);
  const strokePaint = paintFor(n.strokes);
  for (const p of n.paths || []) {
    const paint = p.kind === 'stroke' ? strokePaint : fillPaint;
    const rule = p.rule === 'evenodd' ? ' fill-rule="evenodd" clip-rule="evenodd"' : '';
    parts.push(`<path d="${p.d}" fill="${paint}"${rule}/>`);
  }
  if (!parts.length) return '';
  return `<svg class="kz-svg" viewBox="0 0 ${px(w).slice(0, -2)} ${px(h).slice(0, -2)}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${defs ? `<defs>${defs}</defs>` : ''}${parts.join('')}</svg>`;
}

const VECTORY = new Set(['VECTOR', 'LINE', 'STAR', 'REGULAR_POLYGON']);

function render(n, parentLayout, ctx, isRoot) {
  const decls = {};
  const isText = n.type === 'TEXT' && n.text;

  // --- box -----------------------------------------------------------------
  if (isRoot) {
    // The frame's own transform is its position on the Figma canvas, which is
    // meaningless here — the screen starts at the origin.
    decls.position = 'relative';
  } else if (!parentLayout) {
    decls.position = 'absolute';
    decls.left = px(n.x);
    decls.top = px(n.y);
  } else {
    decls.position = 'relative';
    decls['flex-shrink'] = '0';   // Figma children keep their size by default
    if (n.grow) { decls['flex-grow'] = String(n.grow); decls['flex-basis'] = '0'; }
    if (n.alignSelf === 'STRETCH') decls['align-self'] = 'stretch';
    else if (n.alignSelf === 'CENTER') decls['align-self'] = 'center';
    else if (n.alignSelf === 'MAX') decls['align-self'] = 'flex-end';
  }

  const stretchCross = n.alignSelf === 'STRETCH' && parentLayout;
  const crossIsWidth = parentLayout && parentLayout.mode === 'VERTICAL';
  if (isText) {
    // Browsers measure text differently from Figma, so pin only the axis the
    // designer pinned and let the other one grow rather than clip.
    const fixedW = n.text.autoResize !== 'WIDTH_AND_HEIGHT';
    if (fixedW && !(stretchCross && crossIsWidth)) decls.width = px(n.w);
    // Take Figma's measured height as the layout height. Letting the box grow
    // to fit the browser's own wrapping shifts nothing in an absolute layout
    // but pushes a paragraph straight over the buttons beneath it; keeping the
    // designed height means a rare extra line spills instead of moving things.
    decls.height = px(n.h);
    decls.overflow = 'visible';
    decls['white-space'] = fixedW ? 'pre-wrap' : 'pre';
  } else {
    if (!(stretchCross && crossIsWidth)) decls.width = px(n.w);
    if (!(stretchCross && !crossIsWidth)) decls.height = px(n.h);
  }
  if (n.grow) delete decls[parentLayout && parentLayout.mode === 'VERTICAL' ? 'height' : 'width'];
  if (n.minSize) { if (n.minSize[0]) decls['min-width'] = px(n.minSize[0]); if (n.minSize[1]) decls['min-height'] = px(n.minSize[1]); }
  if (n.maxSize) { if (n.maxSize[0]) decls['max-width'] = px(n.maxSize[0]); if (n.maxSize[1]) decls['max-height'] = px(n.maxSize[1]); }

  if (n.matrix) {
    const [a, b, c, d] = n.matrix;
    decls.transform = `matrix(${a},${c},${b},${d},0,0)`;
    decls['transform-origin'] = '0 0';
  }
  if (n.opacity !== undefined) decls.opacity = String(n.opacity);
  if (n.blend) decls['mix-blend-mode'] = n.blend.toLowerCase().replace(/_/g, '-');
  if (n.clip) decls.overflow = 'hidden';

  // --- paint ---------------------------------------------------------------
  // Rectangles and ellipses are boxes, not artwork: as divs they keep their
  // photo fills, radii and shadows. Only real vector artwork becomes SVG.
  const imageFill = (n.fills || []).find(f => f.type === 'IMAGE' || f.type === 'VIDEO');
  const isVector = VECTORY.has(n.type) && !imageFill;
  const onlyImage = imageFill && n.fills.length === 1;
  // On a text node the fill is the glyph colour, not a background — textToCss
  // handles it. Painting it here turns every line into a solid bar.
  if (!isVector && !isText) {
    // A lone photo becomes a real <img> so it can lazy-load; anything layered
    // stays a background so the stacking order survives.
    Object.assign(decls, fillsToCss(onlyImage ? [] : n.fills, assets));
  }
  Object.assign(decls, effectsToCss(n.effects, n.strokes, n.strokeWeight, n.strokeAlign));
  if (n.borderWeights && (n.strokes || []).length) {
    const solid = n.strokes.find(s => s.type === 'SOLID');
    const c = rgba(solid.color, solid.opacity);
    const [t, r, b, l] = n.borderWeights;
    delete decls['box-shadow'];
    if (t) decls['border-top'] = `${px(t)} solid ${c}`;
    if (r) decls['border-right'] = `${px(r)} solid ${c}`;
    if (b) decls['border-bottom'] = `${px(b)} solid ${c}`;
    if (l) decls['border-left'] = `${px(l)} solid ${c}`;
    decls['box-sizing'] = 'border-box';
  }
  const rad = radiusToCss(n.radius);
  if (rad) decls['border-radius'] = rad;
  if (n.type === 'ELLIPSE') decls['border-radius'] = '50%';

  Object.assign(decls, layoutToCss(n.layout));
  if (isText) Object.assign(decls, textToCss(n.text.style));
  if (isText && n.text.align) decls['text-align'] = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[n.text.align] || 'left';
  if (isText && n.text.valign) {
    decls.display = 'flex';
    decls['flex-direction'] = 'column';
    decls['justify-content'] = n.text.valign === 'CENTER' ? 'center' : 'flex-end';
  }
  if (isText && n.text.style && n.text.style.family) fontsUsed.add(n.text.style.family);

  // --- element -------------------------------------------------------------
  const el = ctx.nextId();
  const c = cls(decls);
  const attrs = [c && `class="${c}"`, `data-kz-el="${el}"`].filter(Boolean);
  // The design places the WhatsApp button once, partway down the hero, so it
  // scrolls away. Tag it so the stylesheet can pin it to the corner instead.
  if (/^Button_Floating/i.test(n.name || '')) attrs.push('data-kz-role="float"');

  let tag = 'div';
  let inner = '';
  if (isText) {
    tag = heading((n.text.style && n.text.style.size) || 0, ctx);
    inner = textContent(n.text);
  } else if (isVector) {
    inner = svgFor(n);
    if (!inner) return '';
  } else if (onlyImage) {
    const fit = { FILL: 'cover', FIT: 'contain', STRETCH: 'fill', TILE: 'none' }[imageFill.scaleMode] || 'cover';
    const op = imageFill.opacity !== undefined && imageFill.opacity !== 1 ? `;opacity:${imageFill.opacity}` : '';
    const poster = assets.img[imageFill.image];
    if (imageFill.type === 'VIDEO' && assets.video[imageFill.video]) {
      inner = `<video class="kz-fill" style="object-fit:${fit}${op}" autoplay muted loop playsinline preload="metadata"`
        + (poster ? ` poster="/assets/img/${poster}"` : '')
        + `><source src="/assets/video/${assets.video[imageFill.video]}" type="video/mp4"></video>`;
    } else if (poster) {
      inner = `<img class="kz-fill" style="object-fit:${fit}${op}" src="/assets/img/${poster}" alt="" loading="lazy" decoding="async">`;
    }
  }

  if (n.children) {
    for (const child of n.children) inner += render(child, n.layout, ctx);
  }

  if (n.linkTo && ctx.linkFor(n.linkTo)) {
    tag = 'a';
    attrs.push(`href="${escAttr(ctx.linkFor(n.linkTo))}"`);
  }
  return `<${tag} ${attrs.join(' ')}>${inner}</${tag}>`;
}

// --- page ------------------------------------------------------------------

const SHELL = (opts) => `<!doctype html>
<html lang="${opts.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escAttr(opts.title)}</title>
<meta name="description" content="${escAttr(opts.description)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/screen.css">
<link rel="stylesheet" href="/overrides.css">
</head>
<body data-kz-page="${escAttr(opts.page)}" data-kz-lang="${opts.lang}"${opts.hasMobile ? ' data-kz-has-mobile' : ''}>
${opts.body}
<script src="/store.js"></script>
<script src="/site.js"></script>
</body>
</html>
`;

function screenHtml(ir, form, ctx) {
  ctx.h1 = false;
  const body = render(ir, null, ctx, true);
  return `<div class="kz-viewport" data-form="${form}" style="--kz-w:${ir.w}px;--kz-h:${ir.h}px">${body}</div>`;
}

// --- build -----------------------------------------------------------------

fs.mkdirSync(PUB, { recursive: true });
const pages = [];
let skipped = [];
let borrowed = [];

for (const lang of LANGS) {
  const outDir = lang.dir ? path.join(PUB, lang.dir) : PUB;
  fs.mkdirSync(outDir, { recursive: true });
  const base = lang.dir ? '../' : '';

  for (const route of ROUTES) {
    let canvas = lang.canvas;
    let slug = has(canvas, route.slug) ? route.slug : (route.fallback && has(canvas, route.fallback) ? route.fallback : null);
    // The German canvas is missing a screen or two. Better to show the English
    // one at the right URL than to break the language switch with a 404.
    if (!slug && has('en', route.slug)) { canvas = 'en'; slug = route.slug; borrowed.push(`${lang.id}/${route.url}`); }
    if (!slug) { skipped.push(`${lang.id}/${route.url} (no ${route.slug})`); continue; }

    const ctx = {
      n: 0,
      nextId() { return ++this.n; },
      linkFor: () => null,   // prototype targets are resolved by site.js, not baked in
      h1: false,
    };
    let body = screenHtml(load(canvas, slug), 'desktop', ctx);

    // The mobile canvas is drawn in English only; German pages reuse the layout
    // and site.js swaps the wording from the German desktop screen.
    const mobileSlug = has('mobile', route.slug) ? route.slug : (route.fallback && has('mobile', route.fallback) ? route.fallback : null);
    if (mobileSlug) body += screenHtml(load('mobile', mobileSlug), 'mobile', ctx);

    const file = path.join(outDir, route.url + '.html');
    fs.writeFileSync(file, SHELL({
      lang: lang.id,
      title: route.url === 'index' ? route.title : `${route.title} — KAISERZEIT im Himmelbett`,
      description: 'Premium holiday apartments in Leipzig with subtle imperial character.',
      page: route.url,
      base,
      hasMobile: !!mobileSlug,
      body,
    }));
    pages.push({ lang: lang.id, url: route.url, slug, mobile: mobileSlug || null, elements: ctx.n, bytes: fs.statSync(file).size });
  }
}

// --- stylesheet + fonts ----------------------------------------------------

const RESET = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#141210;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
h1,h2,h3,h4,p{margin:0;font-size:inherit;font-weight:inherit}
a{color:inherit;text-decoration:none}
img,video,svg{display:block;max-width:none}
.kz-fill{position:absolute;inset:0;width:100%;height:100%}
.kz-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.kz-viewport{position:relative;width:var(--kz-w);height:var(--kz-h);margin:0 auto;transform-origin:top center}
.kz-viewport>[data-kz-el]{position:relative}
/* The WhatsApp button follows the page instead of sitting where the design
   parked it, and loses its drop shadow so it reads flat against the photo. */
[data-kz-role="float"]{
  position:fixed !important;
  left:auto !important; top:auto !important;
  right:28px; bottom:28px;
  z-index:900;
  box-shadow:none !important;
}
@media (max-width:899px){ [data-kz-role="float"]{right:16px;bottom:16px} }
[data-form="mobile"]{display:none}
/* Only swap to the phone design on pages the designer drew one for; the rest
   keep the desktop screen, scaled down, rather than going blank. */
@media (max-width:899px){
  body[data-kz-has-mobile] [data-form="desktop"]{display:none}
  body[data-kz-has-mobile] [data-form="mobile"]{display:block}
}
`;

const sheet = RESET + [...classes].map(([body, name]) => `.${name}{${body}}`).join('\n');
fs.writeFileSync(path.join(PUB, 'screen.css'), sheet);

const GOOGLE = new Map([
  ['Lato', 'Lato:ital,wght@0,300;0,400;0,700;0,900;1,400;1,700'],
  ['Playfair Display', 'Playfair+Display:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400'],
  ['Playfair', 'Playfair:ital,wght@0,400;0,500;0,600;0,700;1,400'],
  ['PT Serif', 'PT+Serif:ital,wght@0,400;0,700;1,400'],
  ['Inter', 'Inter:wght@300;400;500;600;700'],
  ['IBM Plex Sans', 'IBM+Plex+Sans:wght@400;500;600;700'],
  ['Abel', 'Abel'],
  ['Geist', 'Geist:wght@300;400;500;600;700'],
  ['EB Garamond', 'EB+Garamond:ital,wght@0,400;0,500;0,600;1,400'],
]);
const families = [...fontsUsed].filter(f => GOOGLE.has(f)).map(f => GOOGLE.get(f));
const missing = [...fontsUsed].filter(f => !GOOGLE.has(f));
fs.writeFileSync(path.join(PUB, 'fonts.css'),
  `@import url("https://fonts.googleapis.com/css2?${families.map(f => 'family=' + f).join('&')}&display=swap");\n`);

if (!fs.existsSync(path.join(PUB, 'overrides.css'))) fs.writeFileSync(path.join(PUB, 'overrides.css'), '/* corrections that must not go into the generated files */\n');
fs.writeFileSync(path.join(IR, 'pages.json'), JSON.stringify({ pages, routes: ROUTES, langs: LANGS.map(l => l.id) }, null, 1));
// The editor's page picker: links are inert while editing, so this is how the
// client moves between screens.
fs.writeFileSync(path.join(PUB, 'pages.json'), JSON.stringify(ROUTES.map(r => ({ url: r.url, title: r.title })), null, 1));

const total = pages.reduce((a, p) => a + p.bytes, 0);
console.error(`${pages.length} pages, ${classes.size} css classes, ${(fs.statSync(path.join(PUB, 'screen.css')).size / 1024).toFixed(0)} KB stylesheet`);
console.error(`html total ${(total / 1024).toFixed(0)} KB, largest ${(Math.max(...pages.map(p => p.bytes)) / 1024).toFixed(0)} KB`);
console.error(`fonts: ${[...fontsUsed].join(', ')}`);
if (missing.length) console.error(`!! not on Google Fonts, falling back: ${missing.join(', ')}`);
if (borrowed.length) console.error(`   using the English screen for: ${borrowed.join(', ')}`);
if (skipped.length) console.error(`!! skipped: ${skipped.join('; ')}`);
