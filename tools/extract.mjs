// Turn the decoded Figma document into a compact per-screen IR that the
// renderer can walk without knowing anything about kiwi or Figma internals.
//
//   node tools/extract.mjs [path-to.fig] [out-dir]
import fs from 'node:fs';
import path from 'node:path';
import { readCanvasFromFig, decodeCanvas, decodePath } from './figkiwi.mjs';

const FIG = process.argv[2] || 'E:/Jorg/Kaiserzeit.fig';
const OUT = process.argv[3] || path.join(path.dirname(new URL(import.meta.url).pathname.slice(1)), '..', 'build', 'ir');

// Pages worth shipping. Everything else is drafts, revisions and the design system.
const PAGES = [
  { page: 'Web Version English (Rechecked by Ryhan)', id: 'en', lang: 'en', form: 'desktop' },
  { page: 'Web Version German (Done)', id: 'de', lang: 'de', form: 'desktop' },
  { page: 'Mobile (Done)', id: 'mobile', lang: 'en', form: 'mobile' },
];

const gk = g => `${g.sessionID}:${g.localID}`;
// Instance overrides address component descendants by overrideKey, not by guid:
// a local copy of a component has fresh guids but keeps the original's keys.
const idKey = n => (n.overrideKey ? gk(n.overrideKey) : gk(n.guid));
const num = v => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : undefined);
const hex = c => '#' + [c.r, c.g, c.b].map(v => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')).join('');
const hashHex = h => Buffer.from(h).toString('hex');

function color(c) {
  if (!c) return undefined;
  const a = c.a === undefined ? 1 : Math.round(c.a * 1000) / 1000;
  return a >= 1 ? hex(c) : { hex: hex(c), a };
}

function paint(p) {
  if (!p || p.visible === false) return null;
  const o = { type: p.type, opacity: p.opacity === undefined || p.opacity === 1 ? undefined : num(p.opacity), blend: p.blendMode === 'NORMAL' ? undefined : p.blendMode };
  if (p.type === 'SOLID') o.color = color(p.color);
  else if (p.type === 'IMAGE' || p.type === 'VIDEO') {
    o.scaleMode = p.imageScaleMode;
    o.imgW = p.originalImageWidth;
    o.imgH = p.originalImageHeight;
    if (p.rotation) o.rotation = p.rotation;
    if (p.type === 'VIDEO') {
      // The clip lives under videos/; image.hash is Figma's full-size still,
      // which doubles as the poster and the no-video fallback.
      o.video = p.video ? hashHex(p.video.hash) : undefined;
      o.image = p.image ? hashHex(p.image.hash) : undefined;
    } else {
      o.image = p.image ? hashHex(p.image.hash) : undefined;
    }
  } else if (p.type && p.type.startsWith('GRADIENT')) {
    o.stops = (p.stops || []).map(s => ({ pos: num(s.position), color: color(s.color) }));
    if (p.transform) o.transform = ['m00', 'm01', 'm02', 'm10', 'm11', 'm12'].map(k => num(p.transform[k]));
  }
  return o;
}

const paints = list => {
  const out = (list || []).map(paint).filter(Boolean);
  return out.length ? out : undefined;
};

function effects(list) {
  const out = (list || []).filter(e => e.visible !== false).map(e => ({
    type: e.type,
    color: color(e.color),
    x: num(e.offset && e.offset.x) || 0,
    y: num(e.offset && e.offset.y) || 0,
    radius: num(e.radius) || 0,
    spread: num(e.spread) || 0,
  }));
  return out.length ? out : undefined;
}

function radii(n) {
  const tl = n.rectangleTopLeftCornerRadius, tr = n.rectangleTopRightCornerRadius;
  const br = n.rectangleBottomRightCornerRadius, bl = n.rectangleBottomLeftCornerRadius;
  if ([tl, tr, br, bl].some(v => v !== undefined)) {
    const r = [tl || 0, tr || 0, br || 0, bl || 0].map(num);
    return r.every(v => v === r[0]) ? (r[0] || undefined) : r;
  }
  return num(n.cornerRadius) || undefined;
}

function layout(n) {
  if (!n.stackMode || n.stackMode === 'NONE') return undefined;
  const l = { mode: n.stackMode };
  const pads = [n.stackVerticalPadding, n.stackPaddingRight, n.stackPaddingBottom, n.stackHorizontalPadding].map(v => num(v) || 0);
  if (pads.some(Boolean)) l.pad = pads;
  if (n.stackSpacing) l.gap = num(n.stackSpacing);
  if (n.stackCounterSpacing) l.crossGap = num(n.stackCounterSpacing);
  if (n.stackPrimaryAlignItems) l.justify = n.stackPrimaryAlignItems;
  if (n.stackCounterAlignItems) l.align = n.stackCounterAlignItems;
  if (n.stackPrimarySizing) l.primarySizing = n.stackPrimarySizing;
  if (n.stackCounterSizing) l.counterSizing = n.stackCounterSizing;
  if (n.stackWrap) l.wrap = n.stackWrap;
  if (n.stackMode === 'GRID') {
    l.cols = n.gridColumnsSizing;
    l.rows = n.gridRowsSizing;
  }
  return l;
}

function textStyle(src) {
  const s = {};
  if (src.fontSize !== undefined) s.size = num(src.fontSize);
  if (src.fontName) { s.family = src.fontName.family; s.style = src.fontName.style; }
  if (src.lineHeight) s.lineHeight = { v: num(src.lineHeight.value), u: src.lineHeight.units };
  if (src.letterSpacing && src.letterSpacing.value) s.tracking = { v: num(src.letterSpacing.value), u: src.letterSpacing.units };
  if (src.textCase && src.textCase !== 'ORIGINAL') s.case = src.textCase;
  if (src.textDecoration && src.textDecoration !== 'NONE') s.decoration = src.textDecoration;
  const f = paints(src.fillPaints);
  if (f) s.fills = f;
  return Object.keys(s).length ? s : undefined;
}

function text(n) {
  const td = n.textData;
  if (!td) return undefined;
  const t = {
    chars: td.characters || '',
    style: textStyle(n),
    align: n.textAlignHorizontal,
    valign: n.textAlignVertical === 'TOP' ? undefined : n.textAlignVertical,
    autoResize: n.textAutoResize,
  };
  const ids = td.characterStyleIDs;
  const table = td.styleOverrideTable;
  if (ids && ids.length && table && table.length) {
    const byId = new Map(table.map(s => [s.styleID, s]));
    const runs = [];
    for (let i = 0; i < ids.length;) {
      let j = i;
      while (j < ids.length && ids[j] === ids[i]) j++;
      const over = byId.get(ids[i]);
      if (over) runs.push({ start: i, end: j, style: textStyle(over) });
      i = j;
    }
    if (runs.length) t.runs = runs;
  }
  return t;
}

function geometry(n) {
  const paths = [];
  for (const g of n.fillGeometry || []) {
    if (g.commandsBlob == null) continue;
    paths.push({ kind: 'fill', d: decodePath(BLOBS[g.commandsBlob]), rule: g.windingRule === 'EVENODD' ? 'evenodd' : 'nonzero' });
  }
  for (const g of n.strokeGeometry || []) {
    if (g.commandsBlob == null) continue;
    paths.push({ kind: 'stroke', d: decodePath(BLOBS[g.commandsBlob]) });
  }
  return paths.length ? paths : undefined;
}

let BLOBS = [];

// ---------------------------------------------------------------------------

function index(doc) {
  const byGuid = new Map();
  const childrenOf = new Map();
  for (const n of doc.nodeChanges) byGuid.set(gk(n.guid), n);
  for (const n of doc.nodeChanges) {
    const p = n.parentIndex && n.parentIndex.guid && gk(n.parentIndex.guid);
    if (!p) continue;
    if (!childrenOf.has(p)) childrenOf.set(p, []);
    childrenOf.get(p).push(n);
  }
  // parentIndex.position is a fractional index; plain byte order is its sort order.
  for (const list of childrenOf.values()) {
    list.sort((a, b) => {
      const x = a.parentIndex.position, y = b.parentIndex.position;
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }
  return { byGuid, childrenOf };
}

/** Collect symbol overrides keyed by their path through nested instances. */
function overrideMap(inst) {
  const m = new Map();
  const add = list => {
    for (const o of list || []) {
      const key = ((o.guidPath && o.guidPath.guids) || []).map(gk).join('/');
      m.set(key, Object.assign({}, m.get(key), o));
    }
  };
  add(inst.symbolData && inst.symbolData.symbolOverrides);
  add(inst.derivedSymbolData);
  return m;
}

const IMAGES = new Set();
const VIDEOS = new Set();
const stats = { nodes: 0, instances: 0, unresolved: 0, maxDepth: 0 };

function build(node, ctx, ov, ovPath, stack, depth) {
  stats.nodes++;
  stats.maxDepth = Math.max(stats.maxDepth, depth);
  if (depth > 60) return null;

  // A node inside a symbol may be overridden by the instance that placed it.
  const key = ovPath.concat(idKey(node)).join('/');
  const patch = ov && ov.get(key);
  let n = patch ? Object.assign({}, node, patch) : node;

  // Resolve the instance up front: the symbol root's own override entry
  // addresses the instance itself, and can carry its link target.
  let sym = null, merged = null;
  if (n.type === 'INSTANCE' && n.symbolData) {
    stats.instances++;
    const symId = gk(n.symbolData.symbolID);
    const candidate = ctx.byGuid.get(symId);
    if (!candidate || stack.includes(symId)) stats.unresolved++;
    else {
      sym = candidate;
      merged = overrideMap(n);
      // Overrides from an outer instance, addressed through this one.
      if (ov) {
        const prefix = key + '/';
        for (const [k2, v] of ov) if (k2.startsWith(prefix)) merged.set(k2.slice(prefix.length), v);
      }
      const rootPatch = merged.get(idKey(sym));
      if (rootPatch) {
        // The instance's own geometry wins; everything else comes from the override.
        const { guidPath, size, transform, ...rest } = rootPatch;
        n = Object.assign({}, n, rest);
      }
    }
  }

  if (n.visible === false) return null;

  const ir = {
    id: gk(node.guid),
    name: n.name,
    type: n.type,
    x: num(n.transform ? n.transform.m02 : 0) || 0,
    y: num(n.transform ? n.transform.m12 : 0) || 0,
    w: num(n.size && n.size.x),
    h: num(n.size && n.size.y),
  };
  // Keep the whole linear part, not just rotation: a mirrored node stores
  // m00 = -1 with the translate pointing at the far corner, so dropping the
  // flip throws the box a full width or height off the screen.
  const t = n.transform;
  const skewed = t && (Math.abs(t.m00 - 1) > 1e-6 || Math.abs(t.m11 - 1) > 1e-6 || Math.abs(t.m01) > 1e-6 || Math.abs(t.m10) > 1e-6);
  if (skewed) ir.matrix = ['m00', 'm01', 'm10', 'm11'].map(k => num(t[k]));

  if (n.opacity !== undefined && n.opacity !== 1) ir.opacity = num(n.opacity);
  if (n.blendMode && n.blendMode !== 'NORMAL' && n.blendMode !== 'PASS_THROUGH') ir.blend = n.blendMode;
  const fills = paints(n.fillPaints);
  if (fills) {
    ir.fills = fills;
    for (const f of fills) {
      if (f.image) IMAGES.add(f.image);
      if (f.video) VIDEOS.add(f.video);
    }
  }
  const strokes = paints(n.strokePaints);
  if (strokes) {
    ir.strokes = strokes;
    ir.strokeWeight = num(n.strokeWeight);
    ir.strokeAlign = n.strokeAlign;
    if (n.borderStrokeWeightsIndependent) {
      ir.borderWeights = [n.borderTopWeight, n.borderRightWeight, n.borderBottomWeight, n.borderLeftWeight].map(v => num(v) || 0);
    }
    if (n.dashPattern && n.dashPattern.length) ir.dash = n.dashPattern.map(num);
  }
  const r = radii(n);
  if (r !== undefined) ir.radius = r;
  const fx = effects(n.effects);
  if (fx) ir.effects = fx;
  const lay = layout(n);
  if (lay) ir.layout = lay;
  if (n.stackChildPrimaryGrow) ir.grow = num(n.stackChildPrimaryGrow);
  if (n.stackChildAlignSelf && n.stackChildAlignSelf !== 'AUTO') ir.alignSelf = n.stackChildAlignSelf;
  if (n.horizontalConstraint) ir.hCon = n.horizontalConstraint;
  if (n.verticalConstraint) ir.vCon = n.verticalConstraint;
  if (n.frameMaskDisabled === false) ir.clip = true;
  if (n.minSize) ir.minSize = [num(n.minSize.x), num(n.minSize.y)];
  if (n.maxSize) ir.maxSize = [num(n.maxSize.x), num(n.maxSize.y)];

  if (n.type === 'TEXT') ir.text = text(n);
  const geom = geometry(n);
  if (geom) ir.paths = geom;
  if (n.vectorData && n.vectorData.normalizedSize) {
    ir.viewBox = [num(n.vectorData.normalizedSize.x), num(n.vectorData.normalizedSize.y)];
  }

  // Link targets the designer wired up in the prototype.
  for (const it of n.prototypeInteractions || []) {
    for (const a of (it.actions || [])) {
      if (a.connectionType === 'INTERNAL_NODE' && a.transitionNodeID) {
        ir.linkTo = gk(a.transitionNodeID);
      }
    }
  }

  let kids;
  if (sym) {
    ir.instanceOf = sym.name;
    // Inside a symbol every descendant is addressed by a one-element path,
    // until a nested instance starts a fresh namespace of its own.
    kids = (ctx.childrenOf.get(gk(sym.guid)) || []).map(c => build(c, ctx, merged, [], stack.concat(gk(sym.guid)), depth + 1));
  } else {
    kids = (ctx.childrenOf.get(gk(node.guid)) || []).map(c => build(c, ctx, ov, ovPath, stack, depth + 1));
  }
  kids = kids.filter(Boolean);
  if (kids.length) ir.children = kids;
  return ir;
}

// ---------------------------------------------------------------------------

if (!fs.existsSync(FIG)) {
  // The .fig is 1 GB and deliberately not in the repo. This only runs when
  // regenerating from a new design drop, never as part of a deployment.
  console.error(`design file not found: ${FIG}`);
  console.error('pass its path as the first argument, e.g. node tools/extract.mjs /path/to/Kaiserzeit.fig');
  process.exit(1);
}
console.error('reading', FIG);
const { version, doc } = decodeCanvas(readCanvasFromFig(FIG));
BLOBS = doc.blobs.map(b => Buffer.from(b.bytes));
console.error(`fig version ${version}, ${doc.nodeChanges.length} nodes, ${BLOBS.length} blobs`);

const ctx = index(doc);
const root = doc.nodeChanges.find(n => n.type === 'DOCUMENT');
const canvases = ctx.childrenOf.get(gk(root.guid)) || [];

fs.mkdirSync(OUT, { recursive: true });
const manifest = [];

for (const spec of PAGES) {
  const canvas = canvases.find(c => c.name === spec.page);
  if (!canvas) { console.error(`!! page not found: ${spec.page}`); continue; }
  const frames = (ctx.childrenOf.get(gk(canvas.guid)) || []).filter(n => n.type === 'FRAME' && n.size && n.size.x >= 320);
  console.error(`\n${spec.page}: ${frames.length} frames`);
  const dir = path.join(OUT, spec.id);
  fs.mkdirSync(dir, { recursive: true });
  const seen = new Map();
  for (const f of frames) {
    const before = IMAGES.size;
    const ir = build(f, ctx, null, [], [], 0);
    if (!ir) continue;
    const n = (seen.get(f.name) || 0) + 1;
    seen.set(f.name, n);
    const slug = f.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() + (n > 1 ? `-${n}` : '');
    fs.writeFileSync(path.join(dir, slug + '.json'), JSON.stringify(ir));
    manifest.push({ page: spec.id, lang: spec.lang, form: spec.form, name: f.name, slug, id: gk(f.guid), w: ir.w, h: ir.h, images: IMAGES.size - before });
    console.error(`  ${slug.padEnd(46)} ${String(ir.w).padStart(5)}x${String(ir.h).padEnd(6)}`);
  }
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ manifest, images: [...IMAGES], videos: [...VIDEOS] }, null, 1));
console.error(`\nnodes ${stats.nodes}, instances expanded ${stats.instances}, unresolved ${stats.unresolved}, max depth ${stats.maxDepth}`);
console.error(`distinct images referenced: ${IMAGES.size}, videos: ${VIDEOS.size}`);
console.error(`screens: ${manifest.length} -> ${OUT}`);
