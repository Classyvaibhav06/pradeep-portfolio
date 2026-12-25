// Injected into mirrored pages. Keeps the clone fully client-side:
//  - turns Next.js App Router <Link> navigations into normal full-page loads
//  - serves captured API responses from local fixtures instead of the live backend
(function () {
  if (window.__cloneShim) return;
  window.__cloneShim = true;

  var ORIGIN = location.origin;

  // ---- 1. Full-page navigation for internal links (capture phase beats React's handlers)
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href.startsWith('#') || a.target === '_blank' || a.hasAttribute('download')) return;
    var url;
    try { url = new URL(href, location.href); } catch (_) { return; }
    if (url.origin !== location.origin) return;
    // let the mailto / external decode links pass through
    e.preventDefault();
    e.stopPropagation();
    location.href = url.pathname + url.search + url.hash;
  }, true);

  // ---- 2. API fixtures
  var FIX = {
    visitors: '/__fixtures/www_armandev_space_api_visitors.json',
    spotify: '/__fixtures/www_armandev_space_api_spotify_playback.json',
    prOpened: '/__fixtures/www_armandev_space_api_github_pr_activity__type_opened.json',
    prClosed: '/__fixtures/www_armandev_space_api_github_pr_activity__type_closed.json',
    prMerged: '/__fixtures/www_armandev_space_api_github_pr_activity__type_merged.json',
    comments: '/__fixtures/portfolio_3_backend_vercel_app_api_comments.json',
  };
  var cache = {};
  var origFetch = window.fetch;
  function fixture(path) {
    if (!cache[path]) cache[path] = origFetch(path).then(function (r) { return r.text(); });
    return cache[path];
  }
  function jsonResponse(text, status) {
    return new Response(text, { status: status || 200, headers: { 'Content-Type': 'application/json' } });
  }
  function matchFixture(abs, method) {
    var p = abs.pathname;
    if (p === '/api/visitors') return FIX.visitors;
    if (p === '/api/spotify/playback') return FIX.spotify;
    if (p === '/api/github/pr-activity') {
      var t = abs.searchParams.get('type');
      if (t === 'opened') return FIX.prOpened;
      if (t === 'closed') return FIX.prClosed;
      return FIX.prMerged;
    }
    if (abs.host === 'portfolio-3-backend.vercel.app') {
      if (p === '/api/comments' && method === 'GET') return FIX.comments;
      if (p === '/api/auth/me') return '401';
    }
    return null;
  }

  window.fetch = function (input, init) {
    var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    var method = ((init && init.method) || 'GET').toUpperCase();
    var abs;
    try { abs = new URL(rawUrl, location.href); } catch (_) { return origFetch.apply(this, arguments); }

    // RSC prefetch / navigation requests -> empty 200
    try {
      var hdrs = (init && init.headers) || {};
      var isRsc = hdrs['RSC'] || hdrs['rsc'] || (hdrs.get && hdrs.get('RSC')) || abs.searchParams.has('_rsc');
      if (isRsc && abs.origin === ORIGIN) return Promise.resolve(new Response('', { status: 200, headers: { 'content-type': 'text/x-component' } }));
    } catch (_) {}

    var fix = matchFixture(abs, method);
    if (fix === '401') return Promise.resolve(jsonResponse('{"error":"unauthorized"}', 401));
    if (fix) return fixture(fix).then(function (t) { return jsonResponse(t, 200); });

    // third-party GitHub contributions API is CORS-open; keep it real but cached in sessionStorage
    return origFetch.apply(this, arguments);
  };
})();
