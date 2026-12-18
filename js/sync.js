// Saves drafts left behind by earlier visits: a day left while offline, or a tab closed
// before its last save finished. Runs at startup and when the connection comes back.
// A draft whose day changed on the server since is left alone: the day view offers it
// when that day is opened.
import { loadDay, saveDay, isNetworkError } from './data.js';
import { readDraft, clearDraft, draftDates } from './drafts.js';
import { sameTime } from './dates.js';

let running = false;

export async function savePendingDrafts(userId, skipDate) {
  if (running) return;
  running = true;
  try {
    for (const date of draftDates(userId)) {
      if (date === skipDate) continue; // the open day saves its own draft
      const draft = readDraft(userId, date);
      if (!draft) continue;
      try {
        const row = await loadDay(date);
        if (!sameTime(draft.baseUpdatedAt, row?.updated_at ?? null)) continue;
        // No lock is claimed here: the server refuses the save while another device holds a live
        // lock, or if the day changed since the draft's base. Either way the draft stays.
        const result = await saveDay({
          date, templateId: draft.templateId, values: draft.values, journal: draft.journal, title: draft.title,
          requireLock: false, baseUpdatedAt: row?.updated_at ?? null,
        });
        if (result?.status !== 'saved' && result?.status !== 'deleted') continue;
        // Clear only if nothing newer was written meanwhile.
        if (readDraft(userId, date)?.editedAt === draft.editedAt) clearDraft(userId, date);
      } catch (error) {
        if (isNetworkError(error)) return; // offline: try again on the next run
        // The server refused this draft: keep it, and the day view shows the error when the day is opened.
      }
    }
  } finally {
    running = false;
  }
}
