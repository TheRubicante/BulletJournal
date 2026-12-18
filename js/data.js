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
export async function saveDay({ date, templateId, values, journal, requireLock = true, baseUpdatedAt }) {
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
