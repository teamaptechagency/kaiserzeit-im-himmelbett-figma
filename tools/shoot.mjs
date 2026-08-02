// Screenshot pages through headless Chrome's DevTools protocol, so a change can
// actually be looked at rather than only measured.
//
//   node tools/shoot.mjs <url> <out.png> [width] [fullHeightCap]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(p => fs.existsSync(p));
if (!CHROME) { console.error('no Chrome or Edge found'); process.exit(1); }

const url = process.argv[2];
const out = path.resolve(process.argv[3]);
const width = Number(process.argv[4] || 1440);
const cap = Number(process.argv[5] || 4000);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-shot-'));
const port = 9333 + Math.floor(process.hrtime()[1] % 500);
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  `--window-size=${width},900`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wait = ms => new Promise(r => setTimeout(r, ms));

async function endpoint() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return (await r.json()).webSocketDebuggerUrl;
    } catch {}
    await wait(200);
  }
  throw new Error('chrome did not start');
}

const wsUrl = await endpoint();
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));

let seq = 0;
const pending = new Map();
ws.addEventListener('message', e => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
});
const send = (method, params = {}, sessionId) => new Promise(res => {
  const id = ++seq;
  pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);

await S('Page.enable');
await S('Runtime.enable');
await S('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
await S('Page.navigate', { url });
await wait(2500);

// Force every lazy image in, then let them decode.
await S('Runtime.evaluate', {
  expression: `document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager');
    window.scrollTo(0, document.body.scrollHeight); window.scrollTo(0,0); 1`,
});
await wait(2500);
await S('Runtime.evaluate', { expression: `Promise.all([...document.images].map(i=>i.decode().catch(()=>0))).then(()=>1)`, awaitPromise: true });

const { result } = await S('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
const height = Math.min(result.value || 900, cap);
await S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
await wait(600);

// Optional --clip x,y,w,h to look closely at one band of a very tall page.
const clipArg = process.argv.find(a => a.startsWith('--clip='));
const clip = clipArg
  ? (([x, y, w, h]) => ({ x, y, width: w, height: h, scale: 1 }))(clipArg.slice(7).split(',').map(Number))
  : undefined;
const shot = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !clip, clip });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.error(`${out}  ${width}x${height}  ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);

ws.close();
chrome.kill();
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}   // Chrome may still hold it
process.exit(0);
