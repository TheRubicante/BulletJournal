// Local drafts: every change to a day is written here at once, and cleared only when the
// server confirms the save. A draft is { templateId, values, journal, title, baseUpdatedAt, editedAt },
// where baseUpdatedAt is the server's updated_at for the day when the draft was written
// (null if the day had no record).
//
// A "conflict" is a draft set aside because the day changed on the server after the draft
// was written. It is kept under its own key until she uses, copies or discards it.

const DRAFT = 'bulletjournal.draft.';
const CONFLICT = 'bulletjournal.conflict.';

const draftKey = (userId, date) => `${DRAFT}${userId}.${date}`;
const conflictKey = (userId, date) => `${CONFLICT}${userId}.${date}`;

function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

function remove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to do
  }
}

export const readDraft = (userId, date) => read(draftKey(userId, date));
export const writeDraft = (userId, date, draft) => write(draftKey(userId, date), draft);
export const clearDraft = (userId, date) => remove(draftKey(userId, date));

export const readConflict = (userId, date) => read(conflictKey(userId, date));
export const clearConflict = (userId, date) => remove(conflictKey(userId, date));

// Moves the day's draft aside as a conflict, so new edits can't overwrite it.
// reason: 'moved' (editing moved to another device) or 'changed' (the day changed elsewhere).
export function setDraftAside(userId, date, reason) {
  const draft = readDraft(userId, date);
  if (draft && write(conflictKey(userId, date), { ...draft, reason })) clearDraft(userId, date);
  return draft;
}

// Dates that have a draft for this user.
export function draftDates(userId) {
  const prefix = `${DRAFT}${userId}.`;
  const dates = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) dates.push(key.slice(prefix.length));
    }
  } catch {
    // storage blocked: no drafts
  }
  return dates;
}

// ---------------------------------------------------------------------------
// Notes (one per user, shared by every day): { text, baseText, baseUpdatedAt, editedAt }, where
// baseText and baseUpdatedAt are the server's notes the unsaved edits started from. Kept until
// the server confirms; see js/notes-sync.js.

const NOTES = 'bulletjournal.notes.';

export function readNotesDraft(userId) {
  return read(`${NOTES}${userId}`);
}

export function writeNotesDraft(userId, draft) {
  return write(`${NOTES}${userId}`, draft);
}

export function clearNotesDraft(userId) {
  remove(`${NOTES}${userId}`);
}
