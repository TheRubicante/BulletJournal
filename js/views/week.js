// The week view: Sunday to Saturday with more room than the month. Each day shows its habits
// and dropdowns as working controls (quick ticks and picks), its numbers and short texts, and
// a ✎ mark when it has journal text. Clicking the day's heading or Open opens it for writing.
//
// Quick ticks (docs/build-plan.md section 4, item 7) claim no lock. Each one saves the whole day
// at once through save_day with requireLock false and the day's updated_at as the base:
// - refused while another device (or another tab) holds the day: the day shows a lock;
// - refused if the day changed since this page loaded it: the day reloads to the latest version.
// A refused or failed tick is undone on screen and says why. There is no local draft: a tick
// either saves or visibly doesn't.
// A day with unsaved changes from this device (a local draft) can't be ticked here, so the tick
// can't push that draft aside; it says so, and opening the day saves the draft.
import { el, setChildren } from '../dom.js';
import { loadDays, loadDay, loadLocks, saveDay, isNetworkError, LOCK_TTL_MS } from '../data.js';
import { readDraft } from '../drafts.js';
import { weekDays, formatWeekday, formatLong, todayKey, parseKey } from '../dates.js';
import { isThisBrowser, lockHolderId } from '../device.js';
import { renderFields } from './fields.js';
import { templateFor, hasJournal, dayTitle, journalMark, textValues, isLiveLock } from './calendar-common.js';

const LOCK_RECHECK = 30000; // locks expire silently, so re-check their age now and then

export function createWeekView({ weekStart, userId, templateInfo, onOpenDay }) {
  const days = weekDays(weekStart);
  let rows = new Map();   // date -> day record
  let locks = new Map();  // date -> lock row
  const messages = new Map(); // date -> text shown under that day
  const busy = new Set();     // dates with a save in flight
  const pending = new Map();  // date -> values being saved, shown while the save runs
  const cells = new Map();    // date -> element
  let loaded = false;
  let destroyed = false;

  const status = el('p', { class: 'page-status', role: 'status' }, 'Loading…');
  const list = el('div', { class: 'cal-grid cal-week' });
  const element = el('section', { class: 'calendar' }, status, list);
  const lockTimer = setInterval(() => { if (loaded) renderAll(); }, LOCK_RECHECK);

  load();

  return {
    element,
    destroy: () => { destroyed = true; clearInterval(lockTimer); },
    refresh: load,
    templatesChanged: () => { if (loaded) renderAll(); },
    // Realtime change to day_locks: { eventType, new, old }.
    locksChanged(payload) {
      const date = payload.new?.date ?? payload.old?.date;
      if (!days.includes(date)) return;
      if (payload.eventType === 'DELETE') locks.delete(date);
      else locks.set(date, payload.new);
      if (loaded) renderDay(date);
    },
  };

  async function load() {
    try {
      const [dayRows, lockRows] = await Promise.all([loadDays(days[0], days[6]), loadLocks(days[0], days[6])]);
      if (destroyed) return;
      rows = new Map(dayRows.map((row) => [row.date, row]));
      locks = new Map(lockRows.map((lock) => [lock.date, lock]));
      loaded = true;
      status.textContent = '';
      renderAll();
    } catch (error) {
      if (destroyed) return;
      setChildren(status,
        isNetworkError(error) ? 'Can’t load this week: no connection. ' : `Can’t load this week: ${error.message} `,
        el('button', { type: 'button', class: 'link', onclick: () => { status.textContent = 'Loading…'; load(); } }, 'Try again'));
    }
  }

  function renderAll() {
    const today = todayKey();
    setChildren(list, days.map((date) => {
      const cell = buildDay(date, today);
      cells.set(date, cell);
      return cell;
    }));
  }

  function renderDay(date) {
    const old = cells.get(date);
    const cell = buildDay(date, todayKey());
    cells.set(date, cell);
    old?.replaceWith(cell);
  }

  // Another device's (or tab's) live lock on a day, or null.
  function otherLock(date) {
    const lock = locks.get(date);
    if (!isLiveLock(lock, LOCK_TTL_MS) || lock.device_id === lockHolderId()) return null;
    return lock;
  }

  function buildDay(date, today) {
    const row = rows.get(date) ?? null;
    const template = templateFor(row, templateInfo);
    const values = structuredClone(pending.get(date) ?? row?.field_values ?? {});
    const lock = otherLock(date);
    const hasDraft = !!readDraft(userId, date);
    const canTick = !lock && !hasDraft && !busy.has(date) && template.id !== null;

    // Habit groups and dropdowns are live controls; numbers and short texts are shown as text.
    const quick = { ...template, fields: template.fields.filter((f) => f.type === 'habit_group' || f.type === 'dropdown') };
    const controls = renderFields(quick, values, (fieldId, value) => {
      if (value === undefined) delete values[fieldId];
      else values[fieldId] = value;
      quickSave(date, row, template, values);
    }).filter(Boolean);
    const texts = textValues(template, values);

    let note = messages.get(date) ?? '';
    if (!note && lock) {
      note = isThisBrowser(lock.device_id)
        ? 'Open in another tab or window on this device.'
        : `Open on ${lock.device_label || 'another device'}.`;
    } else if (!note && hasDraft) {
      note = 'Has unsaved changes from this device. Open the day to save them.';
    }

    const classes = ['week-day'];
    if (date === today) classes.push('today');
    if (row) classes.push('has-data');
    if (lock) classes.push('locked');

    return el('article', { class: classes.join(' '), 'aria-label': formatLong(date) },
      el('header', { class: 'week-day-head' },
        el('button', { type: 'button', class: 'week-day-title', onclick: () => onOpenDay(date) },
          el('span', { class: 'week-day-name' }, formatWeekday(date)),
          el('span', { class: 'week-day-date' }, parseKey(date).getDate()),
          dayTitle(row) ? el('span', { class: 'week-day-label', title: dayTitle(row) }, dayTitle(row)) : null),
        lock ? el('span', { class: 'lock-mark', title: note, 'aria-label': 'Open on another device' }, '🔒') : null),
      el('fieldset', { class: 'fields-wrap week-fields', disabled: !canTick }, controls),
      texts.length
        ? el('dl', { class: 'week-texts' }, texts.map((t) => [el('dt', {}, t.label), el('dd', {}, t.text)]))
        : null,
      note ? el('p', { class: `week-note${messages.has(date) ? ' error' : ''}`, role: 'status' }, note) : null,
      // At the bottom, where the journal sits in the day view.
      el('footer', { class: 'week-foot' },
        hasJournal(row) ? journalMark() : null,
        el('button', { type: 'button', class: 'secondary small', onclick: () => onOpenDay(date) },
          busy.has(date) ? 'Saving…' : hasJournal(row) ? 'Open' : 'Open to write')),
    );
  }

  async function quickSave(date, row, template, values) {
    busy.add(date);
    pending.set(date, values);
    messages.delete(date);
    renderDay(date);
    try {
      const result = await saveDay({
        date, templateId: template.id, values, journal: row?.journal ?? '',
        requireLock: false, baseUpdatedAt: row?.updated_at ?? null,
      });
      if (destroyed) return;
      switch (result?.status) {
        case 'saved':
          rows.set(date, {
            ...(row ?? { date, journal: '' }), template_id: template.id, field_values: values, updated_at: result.updated_at,
          });
          break;
        case 'deleted':
          rows.delete(date);
          break;
        case 'locked':
          locks.set(date, {
            date, device_id: result.device_id, device_label: result.device_label, heartbeat_at: new Date().toISOString(),
          });
          messages.set(date, `Not saved: this day is open on ${result.device_label || 'another device'}.`);
          break;
        case 'conflict': {
          const fresh = await loadDay(date);
          if (destroyed) return;
          if (fresh) rows.set(date, fresh);
          else rows.delete(date);
          messages.set(date, 'Not saved: this day changed on another device. It now shows the latest version.');
          break;
        }
        default:
          messages.set(date, 'Not saved. Try again.');
      }
    } catch (error) {
      if (destroyed) return;
      messages.set(date, isNetworkError(error) ? 'Not saved: no connection.' : `Not saved: ${error.message}`);
    } finally {
      busy.delete(date);
      pending.delete(date);
      if (!destroyed) renderDay(date);
    }
  }
}
