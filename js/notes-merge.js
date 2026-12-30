// What happens to unsaved Notes edits when the notes changed on another device first
// (docs/build-plan.md, Notes). Nothing is overwritten: the other device's version is kept as it
// is, and this device's edits go below it after a divider, so she can keep writing and splice
// them in where she wants later. Dividers are ordinary text, so they save and stack.
//
// "Her edits" are worked out against the version they started from (base): the lines from her
// first change to her last. If she only deleted text, nothing can be appended, so a divider
// says the deletions may have been lost (the deleted text is still in the other version).

// base:   the notes her unsaved edits started from
// mine:   the notes on this device now, with the unsaved edits
// theirs: the notes on the server now, saved by the other device
// caret:  her cursor position in mine (or null); the result says where it moves to
// label:  e.g. "from iPhone Safari, 12/30/2026 21:14"
// Returns { text, caret }.
export function mergeNotes({ base, mine, theirs, caret = null, label }) {
  if (mine === base || mine === theirs) return { text: theirs, caret: clampCaret(caret, theirs) };
  if (theirs === base) return { text: mine, caret }; // nothing changed elsewhere after all

  // The changed region: everything between the longest common start and end.
  let start = 0;
  const shorter = Math.min(base.length, mine.length);
  while (start < shorter && base[start] === mine[start]) start++;
  let end = 0;
  while (end < shorter - start && base[base.length - 1 - end] === mine[mine.length - 1 - end]) end++;
  let mineEnd = mine.length - end;
  // An added line can be read as "\nline" or "line\n"; skip line breaks at the edges so the
  // region starts and ends on the lines she actually wrote.
  while (start < mineEnd && mine[start] === '\n') start++;
  while (mineEnd > start && mine[mineEnd - 1] === '\n') mineEnd--;
  const added = mineEnd > start;
  const deleted = base.length - end > start || mine.length < base.length;
  if (!added && !deleted) return { text: theirs, caret: clampCaret(caret, theirs) }; // only blank lines added

  const separator = theirs === '' || theirs.endsWith('\n\n') ? '' : theirs.endsWith('\n') ? '\n' : '\n\n';

  if (!added) {
    // Only deletions: nothing to carry over.
    const text = `${theirs}${separator}——— Unsaved deletions ${label} may have been lost ———\n`;
    return { text, caret: text.length };
  }

  // Widen the region to whole lines, so the appended part reads as complete lines.
  const lineStart = mine.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = mine.indexOf('\n', mineEnd);
  const lineEnd = nextBreak === -1 ? mine.length : nextBreak;
  const carried = mine.slice(lineStart, lineEnd);

  const head = `${theirs}${separator}——— Unsaved changes ${label} ———\n`;
  const text = head + carried;

  // The cursor follows her edits into the appended part; otherwise it goes to the end.
  let newCaret = text.length;
  if (caret !== null && caret >= lineStart && caret <= lineEnd) newCaret = head.length + (caret - lineStart);
  return { text, caret: newCaret };
}

function clampCaret(caret, text) {
  return caret === null ? null : Math.min(caret, text.length);
}
