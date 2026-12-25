// Adds extra routes (blog posts) to the mirror: pages + any new assets.
// Usage: node add-routes.js /blogs/dns /blogs/curls ...
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ORIGIN = 'https://www.armandev.space';
const ROOT = path.join(__dirname, '..', 'mirror');
const PAGES = path.join(ROOT, '__pages');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EXT_HOSTS = ['https://skillicons.dev/', 'https://cdn.simpleicons.org/', 'https://avatars.githubusercontent.com/'];

const routes = process.argv.slice(2);
if (!routes.length) { console.error('no routes'); process.exit(1); }

function curl(url, dest) {
  return new Promise((resolve) => {
    execFile('curl.exe', ['-sS', '-L', '--max-time', '120', '-A', UA, '-o', dest, '-w', '%{http_code}', url], { maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? '000' : (stdout || '').trim()));
  });
}
const extOf = (ct) => ct.includes('svg') ? '.svg' : ct.includes('png') ? '.png' : ct.includes('jpeg') ? '.jpg' : ct.includes('webp') ? '.webp' : ct.includes('gif') ? '.gif' : ct.includes('icon') ? '.ico' : '.bin';
function decodeEnt(s) { return s.replace(/&amp;/g, '&'); }

(async () => {
  const imgMapPath = path.join(ROOT, '_next', 'image-map.json');
  const imgMap = JSON.parse(fs.readFileSync(imgMapPath, 'utf8'));
  const extMapPath = path.join(ROOT, 'ext', 'ext-map.json');
  const extMap = JSON.parse(fs.readFileSync(extMapPath, 'utf8'));

  for (const route of routes) {
    const slug = route.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const outHtml = path.join(PAGES, slug + '.html');
    const tmp = outHtml + '.dl';
    const code = await curl(ORIGIN + route, tmp);
    if (code !== '200') { console.log('[page FAIL]', route, code); continue; }
    const html = fs.readFileSync(tmp, 'utf8');
    fs.writeFileSync(outHtml, html); fs.unlinkSync(tmp);
    console.log('[page]', route, '->', slug + '.html', html.length);

    // collect urls
    const urls = new Set();
    const add = (u) => { if (!u) return; u = decodeEnt(u).trim(); if (!u || /^(data:|mailto:|#|javascript:)/.test(u)) return; urls.add(u); };
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) add(m[1]);
    for (const m of html.matchAll(/srcSet="([^"]+)"/g)) m[1].split(',').forEach(p => add(p.trim().split(/\s+/)[0]));
    for (const m of html.matchAll(/url\(([^)]+)\)/g)) add(m[1].replace(/^['"]|['"]$/g, ''));
    for (const m of html.matchAll(/\/_next\/static\/immutable\/(?:chunks|media)\/[A-Za-z0-9_.\-]+\.(?:js|css|woff2|woff|ttf|png|jpg|jpeg|webp|svg|gif|ico)/g)) add(m[0]);

    let added = { static: 0, images: 0, local: 0, ext: 0 };
    const queue = [...urls];
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi];
      if (u.startsWith('/_next/image?')) {
        if (imgMap[u] && fs.existsSync(path.join(ROOT, '_next', 'image-cache', imgMap[u]))) continue;
        const hash = crypto.createHash('sha1').update(u).digest('hex').slice(0, 16);
        const dest = path.join(ROOT, '_next', 'image-cache', hash);
        const c = await curl(ORIGIN + u, dest);
        if (c === '200' && fs.existsSync(dest) && fs.statSync(dest).size > 500) { imgMap[u] = hash; added.images++; } else { try { fs.unlinkSync(dest); } catch {} console.log('  [img FAIL]', u, c); }
      } else if (u.startsWith('/_next/static/')) {
        const clean = u.split('?')[0];
        const dest = path.join(ROOT, clean.replace(/^\//, ''));
        if (fs.existsSync(dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const c = await curl(ORIGIN + u, dest);
        if (c === '200') {
          added.static++;
          if (clean.endsWith('.js')) {
            // scan new js for chunk references
            const txt = fs.readFileSync(dest, 'utf8');
            for (const m of txt.matchAll(/static\/immutable\/chunks\/([A-Za-z0-9_\-]+\.(?:js|css))/g)) queue.push('/_next/static/immutable/chunks/' + m[1]);
            for (const m of txt.matchAll(/["'`]([A-Za-z0-9_\-]{4,}\.js)["'`]/g)) queue.push('/_next/static/immutable/chunks/' + m[1]);
            for (const m of txt.matchAll(/static\/immutable\/media\/[A-Za-z0-9_.\-]+\.(?:woff2?|png|jpg|jpeg|webp|svg|gif|ico)/g)) queue.push('/_next/' + m[0]);
          } else if (clean.endsWith('.css')) {
            const css = fs.readFileSync(dest, 'utf8');
            for (const m of css.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) {
              const ref = m[2]; if (ref.startsWith('data:')) continue;
              if (ref.startsWith('/')) queue.push(ref); else queue.push(new URL(ref, 'http://x' + clean).pathname);
            }
          }
        } else { try { fs.unlinkSync(dest); } catch {} console.log('  [static FAIL]', u, c); }
      } else if (u.startsWith('/_next/')) {
        const clean = u.split('?')[0]; const dest = path.join(ROOT, clean.replace(/^\//, ''));
        if (fs.existsSync(dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const c = await curl(ORIGIN + u, dest); if (c === '200') added.static++; else { try { fs.unlinkSync(dest); } catch {} }
      } else if (EXT_HOSTS.some(h => u.startsWith(h))) {
        if (extMap[u]) continue;
        const name = crypto.createHash('sha1').update(u).digest('hex').slice(0, 12);
        const tmpf = path.join(ROOT, 'ext', name + '.dl');
        const c = await curl(u, tmpf);
        if (c === '200') {
          const buf = fs.readFileSync(tmpf);
          let ext = '.bin';
          if (buf.slice(0, 200).toString().includes('<svg')) ext = '.svg';
          else if (buf[0] === 0x89 && buf[1] === 0x50) ext = '.png';
          else if (buf[0] === 0xff && buf[1] === 0xd8) ext = '.jpg';
          else if (buf.slice(0, 4).toString() === 'RIFF') ext = '.webp';
          else if (buf.slice(0, 3).toString() === 'GIF') ext = '.gif';
          fs.renameSync(tmpf, path.join(ROOT, 'ext', name + ext));
          extMap[u] = '/ext/' + name + ext; added.ext++;
        } else { try { fs.unlinkSync(tmpf); } catch {} console.log('  [ext FAIL]', u, c); }
      } else if (u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/cdn-cgi/') && !u.startsWith('/og') && /\.(webp|png|jpg|jpeg|gif|svg|ico|avif|mp4|webm|woff2?|ttf|otf|json|txt|xml|pdf)(\?.*)?$/i.test(u)) {
        const clean = u.split('?')[0]; const dest = path.join(ROOT, clean.replace(/^\//, ''));
        if (fs.existsSync(dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const c = await curl(ORIGIN + u, dest); if (c === '200') added.local++; else { try { fs.unlinkSync(dest); } catch {} console.log('  [local FAIL]', u, c); }
      }
    }
    console.log('  added:', JSON.stringify(added));
  }
  fs.writeFileSync(imgMapPath, JSON.stringify(imgMap, null, 1));
  fs.writeFileSync(extMapPath, JSON.stringify(extMap, null, 1));
  console.log('DONE');
})();
