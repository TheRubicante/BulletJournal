// iPhone: keep a text box above the on-screen keyboard. While the box has focus and the visible
// area shrinks (the keyboard opened), its height is capped to the visible area and its top is
// brought into view; the box then scrolls itself to keep the cursor visible. Only the box's size
// changes, never its text. Used for the journal and the Notes.
export function keepAboveKeyboard(box, signal) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  let fitted = false;
  function fit() {
    const keyboardOpen = document.activeElement === box && viewport.height < window.innerHeight - 100;
    if (keyboardOpen) {
      box.style.minHeight = '0';
      box.style.maxHeight = `${Math.max(160, Math.floor(viewport.height) - 24)}px`;
      if (!fitted) box.scrollIntoView({ block: 'start' });
      fitted = true;
    } else if (fitted) {
      box.style.minHeight = '';
      box.style.maxHeight = '';
      fitted = false;
    }
  }
  viewport.addEventListener('resize', fit, { signal });
  box.addEventListener('focus', () => setTimeout(fit, 350), { signal });
  box.addEventListener('blur', fit, { signal });
}
