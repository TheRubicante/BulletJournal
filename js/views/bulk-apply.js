// Bulk apply: set one template on the days in a date range (docs/build-plan.md, Phase 4).
// - Only days that already have a record change. Days nobody has edited are left alone: an
//   empty day shows the default anyway, so a record would add nothing.
// - "Check these days" shows how many days would change and what filled-in values would stop
//   showing, before anything is saved.
// - Days open on a device (locked in the last 3 minutes) are skipped and listed.
import { el, setChildren } from '../dom.js';
import { applyTemplate, loadDaysInRange, isNetworkError } from '../data.js';
import { addDays, parseKey, todayKey } from '../dates.js';
import { sortTemplates, unitsHiddenBySwitch, describeUnit, unitVerb, plural } from '../template-rules.js';

// onApplied(summaryText) after a successful apply.
export function openBulkApply({ templates, onApplied }) {
  const choices = sortTemplates(templates.values()).filter((t) => !t.archived);
  const templateSelect = el('select', { onchange: resetPreview },
    choices.map((t) => el('option', { value: t.id, selected: t.is_default }, t.name)));
  const fromInput = el('input', { type: 'date', value: addDays(todayKey(), -30), required: true, onchange: resetPreview });
  const toInput = el('input', { type: 'date', value: todayKey(), required: true, onchange: resetPreview });
  const preview = el('div', { class: 'bulk-preview' });
  const message = el('p', { class: 'form-message', role: 'alert' });
  const checkButton = el('button', { type: 'button', class: 'secondary', onclick: check }, 'Check these days');
  const applyButton = el('button', { type: 'button', class: 'primary', disabled: true, onclick: apply }, 'Apply');
  const closeButton = el('button', { type: 'button', class: 'secondary', onclick: () => dialog.close() }, 'Close');
  let checked = null; // { from, to, templateId } that the preview describes

  const dialog = el('dialog', { class: 'dialog wide', 'aria-labelledby': 'bulk-apply-title', onclose: () => dialog.remove() },
    el('h2', { id: 'bulk-apply-title' }, 'Apply a template to past days'),
    el('p', { class: 'muted' },
      'Switches the days in a date range to one template. Only days with entries change; '
      + 'days with nothing entered keep showing the default. Values are never deleted.'),
    el('label', {}, 'Template', templateSelect),
    el('div', { class: 'tpl-names' }, el('label', {}, 'From', fromInput), el('label', {}, 'To', toInput)),
    preview,
    message,
    el('div', { class: 'actions' }, closeButton, checkButton, applyButton),
  );
  document.body.append(dialog);
  dialog.showModal();

  function resetPreview() {
    checked = null;
    preview.replaceChildren();
    message.textContent = '';
    applyButton.disabled = true;
    applyButton.textContent = 'Apply';
  }

  function readInputs() {
    const from = fromInput.value;
    const to = toInput.value;
    if (!parseKey(from) || !parseKey(to)) return { problem: 'Choose both dates.' };
    if (from > to) return { problem: 'The start date must be on or before the end date.' };
    return { from, to, template: templates.get(templateSelect.value) };
  }

  async function check() {
    resetPreview();
    const { from, to, template, problem } = readInputs();
    if (problem) { message.textContent = problem; return; }
    checkButton.disabled = true;
    preview.replaceChildren(el('p', { class: 'muted' }, 'Checking…'));
    let days;
    try {
      days = await loadDaysInRange(from, to);
    } catch (error) {
      preview.replaceChildren();
      message.textContent = isNetworkError(error) ? 'Can’t check: no connection.' : `Can’t check: ${error.message}`;
      return;
    } finally {
      checkButton.disabled = false;
    }

    const toChange = days.filter((d) => d.template_id !== template.id);
    const hidden = new Map(); // unit -> { label, verb, days }
    for (const day of toChange) {
      const from = templates.get(day.template_id);
      for (const unit of unitsHiddenBySwitch(day.field_values, from, template)) {
        const entry = hidden.get(unit) ?? { label: describeUnit(from, unit), verb: unitVerb(unit), days: 0 };
        entry.days++;
        hidden.set(unit, entry);
      }
    }

    setChildren(preview,
      el('p', {}, `${plural(days.length, 'day')} in this range ${days.length === 1 ? 'has' : 'have'} entries. `
        + `${days.length - toChange.length} already use “${template.name}”; `
        + `${plural(toChange.length, 'day')} would switch to it.`),
      hidden.size
        ? [
            el('p', {}, 'These would no longer show on the days where they are filled in. '
              + 'The values are kept, and come back if those days switch back:'),
            el('ul', { class: 'tpl-warnings' },
              [...hidden.values()].sort((a, b) => b.days - a.days)
                .map((h) => el('li', {}, `${h.label}: ${h.verb} on ${plural(h.days, 'day')}`))),
          ]
        : toChange.length ? el('p', { class: 'muted' }, 'Nothing filled in will be hidden.') : null,
    );
    if (toChange.length) {
      checked = { from, to, templateId: template.id };
      applyButton.disabled = false;
      applyButton.textContent = `Switch ${plural(toChange.length, 'day')}`;
    }
  }

  async function apply() {
    if (!checked) return;
    const template = templates.get(checked.templateId);
    applyButton.disabled = true;
    checkButton.disabled = true;
    message.textContent = '';
    try {
      const result = await applyTemplate(checked);
      const skipped = result.skipped ?? [];
      const summary = `Switched ${plural(result.changed, 'day')} to “${template.name}”.`
        + (skipped.length ? ` Skipped ${plural(skipped.length, 'day')} open on a device.` : '');
      setChildren(preview,
        el('p', {}, summary),
        skipped.length
          ? el('p', {}, `Skipped because they were open on a device: ${skipped.map(formatShortDate).join(', ')}. `
            + 'Close them there (or wait 3 minutes), then check and apply again.')
          : null,
      );
      checked = null;
      applyButton.textContent = 'Apply';
      onApplied?.(summary);
    } catch (error) {
      message.textContent = isNetworkError(error) ? 'Not applied: no connection.' : `Not applied: ${error.message}`;
      applyButton.disabled = false;
    } finally {
      checkButton.disabled = false;
    }
  }
}

function formatShortDate(key) {
  return parseKey(key).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', year: 'numeric' });
}
