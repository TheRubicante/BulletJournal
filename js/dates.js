// Days are keyed by the LOCAL calendar date, "YYYY-MM-DD", never by UTC time.

const pad = (n) => String(n).padStart(2, '0');

export function dateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayKey() {
  return dateKey(new Date());
}

// A Date at local midnight for a valid key, or null.
export function parseKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dateKey(date) === key ? date : null; // rejects 2026-02-30 and the like
}

export function addDays(key, days) {
  const date = parseKey(key);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

export function formatLong(key) {
  return parseKey(key).toLocaleDateString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

// True when two server timestamps (strings or null) are the same moment.
export function sameTime(a, b) {
  if (!a || !b) return !a && !b;
  return Date.parse(a) === Date.parse(b);
}

// ---------------------------------------------------------------------------
// Weeks run Sunday to Saturday. Months step from day 1, so the 29th-31st never skip a month.

export function startOfWeek(key) {
  const date = parseKey(key);
  date.setDate(date.getDate() - date.getDay());
  return dateKey(date);
}

export function startOfMonth(key) {
  return `${key.slice(0, 8)}01`;
}

export function addMonths(key, months) {
  const date = parseKey(startOfMonth(key));
  date.setMonth(date.getMonth() + months);
  return dateKey(date);
}

// Every day shown for a month: whole weeks from the Sunday on or before the 1st to the
// Saturday on or after the last day (5 or 6 rows).
export function monthGrid(monthStart) {
  const last = addDays(addMonths(monthStart, 1), -1);
  const end = addDays(startOfWeek(last), 6);
  const days = [];
  for (let key = startOfWeek(monthStart); key <= end; key = addDays(key, 1)) days.push(key);
  return days;
}

export function weekDays(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function formatMonth(key) {
  return parseKey(key).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// "Dec 6 – 12, 2026"
export function formatWeekRange(weekStart) {
  const format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const from = parseKey(weekStart);
  const to = parseKey(addDays(weekStart, 6));
  return format.formatRange ? format.formatRange(from, to) : `${format.format(from)} – ${format.format(to)}`;
}

// "Sun" or "Sunday"
export function formatWeekday(key, width = 'short') {
  return parseKey(key).toLocaleDateString(undefined, { weekday: width });
}
