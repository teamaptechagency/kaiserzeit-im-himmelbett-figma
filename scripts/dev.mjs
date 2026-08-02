// Serves public/ and routes /api/* to the real handlers in api/, against a
// folder on disk instead of Blob storage. Running the whole thing locally is
// the difference between a five-second check and a deploy.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'public');
const API = path.join(here, '..', 'api');
const PORT = Number(process.env.PORT || 8788);

process.env.KZ_LOCAL_STORE = process.env.KZ_LOCAL_STORE || path.join(here, '..', '.local-store');
process.env.EDIT_KEY = process.env.EDIT_KEY || 'local';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.ico': 'image/x-icon',
};

/** Minimal stand-in for the Vercel Node handler signature. */
function shim(req, res) {
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); return res; };
  res.send = body => { res.end(body); return res; };
  return { req, res };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);

  if (pathname.startsWith('/api/')) {
    // KZ_NO_API=1 is the shape a fresh clone has: files only, no backend. The
    // pages must still render the pulled-back version from disk.
    if (process.env.KZ_NO_API) { res.statusCode = 404; return res.end('no api'); }
    const name = pathname.slice(5).replace(/[^a-z0-9_-]/gi, '');
    const file = path.join(API, name + '.js');
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('no such endpoint'); }
    try {
      const mod = await import(pathToFileURL(file).href + '?t=' + Date.now());
      req.query = Object.fromEntries(url.searchParams);
      if (req.method === 'POST' || req.method === 'PUT') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        req.rawBody = Buffer.concat(chunks);
        const ct = req.headers['content-type'] || '';
        if (ct.includes('application/json')) {
          try { req.body = JSON.parse(req.rawBody.toString('utf8') || '{}'); } catch { req.body = {}; }
        }
      }
      shim(req, res);
      await (mod.default || mod.handler)(req, res);
    } catch (err) {
      console.error(`api/${name}:`, err);
      if (!res.headersSent) { res.statusCode = 500; res.end(String(err && err.message || err)); }
    }
    return;
  }

  // Uploads written by the filesystem backend are served back from here, so a
  // photo the client drops in behaves exactly as it will on Blob.
  if (pathname.startsWith('/local-store/')) {
    const f = path.join(process.env.KZ_LOCAL_STORE, pathname.slice('/local-store/'.length));
    if (!f.startsWith(process.env.KZ_LOCAL_STORE) || !fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('content-type', TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    return fs.createReadStream(f).pipe(res);
  }

  // Extensionless URLs map to .html so links look like a real site.
  if (pathname.endsWith('/')) pathname += 'index.html';
  let file = path.join(ROOT, pathname);
  if (!file.startsWith(ROOT)) { res.statusCode = 403; return res.end('nope'); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (fs.existsSync(file + '.html')) file += '.html';
    else if (fs.existsSync(path.join(file, 'index.html'))) file = path.join(file, 'index.html');
    else { res.statusCode = 404; return res.end('not found'); }
  }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.setHeader('content-type', type);
  if (/\.(webp|png|jpe?g|mp4|svg)$/i.test(file)) res.setHeader('cache-control', 'public, max-age=3600');
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => {
  console.log(`kaiserzeit  http://localhost:${PORT}/   (edit key: ${process.env.EDIT_KEY})`);
});
