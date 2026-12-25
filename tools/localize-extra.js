// Localizes remaining third-party images: friend-site cards + Spotify placeholder logo.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..', 'mirror');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const extMapPath = path.join(ROOT, 'ext', 'ext-map.json');
const extMap = JSON.parse(fs.readFileSync(extMapPath, 'utf8'));
fs.mkdirSync(path.join(ROOT, 'ext', 'friends'), { recursive: true });

const extras = {
  'https://xevrion.dev/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fdownload%20(10).2b1vjeol7z5xb.jpeg&w=750&q=75': { rel: 'ext/friends/xevrion.jpg', url: 'https://xevrion.dev/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fdownload%20(10).2b1vjeol7z5xb.jpeg&w=750&q=75' },
  'https://www.gurudes.tech/HeroImage.png': { rel: 'ext/friends/gurudes.png', url: 'https://www.gurudes.tech/HeroImage.png' },
  'https://www.nikhilverse.pro/PixelNikhil.png': { rel: 'ext/friends/nikhilverse.png', url: 'https://www.nikhilverse.pro/PixelNikhil.png' },
};
for (const [key, { rel, url }] of Object.entries(extras)) {
  const dest = path.join(ROOT, rel);
  if (!fs.existsSync(dest)) {
    const code = execFileSync('curl.exe', ['-sS', '-L', '--max-time', '60', '-A', UA, '-o', dest, '-w', '%{http_code}', url]).toString().trim();
    console.log('download', rel, code, fs.existsSync(dest) ? fs.statSync(dest).size : 0);
    if (code !== '200') { try { fs.unlinkSync(dest); } catch {} continue; }
  }
  extMap[key] = '/' + rel;
}

// Spotify placeholder logo used by the Now Playing card when idle
const spotifyRel = 'ext/spotify-logo.svg';
const spotifyDest = path.join(ROOT, spotifyRel);
if (!fs.existsSync(spotifyDest)) {
  const code = execFileSync('curl.exe', ['-sS', '-L', '--max-time', '60', '-A', UA, '-o', spotifyDest, '-w', '%{http_code}', 'https://upload.wikimedia.org/wikipedia/commons/1/19/Spotify_logo_without_text.svg']).toString().trim();
  console.log('download', spotifyRel, code, fs.existsSync(spotifyDest) ? fs.statSync(spotifyDest).size : 0);
}
const chunk = path.join(ROOT, '_next', 'static', 'immutable', 'chunks', '0mbsnjkfo161k.js');
let js = fs.readFileSync(chunk, 'utf8');
const before = 'https://upload.wikimedia.org/wikipedia/commons/1/19/Spotify_logo_without_text.svg';
if (js.includes(before)) {
  js = js.split(before).join('/' + spotifyRel);
  fs.writeFileSync(chunk, js);
  console.log('rewrote spotify logo url in chunk');
}
fs.writeFileSync(extMapPath, JSON.stringify(extMap, null, 1));
console.log('ext map size', Object.keys(extMap).length);
