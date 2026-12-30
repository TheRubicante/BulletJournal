import { el, setChildren } from '../dom.js';
import { db } from '../supabase-client.js';
import { describeAuthError } from '../errors.js';
import { loadTemplates, releaseLock, isNetworkError } from '../data.js';
import {
  addDays, addMonths, formatLong, formatMonth, formatWeekRange, parseKey, startOfMonth, startOfWeek, todayKey,
} from '../dates.js';
import { savePendingDrafts } from '../sync.js';
import { createDayEditor } from './day.js';
import { createMonthView } from './month.js';
import { createWeekView } from './week.js';
import { openChangePassword } from './change-password.js';
import { openExport } from './export-dialog.js';
import { loadBackupStatus, describeBackupStatus } from '../backup-status.js';
import { isPhoneOrTablet } from '../device.js';
import { createTemplatesPage } from './templates.js';
import { currentTheme, setTheme } from '../theme.js';
import { createNotesSync } from '../notes-sync.js';
import { createNotesBox } from './notes-box.js';

// The URL hash says what is showing, so a reload stays put and Back works:
//   #2026-12-06        a day
//   #week/2026-12-06   the week (Sunday to Saturday) starting on that Sunday
//   #month/2026-12     a month
//   #notes             the Notes tab (the notes shared by every day)
//   #templates         the Templates page
// With no hash, the tab last picked on this device (Month, Week, Day or Notes) opens, at today.
const TEMPLATES_ROUTE = 'templates';
const VIEW_KEY = 'bulletjournal.view';
const NOTES_ROUTE = 'notes';
const VIEWS = ['month', 'week', 'day'];       // the views of dates
const TABS = [...VIEWS, NOTES_ROUTE];
const VIEW_NAMES = { month: 'Month', week: 'Week', day: 'Day', notes: 'Notes' };

function parseRoute(hash) {
  if (hash === TEMPLATES_ROUTE) return { view: TEMPLATES_ROUTE };
  if (hash === NOTES_ROUTE) return { view: NOTES_ROUTE };
  if (parseKey(hash)) return { view: 'day', date: hash };
  const week = /^week\/(\d{4}-\d{2}-\d{2})$/.exec(hash);
  if (week && parseKey(week[1])) return { view: 'week', date: startOfWeek(week[1]) };
  const month = /^month\/(\d{4}-\d{2})$/.exec(hash);
  if (month && parseKey(`${month[1]}-01`)) return { view: 'month', date: `${month[1]}-01` };
  return null;
}

function routeHash({ view, date }) {
  switch (view) {
    case 'week': return `week/${startOfWeek(date)}`;
    case 'month': return `month/${date.slice(0, 7)}`;
    case 'day': return date;
    case NOTES_ROUTE: return NOTES_ROUTE;
    default: return TEMPLATES_ROUTE;
  }
}

function rememberedView() {
  try {
    const view = localStorage.getItem(VIEW_KEY);
    return TABS.includes(view) ? view : 'day';
  } catch {
    return 'day';
  }
}

function rememberView(view) {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* storage blocked: not remembered */ }
}

// True when a date falls in the period a route shows.
function routeContains(route, date) {
  if (route.view === 'day') return route.date === date;
  if (route.view === 'week') return date >= route.date && date <= addDays(route.date, 6);
  if (route.view === 'month') return startOfMonth(date) === route.date;
  return false;
}

// The signed-in page: top bar with the settings menu, the view navigation, and the month, week
// or day view, or the Templates page.
export function renderHome(root, { signal }, user) {
  let templateInfo = null; // { templates: Map of every template, defaultTemplateId }
  let route = null;        // what is showing: { view, date }
  let currentHash = null;
  let lastHash = null;     // the last month, week or day shown, to go back to from Templates
  let focusDate = todayKey(); // the day the Month/Week/Day tabs move to
  let currentDate = null;  // the open day, in the day view
  let editor = null;       // the day editor
  let calendar = null;     // the month or week view
  let templatesPage = null;
  let notesPage = null;    // the Notes tab's box
  // The notes shared by every day: one copy for this visit, shown below each day's journal
  // and on the Notes tab.
  const notesSync = createNotesSync(user.id, signal);
  let navigation = 0;      // guards against overlapping switches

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
    // Light (paper) or dark, chosen per device.
    themeItem(),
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

  // View navigation: Month / Week / Day tabs, previous and next, Today.

  const tabs = Object.fromEntries(TABS.map((view) => [view, el('button', {
    type: 'button', class: 'tab', 'aria-pressed': 'false',
    onclick: () => { rememberView(view); go(routeHash({ view, date: focusDate })); },
  }, VIEW_NAMES[view])]));
  const title = el('h2', { class: 'day-title' });
  const previousButton = el('button', { type: 'button', class: 'secondary', onclick: () => step(-1) }, '‹');
  const nextButton = el('button', { type: 'button', class: 'secondary', onclick: () => step(1) }, '›');
  const todayButton = el('button', {
    type: 'button', class: 'secondary', onclick: () => go(routeHash({ view: route.view, date: todayKey() })),
  }, 'Today');
  const dayNav = el('div', { class: 'day-nav' }, previousButton, title, nextButton, todayButton);
  const nav = el('nav', { class: 'view-nav', 'aria-label': 'Journal' },
    el('div', { class: 'view-tabs', role: 'group', 'aria-label': 'View' }, TABS.map((view) => tabs[view])),
    dayNav,
  );
  const dayArea = el('div', { class: 'day-area' }, el('p', { class: 'muted' }, 'Loading…'));
  const main = el('main', { class: 'home' }, pageStatus, nav, dayArea);

  root.append(
    el('header', { class: 'topbar' },
      el('h1', { class: 'brand' }, 'BulletJournal'),
      el('div', { class: 'topbar-end' },
        el('div', { class: 'menu-wrap' }, menuButton, menu),
        backupReminder),
    ),
    main,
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
    calendar?.destroy();
    templatesPage?.destroy();
    notesPage?.destroy();
    notesSync.save(); // best effort, as for the day; the local draft keeps anything unsaved
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refreshBackupReminder();
    refreshTemplates(); // Realtime may have missed changes while the device slept
    calendar?.refresh();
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
    setChildren(dayArea, el('p', { class: 'muted' }, 'Loading…'));
    try {
      templateInfo = await loadTemplates();
    } catch (error) {
      if (signal.aborted) return;
      setChildren(dayArea,
        el('p', { class: 'form-message' },
          isNetworkError(error) ? "Can't load the journal: no connection." : `Can't load the journal: ${error.message}`),
        el('button', { type: 'button', class: 'secondary', onclick: start }, 'Try again'),
      );
      return;
    }
    if (signal.aborted) return;
    window.addEventListener('hashchange', openFromHash, { signal });
    window.addEventListener('online', () => savePendingDrafts(user.id, currentDate), { signal });
    watchRealtime();
    notesSync.load();
    await openFromHash();
    savePendingDrafts(user.id, currentDate);
  }

  function go(hash) {
    location.hash = hash; // hashchange opens it, and Back returns to the previous view
  }

  function openDay(date) {
    go(routeHash({ view: 'day', date }));
  }

  function step(direction) {
    const { view, date } = route;
    if (view === 'day') go(routeHash({ view, date: addDays(date, direction) }));
    else if (view === 'week') go(routeHash({ view, date: addDays(date, 7 * direction) }));
    else if (view === 'month') go(routeHash({ view, date: addMonths(date, direction) }));
  }

  async function openFromHash() {
    const hash = location.hash.slice(1);
    const next = parseRoute(hash) ?? { view: rememberedView(), date: todayKey() };
    const canonical = routeHash(next);
    if (canonical !== hash) history.replaceState(null, '', `#${canonical}`);
    if (canonical === currentHash) return;

    // Leaving the Templates page with unsaved edits: ask first.
    if (templatesPage && next.view !== TEMPLATES_ROUTE) {
      if (templatesPage.hasUnsavedChanges() && !window.confirm('Leave without saving the changes to this template?')) {
        history.replaceState(null, '', `#${currentHash}`);
        return;
      }
      templatesPage.destroy();
      templatesPage = null;
    }
    notesPage?.destroy();
    notesPage = null;

    const token = ++navigation;
    route = next;
    currentHash = canonical;
    currentDate = next.view === 'day' ? next.date : null;
    if (next.view !== TEMPLATES_ROUTE) {
      lastHash = canonical;
      // The tabs keep the same day in view where they can.
      if (next.view === 'day') focusDate = next.date;
      else if (next.view !== NOTES_ROUTE && !routeContains(next, focusDate)) focusDate = routeContains(next, todayKey()) ? todayKey() : next.date;
    }
    updateNav();

    // Save the day being left and give up its lock before showing anything else.
    calendar?.destroy();
    calendar = null;
    const previous = editor;
    editor = null;
    if (next.view !== 'day') setChildren(dayArea, el('p', { class: 'muted' }, 'Loading…'));
    if (previous) {
      await leaveDay(previous);
      refreshBackupReminder(); // the day just left may now count as edited since the backup
    }
    if (token !== navigation || signal.aborted) return;

    if (next.view === 'day') showEditor(next.date);
    else if (next.view === TEMPLATES_ROUTE) showTemplatesPage();
    else if (next.view === NOTES_ROUTE) showNotesPage();
    else showCalendar();
  }

  function updateNav() {
    const { view, date } = route;
    nav.hidden = view === TEMPLATES_ROUTE;
    main.classList.toggle('wide', view === 'week' || view === 'month');
    if (view === TEMPLATES_ROUTE) return;
    for (const v of TABS) tabs[v].setAttribute('aria-pressed', String(v === view));
    dayNav.hidden = view === NOTES_ROUTE; // the notes belong to no date
    if (view === NOTES_ROUTE) return;
    title.textContent = view === 'day' ? formatLong(date) : view === 'week' ? formatWeekRange(date) : formatMonth(date);
    const unit = view === 'day' ? 'day' : view;
    previousButton.setAttribute('aria-label', `Previous ${unit}`);
    nextButton.setAttribute('aria-label', `Next ${unit}`);
    todayButton.disabled = routeContains(route, todayKey());
  }

  function showCalendar() {
    const create = route.view === 'month' ? createMonthView : createWeekView;
    calendar = create({
      monthStart: route.date, weekStart: route.date, userId: user.id, templateInfo, onOpenDay: openDay,
    });
    setChildren(dayArea, calendar.element);
  }

  // The Notes tab: just the notes, with room to write.
  function showNotesPage() {
    notesPage = createNotesBox(notesSync, { large: true });
    setChildren(dayArea, notesPage.element);
  }

  // The Templates page is its own workflow. The open day was saved and its lock released above,
  // so bulk apply can change it.
  function showTemplatesPage() {
    templatesPage = createTemplatesPage({
      templates: templateInfo.templates,
      onTemplateSaved: upsertTemplate,
      onTemplateDeleted: (id) => { templateInfo.templates.delete(id); },
      onClose: () => go(lastHash ?? routeHash({ view: rememberedView(), date: todayKey() })),
    });
    setChildren(dayArea, templatesPage.element);
  }

  function templatesChanged() {
    editor?.templatesChanged();
    calendar?.templatesChanged();
    templatesPage?.templatesChanged();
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
    templatesChanged();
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
      templatesChanged();
    } catch {
      // Offline: keep what we have.
    }
  }

  // Opens a day's editor. Also used to reopen the same day after a takeover in either direction.
  function showEditor(date, { takeOver = false, claimFromThisBrowser = true } = {}) {
    editor?.destroy();
    editor = createDayEditor({
      userId: user.id, date, ...templateInfo, takeOver, claimFromThisBrowser, notesSync,
      // Another device took over: reopen read-only (it offers any unsaved changes).
      onLockLost: () => { if (currentDate === date) showEditor(date, { claimFromThisBrowser: false }); },
      onTakeOver: () => { if (currentDate === date) showEditor(date, { takeOver: true }); },
    });
    setChildren(dayArea, editor.element);
  }

  async function leaveDay(dayEditor) {
    dayEditor.destroy();
    await dayEditor.flush();
    if (dayEditor.holdsLock()) await releaseLock(dayEditor.date).catch(() => {}); // else it expires in 3 minutes
  }

  // Realtime: hear at once when another device takes over the open day or opens a day shown
  // in the week view, and when a template or the notes are changed on the other device.
  function watchRealtime() {
    const channel = db.channel(`journal-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'day_locks' }, (payload) => {
        editor?.lockChanged(payload.new);
        calendar?.locksChanged(payload);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, (payload) => {
        notesSync.remoteChanged(payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'templates' }, (payload) => {
        if (payload.eventType === 'DELETE') {
          templateInfo.templates.delete(payload.old?.id);
          templatesChanged();
        } else if (payload.new?.id) {
          upsertTemplate(payload.new);
        }
      })
      .subscribe();
    signal.addEventListener('abort', () => { db.removeChannel(channel); });
  }

  function themeLabel() {
    return currentTheme() === 'dark' ? 'Light theme (paper)' : 'Dark theme';
  }

  function themeItem() {
    return el('button', {
      type: 'button', class: 'menu-item theme-item',
      onclick: () => {
        setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
        closeMenu();
      },
    }, themeLabel());
  }

  function openMenu() {
    // Refreshed each time, in case the device's own light/dark setting changed.
    menu.querySelector('.theme-item').textContent = themeLabel();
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
