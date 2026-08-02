// The .fig ships camera-resolution originals — 175 MB across 46 files. Resize
// each one to what the design actually renders it at (times two, for retina)
// and re-encode. Rewrites build/ir/images.json to point at the optimised files.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { spawnSync } from 'node:child_process';

const here = path.dirname(new URL(import.meta.url).pathname.slice(1));
const IR = path.join(here, '..', 'build', 'ir');
const SRC = path.join(here, '..', 'public', 'assets', 'img');
const CAP = 2400;      // nothing on this site is wider than a 1440 hero at 2x
const QUALITY = 78;

// How large does each image get drawn anywhere in the design?
const maxBox = new Map();
const bump = (hash, w, h) => {
  const cur = maxBox.get(hash) || { w: 0, h: 0 };
  maxBox.set(hash, { w: Math.max(cur.w, w || 0), h: Math.max(cur.h, h || 0) });
};

const { manifest } = JSON.parse(fs.readFileSync(path.join(IR, 'manifest.json'), 'utf8'));
for (const screen of manifest) {
  const ir = JSON.parse(fs.readFileSync(path.join(IR, screen.page, screen.slug + '.json'), 'utf8'));
  (function walk(n) {
    for (const f of n.fills || []) if (f.image) bump(f.image, n.w, n.h);
    (n.children || []).forEach(walk);
  })(ir);
}

const written = {};
let before = 0, after = 0;
const files = JSON.parse(fs.readFileSync(path.join(IR, 'images.json'), 'utf8'));

for (const [hash, name] of Object.entries(files)) {
  const src = path.join(SRC, name);
  const out0 = `${hash}.webp`;
  // Resumable: a previous run may have converted this one already.
  if (!fs.existsSync(src) && fs.existsSync(path.join(SRC, out0))) {
    written[hash] = out0;
    after += fs.statSync(path.join(SRC, out0)).size;
    continue;
  }
  // Read through a buffer: sharp holds the source file open otherwise, and the
  // unlink below then fails with EBUSY on Windows.
  const input = fs.readFileSync(src);
  before += input.length;

  const box = maxBox.get(hash) || { w: 1440, h: 1440 };
  const meta = await sharp(input).metadata();
  // Orientations 5-8 mean the stored pixels are turned a quarter turn, so the
  // dimensions the page will see are the other way round.
  const turned = meta.orientation >= 5 && meta.orientation <= 8;
  const srcW = turned ? meta.height : meta.width;
  const srcH = turned ? meta.width : meta.height;
  // Cover-fit means the image may be cropped, so scale on the larger ratio.
  const ratio = Math.max(box.w / srcW, box.h / srcH, 0.01);
  const target = Math.min(Math.ceil(srcW * ratio * 2), srcW, CAP);

  const out = `${hash}.webp`;
  await sharp(input)
    // Phone photos carry their orientation in EXIF. A browser honours it on the
    // original JPEG, but re-encoding without applying it first writes the raw
    // pixels and drops the tag, which lands a portrait shot on its side.
    .rotate()
    .resize({ width: target, withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(path.join(SRC, out));

  after += fs.statSync(path.join(SRC, out)).size;
  written[hash] = out;
  fs.unlinkSync(src);
  const size = fs.statSync(path.join(SRC, out)).size;
  console.error(`  ${hash.slice(0, 8)}  ${srcW}x${srcH} -> ${target}px  ${(input.length / 1048576).toFixed(1)}MB -> ${(size / 1048576).toFixed(2)}MB`);
}

fs.writeFileSync(path.join(IR, 'images.json'), JSON.stringify(written, null, 1));
console.error(`\n${Object.keys(written).length} images: ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB`);

// --- video -----------------------------------------------------------------
// The hero clip ships as 4K, which is roughly ten times what a background
// video needs. Bring it down to 1080p H.264 and hand the renderer the still
// as a poster so the page has something to show before it loads.
const VID = path.join(here, '..', 'public', 'assets', 'video');
const vidFile = path.join(IR, 'videos.json');
if (fs.existsSync(vidFile)) {
  const vids = JSON.parse(fs.readFileSync(vidFile, 'utf8'));
  const ffmpeg = findFfmpeg();
  const out = {};
  for (const [hash, name] of Object.entries(vids)) {
    const src = path.join(VID, name);
    const dst = `${hash}.mp4`;
    if (!fs.existsSync(src)) { if (fs.existsSync(path.join(VID, dst))) out[hash] = dst; continue; }
    if (!ffmpeg) { console.error('!! ffmpeg not found; shipping the video unchanged'); out[hash] = name; continue; }
    const wasSize = fs.statSync(src).size;   // src and dst can be the same path
    const tmp = path.join(VID, 'tmp-' + dst);
    const args = ['-y', '-i', src, '-vf', 'scale=1920:-2', '-c:v', 'libx264', '-preset', 'slow',
      '-crf', '28', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', tmp];
    const r = spawnSync(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    if (r.status !== 0) { console.error('!! ffmpeg failed:', String(r.stderr).split('\n').slice(-3).join(' ')); out[hash] = name; continue; }
    if (name !== dst) fs.unlinkSync(src);
    fs.renameSync(tmp, path.join(VID, dst));
    out[hash] = dst;
    console.error(`  video ${hash.slice(0, 8)}  ${(wasSize / 1048576).toFixed(1)}MB -> ${(fs.statSync(path.join(VID, dst)).size / 1048576).toFixed(1)}MB`);
  }
  fs.writeFileSync(vidFile, JSON.stringify(out, null, 1));
}

function findFfmpeg() {
  if (process.env.FFMPEG && fs.existsSync(process.env.FFMPEG)) return process.env.FFMPEG;
  if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0) return 'ffmpeg';
  const root = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  const stack = fs.existsSync(root) ? [root] : [];
  while (stack.length) {
    const dir = stack.pop();
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.name === 'ffmpeg.exe') return full;
    }
  }
  return null;
}
