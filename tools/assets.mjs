// Pull the images the screens actually reference out of the .fig archive.
//
//   node tools/assets.mjs [path-to.fig] [out-dir]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FIG = process.argv[2] || 'E:/Jorg/Kaiserzeit.fig';
const here = path.dirname(new URL(import.meta.url).pathname.slice(1));
const OUT = process.argv[3] || path.join(here, '..', 'public', 'assets', 'img');
const MANIFEST = path.join(here, '..', 'build', 'ir', 'manifest.json');

/** Minimal central-directory reader — the archive is 1 GB, so nothing is slurped. */
function openZip(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const tailLen = Math.min(size, 0x10000 + 22);
  const tail = Buffer.alloc(tailLen);
  fs.readSync(fd, tail, 0, tailLen, size - tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip archive');
  const entries = tail.readUInt16LE(eocd + 10);
  const cd = Buffer.alloc(tail.readUInt32LE(eocd + 12));
  fs.readSync(fd, cd, 0, cd.length, tail.readUInt32LE(eocd + 16));
  const map = new Map();
  for (let p = 0, i = 0; i < entries; i++) {
    const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), cmtLen = cd.readUInt16LE(p + 32);
    map.set(cd.toString('utf8', p + 46, p + 46 + nameLen), {
      method: cd.readUInt16LE(p + 10),
      compSize: cd.readUInt32LE(p + 20),
      localOff: cd.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  const read = e => {
    const lh = Buffer.alloc(30);
    fs.readSync(fd, lh, 0, 30, e.localOff);
    const off = e.localOff + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const raw = Buffer.alloc(e.compSize);
    fs.readSync(fd, raw, 0, e.compSize, off);
    return e.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: 1 << 30 });
  };
  return { map, read, close: () => fs.closeSync(fd) };
}

/** Trust the bytes, not the (extensionless) archive name. */
function sniff(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  if (b.toString('latin1', 0, 5) === '<?xml' || b.toString('latin1', 0, 4) === '<svg') return 'svg';
  return 'bin';
}

const { images, videos = [] } = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const zip = openZip(FIG);
fs.mkdirSync(OUT, { recursive: true });

// A hash may live under images/ or videos/ depending on how it was placed.
const find = hash => zip.map.get('images/' + hash) || zip.map.get('videos/' + hash);

const written = {};
let missing = [], bytes = 0;
for (const hash of images) {
  const entry = find(hash);
  if (!entry) { missing.push(hash); continue; }
  const buf = zip.read(entry);
  const ext = sniff(buf);
  const name = `${hash}.${ext}`;
  fs.writeFileSync(path.join(OUT, name), buf);
  written[hash] = name;
  bytes += buf.length;
}

const vidOut = path.join(here, '..', 'public', 'assets', 'video');
const vids = {};
if (videos.length) fs.mkdirSync(vidOut, { recursive: true });
for (const hash of videos) {
  const entry = find(hash);
  if (!entry) { missing.push(hash); continue; }
  const buf = zip.read(entry);
  const name = `${hash}.${sniff(buf) === 'mp4' ? 'mp4' : 'bin'}`;
  fs.writeFileSync(path.join(vidOut, name), buf);
  vids[hash] = name;
  console.error(`  video ${name} ${(buf.length / 1048576).toFixed(1)} MB`);
}
zip.close();

fs.writeFileSync(path.join(here, '..', 'build', 'ir', 'images.json'), JSON.stringify(written, null, 1));
fs.writeFileSync(path.join(here, '..', 'build', 'ir', 'videos.json'), JSON.stringify(vids, null, 1));
const kinds = {};
for (const n of Object.values(written)) { const e = n.split('.').pop(); kinds[e] = (kinds[e] || 0) + 1; }
console.error(`wrote ${Object.keys(written).length} images (${(bytes / 1048576).toFixed(1)} MB) to ${OUT}`);
console.error('formats:', JSON.stringify(kinds));
if (missing.length) console.error(`!! ${missing.length} referenced hashes not in the archive:`, missing.slice(0, 5));
