// Template limits, and the "hidden data" rules used by the template editor, the day view's
// template menu and bulk apply.
//
// A "unit" is one filled-in value of a day, named the same way as in template_value_counts()
// (db/004_templates.sql):
//   "<groupId>/<habitId>"      a ticked habit
//   "<dropdownId>=<optionId>"  a dropdown choice
//   "<fieldId>"                any other filled-in value (a number or short text, or a value
//                              for a field the template doesn't have)
// A unit is "shown" by a template when that template has the field, habit or option. Changing
// a day's template, or editing a template, hides every unit that was shown and no longer is.
// Hidden values are never deleted; they come back if the field returns.

export const LIMITS = {
  habit_group: 5,
  dropdown: 4,
  number: 20,
  short_text: 3,
  habits: 10,
  options: 25,
  label: 40,
  name: 60,
  shortName: 20,
};

export const FIELD_TYPE_NAMES = {
  habit_group: 'Habit group',
  dropdown: 'Dropdown',
  number: 'Number',
  short_text: 'Short text',
};

// Ids of the dropdown fields in any of the given templates.
export function dropdownIds(...templates) {
  const ids = new Set();
  for (const template of templates) {
    for (const field of template?.fields ?? []) if (field.type === 'dropdown') ids.add(field.id);
  }
  return ids;
}

// The units a day's values contain. dropdowns: a Set of dropdown field ids.
export function contentUnits(values, dropdowns) {
  const units = [];
  for (const [fieldId, value] of Object.entries(values ?? {})) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [habitId, ticked] of Object.entries(value)) if (ticked === true) units.push(`${fieldId}/${habitId}`);
    } else if (typeof value === 'string' && /\S/.test(value)) {
      units.push(dropdowns.has(fieldId) ? `${fieldId}=${value}` : fieldId);
    } else if (typeof value === 'number') {
      units.push(fieldId);
    }
  }
  return units;
}

function parseUnit(unit) {
  const slash = unit.indexOf('/');
  if (slash >= 0) return { fieldId: unit.slice(0, slash), habitId: unit.slice(slash + 1) };
  const equals = unit.indexOf('=');
  if (equals >= 0) return { fieldId: unit.slice(0, equals), optionId: unit.slice(equals + 1) };
  return { fieldId: unit };
}

export function isShown(template, unit) {
  const { fieldId, habitId, optionId } = parseUnit(unit);
  const field = template?.fields?.find((f) => f.id === fieldId);
  if (!field) return false;
  if (habitId !== undefined) return field.type === 'habit_group' && field.habits.some((h) => h.id === habitId);
  if (optionId !== undefined) return field.type === 'dropdown' && field.options.some((o) => o.id === optionId);
  return field.type !== 'habit_group';
}

// The units of one day that switching from one template to another would hide.
export function unitsHiddenBySwitch(values, fromTemplate, toTemplate) {
  return contentUnits(values, dropdownIds(fromTemplate, toTemplate))
    .filter((unit) => isShown(fromTemplate, unit) && !isShown(toTemplate, unit));
}

// "Group A: Habit 3", "Mood: Option 2", "Count", using the labels in the given template.
export function describeUnit(template, unit) {
  const { fieldId, habitId, optionId } = parseUnit(unit);
  const field = template?.fields?.find((f) => f.id === fieldId);
  if (!field) return 'a field that is no longer in the template';
  if (habitId !== undefined) {
    const habit = field.habits?.find((h) => h.id === habitId);
    return `${field.label}: ${habit?.label ?? 'a removed habit'}`;
  }
  if (optionId !== undefined) {
    const option = field.options?.find((o) => o.id === optionId);
    return `${field.label}: ${option?.label ?? 'a removed option'}`;
  }
  return field.label;
}

// What a habit, option or other unit means, for warnings: "ticked", "chosen", "filled in".
export function unitVerb(unit) {
  const { habitId, optionId } = parseUnit(unit);
  if (habitId !== undefined) return 'ticked';
  if (optionId !== undefined) return 'chosen';
  return 'filled in';
}

// Ordinary sorting for template menus: the default first, then by name.
export function sortTemplates(templates) {
  return [...templates].sort((a, b) =>
    (b.is_default - a.is_default) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
