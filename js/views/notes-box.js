// A Notes box: the one Notes text shared by every day (js/notes-sync.js), with its own save
// status and Save now. Shown below the journal in the day view, and alone on the Notes tab.
// Plain text: line breaks, blank lines and typed bullets ("- ") are kept exactly as typed.
import { el } from '../dom.js';
import { keepAboveKeyboard } from '../keyboard.js';

export function createNotesBox(notes, { large = false } = {}) {
  const listeners = new AbortController();
  const statusText = el('span', { class: 'save-status', role: 'status' });
  const saveNow = el('button', { type: 'button', class: 'secondary small', onclick: () => notes.save() }, 'Save now');
  const area = el('textarea', {
    class: `journal notes-text${large ? ' large' : ''}`, readonly: true, spellcheck: 'true', autocapitalize: 'sentences',
    placeholder: 'Notes that stay the same on every day…', 'aria-label': 'Notes',
    oninput: () => notes.edit(area.value),
  });

  const element = el('section', { class: 'notes' },
    el('div', { class: 'notes-head' },
      el('span', { class: 'field-label' }, 'Notes'),
      el('span', { class: 'notes-status' }, statusText, saveNow)),
    area,
  );
  keepAboveKeyboard(area, listeners.signal);

  const detach = notes.attach({
    applyText(text, caret) {
      const focused = document.activeElement === area;
      const keep = caret ?? (focused ? area.selectionStart : null);
      area.value = text;
      area.readOnly = false;
      if (focused && keep !== null) {
        const at = Math.min(keep, text.length);
        area.setSelectionRange(at, at);
      }
    },
    setStatus({ text, state }) {
      statusText.textContent = text;
      statusText.dataset.state = state;
      saveNow.disabled = state === 'saved' || !notes.loaded();
    },
    // Her cursor position, while she is typing in this box.
    caret: () => (document.activeElement === area ? area.selectionStart : null),
  });

  return {
    element,
    destroy() {
      detach();
      listeners.abort();
    },
  };
}
