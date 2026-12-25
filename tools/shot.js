// Headless Chrome via CDP: screenshot + console/network diagnostics.
// Usage: node shot.js <url> <out.png> [waitMs] [width] [height]
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const URL_ = process.argv[2];
const OUT = process.argv[3];
const WAIT = Number(process.argv[4] || 9000);
const W = Number(process.argv[5] || 1440);
const H = Number(process.argv[6] || 1000);
const PORT = 9300 + Math.floor(Math.random() * 400);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  let target;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(200);
  }
  if (!target) throw new Error('no chrome target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const events = [];
  const consoleMsgs = [], exceptions = [], failed = [], external = [], bad = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.type; if (t === 'error' || t === 'warning') consoleMsgs.push(t + ': ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').split('\n').slice(0, 3).join(' | ').slice(0, 400));
    if (m.method === 'Network.responseReceived') {
      const r = m.params.response;
      if (r.status >= 400) bad.push(r.status + ' ' + r.url.slice(0, 160));
      const host = (() => { try { return new URL(r.url).host; } catch { return ''; } })();
      if (host && host !== new URL(URL_).host && host !== '127.0.0.1' && host !== 'localhost') external.push(r.url.slice(0, 140));
    }
    if (m.method === 'Network.loadingFailed') { const p = m.params; if (!p.canceled) failed.push(p.errorText + ' ' + (p.requestId || '')); }
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(WAIT);
  // scroll through the page to trigger lazy loads / animations, then back to top
  const hRes = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
  const total = Math.min(hRes.result.value || H, 12000);
  console.log('TOTAL_HEIGHT', hRes.result.value);
  let steps = 0;
  for (let y = 0; y < total && steps < 20; y += Math.floor(H * 0.8), steps++) { await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${y})` }); await sleep(300); }
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' });
  await sleep(5000);
  const metrics = await send('Page.getLayoutMetrics');
  const cs = metrics.cssContentSize || metrics.contentSize;
  const clipH = Math.min(cs.height, 9000);
  console.log('CLIP', Math.max(W, cs.width), clipH);
  let shot;
  if (process.argv[7] === 'tall') {
    // resize viewport to the full page height so in-view animations run naturally, then capture the viewport
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: Math.round(clipH), deviceScaleFactor: 1, mobile: false });
    await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' });
    await sleep(6000);
    shot = await Promise.race([
      send('Page.captureScreenshot', { format: 'png' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('screenshot timeout')), 60000)),
    ]);
  } else {
    shot = await Promise.race([
      send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.max(W, cs.width), height: clipH, scale: 1 } }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('screenshot timeout')), 60000)),
    ]);
  }
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
  const info = await send('Runtime.evaluate', { expression: `JSON.stringify({title:document.title,height:document.documentElement.scrollHeight,imgs:[...document.images].filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.currentSrc||i.src).slice(0,15),imgsTotal:document.images.length})`, returnByValue: true });
  console.log('INFO', info.result.value);
  console.log('CONSOLE', JSON.stringify([...new Set(consoleMsgs)].slice(0, 25), null, 1));
  console.log('EXCEPTIONS', JSON.stringify([...new Set(exceptions)].slice(0, 15), null, 1));
  console.log('BAD', JSON.stringify([...new Set(bad)].slice(0, 25), null, 1));
  console.log('FAILED', JSON.stringify([...new Set(failed)].slice(0, 15), null, 1));
  console.log('EXTERNAL', JSON.stringify([...new Set(external)].slice(0, 20), null, 1));
  console.log('SCREENSHOT', OUT, fs.statSync(OUT).size, 'bytes');
  ws.close(); chrome.kill();
  process.exit(0);
}
main().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
