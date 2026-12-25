// Usage: node oneshot.js <url> <y> <out.png> [waitMs]
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const URL_ = process.argv[2], Y = Number(process.argv[3]), OUT = process.argv[4], WAIT = Number(process.argv[5] || 11000);
const PORT = 9700 + Math.floor(Math.random() * 200);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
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
  // progressive scroll down to Y like a reader
  for (let y = 500; y <= Y; y += 500) { await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${y})` }); await sleep(350); }
  await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${Y})` });
  await sleep(4500);
  const info = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const g = document.querySelector('[data-slot="github-activity-grid"]'); let vis = null; if (g) { const cells = [...g.querySelectorAll(':scope > div:nth-of-type(2) > div > div')]; vis = { n: cells.length, op: [...new Set(cells.map(c => getComputedStyle(c).opacity))].slice(0,5), scale: [...new Set(cells.map(c => getComputedStyle(c).transform))].slice(0,3) }; } return JSON.stringify({ y: scrollY, vis, stickers: [...document.querySelectorAll('svg[aria-label*="Sticker"]')].filter(s => s.getBoundingClientRect().width > 60 && s.getBoundingClientRect().width < 200).length }); })()` });
  console.log('STATE', info.result.value);
  const variants = [
    ['plain', { format: 'png' }],
    ['clip-vp', { format: 'png', clip: { x: 0, y: 0, width: 1440, height: 1000, scale: 1 } }],
    ['beyond-clip', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: Y, width: 1440, height: 1000, scale: 1 } }],
  ];
  for (const [name, params] of variants) {
    try {
      const shot = await Promise.race([send('Page.captureScreenshot', params), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000))]);
      fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
      console.log('OK', name, fs.statSync(OUT).size);
      break;
    } catch (e) { console.log('FAIL', name, e.message); }
  }
  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
