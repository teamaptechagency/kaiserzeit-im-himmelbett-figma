// Evaluate an expression in a real headless page and print the result.
// The in-app browser pane is not compositing here, so its measurements come
// back as zeroes; this is the channel that can be trusted.
//
//   node tools/probe.mjs <url> "<js expression>" [width]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(p => fs.existsSync(p));

const url = process.argv[2];
const expression = process.argv[3];
const width = Number(process.argv[4] || 1440);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-probe-'));
const port = 9800 + Math.floor(process.hrtime()[1] % 400);
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  `--window-size=${width},900`, 'about:blank',
], { stdio: 'ignore' });

const wait = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`);
    if (r.ok) wsUrl = (await r.json()).webSocketDebuggerUrl;
  } catch {}
  if (!wsUrl) await wait(200);
}

const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
});
const send = (method, params = {}, sessionId) => new Promise(res => {
  const id = ++seq; pending.set(id, res);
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

const out = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
if (out.exceptionDetails) console.error('!!', JSON.stringify(out.exceptionDetails.exception && out.exceptionDetails.exception.description || out.exceptionDetails.text));
else console.log(JSON.stringify(out.result.value, null, 1));

ws.close();
chrome.kill();
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);
