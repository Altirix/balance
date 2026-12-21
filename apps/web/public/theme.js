// Light or dark on <html data-theme> before the first paint, so the boot screen (index.html) shows
// in the theme the app draws in: the member's pick, else the system's. A classic script, so it runs
// before the page is drawn. features/theme/theme.ts keeps the same rule once the app runs.
(function () {
  var page = globalThis;
  var theme = null;
  try {
    theme = page.localStorage.getItem('balance:theme');
  } catch {
    // Storage may be blocked: follow the system.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = page.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  page.document.documentElement.dataset.theme = theme;
})();
