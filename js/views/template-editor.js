// The editor for one template: name, short name, "Use as default", and the ordered fields with
// their habits and options. Nothing is saved until Save or Save as new template.
//
// Saving an existing template that days use first shows "Used by N days" and lists anything
// filled in that the edit would hide (a removed habit that has ticks, a removed option that
// was chosen, a removed field with values). Hidden values are kept, never deleted.
// IDs never change: renaming or reordering keeps every value. Save as new template copies the
// IDs, so values carry over to days later switched to the copy.
import { el } from '../dom.js';
import { saveTemplate, templateValueCounts, isNetworkError } from '../data.js';
import { HABIT_COLORS } from './fields.js';
import { LIMITS, FIELD_TYPE_NAMES, isShown, describeUnit, unitVerb, plural } from '../template-rules.js';

// original: the template to edit, or null for a new one.
// onSaved(templateRow) after a save; onCancel() for Cancel.
export function createTemplateEditor({ original, onSaved, onCancel }) {
  const isNew = !original;
  const draft = {
    name: original?.name ?? '',
    short_name: original?.short_name ?? '',
    is_default: original?.is_default ?? false,
    fields: structuredClone(original?.fields ?? []),
  };
  let dirty = false;
  let shortNameTouched = !isNew;
  let busy = false;

  const nameInput = el('input', {
    type: 'text', maxlength: LIMITS.name, autocomplete: 'off', value: draft.name,
    oninput: () => {
      draft.name = nameInput.value;
      if (!shortNameTouched) {
        draft.short_name = nameInput.value.trim().slice(0, LIMITS.shortName);
        shortInput.value = draft.short_name;
      }
      touch();
    },
  });
  const shortInput = el('input', {
    type: 'text', maxlength: LIMITS.shortName, autocomplete: 'off', value: draft.short_name,
    oninput: () => { draft.short_name = shortInput.value; shortNameTouched = true; touch(); },
  });
  const defaultBox = el('input', {
    type: 'checkbox', checked: draft.is_default, disabled: original?.is_default,
    onchange: () => { draft.is_default = defaultBox.checked; touch(); },
  });
  const defaultNote = original?.is_default
    ? 'This is the default. To change the default, tick "Use as default" on another template.'
    : original?.archived
      ? 'Ticking this also unarchives the template.'
      : 'New days use the default template. Ticking this moves the default here.';

  const fieldsList = el('div', { class: 'tpl-fields' });
  const addBar = el('div', { class: 'tpl-add' });
  const message = el('p', { class: 'form-message', role: 'alert' });
  const saveButton = el('button', { type: 'button', class: 'primary', onclick: () => save({ asNew: false }) },
    isNew ? 'Create template' : 'Save');
  const saveAsNewButton = isNew ? null : el('button', {
    type: 'button', class: 'secondary', onclick: () => save({ asNew: true }),
  }, 'Save as new template');
  const cancelButton = el('button', { type: 'button', class: 'secondary', onclick: () => onCancel?.() }, 'Cancel');

  const element = el('section', { class: 'tpl-editor' },
    el('h2', {}, isNew ? 'New template' : `Edit template: ${original.name}`),
    el('div', { class: 'tpl-names' },
      el('label', {}, 'Name', nameInput),
      el('label', {}, 'Short name (shown in the day’s template menu)', shortInput),
    ),
    el('label', { class: 'checkbox-label' }, defaultBox, el('span', {}, 'Use as default')),
    el('p', { class: 'muted tpl-hint' }, defaultNote),
    el('h3', {}, 'Fields'),
    fieldsList,
    addBar,
    message,
    el('div', { class: 'actions' }, cancelButton, saveAsNewButton, saveButton),
  );

  renderFields();

  return {
    element,
    hasUnsavedChanges: () => dirty,
    focus: () => nameInput.focus(),
  };

  function touch() {
    dirty = true;
    message.textContent = '';
  }

  // -------------------------------------------------------------------------
  // Rendering

  function renderFields(focusKey) {
    fieldsList.replaceChildren(
      ...draft.fields.map((field, index) => fieldCard(field, index)),
      el('div', { class: 'tpl-field tpl-journal' },
        el('div', { class: 'tpl-field-head' },
          el('strong', {}, 'Journal'),
          el('span', { class: 'muted' }, 'always included, always last')),
      ),
    );
    renderAddBar();
    if (focusKey) element.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }

  function renderAddBar() {
    addBar.replaceChildren(
      el('span', { class: 'muted' }, 'Add:'),
      ...Object.keys(FIELD_TYPE_NAMES).map((type) => {
        const count = draft.fields.filter((f) => f.type === type).length;
        return el('button', {
          type: 'button', class: 'secondary small', disabled: count >= LIMITS[type] || busy,
          title: count >= LIMITS[type] ? `A template can have at most ${LIMITS[type]}` : null,
          onclick: () => addField(type),
        }, `+ ${FIELD_TYPE_NAMES[type]} (${count}/${LIMITS[type]})`);
      }),
    );
  }

  function fieldCard(field, index) {
    const color = HABIT_COLORS.includes(field.color) ? field.color : 'gray';
    const card = el('div', { class: `tpl-field${field.type === 'habit_group' ? ` color-${color}` : ''}` },
      el('div', { class: 'tpl-field-head' },
        el('strong', {}, FIELD_TYPE_NAMES[field.type] ?? field.type),
        el('div', { class: 'tpl-buttons' },
          moveButtons(draft.fields, index, field.id, 'field'),
          el('button', {
            type: 'button', class: 'secondary small', 'aria-label': `Remove ${FIELD_TYPE_NAMES[field.type]} ${field.label}`,
            onclick: () => { draft.fields.splice(index, 1); touch(); renderFields(); },
          }, 'Remove'))),
      labelInput('Name', field, `${field.id}:label`),
    );

    if (field.type === 'habit_group') {
      const colorSelect = el('select', {
        onchange: () => { field.color = colorSelect.value; touch(); renderFields(`${field.id}:color`); },
        'data-key': `${field.id}:color`,
      }, HABIT_COLORS.map((c) => el('option', { value: c, selected: c === color }, c)));
      card.append(
        el('label', { class: 'tpl-inline' }, el('span', { class: 'field-label' }, 'Colour'), colorSelect),
        itemList(field, 'habits', 'habit'),
      );
    } else if (field.type === 'dropdown') {
      card.append(itemList(field, 'options', 'option'));
    }
    return card;
  }

  // The habits of a group or the options of a dropdown.
  function itemList(field, key, noun) {
    const items = field[key];
    return el('div', { class: 'tpl-items' },
      el('span', { class: 'field-label' }, noun === 'habit' ? 'Habits' : 'Options'),
      // Typing an option's name repaints its colour preview.
      ...items.map((item, index) => el('div', { class: 'tpl-item', oninput: (event) => event.currentTarget.repaint?.() },
        labelInput(null, item, `${item.id}:label`, `${noun === 'habit' ? 'Habit' : 'Option'} ${index + 1}`),
        noun === 'option' ? optionColors(item) : null,
        el('div', { class: 'tpl-buttons' },
          moveButtons(items, index, item.id, noun),
          el('button', {
            type: 'button', class: 'secondary small', 'aria-label': `Remove ${noun} ${item.label}`,
            disabled: items.length <= 1, title: items.length <= 1 ? `Keep at least one ${noun}` : null,
            onclick: () => { items.splice(index, 1); touch(); renderFields(); },
          }, '×')),
      )),
      el('button', {
        type: 'button', class: 'secondary small', disabled: items.length >= LIMITS[key],
        onclick: () => {
          const item = noun === 'habit'
            ? { id: crypto.randomUUID(), label: '' }
            : { id: crypto.randomUUID(), label: '', text_color: null, bg_color: null };
          items.push(item);
          touch();
          renderFields(`${item.id}:label`);
        },
      }, items.length >= LIMITS[key] ? `${LIMITS[key]} ${noun}s at most` : `+ Add ${noun}`),
    );
  }

  // Text colour and highlight for a dropdown option, each optional, with a preview.
  function optionColors(option) {
    const preview = el('span', { class: 'option-preview' });
    const paint = () => {
      preview.textContent = option.label.trim() || 'Preview';
      preview.style.color = option.text_color ?? '';
      preview.style.backgroundColor = option.bg_color ?? '';
    };
    const picker = (key, name, fallback) => {
      const color = el('input', {
        type: 'color', value: option[key] ?? fallback, disabled: !option[key], 'aria-label': `${name} colour`,
        oninput: () => { option[key] = color.value; touch(); paint(); },
      });
      const toggle = el('input', {
        type: 'checkbox', checked: !!option[key],
        onchange: () => {
          option[key] = toggle.checked ? color.value : null;
          color.disabled = !toggle.checked;
          touch();
          paint();
        },
      });
      return el('label', { class: 'tpl-color' }, toggle, el('span', {}, name), color);
    };
    paint();
    const wrap = el('div', { class: 'tpl-colors' },
      picker('text_color', 'Text', '#26323f'), picker('bg_color', 'Highlight', '#fbeec2'), preview);
    queueMicrotask(() => { if (wrap.parentElement) wrap.parentElement.repaint = paint; });
    return wrap;
  }

  function labelInput(caption, target, key, placeholder = 'Name') {
    const input = el('input', {
      type: 'text', maxlength: LIMITS.label, autocomplete: 'off', value: target.label, placeholder,
      'data-key': key, 'aria-label': caption ? null : placeholder,
      oninput: () => { target.label = input.value; touch(); },
    });
    return caption ? el('label', { class: 'tpl-inline' }, el('span', { class: 'field-label' }, caption), input) : input;
  }

  function moveButtons(list, index, id, noun) {
    const move = (offset, direction) => {
      const [item] = list.splice(index, 1);
      list.splice(index + offset, 0, item);
      touch();
      const atEdge = index + offset === 0 || index + offset === list.length - 1;
      renderFields(`${id}:${atEdge ? (direction === 'up' ? 'down' : 'up') : direction}`);
    };
    return [
      el('button', {
        type: 'button', class: 'secondary small', 'aria-label': `Move ${noun} up`, 'data-key': `${id}:up`,
        disabled: index === 0, onclick: () => move(-1, 'up'),
      }, '↑'),
      el('button', {
        type: 'button', class: 'secondary small', 'aria-label': `Move ${noun} down`, 'data-key': `${id}:down`,
        disabled: index === list.length - 1, onclick: () => move(1, 'down'),
      }, '↓'),
    ];
  }

  function addField(type) {
    const id = crypto.randomUUID();
    const field = { id, type, label: '' };
    if (type === 'habit_group') {
      const used = new Set(draft.fields.map((f) => f.color));
      field.color = HABIT_COLORS.find((c) => !used.has(c)) ?? 'gray';
      field.habits = [{ id: crypto.randomUUID(), label: '' }];
    } else if (type === 'dropdown') {
      field.options = [{ id: crypto.randomUUID(), label: '', text_color: null, bg_color: null }];
    }
    draft.fields.push(field);
    touch();
    renderFields(`${id}:label`);
  }

  // -------------------------------------------------------------------------
  // Saving

  // The fields as they will be stored: trimmed labels, and only the keys the app uses.
  function cleanFields() {
    return draft.fields.map((field) => {
      const clean = { id: field.id, type: field.type, label: field.label.trim() };
      if (field.type === 'habit_group') {
        clean.color = field.color;
        clean.habits = field.habits.map((h) => ({ id: h.id, label: h.label.trim() }));
      } else if (field.type === 'dropdown') {
        clean.options = field.options.map((o) => ({
          id: o.id, label: o.label.trim(), text_color: o.text_color ?? null, bg_color: o.bg_color ?? null,
        }));
      }
      return clean;
    });
  }

  function findProblem(fields) {
    if (!draft.name.trim()) return { text: 'Give the template a name.', key: null, input: nameInput };
    if (!draft.short_name.trim()) return { text: 'Give the template a short name.', input: shortInput };
    for (const field of fields) {
      const typeName = FIELD_TYPE_NAMES[field.type];
      if (!field.label) return { text: `Every field needs a name (a ${typeName.toLowerCase()} has none).`, key: `${field.id}:label` };
      for (const habit of field.habits ?? []) {
        if (!habit.label) return { text: `Every habit in "${field.label}" needs a name.`, key: `${habit.id}:label` };
      }
      for (const option of field.options ?? []) {
        if (!option.label) return { text: `Every option in "${field.label}" needs a name.`, key: `${option.id}:label` };
      }
    }
    return null;
  }

  async function save({ asNew }) {
    if (busy) return;
    const fields = cleanFields();
    const problem = findProblem(fields);
    if (problem) {
      message.textContent = problem.text;
      (problem.input ?? element.querySelector(`[data-key="${CSS.escape(problem.key)}"]`))?.focus();
      return;
    }

    setBusy(true);
    message.textContent = '';
    try {
      // Editing a template that days use: say how many, and what the change would hide.
      if (!isNew && !asNew) {
        const usage = await templateValueCounts(original.id);
        if (usage.days > 0) {
          const choice = await confirmSave(usage.days, hiddenByEdit(usage, original, { ...original, fields }));
          if (!choice) return;
          if (choice === 'new') asNew = true;
        }
      }

      const createsNew = isNew || asNew;
      const result = await saveTemplate({
        id: createsNew ? null : original.id,
        name: draft.name,
        shortName: draft.short_name,
        fields,
        // A copy of the default doesn't take the default unless asked to.
        isDefault: asNew ? draft.is_default && !original.is_default : draft.is_default,
        baseUpdatedAt: createsNew ? null : original.updated_at,
      });
      if (result?.status === 'conflict') {
        message.textContent = 'This template was changed on another device after you opened it, so these edits '
          + 'can’t be saved over it. Use "Save as new template" to keep them, or Cancel and open it again.';
        return;
      }
      dirty = false;
      onSaved?.(result.template);
    } catch (error) {
      message.textContent = isNetworkError(error) ? 'Not saved: no connection. Try again.' : `Not saved: ${error.message}`;
    } finally {
      setBusy(false);
    }
  }

  function setBusy(value) {
    busy = value;
    for (const button of [saveButton, saveAsNewButton, cancelButton]) if (button) button.disabled = value;
    saveButton.textContent = value ? 'Saving…' : isNew ? 'Create template' : 'Save';
  }
}

// Filled-in values that showed before the edit and wouldn't after it: [{ label, verb, days }],
// most days first.
function hiddenByEdit(usage, before, after) {
  return Object.entries(usage.units ?? {})
    .filter(([unit]) => isShown(before, unit) && !isShown(after, unit))
    .map(([unit, days]) => ({ label: describeUnit(before, unit), verb: unitVerb(unit), days }))
    .sort((a, b) => b.days - a.days);
}

// Asks before saving an edit that applies to `days` days. Resolves 'save', 'new' or null.
function confirmSave(days, hidden) {
  return new Promise((resolve) => {
    let choice = null;
    const close = (value) => { choice = value; dialog.close(); };
    const dialog = el('dialog', {
      class: 'dialog', 'aria-labelledby': 'confirm-template-title', onclose: () => { dialog.remove(); resolve(choice); },
    },
      el('h2', { id: 'confirm-template-title' }, 'Save changes?'),
      el('p', {}, `This template is used by ${plural(days, 'day')}. The changes apply to all of them.`),
      hidden.length
        ? [
            el('p', {}, 'These would no longer show on the days where they are filled in. '
              + 'The values are kept, and come back if you add them back:'),
            el('ul', { class: 'tpl-warnings' },
              hidden.map((h) => el('li', {}, `${h.label}: ${h.verb} on ${plural(h.days, 'day')}`))),
          ]
        : el('p', { class: 'muted' }, 'Nothing filled in will be hidden.'),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary', onclick: () => close(null) }, 'Cancel'),
        el('button', { type: 'button', class: 'secondary', onclick: () => close('new') }, 'Save as new template instead'),
        el('button', { type: 'button', class: 'primary', onclick: () => close('save') }, 'Save changes')),
    );
    document.body.append(dialog);
    dialog.showModal();
  });
}
