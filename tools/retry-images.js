// Retry missing /_next/image variants using curl.exe
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', 'mirror');
const ORIGIN = 'https://www.armandev.space';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const report = JSON.parse(fs.readFileSync(path.join(ROOT, '__mirror-report.json'), 'utf8'));
const mapPath = path.join(ROOT, '_next', 'image-map.json');
const imgMap = JSON.parse(fs.readFileSync(mapPath, 'utf8'));

const missing = report.imageOpt.filter(u => !imgMap[u] || !fs.existsSync(path.join(ROOT, '_next', 'image-cache', imgMap[u])));
console.log('missing:', missing.length);

function dl(u) {
  return new Promise((resolve) => {
    const hash = crypto.createHash('sha1').update(u).digest('hex').slice(0, 16);
    const dest = path.join(ROOT, '_next', 'image-cache', hash);
    const tmp = dest + '.part';
    execFile('curl.exe', ['-sS', '-L', '--max-time', '120', '-A', UA, '-H', 'Accept: image/avif,image/webp,image/*,*/*;q=0.8', '-o', tmp, '-w', '%{http_code}', ORIGIN + u], { maxBuffer: 1024 * 1024 }, (err, stdout) => {
      const code = (stdout || '').trim();
      let ok = false;
      try {
        if (!err && code === '200' && fs.statSync(tmp).size > 500) {
          fs.renameSync(tmp, dest); imgMap[u] = hash; ok = true;
        } else { try { fs.unlinkSync(tmp); } catch {} }
      } catch {}
      resolve(ok);
    });
  });
}

(async () => {
  let i = 0, ok = 0;
  async function worker() {
    while (i < missing.length) {
      const u = missing[i++];
      if (await dl(u)) ok++; else console.log('FAIL', u);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  fs.writeFileSync(mapPath, JSON.stringify(imgMap, null, 1));
  console.log('recovered:', ok, 'of', missing.length, ' total mapped:', Object.keys(imgMap).length);
})();
