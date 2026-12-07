// The last email that signed in on this device, filled in on the login page.
// Stored only in this browser. Storage can be blocked (for example in private browsing): then nothing is remembered.
const KEY = 'bulletjournal.rememberedEmail';

export function getRememberedEmail() {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberEmail(email) {
  try {
    localStorage.setItem(KEY, email);
  } catch {
    // Not remembered; signing in still works.
  }
}

export function forgetEmail() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored to forget.
  }
}
