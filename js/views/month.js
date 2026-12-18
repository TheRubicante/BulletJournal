// The month view: every day of the month, padded to whole weeks (Sunday to Saturday), at a
// glance. Each day shows its habits as small coloured boxes, its dropdown choices as coloured
// chips, its numbers and short texts if there is room, and a mark when it has journal text.
// On a narrow screen each day shows a compact summary instead (habits ticked out of total, and
// dropdown colours). Clicking a day opens it; nothing is edited here.
import { el, setChildren } from '../dom.js';
import { loadDays, isNetworkError } from '../data.js';
import { monthGrid, weekDays, formatWeekday, formatLong, todayKey, parseKey } from '../dates.js';
import {
  templateFor, hasJournal, journalMark, habitColor, ticksOf, chosenOption, optionChip, textValues,
} from './calendar-common.js';

export function createMonthView({ monthStart, templateInfo, onOpenDay }) {
  const days = monthGrid(monthStart);
  const month = monthStart.slice(0, 7);
  let rows = new Map(); // date -> day record
  let loaded = false;
  let destroyed = false;

  const status = el('p', { class: 'page-status', role: 'status' }, 'Loading…');
  const grid = el('div', { class: 'cal-grid cal-month' });
  const element = el('section', { class: 'calendar' },
    status,
    el('div', { class: 'cal-grid cal-weekdays', 'aria-hidden': 'true' },
      weekDays(days[0]).map((d) => el('div', { class: 'cal-weekday' }, formatWeekday(d)))),
    grid,
  );

  load();

  return {
    element,
    destroy: () => { destroyed = true; },
    refresh: load,
    templatesChanged: () => { if (loaded) render(); },
    locksChanged: () => {},
  };

  async function load() {
    try {
      const data = await loadDays(days[0], days.at(-1));
      if (destroyed) return;
      rows = new Map(data.map((row) => [row.date, row]));
      loaded = true;
      status.textContent = '';
      render();
    } catch (error) {
      if (destroyed) return;
      setChildren(status,
        isNetworkError(error) ? 'Can’t load this month: no connection. ' : `Can’t load this month: ${error.message} `,
        el('button', { type: 'button', class: 'link', onclick: () => { status.textContent = 'Loading…'; load(); } }, 'Try again'));
    }
  }

  function render() {
    const today = todayKey();
    setChildren(grid, days.map((date) => cell(date, today)));
  }

  function cell(date, today) {
    const row = rows.get(date) ?? null;
    const template = templateFor(row, templateInfo);
    const values = row?.field_values ?? {};
    const inMonth = date.startsWith(month);

    let ticked = 0;
    let total = 0;
    // Whatever order the template uses: habit groups first, one per line; numbers and short
    // texts beneath them; dropdown choices to the side, as whole words.
    const habitLines = [];
    const chips = [];
    const compactChips = [];
    for (const field of template.fields) {
      if (field.type === 'habit_group') {
        const ticks = ticksOf(field, values);
        habitLines.push(el('span', { class: `mini-group color-${habitColor(field)}`, title: field.label },
          field.habits.map((habit) => {
            const on = ticks[habit.id] === true;
            if (on) ticked++;
            total++;
            return el('span', { class: `mini-box${on ? ' on' : ''}`, title: `${habit.label}${on ? ' ✓' : ''}` });
          })));
      } else if (field.type === 'dropdown') {
        const option = chosenOption(field, values);
        if (option) {
          chips.push(optionChip(option));
          compactChips.push(optionChip(option, 'dot'));
        }
      }
    }
    const texts = textValues(template, values);

    const classes = ['cal-cell'];
    if (date === today) classes.push('today');
    if (!inMonth) classes.push('other-month');
    if (row) classes.push('has-data');

    return el('button', {
      type: 'button', class: classes.join(' '),
      'aria-label': `${formatLong(date)}${row ? '' : ', nothing entered'}${hasJournal(row) ? ', has journal text' : ''}`,
      'aria-current': date === today ? 'date' : null,
      onclick: () => onOpenDay(date),
    },
      el('span', { class: 'cal-head' }, el('span', { class: 'cal-date' }, parseKey(date).getDate())),
      el('span', { class: 'cal-full' },
        el('span', { class: 'cal-main' },
          habitLines,
          texts.map((t) => el('span', { class: 'mini-text', title: `${t.label}: ${t.text}` }, `${t.label}: ${t.text}`))),
        chips.length ? el('span', { class: 'cal-side' }, chips) : null),
      el('span', { class: 'cal-compact' },
        total && row ? el('span', { class: 'compact-count' }, `${ticked}/${total}`) : null,
        compactChips),
      // At the bottom, where the journal sits in the day view.
      hasJournal(row) ? el('span', { class: 'cal-foot' }, journalMark()) : null,
    );
  }
}
