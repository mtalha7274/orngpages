// Puts the dark theme on before the first paint, so a dark-mode visit never flashes white. A file, not an inline
// script: the dashboard's CSP allows only its own scripts. src/lib/theme.ts keeps it in sync afterwards.
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem('orngpages-theme');
  } catch {
    // Storage blocked: follow the system.
  }
  var dark =
    stored === 'dark' ||
    (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) {
    document.documentElement.classList.add('dark');
  }
})();
