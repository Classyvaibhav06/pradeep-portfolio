// Local static server for the mirrored frontend.
// Usage: node server.js [port]
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 4173);
const ROOT = path.join(__dirname, 'mirror');
const PAGES = path.join(ROOT, '__pages');
const ORIGIN = 'https://www.armandev.space';

const ROUTES = {
  '/': 'home',
  '/projects': 'projects',
  '/shenanigans': 'shenanigans',
  '/blogs': 'blogs',
  '/blogs/phase-1-retrospective': 'blogs-phase-1-retrospective',
  '/blogs/p2pk-escrow-system': 'blogs-p2pk-escrow-system',
  '/blogs/sob-2026': 'blogs-sob-2026',
  '/blogs/dns': 'blogs-dns',
  '/blogs/curls': 'blogs-curls',
  '/guestbook': 'guestbook',
  '/resume': 'resume',
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.xml': 'application/xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};

let imageMap = {};
try { imageMap = JSON.parse(fs.readFileSync(path.join(ROOT, '_next', 'image-map.json'), 'utf8')); } catch {}
// index by decoded url+w+q
const imgByKey = new Map();
const imgByUrl = new Map();
for (const [k, hash] of Object.entries(imageMap)) {
  try {
    const q = new URL('http://x' + k).searchParams;
    const key = `${q.get('url')}|${q.get('w')}|${q.get('q')}`;
    imgByKey.set(key, hash);
    const arr = imgByUrl.get(q.get('url')) || []; arr.push(hash); imgByUrl.set(q.get('url'), arr);
  } catch {}
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function serveFile(res, file, extraHeaders = {}) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found: ' + file, { 'Content-Type': 'text/plain' });
    const ext = path.extname(file).toLowerCase();
    send(res, 200, buf, { 'Content-Type': MIME[ext] || 'application/octet-stream', ...extraHeaders });
  });
}

function injectShim(html) {
  const shim = '<script src="/__clone.js"></script>';
  if (html.includes(shim)) return html;
  const i = html.lastIndexOf('</body>');
  return i === -1 ? html + shim : html.slice(0, i) + shim + html.slice(i);
}

function proxyFallback(res, reqUrl) {
  fetch(ORIGIN + reqUrl, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' } })
    .then(async r => {
      if (!r.ok) return send(res, r.status, 'Upstream ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      send(res, 200, buf, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' });
    })
    .catch(() => send(res, 502, 'Upstream fetch failed'));
}

const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad request'); }
  let p = decodeURIComponent(u.pathname);

  // clone shim
  if (p === '/__clone.js') return serveFile(res, path.join(__dirname, 'clone-shim.js'));

  // image optimizer
  if (p === '/_next/image') {
    const url = u.searchParams.get('url') || '';
    const w = u.searchParams.get('w') || '';
    const q = u.searchParams.get('q') || '75';
    const hash = imgByKey.get(`${url}|${w}|${q}`) || (imgByUrl.get(url) || [])[0];
    if (hash) {
      const f = path.join(ROOT, '_next', 'image-cache', hash);
      if (fs.existsSync(f)) {
        const ext = (url.split('?')[0].match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
        const ct = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif' }[ext];
        return fs.readFile(f, (err, buf) => err ? send(res, 404, 'Not found') : send(res, 200, buf, { 'Content-Type': ct || 'application/octet-stream' }));
      }
    }
    if (url.startsWith('/')) {
      const f = path.join(ROOT, url.split('?')[0].replace(/^\//, ''));
      if (fs.existsSync(f)) return serveFile(res, f);
    }
    if (/^https?:\/\//.test(url)) return proxyFallback(res, '/_next/image?' + u.searchParams.toString());
    return send(res, 404, 'Image not found');
  }

  // pages / routes
  const clean = p.replace(/\/+$/, '') || '/';
  if (ROUTES[clean.toLowerCase()]) {
    const f = path.join(PAGES, ROUTES[clean.toLowerCase()] + '.html');
    if (fs.existsSync(f)) {
      const html = injectShim(fs.readFileSync(f, 'utf8'));
      return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }
  if (p === '/index.html') {
    const f = path.join(PAGES, 'home.html');
    if (fs.existsSync(f)) return send(res, 200, injectShim(fs.readFileSync(f, 'utf8')), { 'Content-Type': 'text/html; charset=utf-8' });
  }

  // static mirror files (ignore query string)
  const rel = p.replace(/^\/+/, '');
  const f = path.join(ROOT, rel);
  if (rel && !rel.includes('..') && fs.existsSync(f) && fs.statSync(f).isFile()) return serveFile(res, f);

  // missing asset -> proxy so nothing breaks visually, but log it
  if (/\.[a-z0-9]{2,5}$/i.test(p) && !p.startsWith('/_next/static/')) {
    console.log('[proxy]', req.url);
    return proxyFallback(res, req.url);
  }
  console.log('[404]', req.method, req.url, req.headers['rsc'] ? '(RSC)' : '');
  send(res, 404, 'Not found');
});

server.listen(PORT, () => console.log(`Clone running at http://localhost:${PORT}`));
