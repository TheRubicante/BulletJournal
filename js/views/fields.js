// Builds the input controls for a template's fields. Values are kept by ID:
//   habit group: values[groupId] = { [habitId]: true }   (unticked habits are removed)
//   dropdown:    values[dropdownId] = optionId
//   number:      values[numberId] = 0..99
//   short text:  values[textId] = 'up to 50 characters'
// An empty field has no key at all. Keys for fields the template doesn't show (hidden values)
// are never touched here, so they survive every save.
import { el } from '../dom.js';

export const HABIT_COLORS = ['blue', 'green', 'red', 'purple', 'orange', 'teal', 'pink', 'yellow', 'gray'];
const SHORT_TEXT_MAX = 50;

// onChange(fieldId, newValueOrUndefined) is called after every edit.
export function renderFields(template, values, onChange) {
  return template.fields.map((field) => {
    switch (field.type) {
      case 'habit_group': return habitGroup(field, values, onChange);
      case 'dropdown': return dropdown(field, values, onChange);
      case 'number': return numberField(field, values, onChange);
      case 'short_text': return shortText(field, values, onChange);
      default: return null; // a field type from a newer version of the app
    }
  });
}

function habitGroup(field, values, onChange) {
  const color = HABIT_COLORS.includes(field.color) ? field.color : 'gray';
  const ticks = isPlainObject(values[field.id]) ? values[field.id] : {};
  return el('fieldset', { class: `habit-group color-${color}` },
    el('legend', {}, field.label),
    el('div', { class: 'habits' },
      field.habits.map((habit) => {
        const box = el('input', {
          type: 'checkbox',
          checked: ticks[habit.id] === true,
          onchange: () => {
            const current = isPlainObject(values[field.id]) ? { ...values[field.id] } : {};
            if (box.checked) current[habit.id] = true;
            else delete current[habit.id];
            onChange(field.id, Object.keys(current).length ? current : undefined);
          },
        });
        return el('label', { class: 'habit' }, box, el('span', {}, habit.label));
      })),
  );
}

function dropdown(field, values, onChange) {
  const chosen = values[field.id];
  const known = field.options.some((option) => option.id === chosen);
  const select = el('select', { onchange: () => { paint(); onChange(field.id, select.value || undefined); } },
    el('option', { value: '' }, '—'),
    field.options.map((option) => el('option', { value: option.id, selected: option.id === chosen }, option.label)),
    // A choice whose option was removed from the template: show it rather than pretend it's empty.
    typeof chosen === 'string' && chosen && !known
      ? el('option', { value: chosen, selected: true, disabled: true }, '(removed option)')
      : null,
  );

  function paint() {
    const option = field.options.find((o) => o.id === select.value);
    select.style.color = safeColor(option?.text_color) ?? '';
    select.style.backgroundColor = safeColor(option?.bg_color) ?? '';
  }
  paint();

  return el('label', { class: 'field' }, el('span', { class: 'field-label' }, field.label), select);
}

function numberField(field, values, onChange) {
  const stored = values[field.id];
  // Text input rather than type="number", which accepts "e", "-" and decimals.
  const input = el('input', {
    type: 'text', inputmode: 'numeric', maxlength: 2, autocomplete: 'off',
    value: Number.isInteger(stored) ? String(stored) : null,
    oninput: () => {
      const digits = input.value.replace(/\D/g, '').slice(0, 2);
      if (digits !== input.value) input.value = digits;
      onChange(field.id, digits === '' ? undefined : Number(digits));
    },
  });
  return el('label', { class: 'field field-number' }, el('span', { class: 'field-label' }, field.label), input);
}

function shortText(field, values, onChange) {
  const stored = values[field.id];
  const input = el('input', {
    type: 'text', maxlength: SHORT_TEXT_MAX, autocomplete: 'off',
    value: typeof stored === 'string' ? stored : null,
    oninput: () => onChange(field.id, input.value === '' ? undefined : input.value),
  });
  return el('label', { class: 'field field-text' }, el('span', { class: 'field-label' }, field.label), input);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function safeColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}
