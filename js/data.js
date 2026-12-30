// Reads and writes against Supabase. Reads go straight to the tables (row-level security
// limits them to the signed-in user); writes go through database functions.
import { db } from './supabase-client.js';
import { deviceLabel, lockHolderId } from './device.js';

// True when an error means "couldn't reach the server" rather than "the server said no".
export function isNetworkError(error) {
  if (!navigator.onLine) return true;
  if (!error) return false;
  if (!error.code) return true; // database errors always carry a code; fetch failures don't
  return /failed to fetch|load failed|network/i.test(error.message ?? '');
}

// Makes sure a default template exists, then loads every template, archived ones included,
// because old days may use them.
export async function loadTemplates() {
  const ensured = await db.rpc('ensure_default_template');
  if (ensured.error) throw ensured.error;
  const { data, error } = await db.from('templates').select('*').order('created_at');
  if (error) throw error;
  return { defaultTemplateId: ensured.data, templates: new Map(data.map((t) => [t.id, t])) };
}

export async function loadTemplate(id) {
  const { data, error } = await db.from('templates').select('*').eq('id', id).single();
  if (error) throw error;
  return data;
}

// The day's record, or null when the day has none (an empty day).
export async function loadDay(date) {
  const { data, error } = await db.from('days').select('*').eq('date', date).maybeSingle();
  if (error) throw error;
  return data;
}

// Saves a day. Returns one of
//   { status: 'saved', updated_at }  { status: 'deleted' }
//   { status: 'locked', device_id, device_label }  another device holds the lock (ids null: no lock at all)
//   { status: 'conflict' }  the day changed since baseUpdatedAt
// requireLock: true from the day view, which must hold the lock; false for saves made without
// one (leftover drafts), which are refused only while another device holds a live lock.
// Pass baseUpdatedAt (a timestamp, or null for "the day had no record") to refuse the save if
// the day has changed since.
// title: the day's title, or undefined to keep whatever title the day has (week-view quick ticks).
export async function saveDay({ date, templateId, values, journal, title, requireLock = true, baseUpdatedAt }) {
  const { data, error } = await db.rpc('save_day', {
    p_date: date,
    p_template_id: templateId,
    p_values: values,
    p_journal: journal,
    p_device_label: deviceLabel(),
    p_device_id: lockHolderId(),
    p_require_lock: requireLock,
    p_check_base: baseUpdatedAt !== undefined,
    p_base_updated_at: baseUpdatedAt ?? null,
    p_title: title ?? null,
  });
  if (error) throw error;
  return data;
}

// Claims or refreshes this tab's lock on a day; force takes it over from another device.
// Returns { status: 'claimed' } or { status: 'held', device_id, device_label, heartbeat_at }.
export async function claimLock(date, { force = false } = {}) {
  const { data, error } = await db.rpc('claim_lock', {
    p_date: date, p_device_id: lockHolderId(), p_device_label: deviceLabel(), p_force: force,
  });
  if (error) throw error;
  return data;
}

// Gives up this tab's lock on a day. Best effort: an unreleased lock expires after 3 minutes.
export async function releaseLock(date) {
  const { error } = await db.rpc('release_lock', { p_date: date, p_device_id: lockHolderId() });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Templates (Phase 4). Each write returns the saved row, or throws with a readable message.

// Creates (id null) or edits a template. Returns { status: 'saved', template } or
// { status: 'conflict' } when it was changed elsewhere since baseUpdatedAt.
export async function saveTemplate({ id = null, name, shortName, fields, isDefault, baseUpdatedAt = null }) {
  const { data, error } = await db.rpc('save_template', {
    p_id: id, p_name: name, p_short_name: shortName, p_fields: fields, p_is_default: isDefault,
    p_base_updated_at: baseUpdatedAt,
  });
  if (error) throw error;
  return data;
}

export async function setTemplateArchived(id, archived) {
  const { data, error } = await db.rpc('set_template_archived', { p_id: id, p_archived: archived });
  if (error) throw error;
  return data.template;
}

export async function deleteTemplate(id) {
  const { error } = await db.rpc('delete_template', { p_id: id });
  if (error) throw error;
}

// { [templateId]: number of days using it }
export async function templateDayCounts() {
  const { data, error } = await db.rpc('template_day_counts');
  if (error) throw error;
  return data ?? {};
}

// { days, units: { [unit]: number of days } } for one template (see js/template-rules.js).
export async function templateValueCounts(id) {
  const { data, error } = await db.rpc('template_value_counts', { p_template_id: id });
  if (error) throw error;
  return data;
}

// Bulk apply. Returns { changed, already, skipped: [dates] }.
export async function applyTemplate({ from, to, templateId }) {
  const { data, error } = await db.rpc('apply_template', {
    p_from: from, p_to: to, p_template_id: templateId, p_device_label: deviceLabel(),
  });
  if (error) throw error;
  return data;
}

// The days with a record from one date to another (inclusive), without their journal text,
// fetched in pages because the API returns at most 1,000 rows at a time.
export async function loadDaysInRange(from, to) {
  const pageSize = 1000;
  const rows = [];
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await db.from('days').select('date, template_id, field_values')
      .gte('date', from).lte('date', to).order('date').range(start, start + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

// ---------------------------------------------------------------------------
// Month and week views (Phase 5)

// Every day record from one date to another (inclusive), journal included. A month view is at
// most 42 days, well under the API's 1,000-row page.
export async function loadDays(from, to) {
  const { data, error } = await db.from('days').select('*').gte('date', from).lte('date', to).order('date');
  if (error) throw error;
  return data;
}

// The editing locks on days from one date to another, live or expired; callers check
// heartbeat_at against LOCK_TTL_MS.
export async function loadLocks(from, to) {
  const { data, error } = await db.from('day_locks').select('date, device_id, device_label, heartbeat_at')
    .gte('date', from).lte('date', to);
  if (error) throw error;
  return data;
}

// The same 3 minutes as private.lock_ttl() in db/003_editing_lock.sql.
export const LOCK_TTL_MS = 3 * 60 * 1000;

// ---------------------------------------------------------------------------
// Notes: one text per user, shared by every day (db/008_notes.sql).

// { body, updated_at } or null when no notes were saved yet.
export async function loadNotes() {
  const { data, error } = await db.from('notes').select('body, updated_at').maybeSingle();
  if (error) throw error;
  return data;
}

// Saves the notes if they haven't changed since baseUpdatedAt (null: none saved yet).
// Returns { status: 'saved', updated_at } or { status: 'conflict', body, updated_at }.
export async function saveNotes({ body, baseUpdatedAt }) {
  const { data, error } = await db.rpc('save_notes', {
    p_body: body, p_base_updated_at: baseUpdatedAt, p_device_label: deviceLabel(),
  });
  if (error) throw error;
  return data;
}
