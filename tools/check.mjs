// Open every generated page in one headless browser and report what is on it.
// A handoff that lists files it does not ship renders as seven blank screens,
// so "did anything actually draw" is checked per page, every build.
//
//   node tools/check.mjs [origin]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ORIGIN = process.argv[2] || 'http://localhost:8788';
const here = path.dirname(new URL(import.meta.url).pathname.slice(1));
const { pages } = JSON.parse(fs.readFileSync(path.join(here, '..', 'build', 'ir', 'pages.json'), 'utf8'));

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(p => fs.existsSync(p));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-check-'));
const port = 9700 + Math.floor(process.hrtime()[1] % 90);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,900', 'about:blank'],
  { stdio: 'ignore' });

const wait = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) wsUrl = (await r.json()).webSocketDebuggerUrl; } catch {}
  if (!wsUrl) await wait(200);
}
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  else if (m.method) listeners.forEach(f => f(m));
});
const send = (method, params = {}, sessionId) => new Promise(res => {
  const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params, sessionId }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S('Page.enable');
await S('Runtime.enable');
await S('Log.enable');
await S('Network.enable');
await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = [];
listeners.push(m => {
  if (m.sessionId !== sessionId) return;
  if (m.method === 'Network.loadingFailed') failures.push('net:' + (m.params.errorText || ''));
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) failures.push(`${m.params.response.status} ${m.params.response.url.replace(ORIGIN, '')}`);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') failures.push('console:' + m.params.entry.text.slice(0, 80));
});

const MEASURE = `(() => {
  const out = {};
  for (const form of ['desktop','mobile']) {
    const vp = document.querySelector('.kz-viewport[data-form="'+form+'"]');
    if (!vp) { out[form] = null; continue; }
    out[form] = {
      els: vp.querySelectorAll('[data-kz-el]').length,
      text: [...vp.querySelectorAll('h1,h2,h3,h4,p')].filter(e => e.textContent.trim()).length,
      imgs: vp.querySelectorAll('img').length,
      svgs: vp.querySelectorAll('svg').length,
      w: Math.round(parseFloat(getComputedStyle(vp).width)),
      h: Math.round(parseFloat(getComputedStyle(vp).height)),
    };
  }
  const broken = [...document.images].filter(i => i.complete && !i.naturalWidth).length;
  return { ...out, brokenImgs: broken, docHeight: document.documentElement.scrollHeight, title: document.title };
})()`;

const rows = [];
for (const p of pages) {
  const url = `${ORIGIN}/${p.lang === 'en' ? '' : p.lang + '/'}${p.url === 'index' ? '' : p.url}`;
  failures = [];
  await S('Page.navigate', { url });
  await wait(1400);
  await S('Runtime.evaluate', { expression: `document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager');1` });
  await wait(1200);
  const r = await S('Runtime.evaluate', { expression: MEASURE, returnByValue: true });
  const v = r.result.value || {};
  const d = v.desktop || { els: 0, text: 0, imgs: 0 };
  const bad = [];
  if (!d.els) bad.push('NO ELEMENTS');
  if (!d.text) bad.push('NO TEXT');
  if (v.brokenImgs) bad.push(`${v.brokenImgs} broken images`);
  // A clone with no backend is a supported shape: /api/state and the pulled
  // state.json are both meant to be absent there, and the pages fall back to
  // the design's own copy and photos.
  const EXPECTED_ABSENT = /\/api\/state|\/assets\/uploads\/state\.json|favicon/;
  const uniqueFailures = [...new Set(failures)]
    .filter(f => !f.startsWith('net:net::ERR_ABORTED'))
    .filter(f => !(EXPECTED_ABSENT.test(f) || (f.startsWith('console:') && /Failed to load resource/.test(f))));
  if (uniqueFailures.length) bad.push(...uniqueFailures.slice(0, 3));
  rows.push({ url: url.replace(ORIGIN, '') || '/', ...d, mobile: v.mobile ? v.mobile.els : 0, bad });
}

ws.close();
chrome.kill();
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('page', 26) + pad('els', 6) + pad('text', 6) + pad('img', 5) + pad('svg', 5) + pad('mob', 6) + 'problems');
for (const r of rows) {
  console.log(pad(r.url, 26) + pad(r.els, 6) + pad(r.text, 6) + pad(r.imgs, 5) + pad(r.svgs, 5) + pad(r.mobile, 6) + (r.bad.length ? r.bad.join('; ') : 'ok'));
}
const broken = rows.filter(r => r.bad.length);
console.log(`\n${rows.length} pages, ${broken.length} with problems`);
process.exit(broken.length ? 1 : 0);
