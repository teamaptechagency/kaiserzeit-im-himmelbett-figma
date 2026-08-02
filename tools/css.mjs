// Paint / effect / typography translation. Kept apart from the tree walk so
// the mapping decisions are all in one place and easy to check against Figma.

const px = v => (v === undefined || v === null ? undefined : `${Math.round(v * 100) / 100}px`);

/** `mult` is the paint's own opacity, which multiplies the colour's alpha.
 *  Ignoring it turns a 20% tint into an opaque slab over the photo. */
export const rgba = (c, mult) => {
  if (!c) return 'transparent';
  const m = mult === undefined || mult === null ? 1 : mult;
  const hexStr = typeof c === 'string' ? c : c.hex;
  const a = (typeof c === 'string' ? 1 : c.a) * m;
  if (a >= 1) return hexStr;
  const n = parseInt(hexStr.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.round(a * 1000) / 1000})`;
};

/** Figma's gradient transform maps the unit square onto the paint. Invert it to
 *  get the gradient's start and end in object-box space. */
function gradientLine(t) {
  if (!t) return { x1: 0, y1: 0.5, x2: 1, y2: 0.5 };
  const [a, b, c, d, e, f] = t;
  const det = a * e - b * d;
  if (!det) return { x1: 0, y1: 0.5, x2: 1, y2: 0.5 };
  const inv = (x, y) => ({
    x: (e * (x - c) - b * (y - f)) / det,
    y: (a * (y - f) - d * (x - c)) / det,
  });
  const p0 = inv(0, 0.5), p1 = inv(1, 0.5);
  return { x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y };
}

const stops = (list, mult) => (list || []).map(s => `${rgba(s.color, mult)} ${Math.round(s.pos * 1000) / 10}%`).join(',');

export function cssGradient(p) {
  const g = gradientLine(p.transform);
  if (p.type === 'GRADIENT_RADIAL' || p.type === 'GRADIENT_DIAMOND') {
    return `radial-gradient(${stops(p.stops, p.opacity)})`;
  }
  // CSS angles run clockwise from "to top"; the paint vector is in screen space.
  const angle = (Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI + 90;
  return `linear-gradient(${Math.round(angle * 10) / 10}deg,${stops(p.stops, p.opacity)})`;
}

const SCALE_MODE = { FILL: 'cover', FIT: 'contain', STRETCH: '100% 100%', TILE: 'auto' };

/** Fills become background layers. Figma paints index 0 first (bottom); CSS
 *  paints the first background-image on top, so the list is reversed. */
export function fillsToCss(fills, assets) {
  const out = {};
  if (!fills || !fills.length) return out;
  const layers = [];
  let base;
  for (const f of fills) {
    if (f.type === 'SOLID') {
      const c = rgba(f.color, f.opacity);
      // A solid under other layers is the background colour; over them it is a tint.
      if (layers.length) layers.push(`linear-gradient(${c},${c})`);
      else base = c;
    } else if (f.type === 'IMAGE' || f.type === 'VIDEO') {
      const file = assets.img[f.image];
      if (file) {
        layers.push(`url("/assets/img/${file}")`);
        const mode = SCALE_MODE[f.scaleMode] || 'cover';
        out['background-size'] = mode;
        out['background-position'] = 'center';
        if (f.scaleMode === 'TILE') out['background-repeat'] = 'repeat';
      }
    } else if (f.type && f.type.startsWith('GRADIENT')) {
      layers.push(cssGradient(f));
    }
  }
  if (base) out['background-color'] = base;
  if (layers.length) {
    out['background-image'] = layers.reverse().join(',');
    if (!out['background-repeat']) out['background-repeat'] = 'no-repeat';
  }
  return out;
}

export function effectsToCss(effects, strokes, strokeWeight, strokeAlign) {
  const shadows = [];
  const filters = [];
  let backdrop;
  for (const e of effects || []) {
    if (e.type === 'DROP_SHADOW') shadows.push(`${px(e.x)} ${px(e.y)} ${px(e.radius)} ${px(e.spread)} ${rgba(e.color)}`);
    else if (e.type === 'INNER_SHADOW') shadows.push(`inset ${px(e.x)} ${px(e.y)} ${px(e.radius)} ${px(e.spread)} ${rgba(e.color)}`);
    else if (e.type === 'LAYER_BLUR') filters.push(`blur(${px(e.radius / 2)})`);
    else if (e.type === 'BACKGROUND_BLUR') backdrop = `blur(${px(e.radius / 2)})`;
  }
  // An inset ring follows border-radius exactly and costs no layout, which a
  // real border would.
  const solid = (strokes || []).find(s => s.type === 'SOLID');
  if (solid && strokeWeight) {
    const c = rgba(solid.color, solid.opacity);
    shadows.push(strokeAlign === 'OUTSIDE' ? `0 0 0 ${px(strokeWeight)} ${c}` : `inset 0 0 0 ${px(strokeWeight)} ${c}`);
  }
  const out = {};
  if (shadows.length) out['box-shadow'] = shadows.join(',');
  if (filters.length) out.filter = filters.join(' ');
  if (backdrop) { out['backdrop-filter'] = backdrop; out['-webkit-backdrop-filter'] = backdrop; }
  return out;
}

const WEIGHT = {
  thin: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, book: 400, normal: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
};

export function fontStyle(style) {
  const s = (style || 'Regular').toLowerCase();
  const italic = /italic|oblique/.test(s);
  const key = s.replace(/italic|oblique/g, '').replace(/[^a-z]/g, '') || 'regular';
  return { weight: WEIGHT[key] || 400, italic };
}

// Families the design uses that are not on Google Fonts.
const STACK = {
  'SF Pro': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
};

export const fontFamily = family =>
  STACK[family] || `"${family}", ${/serif|playfair|garamond/i.test(family) ? 'Georgia, serif' : 'system-ui, sans-serif'}`;

export function textToCss(style) {
  const out = {};
  if (!style) return out;
  if (style.size) out['font-size'] = px(style.size);
  if (style.family) {
    out['font-family'] = fontFamily(style.family);
    const { weight, italic } = fontStyle(style.style);
    out['font-weight'] = String(weight);
    if (italic) out['font-style'] = 'italic';
  }
  if (style.lineHeight) {
    const { v, u } = style.lineHeight;
    if (u === 'PIXELS') out['line-height'] = px(v);
    else if (u === 'PERCENT') out['line-height'] = `${Math.round(v * 10) / 10}%`;
    else out['line-height'] = String(Math.round(v * 100) / 100);
  }
  if (style.tracking) {
    out['letter-spacing'] = style.tracking.u === 'PERCENT' ? `${style.tracking.v / 100}em` : px(style.tracking.v);
  }
  if (style.case === 'UPPER') out['text-transform'] = 'uppercase';
  else if (style.case === 'LOWER') out['text-transform'] = 'lowercase';
  else if (style.case === 'TITLE') out['text-transform'] = 'capitalize';
  if (style.decoration === 'UNDERLINE') out['text-decoration'] = 'underline';
  else if (style.decoration === 'STRIKETHROUGH') out['text-decoration'] = 'line-through';
  const fill = (style.fills || []).find(f => f.type === 'SOLID');
  if (fill) out.color = rgba(fill.color, fill.opacity);
  const grad = (style.fills || []).find(f => f.type && f.type.startsWith('GRADIENT'));
  if (grad) {
    out['background-image'] = cssGradient(grad);
    out['-webkit-background-clip'] = 'text';
    out['background-clip'] = 'text';
    out.color = 'transparent';
  }
  return out;
}

const JUSTIFY = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', SPACE_BETWEEN: 'space-between', SPACE_EVENLY: 'space-evenly' };
const ALIGN = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', STRETCH: 'stretch', BASELINE: 'baseline' };

export function layoutToCss(l) {
  const out = {};
  if (!l) return out;
  if (l.mode === 'GRID') {
    out.display = 'grid';
    const track = side => {
      const entries = (side && side.entries) || [];
      if (!entries.length) return undefined;
      return entries.map(e => {
        const s = e.trackSize && e.trackSize.maxSizing;
        if (!s) return 'auto';
        if (s.type === 'FLEX') return `${Math.round(s.value * 1000) / 1000}fr`;
        if (s.type === 'FIXED') return px(s.value);
        return 'auto';
      }).join(' ');
    };
    const cols = track(l.cols), rows = track(l.rows);
    if (cols) out['grid-template-columns'] = cols;
    if (rows) out['grid-template-rows'] = rows;
    if (l.gap) out['column-gap'] = px(l.gap);
    if (l.crossGap) out['row-gap'] = px(l.crossGap);
  } else {
    out.display = 'flex';
    out['flex-direction'] = l.mode === 'VERTICAL' ? 'column' : 'row';
    if (l.wrap === 'WRAP') out['flex-wrap'] = 'wrap';
    if (l.gap) out.gap = px(l.gap);
    if (l.justify) out['justify-content'] = JUSTIFY[l.justify] || 'flex-start';
    if (l.align) out['align-items'] = ALIGN[l.align] || 'flex-start';
  }
  if (l.pad) {
    const [t, r, b, ll] = l.pad;
    if (t || r || b || ll) out.padding = `${px(t)} ${px(r)} ${px(b)} ${px(ll)}`;
  }
  return out;
}

export const radiusToCss = r =>
  r === undefined ? undefined : Array.isArray(r) ? r.map(v => px(v)).join(' ') : px(r);

export { px };
