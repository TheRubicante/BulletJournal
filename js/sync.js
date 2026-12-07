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
        await saveDay({ date, templateId: draft.templateId, values: draft.values, journal: draft.journal });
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
