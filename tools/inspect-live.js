// Inspect the live site: capture API responses as fixtures + find floating overlay elements.
// Usage: node inspect-live.js
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const URL_ = 'https://www.armandev.space/';
const PORT = 9400 + Math.floor(Math.random() * 300);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-'));
const FIX = path.join(__dirname, '..', 'mirror', '__fixtures');
fs.mkdirSync(FIX, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--mute-audio', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

async function main() {
  let target;
  for (let i = 0; i < 60; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find(t => t.type === 'page'); if (target) break; } catch {}
    await sleep(200);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const reqs = new Map(); // requestId -> {url, method, type, postData}
  const responses = [];
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === 'Network.requestWillBeSent') {
      const r = m.params.request;
      if (['Fetch', 'XHR'].includes(m.params.type) || /\/api\/|jogruber|vercel\.app/.test(r.url)) reqs.set(m.params.requestId, { url: r.url, method: r.method, type: m.params.type, postData: r.postData });
    }
    if (m.method === 'Network.loadingFinished' && reqs.has(m.params.requestId)) {
      const info = reqs.get(m.params.requestId);
      try {
        const r = await send('Network.getResponseBody', { requestId: m.params.requestId });
        let body = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
        responses.push({ ...info, body });
      } catch (e) { responses.push({ ...info, body: null, err: e.message }); }
    }
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(12000);
  const hRes = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
  const total = Math.min(hRes.result.value || 1000, 12000);
  for (let y = 0; y < total; y += 800) { await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${y})` }); await sleep(300); }
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' });
  await sleep(2000);

  // Save API responses
  const saved = [];
  for (const r of responses) {
    if (r.body == null) { console.log('NOBODY', r.method, r.url); continue; }
    const u = new URL(r.url);
    const name = (u.host.replace(/[^a-z0-9]+/gi, '_') + u.pathname.replace(/[^a-z0-9]+/gi, '_') + (u.search ? '_' + u.search.replace(/[^a-z0-9]+/gi, '_') : '')).slice(0, 120);
    fs.writeFileSync(path.join(FIX, name + '.json'), r.body);
    saved.push({ url: r.url, method: r.method, file: name + '.json', len: r.body.length });
    console.log('FIXTURE', r.method, r.url, '->', name + '.json', r.body.length);
  }
  fs.writeFileSync(path.join(FIX, '_manifest.json'), JSON.stringify(saved, null, 1));

  // Find floating overlay elements (stickers etc.)
  const probe = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      out.push({ tag: el.tagName, cls: (el.className && el.className.baseVal !== undefined ? el.className.baseVal : String(el.className||'')).slice(0,140), rect: [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)], z: cs.zIndex, html: el.outerHTML.slice(0, 420) });
    }
    return JSON.stringify(out);
  })()` });
  const floats = JSON.parse(probe.result.value);
  console.log('FLOATING_COUNT', floats.length);
  fs.writeFileSync(path.join(__dirname, '..', 'live-floating.json'), JSON.stringify(floats, null, 1));
  for (const f of floats.slice(0, 40)) console.log('FLOAT', f.tag, f.rect.join(','), 'z=' + f.z, '|', f.cls.slice(0, 70), '|', f.html.slice(0, 150).replace(/\n/g, ' '));
  ws.close(); chrome.kill(); process.exit(0);
}
main().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
