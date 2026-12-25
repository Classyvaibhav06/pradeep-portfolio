# armandev.space — frontend clone (local mirror)

A local, self-contained mirror of the public frontend of **https://www.armandev.space**.
It runs the site's real HTML, CSS, JS chunks, fonts and images, with the API data
snapshotted into local fixtures so the pages render the same as the live site.

## Run it

```powershell
node server.js 4173
# then open http://localhost:4173
```

or double-click `start.bat` (starts the server and opens the browser).

Requires Node.js 18+ (no npm install needed).

## What is mirrored

| Route | Page |
|---|---|
| `/` | Home (hero, tech stack, experience, projects, GitHub activity, hackathons, guestbook preview, footer, globe) |
| `/projects` | All projects |
| `/Shenanigans` | Side projects / experiments |
| `/blogs` | Blog index |
| `/blogs/phase-1-retrospective` | Blog post |
| `/blogs/p2pk-escrow-system` | Blog post |
| `/blogs/sob-2026` | Blog post |
| `/blogs/dns` | Blog post |
| `/blogs/curls` | Blog post |
| `/guestbook` | Guestbook |
| `/resume` | Resume (PDF rendered by pdf.js) |

Everything lives in `mirror/`:

- `__pages/` — the 11 rendered HTML pages (`*.html.orig` = untouched upstream HTML)
- `_next/static/immutable/` — JS chunks, CSS, fonts, pdf.js worker
- `_next/image-cache/` + `_next/image-map.json` — every `/_next/image` variant
- `hero-wind/`, `project-img/`, `socials/`, `tech-icons/`, `Logo*.webp`, `arman_resume.pdf`, ...
- `ext/` — third-party icons/avatars/images localized to local files (skillicons, simpleicons, GitHub avatars, comment avatars, friend-site cards, blog images, Spotify placeholder)
- `__fixtures/` — captured API responses used by `clone-shim.js`:
  - `POST/GET /api/visitors` (peeps counter)
  - `GET /api/spotify/playback`
  - `GET /api/github/pr-activity?type=merged|opened|closed`
  - `GET https://portfolio-3-backend.vercel.app/api/comments` (guestbook entries)
  - `/api/auth/me` → 401 (signed out)

`clone-shim.js` is injected into every page by `server.js`. It:

1. turns internal `<Link>` clicks into normal full-page loads (so Next.js client
   router requests never hit missing endpoints),
2. answers the API calls above from the local fixtures,
3. swallows RSC prefetch requests.

## Known limits (snapshot, not a live backend)

- **Read-only snapshot.** Guestbook sign-in/posting, live Spotify playback, the
  visitor counter and live GitHub PR activity are frozen at capture time
  (Dec 22, 2026). The UI is fully interactive but those actions cannot change state.
- **"Book a call"** uses the Cal.com embed loaded from `app.cal.com` — it needs
  internet access (the booking page itself is a third-party live service).
- The theme toggle, Ctrl+K command palette, mobile menu, project filters, PDF
  viewer, animations, stickers, heatmap, etc. all work locally.
- Content belongs to Arman Thakur; this mirror is for personal/offline viewing.

## How it was built (`tools/`)

| Script | Purpose |
|---|---|
| `mirror.js` | Downloads all pages, crawls JS chunks / CSS deps, images, external icons |
| `retry-images.js` | Retries failed `/_next/image` variants via curl |
| `add-routes.js` | Mirrors extra routes (the 5 blog posts) + their assets |
| `localize.js` | Rewrites external asset URLs to `/ext/...` in HTML and RSC payloads |
| `localize-extra.js` | Friend-site cards + Spotify placeholder logo |
| `localize-fixtures.js` | Downloads comment avatars, rewrites fixture URLs |
| `localize-posts.js` | Downloads images referenced inside blog posts |
| `inspect-live.js` | Captures live API responses as fixtures |
| `check-pages.js`, `interact.js`, `shot.js`, `tile.js`, `oneshot.js`, `eval-live.js` | Verification helpers (heights, console errors, interactions, screenshots) |

Verification results at capture time: all 11 routes have the **same document
height and title as the live site**, zero console errors / exceptions, zero
broken images, and all navigation / theme / palette / mobile-menu / PDF tests pass.

`shots/` holds the comparison screenshots (live vs local).
