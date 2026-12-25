// Localizes remote image URLs inside the captured API fixtures (comment avatars).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..', 'mirror');
const FIX = path.join(ROOT, '__fixtures');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const file = path.join(FIX, 'portfolio_3_backend_vercel_app_api_comments.json');
let txt = fs.readFileSync(file, 'utf8');
const urls = [...new Set((txt.match(/https:\/\/[^"]+/g) || []))];
fs.mkdirSync(path.join(ROOT, 'ext', 'comment-avatars'), { recursive: true });
for (const u of urls) {
  const hash = crypto.createHash('sha1').update(u).digest('hex').slice(0, 12);
  const rel = 'ext/comment-avatars/' + hash + '.jpg';
  const dest = path.join(ROOT, rel);
  if (!fs.existsSync(dest)) {
    try {
      execFileSync('curl.exe', ['-sS', '-L', '--max-time', '30', '-A', UA, '-o', dest, '-w', '%{http_code}', u]);
      const size = fs.statSync(dest).size;
      if (size < 100) { fs.unlinkSync(dest); console.log('FAIL', u); continue; }
      console.log('saved', rel, size);
    } catch (e) { console.log('ERR', u, e.message); continue; }
  }
  txt = txt.split(u).join('/' + rel);
}
fs.writeFileSync(file, txt);
console.log('remaining remote urls:', (txt.match(/https?:\/\//g) || []).length);
