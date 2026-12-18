// Sets the colour theme before the page is drawn, so a dark-theme device never flashes the
// light one. A plain script loaded from <head>; js/theme.js does everything else.
// The key and values must match js/theme.js.
(function () {
  var theme = null;
  try { theme = localStorage.getItem('bulletjournal.theme'); } catch (e) { /* storage blocked */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
}());
