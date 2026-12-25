// Interaction smoke test against the local clone.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const BASE = (process.argv[2] || 'http://localhost:4173').replace(/\/$/, '');
const PORT = 9900 + Math.floor(Math.random() * 80);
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
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n')[0]; return r.result.value; };
  const goto = async (p, wait = 7000) => { await send('Page.navigate', { url: BASE + p }); await sleep(wait); };
  const clickEl = async (selector) => {
    const pos = await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2}); })()`);
    if (!pos || pos.startsWith('EXC')) return 'no-el';
    const { x, y } = JSON.parse(pos);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    return 'clicked';
  };
  const key = async (k, code, mods = 0) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : undefined }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods }); };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  // 1. nav link click -> full page nav
  await goto('/', 8000);
  console.log('1. home loaded:', await ev('location.pathname + " | " + document.title'));
  console.log('   click nav Projects:', await clickEl('nav a[href="/projects"]'));
  await sleep(5000);
  console.log('   after click:', await ev('location.pathname + " | " + document.title + " | h1=" + (document.querySelector("h1")?.textContent||"").slice(0,40)'));

  // 2. project card click on /projects
  const projInfo = await ev(`JSON.stringify([...document.querySelectorAll('main a, main button, a[href], button')].map((e,i)=>({i, tag:e.tagName, href:e.getAttribute('href'), txt:(e.textContent||'').trim().slice(0,30), cls:String(e.className).slice(0,60)})).filter(x=>x.href && !['/','/projects','/Shenanigans','/blogs','/guestbook','/resume'].includes(x.href)).slice(0,8))`);
  console.log('2. link-like elements on /projects:', projInfo);

  // 3. theme toggle
  await goto('/', 7000);
  const before = await ev('document.documentElement.classList.contains("dark") + "|" + getComputedStyle(document.body).backgroundColor');
  console.log('3. theme before:', before, '| click:', await clickEl('button[aria-label="Toggle theme"]'));
  await sleep(1200);
  console.log('   theme after:', await ev('document.documentElement.classList.contains("dark") + "|" + getComputedStyle(document.body).backgroundColor + "|" + localStorage.getItem("theme-v2")'));
  await clickEl('button[aria-label="Toggle theme"]'); await sleep(800);
  console.log('   theme restored:', await ev('document.documentElement.classList.contains("dark")'));

  // 4. command palette
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 2, windowsVirtualKeyCode: 75 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 2 });
  await sleep(1500);
  console.log('4. palette open:', await ev(`(() => { const d = document.querySelector('[role="dialog"], [cmdk-root], [data-slot="command"]'); return d ? (d.textContent||'').replace(/\\s+/g,' ').slice(0,160) : 'not found'; })()`));
  // type 'dns'
  for (const ch of 'dns') { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code: 'Key' + ch.toUpperCase(), text: ch }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: 'Key' + ch.toUpperCase() }); await sleep(150); }
  await sleep(1200);
  console.log('   palette after typing dns:', await ev(`(() => { const d = document.querySelector('[role="dialog"], [cmdk-root], [data-slot="command"]'); return d ? (d.textContent||'').replace(/\\s+/g,' ').slice(0,260) : 'not found'; })()`));
  const palItem = await ev(`(() => { const d = document.querySelector('[role="dialog"], [cmdk-root], [data-slot="command"]'); if (!d) return null; const it = d.querySelector('[cmdk-item], [role="option"]'); if (!it) return null; const r = it.getBoundingClientRect(); return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2,txt:(it.textContent||'').slice(0,50)}); })()`);
  console.log('   first palette item:', palItem);
  if (palItem && palItem.startsWith('{')) { const { x, y } = JSON.parse(palItem); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); await sleep(4500); console.log('   after palette click:', await ev('location.pathname + " | " + document.title')); }

  // 5. mobile menu
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto('/', 7000);
  console.log('5. mobile: hamburger present:', await ev('!!document.querySelector(\'button[aria-label="Open menu"]\')'), '| click:', await clickEl('button[aria-label="Open menu"]'));
  await sleep(1500);
  console.log('   mobile menu open:', await ev(`(() => { const b = document.querySelector('button[aria-label="Open menu"]'); return (b ? b.getAttribute('aria-expanded') : 'no-btn') + ' | linksVisible=' + [...document.querySelectorAll('a[href="/projects"],a[href="/blogs"]')].filter(a => a.getBoundingClientRect().width > 0 && getComputedStyle(a).visibility !== 'hidden').length; })()`));

  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error('ERR', e.message); try { chrome.kill(); } catch {} process.exit(1); });
