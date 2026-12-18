// Pieces shared by the month and week views.
import { el } from '../dom.js';
import { HABIT_COLORS, safeColor } from './fields.js';

// The template a day shows: its own, or the default for a day with no record.
export function templateFor(row, { templates, defaultTemplateId }) {
  return templates.get(row?.template_id) ?? templates.get(defaultTemplateId) ?? { id: null, fields: [] };
}

// The day's title ("Birthday"), or '' when it has none.
export function dayTitle(row) {
  return (row?.title ?? '').trim();
}

export function hasJournal(row) {
  return /\S/.test(row?.journal ?? '');
}

// A pencil with a wavy trail behind it, shown at the bottom of a day in the month and week views
// when it has journal text. Drawn as SVG so it looks the same on every device. The markup is a
// fixed string with no user data in it.
const JOURNAL_MARK_SVG = '<svg viewBox="0 0 44 16" width="44" height="16" aria-hidden="true" focusable="false" '
  + 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M2 12 q2.5 -4 5 0 t5 0 t5 0 t5 0"/>'
  + '<path d="M25 14 L26.5 10.5 L36 1 L39 4 L29.5 13.5 Z"/>'
  + '<path d="M26.5 10.5 L29.5 13.5"/><path d="M34 3 L37 6"/>'
  + '</svg>';

export function journalMark() {
  const mark = el('span', { class: 'journal-mark', title: 'Has journal text', role: 'img', 'aria-label': 'Has journal text' });
  mark.innerHTML = JOURNAL_MARK_SVG;
  return mark;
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
