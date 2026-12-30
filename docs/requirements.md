# BulletJournal v1 Requirements

Dec 6, 2026 · Jonathan

> Source: the "BulletJournal v1 Requirements" doc in Claude. From here on, this file in the repo is the source of truth.

## Vision

BulletJournal v1 is a synced web app for one person's daily journaling and bullet-journal habit tracking, usable on a Windows PC and an iPhone. It replaces a Google Sheet (one tab per month, about 10 months of history) that suffers from desyncing and lost text when a cell loses focus mid-edit.

- **Primary user:** one person, mostly on PC, sometimes on iPhone. She is happy to use what the prototype delivers; changes come later from her feedback.
- **Daily use:** tick habits, pick options from dropdowns, fill a few short fields, then write a free-form journal entry as in a paper journal.
- **Typical flow:** browse a month or week, open a day in a focused day view, edit, save, move to another day.
- **Starting point:** the existing BulletJournal prototype (vanilla HTML/CSS/JS, localStorage), which already ties each day to a template.
- **Later:** other people (friends) may get their own journals, and admin rights may be handed off once the app is stable.

## Templates

A template is a named layout of fields that every day uses; one template is marked default, and any day can switch to another from a dropdown.

### Field types and limits

The journal text is the only mandatory field. Every other field type can be added, removed, renamed and reordered. Limits keep the month and week views readable; they can rise later if the views cope.

| Field type | Purpose | v1 limit per template | Notes |
| --- | --- | --- | --- |
| Habit group | Labelled, coloured set of checkbox habits | 0–5 groups, 1–10 habits each (raised from 5, Dec 2026) | Groups are not tied to people; labels and count are free |
| Dropdown | Pick one option, such as mood | 0–4 dropdowns, 1–25 options each (raised from 5, Dec 2026) | Each option can have a text colour and/or background highlight |
| Number | A count | 0–20 (raised from 3, Dec 2026) | Whole numbers, 0–99 as in the prototype |
| Short text | A one-line note, such as special activity of the day | 0–3 | 50 characters max |
| Journal text | Free-form writing | Always exactly 1, at the bottom | Plain text in v1; no practical length cap (at least tens of thousands of characters) |

### Rules

- **Default template:** a "Use as default" checkbox on one template. New days use it automatically. Exactly one template is the default at all times: ticking it on another template moves the flag. The default can be edited but never archived or deleted. To fill several new days with another template, make it the default for a while and then switch back; each day keeps the template it was created with.
- **Days exist only while they hold data.** A day is empty when it has no ticks, no dropdown choice, no number, no short text, and no journal text other than spaces. Hidden values count as data. Viewing never creates a day, and an empty day is never kept.
  - While a day is open, the template chosen for it stays put, even if the day becomes empty for a moment (for example, after deleting the last character). Nothing rolls back mid-edit.
  - When an empty day is left or reloaded, it is removed and shows the current default again. Changing the default therefore affects empty days but never days with data.
- **Archiving and deleting:** a non-default template used by any day can only be archived (hidden from the template dropdown; its days still show it, and it can be unarchived). A non-default template that no day uses can be deleted.
- **Per-day choice:** the day view has a template dropdown listing templates by short name. If switching would hide filled-in values, warn first.
- **Hidden, never deleted:** values for fields a template no longer shows are kept and reappear if the field or template comes back.
- **Day title (added Dec 2026):** any day can have an optional title of up to 60 characters, such as "Birthday" or "Holiday", like a label on a calendar. It belongs to the day, not the template. It is edited at the top of the day view and shown next to the date in the month and week views. A day with only a title counts as a day with data.
- **Template editing is its own workflow,** separate from editing a day.
- **Edits apply to every day using that template.** Before saving, show how many days use it and warn specifically when the change would hide data that has been filled in (for example, removing a habit that has ticks).
- **Save as new template:** an option in the editor for changes that should leave existing days alone.
- **Bulk apply:** a way to set a template on a range of past days, with the same hidden-data warning.

## Views

Three views share one navigation pattern: month and week for browsing at a glance, day for focused editing.

| View | Shows | Editing |
| --- | --- | --- |
| Month | Habits and dropdowns at a glance per day (as in the prototype); no numbers or short texts (Jonathan's call, Dec 2026); a notes indicator showing whether the journal text is empty or filled | Tap or click a day to open it |
| Week | Same as month with more room: habits, dropdowns, short texts, counts, and the same journal mark as the month (no text preview; Jonathan's call, Dec 2026) | Quick ticks and picks allowed; opening the day for writing |
| Day | An optional title for the day, every field of the day's template, the template dropdown, a large, comfortable journal editor, and the Notes box below it | Full editing, autosave, back to the month or week |
| Notes | Only the Notes box, with room to write (added Dec 2026) | Full editing, autosave |

- **Phone and PC:** both are first-class. On a phone the day view is the main screen. The month view shows a compact summary per day (for example, habits ticked out of total, and dropdown colours), and the week view becomes a list. Full habit boxes appear in the PC month view and in the phone day view. PC is her usual device; the iPhone must be equally reliable.
- **Journal editor:** standard text-editing behaviour everywhere, including copy, paste, select-and-replace and undo, and nothing typed is ever lost when focus moves.
- **Navigation:** previous/next, a jump to today, and the selected view remembered between visits.
- **Notes (added Dec 2026, Jonathan's approval):** one free-form text that persists across days, not tied to any day or template. It shows below the journal in every day view and on its own Notes tab beside Month, Week and Day. It autosaves like the journal, keeps a local draft, and doesn't affect the journal mark. Formatting: plain text for now; list help or a formatted view is still being decided.
  - **Two devices:** a save from one device appears on the other within seconds. If the other device has unsaved notes edits at that moment, or a delayed save reaches the server after the notes changed (for example, a phone back online), nothing is overwritten: the server's notes are kept and the unsaved edits move to the bottom, below a divider line naming the device and time, such as `——— Unsaved changes from iPhone Safari, 12/30/2026 21:14 ———`. The cursor moves with them, so typing continues there. If the unsaved edits were only deletions, the divider says they may have been lost instead. Dividers are plain text: they save, show on both devices, and stack if it happens again.

## Saving, sync and the editing lock

Nothing she types may be lost: every change autosaves, and only one device can edit a given day at a time.

### Saving

- **Autosave** a few seconds after typing stops, and immediately when leaving the day or switching views. When the tab is closed, saving is best effort: the browser may cancel the last request, but the local draft always keeps the text and restores it on the next visit.
- **Save now:** a small button next to the status saves immediately, for reassurance.
- **Local draft:** every keystroke is also kept in the browser until the server confirms the save, so a dropped connection or a crash loses nothing.
- **Visible status:** "Saving…", "Saved" or "Not saved: no connection" in the day view.
- **Connection required:** v1 has no offline mode. Without a connection, the day view says so and keeps the local draft.

### One device per day

1. Opening a day for editing claims a lock on that day for this device.
2. If another device holds the lock, the day opens read-only with: "This day is already being edited on a different device", and a **Take over editing** option.
3. Taking over gives this device the lock. The other device stops editing immediately and becomes read-only.
4. Any text on the other device that had not yet saved is kept as a draft there, not discarded.
5. When she returns to that device, it shows "You had unsaved changes when editing moved to another device", with options to view them, copy them, or discard them.
6. Locks expire automatically 3 minutes after a device goes quiet (closed tab, sleep), so a forgotten tab never blocks a day forever.
7. The lock is kept in the database and checked whenever a day is saved, so a device that has lost the lock can never overwrite the day, even if it was asleep when editing moved. Realtime is used only to tell the other device straight away.

Month and week views never need a lock to view. Quick ticks there take no lock: each tick is saved through the same check and is refused while another device is editing that day.

## Platform, hosting and accounts

The stack is a static web app on GitHub Pages with Supabase for logins, the database and device locks, all on free tiers. It was confirmed in [build-plan.md](build-plan.md) on Dec 6, 2026.

| Piece | Choice | Why | Cost |
| --- | --- | --- | --- |
| Front end | Static site in vanilla JS (ES modules, no build step), with supabase-js as the only library | Runs in any browser; no server to maintain | Free |
| Hosting | GitHub Pages (github.io link) | Already on GitHub; free for public repos | Free |
| Accounts | Supabase Auth, email and password | Login now; separate journals for friends later | Free tier |
| Database | Supabase Postgres, with row-level security so each user sees only their own data | Sturdy, backed up, reachable from every device | Free tier |
| Device lock | A lock table in Supabase Postgres, enforced when saving, with Supabase Realtime to notify the other device | Takeover is safe even when the other device is asleep or offline; Realtime tells devices instantly when editing moves | Free tier |
| iPhone | Progressive web app, added to the home screen | Opens like an app; no App Store | Free |

- **Password:** she can change her own password inside the app. In v1 a forgotten password is reset by the admin from the Supabase dashboard.
- **Staying signed in:** each device stays signed in until she signs out on it. Signing out affects only that device. Remembering the password is left to the device's password manager (iCloud Keychain, Chrome); the app never stores it.
- **Remembered email:** each device remembers the last email that signed in and fills it in on the login page. The login page has a "Forget this email on this device" option that clears it.
- **Secrets:** the Supabase public key in the front end is safe only with row-level security switched on. No journal data is ever committed to the repo.
- **Admin handoff:** transfer of the GitHub repo and the Supabase project to the new owner.

## Data model principles

The data is structured so that templates can change freely and v2 analytics can read the full history.

- **Permanent IDs:** every template, habit group, habit, dropdown, dropdown option, number and short-text field has a permanent ID. Values are stored against IDs, never against positions, so renaming or reordering breaks nothing. (The prototype stores habits by position; this changes.)
- **Days keyed by local date** (for example 2026-12-06), never by UTC time. This fixes the prototype's evening date shift.
- **One record per user per day:** the date, the template ID, the field values by ID, the journal text, an optional title, and the last-updated time and device.
- **Templates stored as data:** name, default flag, and the ordered list of fields with their labels, colours and options.
- **Values outlive fields:** removing a field from a template only stops showing it; the stored values stay.
- **Every row belongs to a user,** ready for more journals later.
- **Export:** a backup independent of the database, replacing the prototype's unfinished Export button.
  - An **Export** menu in a settings/menu area, on the PC only (file download), with three formats. Phones and tablets don't show Export:
    - **Backup (JSON):** the complete, restorable backup. One file named `bulletjournal-backup-<username>-YYYY-MM-DD.json` containing:
      - all templates, including archived ones;
      - all days with every value, including hidden ones, and the journal text;
      - the export timestamp and a format version number.
    - **Spreadsheet (CSV):** one row per day, which opens in Google Sheets or Excel.
    - **Readable text (TXT):** every day in date order, with its values and journal text.
  - "Last backup: <date>" is shown next to the menu and tracks JSON backups only, the only complete format.
  - It also appears in small text under the Settings button on every screen (e.g. "Last backup: 12/4/2026 23:52"), as a reminder; on the PC tapping it opens Export, and on the iPhone it is a reminder to back up from the PC. It turns red when there has never been a backup, when the last one is more than 30 days old, or when more than 10 days have been edited since.
  - v1 has no restore, but the JSON format must be complete enough that a restore can be built later.

## Importing the Google Sheets history

About 10 monthly tabs (3–4 habit groups of 4–5 habits each, plus journal text) will be imported once, after the data model is stable.

1. Download the Google Sheet as an .xlsx file.
2. Map each tab's layout: which columns are habits, which colours mean which group, where the journal text sits.
3. Where months differ in layout, create one template per distinct layout, so old days look as they did when written.
4. Run a one-time import script into her account, with a dry run first that reports days found, days imported and anything it couldn't read.
5. Spot-check a few days in each month against the sheet before the sheet is retired.

The import runs after v1's core features work, but before she switches over.

## Out of scope for v1, and later ideas

v1 is one user's synced journal with templates; everything below waits.

**Not in v1**

- Offline mode (a connection is required)
- Rich-text formatting in the journal (plain text only)
- Encryption beyond standard HTTPS and database security
- Sign-up for other people (her account is created manually)
- Paid services of any kind

**v2 and later**

- Analytics and dashboards: habit streaks, monthly completion, mood patterns
- Accounts for friends, each with their own journal
- Rich-text journal formatting
- Offline mode with sync on reconnect
- Higher limits on groups, habits and fields if the views cope
- Handing admin rights to a new owner
- Restore from backup (from the JSON export)

## Open questions and risks

### To decide

- [x] Same repo or a new one: continue in BulletJournal on a branch, or start a fresh repo with BulletJournal as reference?
- [x] Front-end approach: vanilla JS or a small framework (Claude Code to propose with trade-offs).
- [x] Autosave only, or autosave plus a visible Save button for reassurance?
- [x] Quick ticks in month/week view: allowed with a short lock, or day view only?
- [x] Dropdown colours in month view: does one chosen dropdown (such as mood) colour the whole day cell, or do options show as coloured labels?
- [x] Staying signed in: how long a phone or PC stays logged in before asking again.
- [ ] Get an .xlsx copy of the current sheet to design the import mapping.

### Risks

- **Free-tier pausing:** Supabase has paused free projects after about a week with no activity. Daily use avoids it; a long break would need a manual restart from the dashboard. Check current terms before committing.
- **Public code:** GitHub Pages on a free account needs a public repo. The code is visible; journal data never is, provided row-level security is on.
- **Lock edge cases:** sleeping phones, closed tabs and dropped connections must release locks reliably, or a day gets stuck as "being edited".
- **Repo in OneDrive:** git folders in OneDrive can hit sync conflicts; moving the repo to a folder like C:\dev avoids that.
