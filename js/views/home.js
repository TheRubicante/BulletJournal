import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';
import { openChangePassword } from './change-password.js';

// Placeholder signed-in page for Phase 1. The day view replaces the body in Phase 2.
export function renderHome(root, { signal }, user) {
  const status = el('p', { class: 'status', role: 'status' });

  const menu = el('div', { class: 'menu', id: 'settings-menu', hidden: true },
    el('button', { type: 'button', class: 'menu-item', onclick: () => { closeMenu(); openChangePassword(user); } },
      'Change password'),
    el('button', { type: 'button', class: 'menu-item', onclick: signOut }, 'Sign out'),
  );
  const menuButton = el('button', {
    type: 'button', class: 'secondary', 'aria-haspopup': 'true', 'aria-expanded': 'false',
    'aria-controls': 'settings-menu', onclick: () => (menu.hidden ? openMenu() : closeMenu()),
  }, 'Settings');

  root.append(
    el('header', { class: 'topbar' },
      el('h1', { class: 'brand' }, 'BulletJournal'),
      el('div', { class: 'menu-wrap' }, menuButton, menu),
    ),
    el('main', { class: 'home' },
      el('p', {}, 'Signed in as ', el('strong', {}, user.email), '.'),
      el('p', { class: 'muted' }, 'The journal itself arrives in the next update.'),
      status,
    ),
  );

  // Close the menu on a tap outside it or on Escape. The listeners go away with the view.
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.parentElement.contains(event.target)) closeMenu();
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) { closeMenu(); menuButton.focus(); }
  }, { signal });

  function openMenu() {
    menu.hidden = false;
    menuButton.setAttribute('aria-expanded', 'true');
  }

  function closeMenu() {
    menu.hidden = true;
    menuButton.setAttribute('aria-expanded', 'false');
  }

  async function signOut() {
    closeMenu();
    status.textContent = 'Signing out…';
    // 'local' signs out this device only, so the other device stays signed in.
    const { error } = await db.auth.signOut({ scope: 'local' });
    if (error) status.textContent = `Couldn't sign out. ${describeAuthError(error)}`;
    // On success main.js sees the session end and shows the login page.
  }
}
