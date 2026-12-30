// "Last backup" under the Settings button: when the last JSON backup was made, and whether
// it's time for another. Only the JSON backup counts (docs/requirements.md, Export).
import { db } from './supabase-client.js';

export const STALE_AFTER_DAYS = 30;        // red when the last backup is older than this
export const STALE_AFTER_EDITED_DAYS = 10; // red when more days than this were edited since

const DAY_MS = 24 * 60 * 60 * 1000;

// { lastBackupAt: string|null, editedSince: number }
export async function loadBackupStatus() {
  const settings = await db.from('user_settings').select('last_backup_at').maybeSingle();
  if (settings.error) throw settings.error;
  const lastBackupAt = settings.data?.last_backup_at ?? null;

  // Days saved after the last backup (every day, when there has never been one).
  let query = db.from('days').select('date', { count: 'exact', head: true });
  if (lastBackupAt) query = query.gt('updated_at', lastBackupAt);
  const { count, error } = await query;
  if (error) throw error;
  return { lastBackupAt, editedSince: count ?? 0 };
}

// { text, stale } for the reminder line.
export function describeBackupStatus({ lastBackupAt, editedSince }, now = new Date()) {
  if (!lastBackupAt) {
    return { text: 'Last backup: never', stale: true }; // red until the first backup, even with no days yet
  }
  const when = new Date(lastBackupAt);
  const ageDays = Math.floor((now - when) / DAY_MS);
  const reasons = [];
  if (ageDays > STALE_AFTER_DAYS) reasons.push(`${ageDays} days ago`);
  if (editedSince > STALE_AFTER_EDITED_DAYS) reasons.push(`${editedSince} days edited since`);
  const text = `Last backup: ${formatShort(when)}` + (reasons.length ? ` (${reasons.join(', ')})` : '');
  return { text, stale: reasons.length > 0 };
}

// e.g. 12/4/2026 23:52
export function formatShort(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
