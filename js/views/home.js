import { el } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';
import { loadTemplates, releaseLock, isNetworkError } from '../data.js';
import { addDays, formatLong, parseKey, todayKey } from '../dates.js';
import { savePendingDrafts } from '../sync.js';
import { createDayEditor } from './day.js';
import { openChangePassword } from './change-password.js';
import { openExport } from './export-dialog.js';
import { loadBackupStatus, describeBackupStatus } from '../backup-status.js';
import { isPhoneOrTablet } from '../device.js';
import { createTemplatesPage } from './templates.js';

const TEMPLATES_ROUTE = 'templates';

// The signed-in page: top bar with the settings menu, day navigation, and the day editor or
// the Templates page. The open day is in the URL hash (#2026-12-06), so a reload stays on it;
// #templates shows the Templates page.
export function renderHome(root, { signal }, user) {
  let templateInfo = null; // { templates: Map of every template, defaultTemplateId }
  let currentDate = null;
  let lastDate = null;     // the day to go back to from the Templates page
  let editor = null;
  let templatesPage = null;
  let navigation = 0; // guards against overlapping day switches

  // Top bar and settings menu

  // Export is PC only: phones and tablets don't show it.
  const canExport = !isPhoneOrTablet();
  const menu = el('div', { class: 'menu', id: 'settings-menu', hidden: true },
    el('button', { type: 'button', class: 'menu-item', onclick: () => { closeMenu(); go(TEMPLATES_ROUTE); } },
      'Templates'),
    canExport
      ? el('button', { type: 'button', class: 'menu-item', onclick: () => { closeMenu(); showExport(); } }, 'Export…')
      : null,
    el('button', { type: 'button', class: 'menu-item', onclick: () => { closeMenu(); openChangePassword(user); } },
      'Change password'),
    el('button', { type: 'button', class: 'menu-item', onclick: signOut }, 'Sign out'),
  );
  const menuButton = el('button', {
    type: 'button', class: 'secondary', 'aria-haspopup': 'true', 'aria-expanded': 'false',
    'aria-controls': 'settings-menu', onclick: () => (menu.hidden ? openMenu() : closeMenu()),
  }, 'Settings');
  const pageStatus = el('p', { class: 'page-status', role: 'status' });
  // Reminder to back up; red when the backup is old. On the PC tapping it opens Export;
  // on a phone it's plain text, a reminder to back up from the PC.
  const backupReminder = canExport
    ? el('button', { type: 'button', class: 'backup-reminder', hidden: true, onclick: showExport })
    : el('span', { class: 'backup-reminder', hidden: true });

  // Day navigation

  const title = el('h2', { class: 'day-title' });
  const todayButton = el('button', { type: 'button', class: 'secondary', onclick: () => go(todayKey()) }, 'Today');
  const nav = el('nav', { class: 'day-nav', 'aria-label': 'Days' },
    el('button', { type: 'button', class: 'secondary', 'aria-label': 'Previous day', onclick: () => go(addDays(currentDate, -1)) },
      '‹'),
    title,
    el('button', { type: 'button', class: 'secondary', 'aria-label': 'Next day', onclick: () => go(addDays(currentDate, 1)) },
      '›'),
    todayButton,
  );
  const dayArea = el('div', { class: 'day-area' }, el('p', { class: 'muted' }, 'Loading…'));

  root.append(
    el('header', { class: 'topbar' },
      el('h1', { class: 'brand' }, 'BulletJournal'),
      el('div', { class: 'topbar-end' },
        el('div', { class: 'menu-wrap' }, menuButton, menu),
        backupReminder),
    ),
    el('main', { class: 'home' }, pageStatus, nav, dayArea),
  );

  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.parentElement.contains(event.target)) closeMenu();
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) { closeMenu(); menuButton.focus(); }
  }, { signal });
  signal.addEventListener('abort', () => {
    editor?.destroy();
    editor?.flush();
    templatesPage?.destroy();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refreshBackupReminder();
    refreshTemplates(); // Realtime may have missed changes while the device slept
  }, { signal });

  start();
  refreshBackupReminder();

  function showExport() {
    openExport(user, { onBackup: refreshBackupReminder });
  }

  async function refreshBackupReminder() {
    let status;
    try {
      status = await loadBackupStatus();
    } catch {
      return; // offline: keep showing the last known state
    }
    if (signal.aborted) return;
    const { text, stale } = describeBackupStatus(status);
    backupReminder.textContent = text;
    backupReminder.classList.toggle('stale', stale);
    backupReminder.title = canExport
      ? (stale ? 'Time for a backup: click to export' : 'Export')
      : (stale ? 'Time for a backup: export from the PC' : 'Backups are made from the PC');
    backupReminder.hidden = false;
  }

  async function start() {
    dayArea.replaceChildren(el('p', { class: 'muted' }, 'Loading…'));
    try {
      templateInfo = await loadTemplates();
    } catch (error) {
      if (signal.aborted) return;
      dayArea.replaceChildren(
        el('p', { class: 'form-message' },
          isNetworkError(error) ? "Can't load the journal: no connection." : `Can't load the journal: ${error.message}`),
        el('button', { type: 'button', class: 'secondary', onclick: start }, 'Try again'),
      );
      return;
    }
    if (signal.aborted) return;
    window.addEventListener('hashchange', openFromHash, { signal });
    window.addEventListener('online', () => savePendingDrafts(user.id, currentDate), { signal });
    watchLocks();
    await openFromHash();
    savePendingDrafts(user.id, currentDate);
  }

  function go(date) {
    location.hash = date; // hashchange opens it, and Back returns to the previous day
  }

  async function openFromHash() {
    const fromHash = location.hash.slice(1);
    if (fromHash === TEMPLATES_ROUTE) return openTemplatesPage();
    if (templatesPage) {
      if (templatesPage.hasUnsavedChanges() && !window.confirm('Leave without saving the changes to this template?')) {
        history.replaceState(null, '', `#${TEMPLATES_ROUTE}`);
        return;
      }
      templatesPage.destroy();
      templatesPage = null;
      nav.hidden = false;
    }

    const date = parseKey(fromHash) ? fromHash : todayKey();
    if (date !== fromHash) history.replaceState(null, '', `#${date}`);
    if (date === currentDate) return;

    const token = ++navigation;
    currentDate = date;
    lastDate = date;
    title.textContent = formatLong(date);
    todayButton.disabled = date === todayKey();

    // Save the day being left, then give up its lock, before opening the next.
    const previous = editor;
    editor = null;
    if (previous) {
      await leaveDay(previous);
      refreshBackupReminder(); // the day just left may now count as edited since the backup
    }
    if (token !== navigation || signal.aborted) return;

    showEditor(date);
  }

  // The Templates page is its own workflow: save and leave the open day (releasing its lock, so
  // bulk apply can change it) before showing it.
  async function openTemplatesPage() {
    if (templatesPage) return;
    const token = ++navigation;
    currentDate = null;
    nav.hidden = true;
    const previous = editor;
    editor = null;
    dayArea.replaceChildren(el('p', { class: 'muted' }, 'Loading…'));
    if (previous) await leaveDay(previous);
    if (token !== navigation || signal.aborted) return;
    templatesPage = createTemplatesPage({
      templates: templateInfo.templates,
      onTemplateSaved: upsertTemplate,
      onTemplateDeleted: (id) => { templateInfo.templates.delete(id); },
      onClose: () => go(lastDate ?? todayKey()),
    });
    dayArea.replaceChildren(templatesPage.element);
  }

  // Keeps the shared Map of templates current, from saves on this device, Realtime and reloads.
  // An older copy never replaces a newer one.
  function upsertTemplate(row) {
    const { templates } = templateInfo;
    const known = templates.get(row.id);
    if (known && Date.parse(known.updated_at) > Date.parse(row.updated_at)) return;
    templates.set(row.id, row);
    if (row.is_default) {
      templateInfo.defaultTemplateId = row.id;
      for (const other of templates.values()) {
        if (other.id !== row.id && other.is_default) templates.set(other.id, { ...other, is_default: false });
      }
    }
    editor?.templatesChanged();
    templatesPage?.templatesChanged();
  }

  async function refreshTemplates() {
    if (!templateInfo) return;
    try {
      const fresh = await loadTemplates();
      for (const row of fresh.templates.values()) upsertTemplate(row);
      for (const id of [...templateInfo.templates.keys()]) {
        if (!fresh.templates.has(id)) templateInfo.templates.delete(id);
      }
      templateInfo.defaultTemplateId = fresh.defaultTemplateId;
      editor?.templatesChanged();
      templatesPage?.templatesChanged();
    } catch {
      // Offline: keep what we have.
    }
  }

  // Opens a day's editor. Also used to reopen the same day after a takeover in either direction.
  function showEditor(date, { takeOver = false, claimFromThisBrowser = true } = {}) {
    editor?.destroy();
    editor = createDayEditor({
      userId: user.id, date, ...templateInfo, takeOver, claimFromThisBrowser,
      // Another device took over: reopen read-only (it offers any unsaved changes).
      onLockLost: () => { if (currentDate === date) showEditor(date, { claimFromThisBrowser: false }); },
      onTakeOver: () => { if (currentDate === date) showEditor(date, { takeOver: true }); },
    });
    dayArea.replaceChildren(editor.element);
  }

  async function leaveDay(dayEditor) {
    dayEditor.destroy();
    await dayEditor.flush();
    if (dayEditor.holdsLock()) await releaseLock(dayEditor.date).catch(() => {}); // else it expires in 3 minutes
  }

  // Realtime: hear at once when another device takes over the open day, and when a template
  // is changed on the other device.
  function watchLocks() {
    const channel = db.channel(`day-locks-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'day_locks' }, (payload) => {
        editor?.lockChanged(payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'templates' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          templateInfo.templates.delete(payload.old?.id);
          templatesPage?.templatesChanged();
          editor?.templatesChanged();
        } else if (payload.new?.id) {
          upsertTemplate(payload.new);
        }
      })
      .subscribe();
    signal.addEventListener('abort', () => { db.removeChannel(channel); });
  }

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
    pageStatus.textContent = 'Signing out…';
    // Anything that can't save stays in this device's draft for next time.
    if (editor) await leaveDay(editor);
    editor = null;
    // 'local' signs out this device only, so the other device stays signed in.
    const { error } = await db.auth.signOut({ scope: 'local' });
    if (error) {
      pageStatus.textContent = `Couldn't sign out. ${describeAuthError(error)}`;
      if (currentDate) showEditor(currentDate); // still signed in: reopen the day
    }
    // On success main.js sees the session end and shows the login page.
  }
}
