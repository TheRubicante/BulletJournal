// The editor for one day. Home creates a new one each time a different day is opened.
//
// Rules (docs/build-plan.md section 5):
// - Every change goes to a local draft at once; the draft is cleared only when the server confirms.
// - Autosave 2 s after the last change, and at once on Save now, leaving the day, or hiding the page.
// - The template is sticky: chosen when the day opens and sent with every save, even if the
//   day is momentarily empty (the server then deletes the row, and the next edit recreates it).
// - The journal textarea is filled once when the day loads and never re-created or re-filled
//   after that, except when she explicitly chooses "Use them instead" on unsaved changes.
import { el } from '../dom.js';
import { loadDay, loadTemplate, saveDay, isNetworkError } from '../data.js';
import { readDraft, writeDraft, clearDraft, readConflict, clearConflict, setDraftAside } from '../drafts.js';
import { sameTime } from '../dates.js';
import { renderFields } from './fields.js';

const AUTOSAVE_DELAY = 2000;
const RETRY_DELAY = 10000;

export function createDayEditor({ userId, date, templates, defaultTemplateId }) {
  let template = null;
  let values = {};
  let journal = '';
  let serverUpdatedAt = null; // updated_at of the day's row on the server; null when it has none
  let editVersion = 0;        // bumped on every change
  let savedVersion = 0;       // the editVersion the server last confirmed
  let saving = null;          // the save in flight, if any
  let autosaveTimer = null;
  let retryTimer = null;
  let loaded = false;
  let destroyed = false;
  const listeners = new AbortController();

  const statusText = el('span', { class: 'save-status', role: 'status' }, 'Loading…');
  const saveNowButton = el('button', { type: 'button', class: 'secondary small', disabled: true, onclick: () => save() },
    'Save now');
  const notices = el('div', { class: 'notices' });
  const templateName = el('p', { class: 'template-name muted' });
  const fieldsArea = el('div', { class: 'fields' });
  const journalBox = el('textarea', {
    class: 'journal', placeholder: 'Write here…', disabled: true, spellcheck: 'true', autocapitalize: 'sentences',
    oninput: () => { journal = journalBox.value; changed(); },
  });

  const element = el('section', { class: 'day' },
    el('div', { class: 'save-bar' }, statusText, saveNowButton),
    notices,
    templateName,
    fieldsArea,
    el('label', { class: 'journal-label' }, el('span', { class: 'field-label' }, 'Journal'), journalBox),
  );

  const { signal } = listeners;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  }, { signal });
  window.addEventListener('pagehide', () => save(), { signal });
  window.addEventListener('online', () => save(), { signal });

  load();

  return {
    element,
    // Saves now if anything is unsaved. Resolves when that attempt ends, whether or not it worked.
    flush: () => save(),
    // Stops timers and listeners. Anything unsaved stays in the local draft.
    destroy() {
      destroyed = true;
      listeners.abort();
      clearTimeout(autosaveTimer);
      clearTimeout(retryTimer);
    },
  };

  async function load() {
    setStatus('Loading…');
    try {
      const row = await loadDay(date);
      if (destroyed) return;
      serverUpdatedAt = row?.updated_at ?? null;

      // A draft written against an older version of the day is set aside, never applied silently.
      let draft = readDraft(userId, date);
      if (draft && !sameTime(draft.baseUpdatedAt, serverUpdatedAt)) {
        setDraftAside(userId, date);
        draft = null;
      }

      template = await getTemplate(draft?.templateId ?? row?.template_id ?? defaultTemplateId);
      if (destroyed) return;
      values = structuredClone(draft ? draft.values : row?.field_values ?? {}) ?? {};
      journal = draft ? draft.journal : row?.journal ?? '';

      renderFieldsArea();
      journalBox.value = journal;
      journalBox.disabled = false;
      saveNowButton.disabled = false;
      loaded = true;

      showConflict();
      if (draft) {
        notices.append(el('p', { class: 'notice' }, 'Restored changes from this device that had not been saved yet.'));
        editVersion = 1;
        save();
      } else {
        setStatus('Saved');
      }
    } catch (error) {
      if (destroyed) return;
      setStatus(isNetworkError(error) ? 'Not loaded: no connection' : `Not loaded: ${error.message}`);
      fieldsArea.replaceChildren(
        el('button', { type: 'button', class: 'secondary', onclick: () => { fieldsArea.replaceChildren(); load(); } },
          'Try again'));
    }
  }

  async function getTemplate(id) {
    if (!templates.has(id)) templates.set(id, await loadTemplate(id)); // e.g. made on the other device
    return templates.get(id);
  }

  function renderFieldsArea() {
    templateName.textContent = `Template: ${template.name}`;
    fieldsArea.replaceChildren(...renderFields(template, values, (fieldId, value) => {
      if (value === undefined) delete values[fieldId];
      else values[fieldId] = value;
      changed();
    }).filter(Boolean));
  }

  function changed() {
    editVersion++;
    const kept = writeCurrentDraft();
    setStatus(kept ? 'Unsaved changes' : "Unsaved changes (this device couldn't keep a copy)");
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
  }

  function writeCurrentDraft() {
    return writeDraft(userId, date, {
      templateId: template.id, values, journal, baseUpdatedAt: serverUpdatedAt, editedAt: Date.now(),
    });
  }

  async function save() {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    if (!loaded || editVersion === savedVersion) return;
    if (saving) {
      await saving;
      return save();
    }

    const version = editVersion;
    const payload = { date, templateId: template.id, values: structuredClone(values), journal };
    setStatus('Saving…');
    saving = saveDay(payload).then(
      (result) => {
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
    return saving;
  }

  function setStatus(text) {
    statusText.textContent = text;
    statusText.dataset.state = text.startsWith('Not ') ? 'error' : text === 'Saved' ? 'saved' : 'pending';
  }

  // Unsaved changes from this device that were set aside because the day changed elsewhere.
  function showConflict() {
    const conflict = readConflict(userId, date);
    if (!conflict) return;

    const copyButton = el('button', { type: 'button', class: 'secondary', onclick: copy }, 'Copy the journal text');
    const banner = el('div', { class: 'notice warning', role: 'alert' },
      el('p', {}, `This device has unsaved changes to this day from ${new Date(conflict.editedAt).toLocaleString()}, `
        + 'but the day was changed somewhere else after that.'),
      el('details', {},
        el('summary', {}, 'View the unsaved journal text'),
        el('pre', { class: 'conflict-text' }, conflict.journal || '(no journal text)')),
      el('div', { class: 'actions' },
        copyButton,
        el('button', { type: 'button', class: 'secondary', onclick: discard }, 'Discard them'),
        el('button', { type: 'button', class: 'primary', onclick: useThem }, 'Use them instead')),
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
      renderFieldsArea();
      journalBox.value = journal;
      clearConflict(userId, date);
      banner.remove();
      changed();
    }
  }
}
