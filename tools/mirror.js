// Mirrors the public frontend of armandev.space into ./mirror
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ORIGIN = 'https://www.armandev.space';
const OUT = path.join(__dirname, '..', 'mirror');
const PAGES_DIR = path.join(OUT, '__pages');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ROUTES = {
  '/': 'home',
  '/projects': 'projects',
  '/Shenanigans': 'shenanigans',
  '/blogs': 'blogs',
  '/guestbook': 'guestbook',
  '/resume': 'resume',
};

const EXT_HOSTS = [
  'https://skillicons.dev/',
  'https://cdn.simpleicons.org/',
  'https://avatars.githubusercontent.com/',
];

const fetched = new Map(); // remote url -> {ok, status, buf, contentType}

async function get(url, opts = {}) {
  if (fetched.has(url)) return fetched.get(url);
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9' },
        redirect: 'follow',
      });
      const buf = Buffer.from(await res.arrayBuffer());
      const rec = { ok: res.ok, status: res.status, buf, contentType: res.headers.get('content-type') || '' };
      fetched.set(url, rec);
      return rec;
    } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
  const rec = { ok: false, status: 0, buf: Buffer.alloc(0), contentType: '', err: String(lastErr) };
  fetched.set(url, rec);
  return rec;
}

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

function save(rel, buf) {
  const p = path.join(OUT, rel);
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, buf);
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&');
}

function extractAssetUrls(html) {
  const urls = new Set();
  const add = (u) => {
    if (!u) return;
    u = decodeEntities(u).trim();
    if (!u || u.startsWith('data:') || u.startsWith('mailto:') || u.startsWith('#') || u.startsWith('javascript:')) return;
    urls.add(u);
  };
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) add(m[1]);
  for (const m of html.matchAll(/srcSet="([^"]+)"/g)) m[1].split(',').forEach(p => add(p.trim().split(/\s+/)[0]));
  for (const m of html.matchAll(/url\(([^)]+)\)/g)) add(m[1].replace(/^['"]|['"]$/g, ''));
  // Next.js / RSC payloads: absolute asset URLs inside inline scripts
  for (const m of html.matchAll(/\/(?:_next\/static\/immutable\/(?:chunks|media)\/[A-Za-z0-9_.\-]+\.(?:js|css|woff2|woff|ttf|png|jpg|jpeg|webp|svg|gif|ico))/g)) add(m[0]);
  return [...urls];
}

const isRoute = (u) => Object.prototype.hasOwnProperty.call(ROUTES, u.replace(/\/$/, '') || '/');
const isPageNav = (u) => u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/_next/') && !u.startsWith('/cdn-cgi/') && !/\.[a-zA-Z0-9]{2,5}(?:$|\?)/.test(u) && !u.startsWith('/og');

async function main() {
  ensureDir(PAGES_DIR);

  // ---------- Phase 1: pages ----------
  const pageHtml = {};
  for (const [route, name] of Object.entries(ROUTES)) {
    const url = ORIGIN + (route === '/' ? '/' : route);
    const r = await get(url, { headers: { Accept: 'text/html' } });
    console.log('[page]', route, r.status, r.buf.length);
    if (r.ok && r.buf.length) {
      const html = r.buf.toString('utf8');
      pageHtml[route] = html;
      fs.writeFileSync(path.join(PAGES_DIR, name + '.html'), html);
    }
  }

  // ---------- Phase 2: collect assets from all pages ----------
  const staticFiles = new Set();   // /_next/static/... (internal)
  const imageOpt = new Set();      // /_next/image?url=...&w=...&q=...
  const localAssets = new Set();   // other root-relative files
  const extAssets = new Set();     // external images to localize

  const collect = (u) => {
    if (u.startsWith('/_next/image?')) { imageOpt.add(u); return; }
    if (u.startsWith('/_next/static/')) { staticFiles.add(u); return; }
    if (u.startsWith('/_next/')) { localAssets.add(u); return; }
    if (EXT_HOSTS.some(h => u.startsWith(h))) { extAssets.add(u); return; }
    if (u.startsWith('/')) {
      if (isRoute(u) || u.startsWith('/cdn-cgi/l/')) return;
      if (/\.(?:webp|png|jpg|jpeg|gif|svg|ico|avif|mp4|webm|woff2?|ttf|otf|json|txt|xml|js|css|pdf)(?:\?.*)?$/i.test(u)) localAssets.add(u);
      return;
    }
  };
  for (const html of Object.values(pageHtml)) extractAssetUrls(html).forEach(collect);

  console.log('initial: static', staticFiles.size, 'images', imageOpt.size, 'local', localAssets.size, 'ext', extAssets.size);

  // ---------- Phase 3: crawl JS chunks (turbopack chunk map) ----------
  const jsSeen = new Set();
  const jsQueue = [...staticFiles].filter(u => u.endsWith('.js'));
  jsQueue.forEach(u => jsSeen.add(u));

  async function downloadStatic(u) {
    const clean = u.split('?')[0];
    const r = await get(ORIGIN + u);
    if (!r.ok) { console.log('[static FAIL]', u, r.status); return null; }
    save(clean.replace(/^\//, ''), r.buf);
    return r;
  }

  // download all currently known static files first (js + css + fonts)
  for (const u of [...staticFiles]) {
    if (!u.endsWith('.js')) await downloadStatic(u);
  }

  const CHUNK_RE = /static\/immutable\/chunks\/([A-Za-z0-9_\-]+\.js)/g;
  const FILE_RE = /["'`]([A-Za-z0-9_\-]{4,}\.js)["'`]/g;
  let idx = 0;
  async function worker() {
    while (idx < jsQueue.length) {
      const u = jsQueue[idx++];
      const clean = u.split('?')[0];
      const local = path.join(OUT, clean.replace(/^\//, ''));
      let buf;
      if (fs.existsSync(local)) buf = fs.readFileSync(local);
      else { const r = await downloadStatic(u); if (!r) continue; buf = r.buf; }
      const txt = buf.toString('utf8');
      const cands = new Set();
      for (const m of txt.matchAll(CHUNK_RE)) cands.add('/_next/static/immutable/chunks/' + m[1]);
      for (const m of txt.matchAll(FILE_RE)) {
        const name = m[1];
        if (!name.endsWith('.js')) continue;
        cands.add('/_next/static/immutable/chunks/' + name);
      }
      // turbopack css / media references
      for (const m of txt.matchAll(/static\/immutable\/(?:media|chunks)\/[A-Za-z0-9_.\-]+\.(?:css|woff2?|png|jpg|jpeg|webp|svg|gif|ico)/g)) {
        cands.add('/_next/' + m[0]);
      }
      for (const c of cands) {
        if (c.endsWith('.js')) {
          if (!jsSeen.has(c)) { jsSeen.add(c); jsQueue.push(c); }
        } else if (!staticFiles.has(c)) {
          staticFiles.add(c);
          await downloadStatic(c);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  console.log('js chunks discovered:', jsQueue.length);

  // ---------- Phase 4: CSS -> url() deps ----------
  for (const u of [...staticFiles]) {
    if (!u.endsWith('.css')) continue;
    const local = path.join(OUT, u.replace(/^\//, ''));
    if (!fs.existsSync(local)) continue;
    const css = fs.readFileSync(local, 'utf8');
    for (const m of css.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) {
      let ref = m[2];
      if (ref.startsWith('data:')) continue;
      if (ref.startsWith('/')) {
        if (ref.startsWith('/_next/static/')) {
          if (!staticFiles.has(ref)) { staticFiles.add(ref); await downloadStatic(ref); }
        } else {
          localAssets.add(ref);
        }
      } else {
        // relative to css dir
        const abs = new URL(ref, 'http://x' + u).pathname;
        if (!staticFiles.has(abs)) { staticFiles.add(abs); await downloadStatic(abs); }
      }
    }
  }
  console.log('static after css crawl:', staticFiles.size);

  // ---------- Phase 5: local assets ----------
  let n = 0;
  async function dlLocal(u) {
    const clean = u.split('?')[0];
    const r = await get(ORIGIN + u);
    if (!r.ok || !r.buf.length) { console.log('[local FAIL]', u, r.status); return; }
    save(clean.replace(/^\//, ''), r.buf);
    n++;
  }
  const localList = [...localAssets];
  let li = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (li < localList.length) await dlLocal(localList[li++]);
  }));
  console.log('local assets downloaded:', n, 'of', localList.length);

  // ---------- Phase 6: /_next/image variants ----------
  const imgMap = {};
  let ii = 0; const imgList = [...imageOpt];
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (ii < imgList.length) {
      const u = imgList[ii++];
      const r = await get(ORIGIN + u);
      if (!r.ok || !r.buf.length) { console.log('[img FAIL]', u, r.status); continue; }
      const hash = crypto.createHash('sha1').update(u).digest('hex').slice(0, 16);
      save('_next/image-cache/' + hash, r.buf);
      imgMap[u] = hash;
    }
  }));
  fs.writeFileSync(path.join(OUT, '_next', 'image-map.json'), JSON.stringify(imgMap, null, 1));
  console.log('optimized images downloaded:', Object.keys(imgMap).length, 'of', imgList.length);

  // ---------- Phase 7: external assets ----------
  const extMap = {};
  const extList = [...extAssets];
  let ei = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (ei < extList.length) {
      const u = extList[ei++];
      const r = await get(u);
      if (!r.ok || !r.buf.length) { console.log('[ext FAIL]', u, r.status); continue; }
      const name = crypto.createHash('sha1').update(u).digest('hex').slice(0, 12);
      let ext = '.bin';
      const ct = r.contentType || '';
      if (ct.includes('svg')) ext = '.svg';
      else if (ct.includes('png')) ext = '.png';
      else if (ct.includes('jpeg') || ct.includes('jpg')) ext = '.jpg';
      else if (ct.includes('webp')) ext = '.webp';
      else if (ct.includes('gif')) ext = '.gif';
      else if (ct.includes('json')) ext = '.json';
      // skillicons returns svg for ?i=... requests
      if (u.startsWith('https://skillicons.dev/') && ext === '.bin') ext = '.svg';
      const rel = 'ext/' + name + ext;
      save(rel, r.buf);
      extMap[u] = '/' + rel;
    }
  }));
  fs.writeFileSync(path.join(OUT, 'ext', 'ext-map.json'), JSON.stringify(extMap, null, 1));
  console.log('external assets downloaded:', Object.keys(extMap).length, 'of', extList.length);

  // ---------- report ----------
  fs.writeFileSync(path.join(OUT, '__mirror-report.json'), JSON.stringify({
    pages: Object.keys(pageHtml), staticFiles: [...staticFiles], imageOpt: imgList,
    localAssets: localList, extAssets: extList, jsChunks: jsQueue,
  }, null, 1));
  console.log('DONE');
}

main().catch(e => { console.error(e); process.exit(1); });
