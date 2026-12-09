// MARKETING-SEO-PLAN MS2.7: on a prerendered public page, starts the app only after the page has painted, so on a
// slow phone the stylesheet isn't sharing the connection with ~45 app files (written in by src/prerender/render.tsx).
// The app then takes over from the painted page (PrerenderHandoff). A file, not an inline script: the CSP allows
// only our own scripts.
(function () {
  var tag = document.currentScript;
  var app = tag && tag.getAttribute('data-app');
  if (!app) {
    return;
  }
  var preload = (tag.getAttribute('data-preload') || '').split(' ').filter(Boolean);
  var started = false;
  function start() {
    if (started) {
      return;
    }
    started = true;
    preload.forEach(function (href) {
      var link = document.createElement('link');
      link.rel = 'modulepreload';
      link.crossOrigin = '';
      link.href = href;
      document.head.appendChild(link);
    });
    var script = document.createElement('script');
    script.type = 'module';
    script.crossOrigin = '';
    script.src = app;
    document.head.appendChild(script);
  }
  // A frame callback runs just before the first paint; the timeout lands just after it. A background tab paints no
  // frames, so it starts on the fallback timer instead.
  requestAnimationFrame(function () {
    setTimeout(start, 0);
  });
  setTimeout(start, 3000);
})();
