// Decoder for Figma's .fig container and its kiwi-encoded canvas document.
//
// A .fig is a ZIP holding canvas.fig, thumbnail.png, meta.json and images/.
// canvas.fig is: "fig-kiwi" magic, uint32 version, then length-prefixed blocks.
// Block 0 is the kiwi schema (raw deflate). Block 1 is the document, which in
// current files is zstd rather than deflate — older parsers assume deflate and
// fail here.
import fs from 'node:fs';
import zlib from 'node:zlib';

class ByteReader {
  constructor(buf) { this.d = buf; this.i = 0; }
  byte() { return this.d[this.i++]; }
  varUint() {
    let v = 0, s = 0, b;
    do { b = this.d[this.i++]; v |= (b & 127) << s; s += 7; } while (b & 128 && s < 35);
    return v >>> 0;
  }
  varInt() { const v = this.varUint(); return (v & 1) ? ~(v >>> 1) : (v >>> 1); }
  varUint64() {
    let v = 0n, s = 0n, b;
    do { b = this.d[this.i++]; v |= BigInt(b & 127) << s; s += 7n; } while (b & 128 && s < 63n);
    return v;
  }
  varInt64() { const v = this.varUint64(); return (v & 1n) ? ~(v >> 1n) : (v >> 1n); }
  float() {
    if (this.d[this.i] === 0) { this.i++; return 0; }
    let bits = (this.d[this.i] | (this.d[this.i + 1] << 8) | (this.d[this.i + 2] << 16) | (this.d[this.i + 3] << 24)) >>> 0;
    this.i += 4;
    bits = ((bits << 23) | (bits >>> 9)) >>> 0;
    scratch.writeUInt32LE(bits, 0);
    return scratch.readFloatLE(0);
  }
  string() {
    const start = this.i;
    while (this.d[this.i] !== 0) this.i++;
    const s = this.d.toString('utf8', start, this.i);
    this.i++;
    return s;
  }
}
const scratch = Buffer.alloc(4);

const BUILTIN = ['bool', 'byte', 'int', 'uint', 'float', 'string', 'int64', 'uint64'];
const ENUM = 0, STRUCT = 1;

function decodeSchema(buf) {
  const r = new ByteReader(buf);
  const defs = [];
  for (let n = r.varUint(), i = 0; i < n; i++) {
    const name = r.string();
    const kind = r.byte();
    const fields = [];
    for (let fc = r.varUint(), j = 0; j < fc; j++) {
      fields.push({ name: r.string(), type: r.varInt(), isArray: !!(r.byte() & 1), value: r.varUint() });
    }
    defs.push({ name, kind, fields, byValue: new Map(fields.map(f => [f.value, f])) });
  }
  return defs;
}

function makeReader(defs) {
  function field(r, type) {
    if (type >= 0) return def(r, defs[type]);
    switch (BUILTIN[~type]) {
      case 'bool': return !!r.byte();
      case 'byte': return r.byte();
      case 'int': return r.varInt();
      case 'uint': return r.varUint();
      case 'float': return r.float();
      case 'string': return r.string();
      case 'int64': return Number(r.varInt64());
      case 'uint64': return Number(r.varUint64());
    }
    throw new Error(`unknown builtin type ${type}`);
  }
  function arr(r, type) {
    const n = r.varUint(), a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = field(r, type);
    return a;
  }
  function def(r, d) {
    if (d.kind === ENUM) {
      const v = r.varUint();
      const f = d.byValue.get(v);
      return f ? f.name : v;
    }
    const out = {};
    if (d.kind === STRUCT) {
      for (const f of d.fields) out[f.name] = f.isArray ? arr(r, f.type) : field(r, f.type);
      return out;
    }
    for (;;) {
      const id = r.varUint();
      if (!id) return out;
      const f = d.byValue.get(id);
      if (!f) throw new Error(`unknown field ${id} in ${d.name}`);
      out[f.name] = f.isArray ? arr(r, f.type) : field(r, f.type);
    }
  }
  return def;
}

const inflate = buf => {
  const limit = { maxOutputLength: 1 << 30 };
  if (buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) return zlib.zstdDecompressSync(buf, limit);
  try { return zlib.inflateRawSync(buf, limit); } catch { return zlib.inflateSync(buf, limit); }
};

/** Decode a canvas.fig buffer into the document message. */
export function decodeCanvas(buf) {
  if (buf.toString('latin1', 0, 8) !== 'fig-kiwi') throw new Error('not a fig-kiwi stream');
  const version = buf.readUInt32LE(8);
  const blocks = [];
  for (let off = 12; off + 4 <= buf.length;) {
    const len = buf.readUInt32LE(off);
    off += 4;
    if (!len || off + len > buf.length) break;
    blocks.push(buf.subarray(off, off + len));
    off += len;
  }
  if (blocks.length < 2) throw new Error('expected a schema block and a document block');
  const defs = decodeSchema(inflate(blocks[0]));
  const read = makeReader(defs);
  const root = defs.find(d => d.name === 'Message') || defs[0];
  return { version, doc: read(new ByteReader(inflate(blocks[1])), root) };
}

/** Read canvas.fig out of a .fig zip without inflating the 500-odd images. */
export function readCanvasFromFig(figPath) {
  const fd = fs.openSync(figPath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    // Locate the end-of-central-directory record, then walk the central directory.
    const tailLen = Math.min(size, 0x10000 + 22);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip archive');
    let entries = tail.readUInt16LE(eocd + 10);
    let cdOff = tail.readUInt32LE(eocd + 16);
    let cdLen = tail.readUInt32LE(eocd + 12);
    if (cdOff === 0xffffffff || entries === 0xffff) throw new Error('zip64 archives are not supported here');
    const cd = Buffer.alloc(cdLen);
    fs.readSync(fd, cd, 0, cdLen, cdOff);
    for (let p = 0, i = 0; i < entries; i++) {
      const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), cmtLen = cd.readUInt16LE(p + 32);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      if (name === 'canvas.fig') {
        const method = cd.readUInt16LE(p + 10);
        const compSize = cd.readUInt32LE(p + 20);
        const localOff = cd.readUInt32LE(p + 42);
        const lh = Buffer.alloc(30);
        fs.readSync(fd, lh, 0, 30, localOff);
        const dataOff = localOff + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
        const raw = Buffer.alloc(compSize);
        fs.readSync(fd, raw, 0, compSize, dataOff);
        return method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: 1 << 30 });
      }
      p += 46 + nameLen + extraLen + cmtLen;
    }
    throw new Error('canvas.fig not found in archive');
  } finally {
    fs.closeSync(fd);
  }
}

/** Path command blobs: [uint8 cmd][float32 ...args]. */
const PATH_ARGS = { 0: 0, 1: 2, 2: 2, 3: 4, 4: 6 };
const PATH_OP = { 0: 'Z', 1: 'M', 2: 'L', 3: 'Q', 4: 'C' };

export function decodePath(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  let out = '';
  for (let i = 0; i < b.length;) {
    const cmd = b[i++];
    const n = PATH_ARGS[cmd];
    if (n === undefined) throw new Error(`unknown path command ${cmd}`);
    const args = [];
    for (let j = 0; j < n; j++) { args.push(round(b.readFloatLE(i))); i += 4; }
    out += PATH_OP[cmd] + args.join(' ');
  }
  return out;
}

const round = v => Math.round(v * 100) / 100;
