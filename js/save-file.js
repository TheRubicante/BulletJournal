// Getting a file off the device: a normal download on a PC, the share sheet on a phone
// (Save to Files, AirDrop, Mail and so on). iPhone Home Screen apps handle downloads badly,
// which is why phones share instead.

// True when this device should offer the share sheet for this file.
export function prefersShare(file) {
  const ua = navigator.userAgent;
  const phoneOrTablet = /iPhone|iPad|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (!phoneOrTablet || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

// Must be called straight from a tap or click: browsers refuse to share otherwise.
// Resolves true when shared, false when she cancelled.
export async function shareFile(file) {
  try {
    await navigator.share({ files: [file], title: file.name });
    return true;
  } catch (error) {
    if (error?.name === 'AbortError') return false;
    throw error;
  }
}

export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
