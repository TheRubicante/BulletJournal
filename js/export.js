// Export in three formats (docs/build-plan.md, "Export design"):
//   Backup (JSON):      complete and restorable; the only format that counts as a backup
//   Spreadsheet (CSV):  one row per day, for Google Sheets or Excel
//   Readable text (TXT): every day in date order, for reading
// All three use the same paged fetch, which checks its totals against a count query and
// refuses to produce a partial file.
import { db } from './supabase-client.js';
import { dateKey, parseKey, todayKey } from './dates.js';
import { APP_VERSION } from './version.js';

const PAGE_SIZE = 1000; // Supabase returns at most 1,000 rows per request by default
const SHEETS_CELL_LIMIT = 50000;
const TICK = '✓';
const NO_TICK = '–';

export class ExportError extends Error {
  constructor(message) {
    super(message);
    this.code = 'export_incomplete'; // has a code, so it isn't mistaken for a network error
  }
}

// Every template (archived ones included) and every day, checked against count queries,
// and the notes shared by every day (one row, or none if never written).
export async function fetchEverything() {
  const templates = await fetchAll('templates', ['created_at', 'id']);
  const days = await fetchAll('days', ['date']);
  const { data: notes, error } = await db.from('notes').select('*').maybeSingle();
  if (error) throw error;
  return { templates, days, notes };
}

async function fetchAll(table, orderBy) {
  const head = await db.from(table).select('*', { count: 'exact', head: true });
  if (head.error) throw head.error;
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = db.from(table).select('*');
    for (const column of orderBy) query = query.order(column);
    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  if (rows.length !== head.count) {
    throw new ExportError(
      `The export found ${rows.length} ${table} but expected ${head.count}, so nothing was saved. Try again.`);
  }
  return rows;
}

export function summary({ templates, days }) {
  return `${plural(days.length, 'day')}, ${plural(templates.length, 'template')}`;
}

// ---------------------------------------------------------------------------
// Backup (JSON)

export function buildBackup(user, { templates, days, notes }) {
  const backup = {
    format: 'bulletjournal-backup',
    format_version: 1,
    exported_at: localIsoString(new Date()),
    app_version: APP_VERSION,
    user: { id: user.id, email: user.email },
    templates, // every column, as stored
    days,      // every column, as stored, in date order; hidden values included
    notes: notes ?? null, // every column, as stored; null if never written
  };
  return new File([JSON.stringify(backup, null, 2)], fileName('backup', user, 'json'), { type: 'application/json' });
}

// ---------------------------------------------------------------------------
// Spreadsheet (CSV)

export function buildCsv(user, { templates, days }) {
  const index = buildIndex(templates);
  const templatesById = new Map(templates.map((t) => [t.id, t]));
  const columns = [];
  const columnKeys = new Set();
  const addColumn = (key, header, value) => {
    if (columnKeys.has(key)) return;
    columnKeys.add(key);
    columns.push({ header, value });
  };

  // One column per field across every template, merged by ID, in first-seen order
  // (the default template first). A habit shared by two templates is one column.
  for (const field of index.fields.values()) {
    if (field.type === 'habit_group') {
      for (const habitId of index.groupHabits.get(field.id) ?? []) {
        const habit = index.habits.get(habitKey(field.id, habitId));
        addColumn(`h:${field.id}/${habitId}`, `${field.label}: ${habit.label}`, (day) => tickCell(day, field.id, habitId));
      }
    } else if (field.type === 'dropdown') {
      addColumn(`f:${field.id}`, field.label, (day) => optionLabel(index, valueOf(day, field.id)));
    } else if (field.type === 'number' || field.type === 'short_text') {
      addColumn(`f:${field.id}`, field.label, (day) => plain(valueOf(day, field.id)));
    }
  }

  // Values that no template defines any more still get columns.
  for (const day of days) {
    for (const [key, value] of Object.entries(day.field_values ?? {})) {
      const field = index.fields.get(key);
      if (isPlainObject(value)) {
        for (const [habitId, ticked] of Object.entries(value)) {
          if (ticked !== true || index.habits.has(habitKey(key, habitId))) continue;
          addColumn(`h:${key}/${habitId}`, `${field?.label ?? '(removed field)'}: (removed habit)`,
            (d) => tickCell(d, key, habitId));
        }
      } else if (!field && hasContent(value)) {
        addColumn(`f:${key}`, '(removed field)', (d) => plain(valueOf(d, key)));
      }
    }
  }

  const headers = uniqueHeaders(['Date', 'Weekday', 'Template', 'Title', ...columns.map((c) => c.header), 'Journal']);
  const rows = days.map((day) => [
    day.date,
    weekday(day.date),
    templatesById.get(day.template_id)?.name ?? '',
    day.title ?? '',
    ...columns.map((c) => c.value(day)),
    cutForSheets(day.journal ?? ''),
  ]);

  const text = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  // The byte-order mark makes Excel read the file as UTF-8, so ✓ and accents show correctly.
  return new File(['﻿' + text + '\r\n'], fileName('sheet', user, 'csv'), { type: 'text/csv' });
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Stop Sheets and Excel from running a cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function cutForSheets(journal) {
  if (journal.length <= SHEETS_CELL_LIMIT) return journal;
  const note = '\n\n[Cut here: the full text is in the Backup (JSON) and Readable text (TXT) exports.]';
  return journal.slice(0, SHEETS_CELL_LIMIT - note.length - 1) + note; // -1 for a possible formula guard
}

function uniqueHeaders(headers) {
  const seen = new Map();
  return headers.map((header) => {
    const count = (seen.get(header) ?? 0) + 1;
    seen.set(header, count);
    return count === 1 ? header : `${header} (${count})`;
  });
}

// ---------------------------------------------------------------------------
// Readable text (TXT)

export function buildText(user, data) {
  const { templates, days, notes } = data;
  const index = buildIndex(templates);
  const templatesById = new Map(templates.map((t) => [t.id, t]));
  const rule = '────────';

  const lines = [
    'BulletJournal: readable export',
    `Exported ${new Date().toLocaleString()} for ${user.email}: ${summary(data)}.`,
    "This file is for reading. It is not a backup and can't be restored from; use Backup (JSON) for that.",
    '════════',
    '',
  ];
  if (hasContent(notes?.body)) lines.push('Notes', '', notes.body, '════════', '');

  for (const day of days) {
    const template = templatesById.get(day.template_id);
    const values = day.field_values ?? {};
    lines.push(`${day.date} (${weekday(day.date)}) · Template: ${template?.name ?? '(missing template)'}`);
    if (hasContent(day.title)) lines.push(`Title: ${day.title.trim()}`);

    // Fields the day's template shows, labelled from that template.
    const shown = new Set();
    const shownHabits = new Set();
    for (const field of template?.fields ?? []) {
      shown.add(field.id);
      const value = values[field.id];
      if (field.type === 'habit_group') {
        const ticks = isPlainObject(value) ? value : {};
        for (const habit of field.habits) shownHabits.add(habitKey(field.id, habit.id));
        lines.push(`${field.label}: ${field.habits.map((h) => `${h.label} ${ticks[h.id] === true ? TICK : NO_TICK}`).join(', ')}`);
      } else if (field.type === 'dropdown' && hasContent(value)) {
        lines.push(`${field.label}: ${optionLabel(index, value)}`);
      } else if ((field.type === 'number' || field.type === 'short_text') && hasContent(value)) {
        lines.push(`${field.label}: ${plain(value)}`);
      }
    }

    // Hidden values: kept by the day but not shown by its template.
    const hidden = [];
    for (const [key, value] of Object.entries(values)) {
      const field = index.fields.get(key);
      const label = field?.label ?? '(removed field)';
      if (isPlainObject(value)) {
        const ticked = Object.entries(value)
          .filter(([habitId, on]) => on === true && !shownHabits.has(habitKey(key, habitId)))
          .map(([habitId]) => `${index.habits.get(habitKey(key, habitId))?.label ?? '(removed habit)'} ${TICK}`);
        if (ticked.length) hidden.push(`${label}: ${ticked.join(', ')}`);
      } else if (!shown.has(key) && hasContent(value)) {
        hidden.push(`${label}: ${field?.type === 'dropdown' ? optionLabel(index, value) : plain(value)}`);
      }
    }
    if (hidden.length) lines.push(`Hidden: ${hidden.join('; ')}`);

    if (hasContent(day.journal)) lines.push('', day.journal);
    lines.push(rule, '');
  }

  return new File([lines.join('\r\n')], fileName('journal', user, 'txt'), { type: 'text/plain' });
}

// ---------------------------------------------------------------------------
// Shared helpers

// Labels for every field, habit and option across all templates. Where templates disagree,
// the default template wins, then the oldest.
function buildIndex(templates) {
  const ordered = [...templates].sort((a, b) => Number(b.is_default) - Number(a.is_default));
  const fields = new Map();
  const habits = new Map();
  const groupHabits = new Map();
  const options = new Map();
  for (const template of ordered) {
    for (const field of template.fields ?? []) {
      if (!fields.has(field.id)) fields.set(field.id, field);
      if (field.type === 'habit_group') {
        if (!groupHabits.has(field.id)) groupHabits.set(field.id, []);
        for (const habit of field.habits ?? []) {
          const key = habitKey(field.id, habit.id);
          if (habits.has(key)) continue;
          habits.set(key, habit);
          groupHabits.get(field.id).push(habit.id);
        }
      } else if (field.type === 'dropdown') {
        for (const option of field.options ?? []) if (!options.has(option.id)) options.set(option.id, option);
      }
    }
  }
  return { fields, habits, groupHabits, options };
}

const habitKey = (groupId, habitId) => `${groupId}/${habitId}`;
const valueOf = (day, fieldId) => day.field_values?.[fieldId];

function tickCell(day, groupId, habitId) {
  const ticks = valueOf(day, groupId);
  return isPlainObject(ticks) && ticks[habitId] === true ? TICK : '';
}

function optionLabel(index, optionId) {
  if (!hasContent(optionId)) return '';
  return index.options.get(optionId)?.label ?? '(removed option)';
}

function plain(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function hasContent(value) {
  if (typeof value === 'string') return /\S/.test(value);
  if (typeof value === 'number') return true;
  if (isPlainObject(value)) return Object.values(value).some((v) => v === true);
  return false;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function weekday(key) {
  return parseKey(key)?.toLocaleDateString(undefined, { weekday: 'long' }) ?? '';
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// bulletjournal-<kind>-<username>-YYYY-MM-DD.<ext>, where <username> is the part of the email
// before "@" with anything but letters, digits, "-" and "_" replaced by "-".
function fileName(kind, user, extension) {
  const username = (user.email ?? '').split('@')[0].replace(/[^A-Za-z0-9_-]/g, '-') || 'user';
  return `bulletjournal-${kind}-${username}-${todayKey()}.${extension}`;
}

// e.g. 2026-12-06T21:04:00-05:00
function localIsoString(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${dateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
