// Pieces shared by the month and week views.
import { el } from '../dom.js';
import { HABIT_COLORS, safeColor } from './fields.js';

// The template a day shows: its own, or the default for a day with no record.
export function templateFor(row, { templates, defaultTemplateId }) {
  return templates.get(row?.template_id) ?? templates.get(defaultTemplateId) ?? { id: null, fields: [] };
}

export function hasJournal(row) {
  return /\S/.test(row?.journal ?? '');
}

export function habitColor(field) {
  return HABIT_COLORS.includes(field.color) ? field.color : 'gray';
}

export function ticksOf(field, values) {
  const ticks = values[field.id];
  return ticks !== null && typeof ticks === 'object' && !Array.isArray(ticks) ? ticks : {};
}

// The chosen option of a dropdown, if it is still in the template.
export function chosenOption(field, values) {
  const chosen = values[field.id];
  return typeof chosen === 'string' ? field.options.find((o) => o.id === chosen) ?? null : null;
}

// A dropdown choice as a coloured chip, in the option's own colours.
export function optionChip(option, extraClass = '') {
  const color = safeColor(option.text_color);
  const background = safeColor(option.bg_color);
  const style = [color && `color:${color}`, background && `background-color:${background}`].filter(Boolean).join(';');
  return el('span', { class: `chip ${extraClass}`.trim(), style: style || null, title: option.label }, option.label);
}

// Numbers and short texts, as "Label: value" lines (empty ones are left out).
export function textValues(template, values) {
  return template.fields.map((field) => {
    const value = values[field.id];
    if (field.type === 'number' && Number.isInteger(value)) return { label: field.label, text: String(value) };
    if (field.type === 'short_text' && typeof value === 'string' && /\S/.test(value)) return { label: field.label, text: value };
    return null;
  }).filter(Boolean);
}

export function isLiveLock(lock, ttlMs) {
  return !!lock && Date.now() - Date.parse(lock.heartbeat_at) < ttlMs;
}
