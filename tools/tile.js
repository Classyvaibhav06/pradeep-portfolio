// Viewport screenshots at chosen scroll offsets (real-browsing-like, animations settle naturally).
// Usage: node tile.js <url> <outPrefix> <y1,y2,...> [waitMs] [width] [height]
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const URL_ = process.argv[2];
const PREFIX = process.argv[3];
const YS = process.argv[4].split(',').map(Number);
const WAIT = Number(process.argv[5] || 10000);
const W = Number(process.argv[6] || 1440);
const H = Number(process.argv[7] || 1000);
const PORT = 9600 + Math.floor(Math.random() * 300);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });

(async () => {
  let target;
  for (let i = 0; i < 60; i++) { try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); if (target) break; } catch {} await sleep(200); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(WAIT);
  let cur = 0;
  for (const y of YS) {
    // walk down (or up) in steps to trigger in-view animations like a real scroll
    const dir = y >= cur ? 1 : -1;
    while ((dir > 0 && cur < y) || (dir < 0 && cur > y)) {
      cur = dir > 0 ? Math.min(y, cur + 600) : Math.max(y, cur - 600);
      await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${cur})` });
      await sleep(450);
    }
    await sleep(3000);
    let shot;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: cur, width: W, height: H, scale: 1 } }); break; }
      catch (e) { console.log('retry screenshot', y, e.message); await sleep(1500); }
    }
    if (!shot) { console.log('SKIP', y); continue; }
    const out = `${PREFIX}-y${y}.png`;
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('TILE', out, fs.statSync(out).size);
  }
  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
