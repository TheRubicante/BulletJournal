// The editing lock identifies a holder as "<browser id>/<tab id>":
// - the browser id lives in localStorage, so it is the same for every tab and survives restarts;
// - the tab id lives in sessionStorage, so it survives a reload of the same tab but not a new tab.
// A lock held by another tab of this same browser is taken over without asking (see day.js),
// so reopening the iPhone app after iOS closed it doesn't find "another device" editing.
const BROWSER_KEY = 'bulletjournal.browserId';
const TAB_KEY = 'bulletjournal.tabId';
let fallbackBrowserId = null;
let fallbackTabId = null;

function storedId(storage, key, fallback) {
  try {
    let id = storage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      storage.setItem(key, id);
    }
    return id;
  } catch {
    return fallback; // storage blocked: an id for this page only
  }
}

export function browserId() {
  fallbackBrowserId ??= crypto.randomUUID();
  return storedId(localStorage, BROWSER_KEY, fallbackBrowserId);
}

export function lockHolderId() {
  fallbackTabId ??= crypto.randomUUID();
  return `${browserId()}/${storedId(sessionStorage, TAB_KEY, fallbackTabId)}`;
}

// True when a lock holder id belongs to another tab (or an earlier run) of this same browser.
export function isThisBrowser(holderId) {
  return typeof holderId === 'string' && holderId.startsWith(`${browserId()}/`);
}

// True on phones and tablets. iPads asking for the desktop site report "Macintosh",
// so a Mac with a touchscreen counts as a tablet. Windows touch laptops count as PCs.
export function isPhoneOrTablet() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

// A short, human-readable name for this device, e.g. "Windows Chrome" or "iPhone app".
// Stored with each save as updated_device, and shown by the editing lock in Phase 3.
export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac/.test(ua) ? 'Mac'
    : 'Other';
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone) return `${os} app`;
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari'
    : 'browser';
  return `${os} ${browser}`;
}
