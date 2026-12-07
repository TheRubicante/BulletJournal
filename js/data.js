// Reads and writes against Supabase. Reads go straight to the tables (row-level security
// limits them to the signed-in user); writes go through database functions.
import { db } from './supabase-client.js';
import { deviceLabel } from './device.js';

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

// Returns { status: 'saved', updated_at } or { status: 'deleted' }.
export async function saveDay({ date, templateId, values, journal }) {
  const { data, error } = await db.rpc('save_day', {
    p_date: date,
    p_template_id: templateId,
    p_values: values,
    p_journal: journal,
    p_device: deviceLabel(),
  });
  if (error) throw error;
  return data;
}
