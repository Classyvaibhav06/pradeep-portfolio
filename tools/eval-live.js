// Usage: node eval-live.js <url> <exprFile> [waitMs]
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const URL_ = process.argv[2];
const EXPR = fs.readFileSync(process.argv[3], 'utf8');
const WAIT = Number(process.argv[4] || 12000);
const PORT = 9500 + Math.floor(Math.random() * 300);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
(async () => {
  let target;
  for (let i = 0; i < 60; i++) { try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); if (target) break; } catch {} await sleep(200); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(WAIT);
  const h = (await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true })).result.value || 1000;
  for (let y = 0; y < Math.min(h, 12000); y += 800) { await send('Runtime.evaluate', { expression: `window.scrollTo(0,${y})` }); await sleep(250); }
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0,0)' }); await sleep(1500);
  const r = await send('Runtime.evaluate', { returnByValue: true, expression: EXPR, awaitPromise: true });
  if (r.exceptionDetails) console.log('EXC', JSON.stringify(r.exceptionDetails).slice(0, 600));
  console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 1));
  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
