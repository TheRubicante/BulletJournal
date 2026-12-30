// Notes: one text per user, shared by every day. Home creates one of these per signed-in visit,
// and every Notes box (below the journal, and the Notes tab) shows and edits the same text.
//
// Saving works like the journal: each edit goes to a local draft at once, autosaves 2 s after
// typing stops, and the draft is cleared only when the server confirms. Each save says which
// server version it started from, and the server refuses it if the notes changed since.
//
// When the notes change on the other device (a refused save, a Realtime update, or a draft
// found on start):
// - no unsaved edits here: the new text simply replaces what's shown (the cursor stays put);
// - unsaved edits here: they move to the bottom, below a divider, and the cursor goes with them
//   (js/notes-merge.js). The merged text then saves like any other edit. Nothing is overwritten.
import { loadNotes, saveNotes, isNetworkError } from './data.js';
import { readNotesDraft, writeNotesDraft, clearNotesDraft } from './drafts.js';
import { sameTime } from './dates.js';
import { deviceLabel } from './device.js';
import { formatShort } from './backup-status.js';
import { mergeNotes } from './notes-merge.js';

const AUTOSAVE_DELAY = 2000;
const RETRY_DELAY = 10000;

export function createNotesSync(userId, signal) {
  let serverText = '';        // the notes on the server, as last seen: the base of any unsaved edits
  let serverUpdatedAt = null; // null: none saved yet
  let text = '';              // the notes on this device
  let editedAt = null;        // when the unsaved edits were made
  let loaded = false;
  let loading = null;
  let saving = null;
  let pendingRemote = null;   // a Realtime update that arrived during a save
  let autosaveTimer = null;
  let retryTimer = null;
  let status = { text: 'Loading…', state: 'pending' };
  const boxes = new Set();    // { applyText(text, caret), setStatus(status), caret() }

  const dirty = () => text !== serverText;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
    else refresh();
  }, { signal });
  window.addEventListener('pagehide', () => save(), { signal });
  window.addEventListener('online', () => save(), { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
  });

  return {
    load,
    save,
    // A box shows the notes and reports her edits. Returns a function that detaches it.
    attach(box) {
      boxes.add(box);
      box.setStatus(status);
      if (loaded) box.applyText(text, null);
      return () => boxes.delete(box);
    },
    loaded: () => loaded,
    edit(newText) {
      if (!loaded) return;
      text = newText;
      editedAt = Date.now();
      const kept = writeDraft();
      setStatus(kept ? 'Unsaved changes' : "Unsaved changes (this device couldn't keep a copy)", 'pending');
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
    },
    // Realtime change to the notes table.
    remoteChanged(row) {
      if (!row || typeof row.body !== 'string') refresh(); // e.g. too large for a Realtime message
      else remote(row);
    },
  };

  function load() {
    loading ??= (async () => {
      try {
        const row = await loadNotes();
        serverText = row?.body ?? '';
        serverUpdatedAt = row?.updated_at ?? null;
        text = serverText;
        const draft = readNotesDraft(userId);
        if (typeof draft?.text === 'string') {
          editedAt = draft.editedAt ?? Date.now();
          text = sameTime(draft.baseUpdatedAt, serverUpdatedAt)
            ? draft.text
            : mergeNotes({ base: draft.baseText ?? '', mine: draft.text, theirs: serverText, label: label(editedAt) }).text;
        }
        loaded = true;
        for (const box of boxes) box.applyText(text, null);
        if (dirty()) {
          writeDraft();
          save();
        } else {
          clearNotesDraft(userId);
          setStatus('Saved', 'saved');
        }
      } catch (error) {
        loading = null;
        setStatus(isNetworkError(error) ? 'Notes not loaded: no connection' : `Notes not loaded: ${error.message}`, 'error');
        retryTimer = setTimeout(load, RETRY_DELAY);
      }
    })();
    return loading;
  }

  async function save() {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    if (!loaded || !dirty()) return;
    if (saving) {
      await saving;
      return save();
    }

    const sending = text;
    setStatus('Saving…', 'pending');
    // One promise for the save in flight; it never rejects, so others can wait on it safely.
    saving = (async () => {
      try {
        const result = await saveNotes({ body: sending, baseUpdatedAt: serverUpdatedAt });
        if (result?.status === 'saved') {
          serverText = sending;
          serverUpdatedAt = result.updated_at;
          return 'saved';
        }
        if (result?.status === 'conflict') {
          takeTheirs(result.body ?? '', result.updated_at ?? null);
          return 'conflict';
        }
        throw new Error('unexpected reply from the server');
      } catch (error) {
        setStatus(isNetworkError(error) ? 'Notes not saved: no connection' : `Notes not saved: ${error.message}`, 'error');
        if (!signal.aborted) retryTimer = setTimeout(save, RETRY_DELAY);
        return 'failed';
      }
    })();
    const outcome = await saving;
    saving = null;
    if (outcome === 'failed') return;
    const conflict = outcome === 'conflict';

    if (pendingRemote) {
      const row = pendingRemote;
      pendingRemote = null;
      remote(row);
    }
    if (dirty()) {
      writeDraft();
      if (conflict) return save(); // save the merged text straight away
      setStatus('Unsaved changes', 'pending');
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
    } else {
      clearNotesDraft(userId);
      setStatus('Saved', 'saved');
    }
  }

  // A newer version from the server (Realtime or a refresh).
  function remote(row) {
    if (!loaded) return;
    if (sameTime(row.updated_at, serverUpdatedAt)) return; // this device's own save, or seen already
    if (serverUpdatedAt && Date.parse(row.updated_at) < Date.parse(serverUpdatedAt)) return; // older
    if (saving) {
      pendingRemote = row; // decided when the save finishes
      return;
    }
    if (!dirty()) {
      serverText = row.body;
      serverUpdatedAt = row.updated_at;
      text = row.body;
      for (const box of boxes) box.applyText(text, box.caret());
      setStatus('Saved', 'saved');
      return;
    }
    takeTheirs(row.body, row.updated_at);
    if (dirty()) {
      writeDraft();
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(save, AUTOSAVE_DELAY);
    }
  }

  // The server has newer notes than the ones the unsaved edits started from: keep the server's
  // text, and move the unsaved edits below a divider (the cursor goes with them).
  function takeTheirs(theirs, theirsUpdatedAt) {
    const focused = [...boxes].find((box) => box.caret() !== null);
    const merged = mergeNotes({
      base: serverText, mine: text, theirs, caret: focused?.caret() ?? null, label: label(editedAt ?? Date.now()),
    });
    serverText = theirs;
    serverUpdatedAt = theirsUpdatedAt;
    text = merged.text;
    for (const box of boxes) box.applyText(text, box === focused ? merged.caret : null);
    if (!dirty()) clearNotesDraft(userId);
  }

  async function refresh() {
    if (!loaded) return;
    try {
      const row = await loadNotes();
      if (row) remote(row);
    } catch {
      // Offline: Realtime or the next save catches up.
    }
  }

  function writeDraft() {
    return writeNotesDraft(userId, { text, baseText: serverText, baseUpdatedAt: serverUpdatedAt, editedAt });
  }

  function label(when) {
    return `from ${deviceLabel()}, ${formatShort(new Date(when))}`;
  }

  function setStatus(statusText, state) {
    status = { text: statusText, state };
    for (const box of boxes) box.setStatus(status);
  }
}
