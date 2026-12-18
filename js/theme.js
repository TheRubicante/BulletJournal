// The colour theme, chosen per device: "light" (paper) or "dark". Until one is picked in
// Settings, the device's own light/dark setting decides, and follows it if it changes.
// js/theme-early.js applies the theme before the page is drawn.
const KEY = 'bulletjournal.theme';
const THEME_COLORS = { light: '#f3eee2', dark: '#151b17' }; // --paper in styles.css, for the browser bar

const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');

function storedTheme() {
  try {
    const theme = localStorage.getItem(KEY);
    return theme === 'light' || theme === 'dark' ? theme : null;
  } catch {
    return null;
  }
}

export function currentTheme() {
  return storedTheme() ?? (systemDark?.matches ? 'dark' : 'light');
}

function apply(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
}

export function setTheme(theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* storage blocked: this visit only */ }
  apply(theme);
}

export function initTheme() {
  apply(currentTheme());
  systemDark?.addEventListener?.('change', () => { if (!storedTheme()) apply(currentTheme()); });
}
