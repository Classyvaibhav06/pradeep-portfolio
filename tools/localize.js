// Rewrites external icon/avatar URLs in mirrored pages to local /ext paths,
// in both rendered HTML and the embedded RSC payload (including \u0026 escapes).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'mirror');
const PAGES = path.join(ROOT, '__pages');
const extMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'ext', 'ext-map.json'), 'utf8'));

// longest keys first to avoid prefix collisions
const keys = Object.keys(extMap).sort((a, b) => b.length - a.length);
let total = 0;
for (const f of fs.readdirSync(PAGES)) {
  if (!f.endsWith('.html')) continue;
  const p = path.join(PAGES, f);
  const orig = p + '.orig';
  if (!fs.existsSync(orig)) fs.copyFileSync(p, orig);
  let html = fs.readFileSync(orig, 'utf8');
  let count = 0;
  for (const k of keys) {
    const local = extMap[k];
    const variants = new Set([
      k,
      k.replace(/&/g, '&amp;'),
      k.replace(/&/g, '\\u0026'),
      k.replace(/\//g, '\\/'),
    ]);
    for (const v of variants) {
      const parts = html.split(v);
      if (parts.length > 1) { count += parts.length - 1; html = parts.join(local); }
    }
  }
  fs.writeFileSync(p, html);
  console.log(f, 'replaced', count);
  total += count;
}
console.log('total', total);
