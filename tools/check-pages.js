// Visits a list of routes, scrolls each, reports height + console errors + failed requests + external hosts.
// Usage: node check-pages.js <baseUrl> route1 route2 ...
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const BASE = process.argv[2].replace(/\/$/, '');
const ROUTES = process.argv.slice(3);
const PORT = 9800 + Math.floor(Math.random() * 150);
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
  let cur = { bad: [], errs: [], exc: [], ext: [] };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') cur.errs.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    if (m.method === 'Runtime.exceptionThrown') cur.exc.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').split('\n')[0].slice(0, 200));
    if (m.method === 'Network.responseReceived') {
      const r = m.params.response;
      if (r.status >= 400) cur.bad.push(r.status + ' ' + r.url.replace(BASE, '').slice(0, 100));
      try { const h = new URL(r.url).host; const bh = new URL(BASE).host; if (h !== bh && h !== 'localhost' && h !== '127.0.0.1') cur.ext.push(h); } catch {}
    }
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  for (const r of ROUTES) {
    cur = { bad: [], errs: [], exc: [], ext: [] };
    await send('Page.navigate', { url: BASE + r });
    await sleep(9000);
    const h = (await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true })).result.value || 1000;
    for (let y = 0; y < Math.min(h, 12000); y += 700) { await send('Runtime.evaluate', { expression: `window.scrollTo(0,${y})` }); await sleep(280); }
    await sleep(1200);
    const title = (await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true })).result.value;
    const imgs = JSON.parse((await send('Runtime.evaluate', { expression: `JSON.stringify([...document.images].filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.currentSrc||i.src))`, returnByValue: true })).result.value);
    const h2 = (await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true })).result.value;
    console.log(`\n== ${r} | title="${title}" | height=${h2} | brokenImgs=${JSON.stringify(imgs.slice(0, 6))}`);
    console.log('   consoleErrors:', JSON.stringify([...new Set(cur.errs)].slice(0, 6)));
    console.log('   exceptions:', JSON.stringify([...new Set(cur.exc)].slice(0, 4)));
    console.log('   bad:', JSON.stringify([...new Set(cur.bad)].slice(0, 8)));
    console.log('   externalHosts:', JSON.stringify([...new Set(cur.ext)].slice(0, 12)));
  }
  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
