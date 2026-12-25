// Downloads any remaining external images referenced by mirrored pages (blog post images).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..', 'mirror');
const PAGES = path.join(ROOT, '__pages');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const extMapPath = path.join(ROOT, 'ext', 'ext-map.json');
const extMap = JSON.parse(fs.readFileSync(extMapPath, 'utf8'));
fs.mkdirSync(path.join(ROOT, 'ext', 'posts'), { recursive: true });

const found = new Set();
for (const f of fs.readdirSync(PAGES).filter(x => x.endsWith('.orig'))) {
  const h = fs.readFileSync(path.join(PAGES, f), 'utf8');
  for (const m of h.matchAll(/https?:\/\/[^"'\s\\<>)]+/g)) {
    const u = m[0].replace(/&amp;/g, '&');
    if (/\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(u) && !u.startsWith('https://armandev.space') && !u.startsWith('https://www.armandev.space') && !extMap[u]) found.add(u);
  }
}
console.log('remaining external images:', found.size);
for (const u of found) {
  const hash = crypto.createHash('sha1').update(u).digest('hex').slice(0, 12);
  const tmp = path.join(ROOT, 'ext', 'posts', hash + '.dl');
  let code = '000';
  try { code = execFileSync('curl.exe', ['-sS', '-L', '--max-time', '60', '-A', UA, '-o', tmp, '-w', '%{http_code}', u], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) {}
  if (code !== '200' || !fs.existsSync(tmp) || fs.statSync(tmp).size < 100) { try { fs.unlinkSync(tmp); } catch {} console.log('FAIL', code, u); continue; }
  const buf = fs.readFileSync(tmp);
  let ext = '.bin';
  if (buf.slice(0, 200).toString().includes('<svg')) ext = '.svg';
  else if (buf[0] === 0x89 && buf[1] === 0x50) ext = '.png';
  else if (buf[0] === 0xff && buf[1] === 0xd8) ext = '.jpg';
  else if (buf.slice(0, 4).toString() === 'RIFF') ext = '.webp';
  else if (buf.slice(0, 3).toString() === 'GIF') ext = '.gif';
  const rel = 'ext/posts/' + hash + ext;
  fs.renameSync(tmp, path.join(ROOT, rel));
  extMap[u] = '/' + rel;
  console.log('saved', rel, buf.length, '<-', u.slice(0, 90));
}
fs.writeFileSync(extMapPath, JSON.stringify(extMap, null, 1));
console.log('ext map size', Object.keys(extMap).length);
