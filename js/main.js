import { el } from './dom.js';
import { db } from './supabase-client.js';
import { renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { initTheme } from './theme.js';

initTheme();

const app = document.getElementById('app');
let shownUserId; // undefined until the first auth event; then a user id, or null when signed out
let viewController = null;

// Swap the whole page to another view. The AbortController removes the old view's listeners.
function show(render, ...args) {
  viewController?.abort();
  viewController = new AbortController();
  document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
  app.replaceChildren();
  render(app, { signal: viewController.signal }, ...args);
}

if (!db) {
  app.replaceChildren(el('p', { class: 'fatal' },
    "BulletJournal couldn't load. Check the internet connection and reload the page."));
} else {
  db.auth.onAuthStateChange((_event, session) => {
    const user = session?.user ?? null;
    // Token refreshes and re-checking the password fire events for the same user: keep the page as it is.
    if ((user?.id ?? null) === shownUserId) return;
    shownUserId = user?.id ?? null;
    // Render outside the callback: supabase-js advises against calling it from inside its own callback.
    setTimeout(() => (user ? show(renderHome, user) : show(renderLogin)), 0);
  });
}
