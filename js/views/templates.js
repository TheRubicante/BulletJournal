// The Templates page (Settings > Templates, at #templates): the list of templates with Edit,
// Archive and Delete, New template, and Apply a template to past days. Template editing is its
// own workflow, separate from editing a day: home leaves the open day before showing this page.
//
// Rules (docs/requirements.md, Templates):
// - Exactly one default at all times; it can be edited, never archived or deleted.
// - A template used by any day can only be archived; an unused one can be deleted.
import { el, setChildren } from '../dom.js';
import { setTemplateArchived, deleteTemplate, templateDayCounts, isNetworkError } from '../data.js';
import { sortTemplates, plural, FIELD_TYPE_NAMES } from '../template-rules.js';
import { createTemplateEditor } from './template-editor.js';
import { openBulkApply } from './bulk-apply.js';

// templates: the live Map of every template (home keeps it up to date).
// onTemplateSaved(row) / onTemplateDeleted(id): tell home about a change made here.
// onClose(): back to the journal.
export function createTemplatesPage({ templates, onTemplateSaved, onTemplateDeleted, onClose }) {
  let editor = null;
  let counts = null; // { [templateId]: days using it }, null until loaded
  let destroyed = false;
  const listeners = new AbortController();

  const status = el('p', { class: 'page-status', role: 'status' });
  const body = el('div', { class: 'tpl-page-body' });
  const element = el('section', { class: 'tpl-page' }, status, body);

  // Warn before closing the tab with unsaved template edits.
  window.addEventListener('beforeunload', (event) => {
    if (editor?.hasUnsavedChanges()) event.preventDefault();
  }, { signal: listeners.signal });

  showList();

  return {
    element,
    hasUnsavedChanges: () => !!editor?.hasUnsavedChanges(),
    // Called by home when a template changes (here or on the other device).
    templatesChanged: () => { if (!editor && !destroyed) renderList(); },
    destroy: () => { destroyed = true; listeners.abort(); },
  };

  function showList(message = '') {
    editor = null;
    status.textContent = message;
    renderList();
    refreshCounts();
  }

  async function refreshCounts() {
    try {
      counts = await templateDayCounts();
    } catch (error) {
      if (!destroyed) status.textContent = isNetworkError(error) ? 'Can’t load how many days use each template: no connection.'
        : `Can’t load how many days use each template: ${error.message}`;
      return;
    }
    if (!editor && !destroyed) renderList();
  }

  function renderList() {
    const all = sortTemplates(templates.values());
    const active = all.filter((t) => !t.archived);
    const archived = all.filter((t) => t.archived);
    setChildren(body,
      el('div', { class: 'tpl-page-head' },
        el('h2', {}, 'Templates'),
        el('button', { type: 'button', class: 'secondary', onclick: () => onClose?.() }, 'Back to journal')),
      el('p', { class: 'muted' },
        'A template sets which fields a day shows. Editing a template changes every day that uses it. '
        + 'Values are never deleted: a removed field’s values come back if the field does.'),
      el('div', { class: 'actions start' },
        el('button', { type: 'button', class: 'primary', onclick: () => showEditor(null) }, 'New template'),
        el('button', { type: 'button', class: 'secondary', onclick: bulkApply }, 'Apply a template to past days…')),
      el('div', { class: 'tpl-list' }, active.map(card)),
      archived.length ? el('h3', {}, 'Archived') : null,
      archived.length
        ? el('p', { class: 'muted' }, 'Archived templates are left out of the day’s template menu, but their days still show them.')
        : null,
      archived.length ? el('div', { class: 'tpl-list' }, archived.map(card)) : null,
    );
  }

  function card(template) {
    const used = counts ? counts[template.id] ?? 0 : null;
    const usedText = used === null ? 'Used by … days' : `Used by ${plural(used, 'day')}`;
    return el('div', { class: 'tpl-card' },
      el('div', { class: 'tpl-card-title' },
        el('strong', {}, template.name),
        template.is_default ? el('span', { class: 'badge' }, 'Default') : null,
        template.archived ? el('span', { class: 'badge muted-badge' }, 'Archived') : null),
      el('p', { class: 'muted tpl-card-meta' },
        `Short name: ${template.short_name} · ${usedText} · ${fieldSummary(template)}`),
      el('div', { class: 'actions start' },
        el('button', { type: 'button', class: 'secondary small', onclick: () => showEditor(template) }, 'Edit'),
        template.is_default
          ? null
          : el('button', { type: 'button', class: 'secondary small', onclick: () => archive(template, !template.archived) },
            template.archived ? 'Unarchive' : 'Archive'),
        // Only an unused, non-default template can be deleted.
        !template.is_default && used === 0
          ? el('button', { type: 'button', class: 'secondary small danger', onclick: () => remove(template) }, 'Delete')
          : null),
    );
  }

  function showEditor(template) {
    status.textContent = '';
    editor = createTemplateEditor({
      original: template,
      onSaved: (row) => {
        onTemplateSaved?.(row);
        showList(`Saved “${row.name}”.`);
        window.scrollTo(0, 0);
      },
      onCancel: () => {
        if (editor?.hasUnsavedChanges() && !window.confirm('Discard the changes to this template?')) return;
        showList();
      },
    });
    body.replaceChildren(editor.element);
    window.scrollTo(0, 0);
    editor.focus();
  }

  async function archive(template, archived) {
    status.textContent = archived ? 'Archiving…' : 'Unarchiving…';
    try {
      const row = await setTemplateArchived(template.id, archived);
      onTemplateSaved?.(row);
      status.textContent = archived ? `Archived “${row.name}”.` : `Unarchived “${row.name}”.`;
    } catch (error) {
      status.textContent = isNetworkError(error) ? 'Not changed: no connection.' : `Not changed: ${error.message}`;
    }
  }

  async function remove(template) {
    if (!window.confirm(`Delete the template “${template.name}”? No day uses it. This can’t be undone.`)) return;
    status.textContent = 'Deleting…';
    try {
      await deleteTemplate(template.id);
      onTemplateDeleted?.(template.id);
      status.textContent = `Deleted “${template.name}”.`;
      refreshCounts();
    } catch (error) {
      status.textContent = isNetworkError(error) ? 'Not deleted: no connection.' : `Not deleted: ${error.message}`;
    }
  }

  function bulkApply() {
    openBulkApply({ templates, onApplied: (result) => { status.textContent = result; refreshCounts(); } });
  }
}

function fieldSummary(template) {
  const parts = Object.entries(FIELD_TYPE_NAMES).map(([type, name]) => {
    const n = template.fields.filter((f) => f.type === type).length;
    return n ? plural(n, name.toLowerCase()) : null;
  }).filter(Boolean);
  return parts.length ? `${parts.join(', ')}, journal` : 'journal only';
}
