// The editor for one day. Home creates a new one each time a day is opened, and again when
// this device takes over editing or loses the lock.
//
// Saving (docs/build-plan.md section 5):
// - Every change goes to a local draft at once; the draft is cleared only when the server confirms.
// - Autosave 2 s after the last change, and at once on Save now, leaving the day, or hiding the page.
// - The template is sticky: chosen when the day opens and sent with every save, even if the
//   day is momentarily empty (the server then deletes the row, and the next edit recreates it).
// - The journal textarea is filled once when the day loads and never re-created or re-filled
//   after that, except when she explicitly chooses "Use them instead" on unsaved changes.
//
// The editing lock (section 4):
// - Opening the day claims this tab's lock. A live lock held by another device opens the day
//   read-only with "Take over editing"; one held by another tab of this browser is taken over.
// - A heartbeat every 30 s keeps the lock while the page is visible. On returning to the page,
//   editing pauses until the lock is confirmed. Hiding the page saves but keeps the lock.
// - Losing the lock (Realtime notice, heartbeat, or a refused save) sets unsaved changes aside
//   as "unsaved changes when editing moved", and home reopens the day read-only.
import { el } from '../dom.js';
import { loadDay, loadTemplate, saveDay, claimLock, isNetworkError } from '../data.js';
import { readDraft, writeDraft, clearDraft, readConflict, clearConflict, setDraftAside } from '../drafts.js';
import { sameTime } from '../dates.js';
import { isThisBrowser, lockHolderId } from '../device.js';
import { renderFields } from './fields.js';
import { sortTemplates, unitsHiddenBySwitch, describeUnit } from '../template-rules.js';

const AUTOSAVE_DELAY = 2000;
const RETRY_DELAY = 10000;
const HEARTBEAT_INTERVAL = 30000;
const TITLE_MAX = 60; // as in db/007_day_title.sql

// takeOver: claim the lock even from another device (the Take over editing button).
// claimFromThisBrowser: silently take a lock held by another tab of this browser. True when a day
//   is opened; false when it reopens after losing the lock, or two tabs would take it back and
//   forth forever.
export function createDayEditor({
  userId, date, templates, defaultTemplateId, takeOver = false, claimFromThisBrowser = true, onLockLost, onTakeOver,
}) {
  let template = null;
  let values = {};
  let journal = '';
  let title = '';             // the day's optional title, e.g. a holiday
  let serverUpdatedAt = null; // updated_at of the day's row on the server; null when it has none
  let editVersion = 0;        // bumped on every change
  let savedVersion = 0;       // the editVersion the server last confirmed
  let saving = null;          // the save in flight, if any
  let autosaveTimer = null;
  let retryTimer = null;
  let heartbeatTimer = null;
  let loaded = false;
  let readOnly = false;       // another device holds the lock
  let holdsLock = false;
  let lost = false;
  let destroyed = false;
  const listeners = new AbortController();

  const statusText = el('span', { class: 'save-status', role: 'status' }, 'Loading…');
  const saveNowButton = el('button', { type: 'button', class: 'secondary small', disabled: true, onclick: () => save() },
    'Save now');
  const notices = el('div', { class: 'notices' });
  // The day's template. Switching warns first if it would hide filled-in values.
  const templateSelect = el('select', { class: 'template-select', onchange: switchTemplate });
  const templateRow = el('label', { class: 'template-row' },
    el('span', { class: 'field-label' }, 'Template'), templateSelect);
  const fieldsArea = el('div', { class: 'fields' });
  // A disabled fieldset disables every control inside it in one go.
  // The day's optional title, shown next to the date in the month and week views.
  const titleInput = el('input', {
    type: 'text', class: 'day-title-input', maxlength: TITLE_MAX, autocomplete: 'off',
    placeholder: 'Title for this day (optional), e.g. Birthday', 'aria-label': 'Title for this day',
    oninput: () => { title = titleInput.value; changed(); },
  });
  const fieldsWrap = el('fieldset', { class: 'fields-wrap', disabled: true }, titleInput, templateRow, fieldsArea);
  const journalBox = el('textarea', {
    class: 'journal', placeholder: 'Write here…', readonly: true, spellcheck: 'true', autocapitalize: 'sentences',
    oninput: () => { journal = journalBox.value; changed(); },
  });

  const element = el('section', { class: 'day' },
    el('div', { class: 'save-bar' }, statusText, saveNowButton),
    notices,
    fieldsWrap,
    el('label', { class: 'journal-label' }, el('span', { class: 'field-label' }, 'Journal'), journalBox),
  );

  const { signal } = listeners;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
    else recheckLock();
  }, { signal });
  window.addEventListener('pagehide', () => save(), { signal });
  window.addEventListener('online', () => save(), { signal });

  // iPhone: keep the journal above the on-screen keyboard. While the journal has focus and the
  // visible area shrinks (the keyboard opened), cap its height to the visible area and bring its
  // top into view; the textarea then scrolls itself to keep the cursor visible. Only the box's
  // size changes, never its text.
  const viewport = window.visualViewport;
  let fittedToKeyboard = false;
  function fitJournal() {
    if (!viewport) return;
    const keyboardOpen = document.activeElement === journalBox && viewport.height < window.innerHeight - 100;
    if (keyboardOpen) {
      journalBox.style.minHeight = '0';
      journalBox.style.maxHeight = `${Math.max(160, Math.floor(viewport.height) - 24)}px`;
      if (!fittedToKeyboard) journalBox.scrollIntoView({ block: 'start' });
      fittedToKeyboard = true;
    } else if (fittedToKeyboard) {
      journalBox.style.minHeight = '';
      journalBox.style.maxHeight = '';
      fittedToKeyboard = false;
    }
  }
  viewport?.addEventListener('resize', fitJournal, { signal });
  journalBox.addEventListener('focus', () => setTimeout(fitJournal, 350), { signal });
  journalBox.addEventListener('blur', fitJournal, { signal });

  load();

  return {
    element,
    date,
    // Saves now if anything is unsaved. Resolves when that attempt ends, whether or not it worked.
    flush: () => save(),
    // Stops timers and listeners. Anything unsaved stays in the local draft.
    destroy,
    // True while this tab holds the day's lock (home releases it when leaving the day).
    holdsLock: () => holdsLock && !lost,
    // Called by home when templates change, so the menu lists new, renamed or archived ones.
    // The open day's own template stays as it was loaded (it is sticky while the day is open).
    templatesChanged() {
      if (loaded) fillTemplateMenu();
    },
    // Called by home for every Realtime change to day_locks.
    lockChanged(lock) {
      if (lock?.date === date && holdsLock && lock.device_id && lock.device_id !== lockHolderId()) lockLost();
    },
  };

  function destroy() {
    destroyed = true;
    listeners.abort();
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    clearInterval(heartbeatTimer);
  }

  async function load() {
    setStatus('Loading…');
    try {
      // 1. The lock.
      let claim = await claimLock(date, { force: takeOver });
      if (claim?.status === 'held' && claimFromThisBrowser && isThisBrowser(claim.device_id)) {
        claim = await claimLock(date, { force: true }); // another tab, or this app before iOS closed it
      }
      if (destroyed) return;
      readOnly = claim?.status !== 'claimed';
      holdsLock = !readOnly;

      // 2. The day.
      const row = await loadDay(date);
      if (destroyed) return;
      serverUpdatedAt = row?.updated_at ?? null;

      // A draft is applied only if it was written against the version now on the server and
      // this device may edit. Otherwise it is set aside and offered, never applied silently.
      let draft = readDraft(userId, date);
      if (draft && (readOnly || !sameTime(draft.baseUpdatedAt, serverUpdatedAt))) {
        setDraftAside(userId, date, readOnly ? 'moved' : 'changed');
        draft = null;
      }

      template = await getTemplate(draft?.templateId ?? row?.template_id ?? defaultTemplateId);
      if (destroyed) return;
      values = structuredClone(draft ? draft.values : row?.field_values ?? {}) ?? {};
      journal = draft ? draft.journal : row?.journal ?? '';
      title = (draft ? draft.title : undefined) ?? row?.title ?? '';

      renderFieldsArea();
      journalBox.value = journal;
      titleInput.value = title;
      loaded = true;

      if (readOnly) {
        showReadOnly(claim);
      } else {
        setEditable(true);
        saveNowButton.disabled = false;
        heartbeatTimer = setInterval(() => {
          if (document.visibilityState === 'visible') heartbeat();
        }, HEARTBEAT_INTERVAL);
      }

      showConflict();
      if (draft) {
        notices.append(el('p', { class: 'notice' }, 'Restored changes from this device that had not been saved yet.'));
        editVersion = 1;
        save();
      } else if (!readOnly) {
        setStatus('Saved');
      }
    } catch (error) {
      if (destroyed) return;
      setStatus(isNetworkError(error) ? 'Not loaded: no connection' : `Not loaded: ${error.message}`);
      fieldsArea.replaceChildren(
        el('button', { type: 'button', class: 'secondary', onclick: () => { fieldsArea.replaceChildren(); load(); } },
          'Try again'));
      fieldsWrap.disabled = false; // so the Try again button works
    }
  }

  function setEditable(editable) {
    fieldsWrap.disabled = !editable;
    journalBox.readOnly = !editable;
  }

  function showReadOnly(claim) {
    setEditable(false);
    saveNowButton.hidden = true;
    setStatus('Read-only');
    const where = claim?.device_label ? ` (${claim.device_label})` : '';
    const message = isThisBrowser(claim?.device_id)
      ? 'This day is already being edited in another tab or window on this device.'
      : `This day is already being edited on a different device${where}.`;
    notices.prepend(el('div', { class: 'notice warning', role: 'alert' },
      el('p', {}, message),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'primary', onclick: () => onTakeOver?.() }, 'Take over editing')),
    ));
  }

  // Keeps the lock alive. A refusal means another device took over.
  async function heartbeat() {
    if (!holdsLock || lost || destroyed) return true;
    try {
      const result = await claimLock(date);
      if (result?.status === 'held') {
        lockLost();
        return false;
      }
    } catch {
      // Offline: the next beat tries again, and save_day checks the lock regardless.
    }
    return true;
  }

  // Back on screen: pause editing until the lock is confirmed (the device may have slept
  // through a takeover).
  async function recheckLock() {
    if (!holdsLock || lost || destroyed || !loaded) return;
    setEditable(false);
    const stillMine = await heartbeat();
    if (stillMine && !destroyed && !lost) setEditable(true);
  }

  function lockLost() {
    if (lost || destroyed) return;
    lost = true;
    holdsLock = false;
    // Unsaved changes are kept aside and offered when the day reopens read-only.
    if (editVersion !== savedVersion) setDraftAside(userId, date, 'moved');
    destroy();
    onLockLost?.();
  }

  async function getTemplate(id) {
    if (!templates.has(id)) templates.set(id, await loadTemplate(id)); // e.g. made on the other device
    return templates.get(id);
  }

  function renderFieldsArea() {
    fillTemplateMenu();
    fieldsArea.replaceChildren(...renderFields(template, values, (fieldId, value) => {
      if (value === undefined) delete values[fieldId];
      else values[fieldId] = value;
      changed();
    }).filter(Boolean));
  }

  // Lists templates by short name: every one that isn't archived, plus this day's own template
  // even if it is archived.
  function fillTemplateMenu() {
    const choices = sortTemplates(templates.values()).filter((t) => !t.archived || t.id === template.id);
    if (!choices.some((t) => t.id === template.id)) choices.unshift(template); // e.g. deleted meanwhile
    templateSelect.replaceChildren(...choices.map((t) => el('option', { value: t.id, selected: t.id === template.id },
      t.archived ? `${t.short_name} (archived)` : t.short_name)));
  }

  function switchTemplate() {
    const next = templates.get(templateSelect.value);
    if (!next || next.id === template.id) return;
    const hidden = unitsHiddenBySwitch(values, template, next);
    if (hidden.length) {
      const what = [...new Set(hidden.map((unit) => describeUnit(template, unit)))].join(', ');
      const ok = window.confirm(`Switching to “${next.name}” would stop showing what this day has in: ${what}.\n\n`
        + 'The values are kept, and come back if you switch back. Switch anyway?');
      if (!ok) {
        templateSelect.value = template.id;
        return;
      }
    }
    template = next;
    renderFieldsArea();
    // A day with no entries keeps the choice on this page only, and saves it with its first entry.
    if (serverUpdatedAt || Object.keys(values).length || /\S/.test(journal) || /\S/.test(title)) changed();
  }

  function changed() {
    if (readOnly || lost) return;
    editVersion++;
    const kept = writeCurrentDraft();
    setStatus(kept ? 'Unsaved changes' : "Unsaved changes (this device couldn't keep a copy)");
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
  }

  function writeCurrentDraft() {
    return writeDraft(userId, date, {
      templateId: template.id, values, journal, title, baseUpdatedAt: serverUpdatedAt, editedAt: Date.now(),
    });
  }

  async function save() {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    if (!loaded || readOnly || lost || editVersion === savedVersion) return;
    if (saving) {
      await saving;
      return save();
    }

    const version = editVersion;
    const payload = { date, templateId: template.id, values: structuredClone(values), journal, title };
    setStatus('Saving…');
    let retryAfterClaim = false;
    saving = saveDay(payload).then(
      async (result) => {
        if (result?.status === 'locked') {
          // No lock at all (e.g. it was released while offline): try to claim it back once.
          if (!result.device_id) {
            const claim = await claimLock(date).catch(() => null);
            if (claim?.status === 'claimed') {
              retryAfterClaim = true;
              return;
            }
          }
          lockLost();
          return;
        }
        serverUpdatedAt = result?.status === 'saved' ? result.updated_at : null;
        savedVersion = version;
        if (editVersion === version) {
          clearDraft(userId, date);
          setStatus('Saved');
        } else {
          writeCurrentDraft(); // newer edits: keep their draft, now based on the version just saved
          setStatus('Unsaved changes');
        }
      },
      (error) => {
        setStatus(isNetworkError(error) ? 'Not saved: no connection' : `Not saved: ${error.message}`);
        if (!destroyed) retryTimer = setTimeout(save, RETRY_DELAY);
      },
    ).finally(() => {
      saving = null;
    });
    await saving;
    if (retryAfterClaim) return save();
  }

  function setStatus(text) {
    statusText.textContent = text;
    statusText.dataset.state = text.startsWith('Not ') ? 'error' : text === 'Saved' ? 'saved' : 'pending';
  }

  // Unsaved changes from this device that were set aside: editing moved to another device, or
  // the day changed somewhere else after they were made.
  function showConflict() {
    const conflict = readConflict(userId, date);
    if (!conflict) return;

    const when = new Date(conflict.editedAt).toLocaleString();
    const message = conflict.reason === 'moved'
      ? `You had unsaved changes when editing moved to another device (from ${when}).`
      : `This device has unsaved changes to this day from ${when}, but the day was changed somewhere else after that.`;

    const copyButton = el('button', { type: 'button', class: 'secondary', onclick: copy }, 'Copy the journal text');
    const banner = el('div', { class: 'notice warning', role: 'alert' },
      el('p', {}, message),
      el('details', {},
        el('summary', {}, 'View the unsaved journal text'),
        el('pre', { class: 'conflict-text' }, conflict.journal || '(no journal text)')),
      el('div', { class: 'actions' },
        copyButton,
        el('button', { type: 'button', class: 'secondary', onclick: discard }, 'Discard them'),
        // Replacing the day needs the lock, so a read-only day can only view, copy or discard.
        readOnly ? null : el('button', { type: 'button', class: 'primary', onclick: useThem }, 'Use them instead')),
    );
    notices.append(banner);

    async function copy() {
      try {
        await navigator.clipboard.writeText(conflict.journal ?? '');
        copyButton.textContent = 'Copied';
      } catch {
        copyButton.textContent = "Couldn't copy: open the text above and copy it by hand";
      }
    }

    function discard() {
      if (!window.confirm("Discard this device's unsaved changes to this day? This can't be undone.")) return;
      clearConflict(userId, date);
      banner.remove();
    }

    async function useThem() {
      try {
        template = await getTemplate(conflict.templateId);
      } catch (error) {
        setStatus(isNetworkError(error) ? 'Not loaded: no connection' : `Not loaded: ${error.message}`);
        return;
      }
      values = structuredClone(conflict.values ?? {});
      journal = conflict.journal ?? '';
      if (conflict.title !== undefined) title = conflict.title;
      renderFieldsArea();
      journalBox.value = journal;
      titleInput.value = title;
      clearConflict(userId, date);
      banner.remove();
      changed();
    }
  }
}
