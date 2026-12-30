# BulletJournal v1 Build Plan

Dec 6, 2026 · Approved by Jonathan with amendments

This plan turns [requirements.md](requirements.md) into a stack, a database schema and seven phases, each ending in something usable you can test. Settled decisions are recorded in [CLAUDE.md](../CLAUDE.md#decisions). Changes this plan made to the requirements are listed in [section 7](#7-requirements-changes-approved-and-applied), and the items still waiting for you are in [section 8](#8-still-open).

## 1. Stack

### Front end: vanilla JS (approved)

Plain HTML, CSS and JavaScript as ES modules, with no build step and one library: supabase-js, vendored as a single pinned file.

| Concern | Vanilla ES modules | Small framework (Preact+htm, Svelte, Vue) |
| --- | --- | --- |
| Rich templates and the template editor | Needs a small render-helper module and some discipline. The editor is the largest piece of work. | Less code for the editor's add/remove/reorder lists. |
| Autosave and "nothing typed is ever lost" | Full control. The journal `<textarea>` is created once and never re-rendered while it exists. | Re-rendering can replace or reset a focused textarea and lose the cursor or text. Avoidable, but it is the main way these apps lose typing. |
| Editing lock | A small state machine plus Supabase calls. | Same; no framework advantage. |
| Phone and PC | CSS does the work. | Same. |
| Weight and maintenance | Nothing to install or upgrade. Deploy is "push the files". | Svelte and Vue need Node and a build in CI. Preact+htm can skip the build but adds a second library and its patterns. |
| Handing it to a future admin | Readable by anyone who knows basic web code. | Needs framework knowledge. |

The app is three views and one editor, and its hardest requirement (never lose text) favours direct control of the DOM. If the template editor becomes painful, a no-build library like Preact+htm could be added for the editor alone, with your approval.

Because ES modules and Supabase Auth need http, local testing uses a static server instead of opening `index.html` from disk. CLAUDE.md has the commands.

### Back end: GitHub Pages + Supabase holds up, with one change

| Piece | Verdict | Notes |
| --- | --- | --- |
| GitHub Pages | Fine | Serves the repo root of `main`. The repo is public, so the code is visible but the data is not. |
| Supabase Auth (email + password) | Fine | Her account is created by hand; public sign-ups are off. Sessions refresh until sign-out by default. |
| Postgres + row-level security | Fine | Every table has `user_id` and the policy `user_id = auth.uid()`. Phase 2 tests that a second account sees nothing. |
| Realtime presence as the lock | **Change this** | Presence says who is online; it cannot settle a takeover, and a sleeping iPhone misses messages. The lock lives in a table, and the save function refuses saves from a device that doesn't hold it. Realtime only delivers the instant "editing moved" notice. See [section 4](#4-editing-lock-design). |
| PWA on iPhone | Fine | Add to Home Screen. Also helps with Safari's storage clearing (risk 4 below). |

Free-tier facts, checked Dec 6, 2026 (re-check at Phase 1):

- **Pausing:** a free project pauses after 1 week with no activity. It isn't deleted, but must be restored by hand from the dashboard. A GitHub Actions cron calls a tiny `keep_alive()` database function every 6 hours to prevent this. (Twice a week proved too little: Supabase wants a few requests a day.)
- **The cron's own caveat:** GitHub disables scheduled workflows in a public repo after 60 days with no repo activity. Commits count; using the app does not. GitHub emails a warning first, and re-enabling is one click in the Actions tab. During long quiet stretches, make a commit every month or so, or re-enable it when warned.
- **Size:** 2 active projects and a 500 MB database. Ten years of daily journaling is a few tens of MB.
- **Backups:** the Free plan appears to give no downloadable backups (to confirm at Phase 1). The JSON export is therefore built in Phase 2, not left to the end.

### Risks and how the plan handles them

1. **Lock edge cases** (sleep, closed tabs, dropped connections): the lock is enforced on the server and expires on its own; see [section 4](#4-editing-lock-design).
2. **Closing a tab mid-save:** browsers may cancel the last request. The local draft is the real guarantee, and it is restored on the next visit.
3. **Month view on a phone:** up to 25 checkboxes and 4 dropdowns per day cannot fit in a seventh of a phone screen. On narrow screens, month shows a compact summary and week becomes a list.
4. **iPhone storage:** Safari can clear a site's stored data (draft, login) after 7 days without use in a browser tab. Using the Home Screen app avoids most of this. Drafts are short-term protection, not storage.
5. **Template edits while a day is open elsewhere:** handled by keeping the journal editor out of every re-render ([section 5](#5-day-view-rules)).

## 2. Database schema

The schema follows the "Data model principles" in the requirements. IDs are UUIDs. Nested IDs (fields, habits, options) are created in the browser with `crypto.randomUUID()` and never change.

```text
templates
  id            uuid primary key
  user_id       uuid  → auth.users
  name          text
  short_name    text           -- shown in the day view's template dropdown
  is_default    boolean        -- exactly one per user; never archived or deleted
  archived      boolean        -- hidden from the dropdown, still renders its days
  fields        jsonb          -- ordered array, see below
  created_at, updated_at

days
  user_id         uuid → auth.users
  date            date          -- local calendar date, never UTC
  template_id     uuid → templates
  field_values    jsonb         -- field values keyed by ID, see below
  journal         text
  title           text          -- optional day title ("Birthday"), up to 60 characters; db/007
  updated_at      timestamptz
  updated_device  text
  primary key (user_id, date)

day_locks
  user_id, date                 -- primary key
  device_id       text          -- random UUID kept in the browser
  device_label    text          -- e.g. "iPhone Safari"
  heartbeat_at    timestamptz

notes                           -- db/008; one row per user, created on the first save
  user_id         uuid primary key → auth.users
  body            text          -- the Notes text, up to 200,000 characters
  updated_at      timestamptz   -- the version a save must start from (save_notes)
  updated_device  text

user_settings
  user_id           uuid primary key → auth.users
  last_backup_at    timestamptz   -- last JSON backup; shared by all her devices
```

`templates.fields` is the ordered list of fields. The journal text is always present and always last, so it is not stored:

```json
[
  { "id": "…", "type": "habit_group", "label": "Group A", "color": "blue",
    "habits": [ { "id": "…", "label": "Habit 1" } ] },
  { "id": "…", "type": "dropdown", "label": "Mood",
    "options": [ { "id": "…", "label": "Option 1", "text_color": "#…", "bg_color": "#…" } ] },
  { "id": "…", "type": "number", "label": "Count" },
  { "id": "…", "type": "short_text", "label": "Note" }
]
```

`days.field_values` stores values against IDs, never positions. (The column isn't called `values` because that is a reserved word in SQL.)

```json
{
  "<habitGroupId>": { "<habitId>": true },
  "<dropdownId>": "<optionId>",
  "<numberId>": 7,
  "<shortTextId>": "text up to 50 characters"
}
```

- **No empty days.** `save_day` takes the page's `template_id` on every call. It deletes the row when the saved content is empty, and creates it again on the next input. "Empty" means no ticks, no dropdown choice, no number, no short text, and journal text that is empty or only whitespace. Hidden values count as data, so a day with hidden values is never empty.
- **Values outlive fields.** `field_values` is never pruned. "Hidden data" means keys with content that the day's template doesn't show, which is exactly what the warnings count.
- **Save as new template** copies the field, habit and option IDs. Values carry over between the two templates, but each template's labels, colours and order are its own, so editing the copy leaves days on the original alone.
- **Why JSON columns** rather than a row per value: one record per day as required, one query per month, and Postgres can still query inside them for v2 analytics.
- **Limits** (5 groups × 10 habits, 4 dropdowns × 25 options, raised in Phase 6 by db/005; 20 numbers (db/006), 3 short texts, 50 characters, 0–99) are checked in the browser and again in the save functions. They are not built into the table structure, so they are easy to raise later.
- **Writes go through database functions** (`save_day`, `save_template`, `save_notes`, `claim_lock`, `release_lock`, `keep_alive`) so that checks can't be skipped.
- The view preference (month or week) is stored per device in the browser. `user_settings` holds only what all her devices should agree on, which in v1 is the last backup date.

## 3. Reuse or start fresh

**Start fresh.** The prototype is tagged `prototype-v0` and removed from `main` at the start of Phase 1. Its core is the wrong shape for v1:

- Habits stored by position.
- UTC date keys.
- Records created by viewing.
- Unescaped `innerHTML` with inline handlers.
- Month navigation that skips months.
- No network layer.

Carried over as ideas, rewritten:

- The Sunday-to-Saturday week and padded-month date logic, using local dates and stepping months from day 1.
- The colour-tinted habit boxes.
- The today and other-month highlighting.

## 4. Editing lock design

1. Opening a day calls `claim_lock(date, device)`. If another device holds a live lock, the day opens read-only with "This day is already being edited on a different device" and **Take over editing**, which calls `claim_lock(…, force = true)`.
2. `save_day` saves only if this device holds the lock. This is what makes takeover safe: a device that was asleep or offline when it lost the lock cannot overwrite the new one's work when it wakes. Its rejected text stays as a local draft.
3. Realtime watches `day_locks`. The device that lost the lock switches to read-only immediately if it is awake. If it isn't, it finds out on its next save or when it comes back into view.
4. Returning to a device that lost the lock with a draft shows "You had unsaved changes when editing moved to another device", with View, Copy and Discard.
5. **Timing:** heartbeat every 30 s while the page is visible, and the lock expires 3 minutes after the last heartbeat. Browsers slow timers in background tabs to about once a minute (iPhone may freeze them entirely), so a 90 s expiry could drop a lock held by a merely hidden tab after one late heartbeat. Three minutes tolerates two missed throttled beats. The cost of a longer expiry is small, because a forgotten tab never blocks her: Take over editing is always one click.
6. When the page becomes visible again it re-checks the lock before allowing any edit. When it is hidden, it saves immediately and keeps the lock until it expires.
7. Week-view quick ticks claim no lock. Each tick goes through `save_day`'s check and is refused while another device holds the day, which then shows a lock icon.

## 5. Day view rules

- **Autosave** 2 seconds after typing stops, and immediately when leaving the day, switching views or hiding the page. Every change is also written to a local draft at once, which is cleared only when the server confirms the save.
- **Status line:** "Saving…", "Saved" or "Not saved: no connection", with a small **Save now** button that saves straight away.
- **The journal editor is never rebuilt.** The fields area and the journal editor are separate parts of the page. Template changes (including ones made on another device and arriving live) re-render only the fields area, and the journal `<textarea>` is never re-created, cleared or re-filled once it is showing a day.
- **The template is sticky while the day is open.** The page holds the day's template (from its record, the default or the dropdown) and sends it with every save. It never re-reads the template from the server mid-session.
  - If deleting the last character leaves the day empty, `save_day` deletes the row, but nothing changes on screen. The next keystroke recreates the day with the same template.
  - Leaving or reloading an empty day drops the page's state, and since no row exists, the day shows the current default again.
  - Deleting on save, rather than on close, matters because a tab can be killed without running any close code. Doing it on save means an empty row can never exist.
  - The lock lives in `day_locks`, so deleting the row doesn't release it. The local draft stores the template too.
  - Week-view quick ticks follow the same rule.
- Text is always inserted as text, never as HTML, so labels and journal content can't break the page.

## 6. Phases

Each phase ends in something usable to test. The order is changed from the suggested one:

- The day view comes second, because it is where she spends her time and where the risk of lost text lives.
- The lock follows straight after, because a second device appears as soon as the day view is usable, and the lock shapes how saving works.
- The template editor comes after both, so its "used by N days" and hidden-data warnings can be tested against real days.
- Export comes early because the Free plan may have no backups.
- The look and feel is designed in one pass after the month and week views exist (Phase 6), with her input, rather than piecemeal.

### Phase 1: Skeleton, login, deploy

**Prerequisites (yours):** the repo has been moved to `C:\dev\BulletJournal`. At the start of the phase I'll give you a step-by-step list of exactly what to set up in the Supabase dashboard and GitHub, and which values to give me: the project URL and publishable key, never the secret key.

- Work on branch `phase-1-skeleton` (see the Git workflow in CLAUDE.md). Tag the current `main` as `prototype-v0` and push the tag first, then remove the prototype files on the branch. They leave `main` when you approve the merge.
- Page layout, vendored supabase-js, and a config file holding the project URL and publishable key.
- Login, sign-out, and **Change password** inside the app. A forgotten password in v1 is reset by you from the dashboard.
- Devices stay signed in until signed out, and sign-out affects only that device. The login page remembers the last email on each device, with "Forget this email on this device".
- GitHub Pages deployment, PWA manifest and icon.
- Keep-alive GitHub Actions cron and the `keep_alive()` function.

**Test:** log in, change the password, and log out at the github.io address on PC and on the iPhone Home Screen app.

### Phase 2: Schema, day view, autosave, export

- All tables, row-level security, the save functions, and a default template seeded with placeholder fields.
- Day view with every field type, prev/next/today, autosave, local draft, status line and Save now.
- A settings menu holding **Export**, Change password and Sign out.
- **Export** in three formats, described below.

**Test:**
- Journal for real on one device. Cut the connection mid-sentence and reload, and nothing is lost.
- Confirm a second test account sees no data.
- On a day using a non-default template (seeded for testing), delete the last character and keep typing: the template stays. Then leave the day, or reload it, while it's empty: it's gone and shows the default.
- On the PC (phones don't show Export):
  - take a backup and confirm it contains every day and every template: the counts the app shows match the file, and a few days' values and journal text match the app;
  - open the CSV in Google Sheets and Excel;
  - open the TXT in a notes app.
- Phase 4 repeats the backup check with an archived template and a hidden value.

#### Export design

The **Export** menu offers three formats. **Backup (JSON)** comes first and is labelled as the backup, with "Last backup: <date>" next to it. Only a JSON backup updates that date, because it's the only complete, restorable format.

**Backup (JSON)**

- **File:** `bulletjournal-backup-<username>-YYYY-MM-DD.json`.
  - `<username>` is the part of her login email before the "@", with anything other than letters, digits, `-` and `_` replaced by `-`.
  - The date is the local date.
- **Contents:** everything needed to rebuild her journal:

  ```json
  {
    "format": "bulletjournal-backup",
    "format_version": 1,
    "exported_at": "2026-12-06T21:04:00-05:00",
    "app_version": "…",
    "user": { "id": "…", "email": "…" },
    "templates": [ "every template, archived included, every column" ],
    "days": [ "every day record in date order: date, template_id, field_values (hidden ones included), journal, updated_at, updated_device" ]
  }
  ```

  Locks are left out because they are temporary. Nothing is converted or trimmed, and all IDs are kept, so a v2 restore can write the file straight back.
- **Complete as history grows:** the Supabase API returns at most 1,000 rows per request by default. The export therefore fetches in pages and checks its totals against a count query before saving. If they don't match, it stops with an error rather than saving a partial file.
- **PC only:** a normal file download. Phones and tablets don't show Export, because saving files there isn't worth the trouble (Jonathan's call, Dec 7, 2026).
- **"Last backup"** is stored in `user_settings.last_backup_at`, so both devices show the same date. It is set when the download starts. A browser can't confirm the file actually reached storage, so the app shows the counts it exported ("312 days, 3 templates") for her to compare.
- **Reminder:** "Last backup: M/D/YYYY HH:MM" in small text under the Settings button. On the PC it opens Export when tapped; on a phone it is plain text, a reminder to back up from the PC. It turns red, with the reason, when there has never been a backup (even before any day exists), the last one is more than 30 days old, or more than 10 days have been edited since (days whose `updated_at` is after `last_backup_at`). It refreshes on start, on returning to the app, on changing day, and after a backup. The limits are constants in `js/backup-status.js`.
- **Download:** works the same way for all three formats, and the CSV and TXT use the same paged, count-checked fetch.

**Spreadsheet (CSV)**

- **File:** `bulletjournal-sheet-<username>-YYYY-MM-DD.csv`.
- **Rows and columns:** one row per day, in date order. It starts with date, weekday and template name.
  - Then comes one column per field, taken from every template (archived ones included) and merged by ID, so a habit shared by two templates is one column.
  - Headers are prefixed by their group ("Group A: Habit 1") so they can't collide.
  - The journal text is the last column.
- **Values:** ✓ for ticks, option names for dropdowns, plus numbers and short text. Hidden values appear in their columns.
- **Encoding:** UTF-8 with a byte-order mark, so Excel shows ✓ and accented characters correctly.
- **Safety:** cells that start with `=`, `+`, `-` or `@` are escaped, so Sheets or Excel can't run them as formulas.
- **Long entries:** journal text over 50,000 characters (the Google Sheets cell limit) is cut, with a note pointing to the JSON or TXT.

**Readable text (TXT)**

Produces `bulletjournal-journal-<username>-YYYY-MM-DD.txt`:

```text
2026-12-06 (Saturday) · Template: Daily
Group A: Habit 1 ✓, Habit 2 ✓, Habit 3 –
Mood: Option 2
Count: 4
Note: placeholder text
Hidden: Old habit ✓

Journal text exactly as written…
────────
```

- **Why it exists:** the JSON is built for restoring, not reading; it stores ticks and choices as IDs. The text file is what she could open in any notes app if the app were ever gone.
- **Not a backup:** it can't be restored from. Its header says so, and only the JSON updates "Last backup".
- **Labels:** each value is labelled from the day's template. Hidden values are labelled from whichever template defines that ID, or shown as "(removed field)" if none does.

### Phase 3: Editing lock

- Everything in [section 4](#4-editing-lock-design).

**Test:** with two devices, take over editing in both directions; put the phone to sleep mid-edit and take over from the PC; close a tab and check the lock expires; recover and copy an unsaved draft.

### Phase 4: Template editor

- Create, edit, rename and reorder fields within the limits; set the default; **save as new template**.
- Before saving an edit: "Used by N days", plus a specific warning when the change would hide filled-in data (for example, a removed habit that has ticks).
- The day view's template dropdown, with the hidden-data warning before switching.
- **Bulk apply** a template to a range of past days, with the same warnings.
  - It changes the template only on days in the range that already have a record. It never creates records for days nobody has edited: an empty day shows the default anyway, so a record would add nothing but rows.
  - Days open on another device are skipped and listed in the result.
  - Imported days (Phase 7) are records, so bulk apply works on them.
- **Choosing a template for an empty day:** the choice is sticky while the day is open ([section 5](#5-day-view-rules)) and is saved with the day's first data. If she leaves without entering anything, nothing is kept.
- **Filling several new days with one template:** make it the default for a while, then switch back. Each day keeps the template it was created with. The default is one setting for the whole account, so while it's set, the other device also uses it for new days.
- **Default template (decided):** exactly one template is the default at all times. Ticking "Use as default" on another template moves the flag. The default can be edited, but not archived or deleted; to retire it, make another template the default first. `save_template` and the database enforce this as well as the editor.
- **Deletion rule (decided):** a non-default template used by any day cannot be deleted, only archived. Archived templates are hidden from the dropdown but still render their days, and can be unarchived. A non-default template that no day uses can be deleted.

**Test:** rebuild her real layout (in the app, not the repo); rename and reorder habits and confirm past days are unchanged; remove a ticked habit and see the warning; save as new and confirm old days are untouched.

### Phase 5: Month and week views

- Month: habits and dropdowns at a glance, with dropdown choices as coloured chips, and a filled/empty journal indicator. Numbers and short texts are left out (Phase 6 decision); the week and day views show them.
- Week: the same with more room, the same ✎ mark as the month when a day has journal text (no preview), and quick ticks and picks (lock-aware).
- Click a day to open it, and remember the selected view per device.

**Test:** browse months and weeks, tick a habit from the week view, and try to tick a day that is open on the other device.

### Phase 6: Look and feel, and phone layout

Earlier phases keep a clean, consistent baseline, with colours, spacing and corner radii in shared variables at the top of `styles.css`. The real visual design happens here, once every screen exists, so that it covers the month and week views too and isn't redone.

- **Her preferences first:** ask her what she likes, for example paper-journal warmth or clean and modern, favourite colours, and how dense the screens should be.
- **Two or three style options** shown as mock-ups of the day, week and month views for her to choose from.
- **Apply the chosen style** across every screen: colours (including habit-group colours and dropdown chips), type, spacing, and the today and other-month highlights.
- **Phone layout:**
  - compact month summary and list-style week on narrow screens;
  - touch-sized controls;
  - the iOS keyboard not covering the journal;
  - Home Screen safe areas.
- **Added during Phase 6** (approved by Jonathan): day titles (db/007) and Notes (db/008).
  - **Notes sync** (`js/notes-sync.js`, `js/notes-merge.js`): each save sends the `updated_at` it started from, and `save_notes` refuses it if the notes changed since, returning the current text. Realtime brings other devices' saves. With no unsaved edits here, the new text replaces the old in place. With unsaved edits (a Realtime update, a refused save, or an old draft on start), the server's text is kept and the edited lines, from the first change to the last, are appended below a divider naming the device and time; the cursor follows. Deletion-only edits leave a "may have been lost" divider. The merged text then saves like any edit, so nothing is ever overwritten silently.
  - Notes are in the JSON backup (`notes`) and at the top of the TXT export, not in the CSV.

**Test:** she likes how it looks on both devices, and a week of real use on the iPhone.

### Phase 7: Spreadsheet import

**Prerequisites:** get an `.xlsx` download of the Google Sheet, and choose the import script's language (Node or Python, which need your approval). The `.xlsx`, the column mapping and the secret key stay outside the repo (for example in `C:\dev\bj-private\`). Only the generic import script is committed.

- Map each monthly tab: habit columns, which colours mean which group, and where the journal text sits.
- Create **one template per distinct monthly layout**, so old days look as they did when written.
- Sheet rows with no data are skipped, because empty days are never stored.
- A dry run reports days found, days that would be imported, and anything unreadable. Then the real import runs into her account.

**Test:** spot-check a few days in every month against the sheet before the sheet is retired.

### Before she switches over (v1 release checklist)

- **Delete every test account** in Supabase (Authentication → Users), leaving only her account. Testing uses throwaway accounts with weak passwords, and they must not stay behind. Deleting a user also deletes its templates, days and settings.
- After deleting, confirm in the Users list that only her account remains.
- **Switch GitHub Pages to `main`** (Settings → Pages). Until release it follows whichever branch is being tested.

## 7. Requirements changes (approved and applied)

Jonathan approved all six on Dec 6, 2026. They are now in [requirements.md](requirements.md), together with the refined export requirement and "Restore from backup" on the v2 list.

1. **Closing the tab:** change "immediately when … closing the tab" to "best effort when closing the tab; the local draft always keeps the text and restores it on the next visit." Browsers can't promise a request finishes as a tab closes.
2. **Phone month view:** on a phone, month shows a compact per-day summary (for example, habits ticked out of total, plus dropdown colour) and week shows a list. Full habit boxes appear on PC month view and in the phone day view.
3. **Days are not created by viewing:** a day record is created on its first edit. Since refined to "days exist only while they hold data", with the template sticky while a day is open (see [section 5](#5-day-view-rules)).
4. **Lock via the database:** replace "Supabase Realtime (presence)" as the device lock with "a lock table enforced when saving, with Realtime used to notify the other device", and add the timing: locks expire 3 minutes after a device goes quiet.
5. **Default template and deletion:** add the rules from Phase 4. Exactly one default exists at all times, and it can only be edited, never archived or deleted (your decision of Dec 6). Other templates in use can only be archived; unused ones can be deleted.
6. **Password change in the app:** add it to "Platform, hosting and accounts" (Phase 1). A forgotten password is reset by the admin in v1.

## 8. Still open

- **Get the .xlsx** (To decide): needed before Phase 7 only.
