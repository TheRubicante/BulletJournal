# BulletJournal

BulletJournal v1 is a synced web app for one person's daily journaling and bullet-journal habit tracking, used mostly on a Windows PC and sometimes on an iPhone. Each day follows a template: a named, editable layout of habit groups, dropdowns, numbers, short texts and a free-form journal entry. Everything autosaves, and only one device can edit a given day at a time. It replaces a Google Sheet and is being rebuilt from the localStorage prototype that used to live in this repo. What to build is defined in [docs/requirements.md](docs/requirements.md), which is the source of truth. How and in what order is in [docs/build-plan.md](docs/build-plan.md).

## Working rules

- **Light stack, free tiers only.** The stack is a static site on GitHub Pages plus Supabase (Auth, Postgres with row-level security, Realtime). Plain HTML/CSS/JS with ES modules, no build step. Do not add a library, tool, build step or service without Jonathan's approval, and record each approval under Decisions.
- **Small, commit-sized changes:** one fix or feature per commit.
- **Never commit secrets or journal data.** Secrets include the Supabase `service_role`/secret key, passwords and `.env` files. Journal data includes exports, the Google Sheet `.xlsx`, import mappings and import output. Only the Supabase publishable (anon) key goes in the front end, and only because row-level security is on for every table. Never ask Jonathan to paste the `service_role`/secret key into the chat or the repo.
- **The repo and the GitHub Pages site are public.** Never put her real habit names, journal text, sample data drawn from her journal, or import mappings anywhere in the repo, including `docs/`. Use made-up placeholders such as "Habit 1" or "Mood".
- **Don't change line endings.** Keep each file's existing endings, and don't normalise or "fix" them even if git shows files as modified.
- **Requirements change only in `docs/requirements.md`, and only with Jonathan's approval.** When an item on its "To decide" list is settled, record it under Decisions below and tick it there.

## Git workflow

- Never commit directly to `main`. Each phase, or any risky change, gets its own branch, e.g. `phase-1-skeleton`.
- Docs-only changes (`CLAUDE.md`, `docs/`) also go on a short branch.
- Commit in small steps on the branch, with clear messages.
- **Merging into `main`:**
  - A docs-only branch (changes only to `CLAUDE.md` or `docs/`) may be merged without asking. Tell Jonathan afterwards what was merged.
  - Any branch that touches app code needs Jonathan's explicit approval to merge. Before asking, give him a short summary of what changed and the phase's test checklist.
  - After a phase merge, tag it (e.g. `phase-1-done`) and push the tag.
- Never rewrite or destroy history. That means no force-push, no `reset --hard` on commits that exist on GitHub, no rebasing `main`, and no deleting tags or branches without asking Jonathan.
- Push branches to GitHub regularly so there's an off-machine backup.
- Before anything risky (data migrations, deleting files, big refactors), commit or tag first so there's a clean restore point.
- To undo a merged change, use `git revert`, not history rewriting.

## Run locally

The app uses ES modules and Supabase Auth, so it does not work when opened from disk (`file://`). Serve the repo root with any static server:

- VS Code: the Live Server extension, then "Open with Live Server" on `index.html`; or
- Terminal: `python -m http.server 8000` in the repo root, then open http://localhost:8000.

The local URL must be listed under the Supabase project's Auth redirect URLs. Phase 1 of the build plan covers this.

Jonathan usually tests on the GitHub Pages site instead (https://therubicante.github.io/BulletJournal/). Until v1 release, Pages serves whichever branch is being tested; he moves it from branch to branch, and it switches to `main` only at go-live. After a push, the site can take a few minutes to update, and a hard reload (Ctrl+Shift+R) gets past the cache.

## Database changes

SQL lives in `db/` as numbered files (`001_keep_alive.sql`, …). Jonathan runs each one once, in order, in the Supabase SQL Editor; there is no migration tool. Never edit a file that has already been run: add a new numbered file instead.

## Decisions

Format: `YYYY-MM-DD: decision, and why`.

- 2026-12-06: Rebuild in this repo on `main`, not a new repo; it keeps the history in one place. (To decide: same repo)
- 2026-12-06: The repo stays public; free GitHub Pages needs it, and RLS keeps the data private.
- 2026-12-06: Tag the prototype as `prototype-v0`, then remove it from `main`; a `prototype/` folder would be served on the live site.
- 2026-12-06: supabase-js approved, vendored as a single pinned file; it is the only library, and vendoring avoids a CDN or build dependency.
- 2026-12-06: Test locally with a static server (Live Server or `python -m http.server`); ES modules and Auth need http, not `file://`.
- 2026-12-06: Move the repo to `C:\dev\BulletJournal` before Phase 1 (Jonathan does the move); git folders in OneDrive hit sync conflicts.
- 2026-12-06: Jonathan owns the Supabase project (his email, US East region). She gets only an app login he creates by hand. Public sign-ups are off. Keeping ownership and recovery with Jonathan keeps the admin handoff possible later.
- 2026-12-06: Prototype localStorage data is not migrated; her real history is in the Google Sheet.
- 2026-12-06: Add a GitHub Actions keep-alive cron; free Supabase projects pause after 1 week idle. Caveat: GitHub disables scheduled workflows after 60 days without repo activity.
- 2026-12-06: Autosave plus a visible status and a small "Save now" button that flushes immediately; it gives reassurance for someone used to losing text in the Sheet. (To decide: Save button)
- 2026-12-06: Month view shows dropdown choices as coloured option chips; tinting the whole cell can come later if she asks. (To decide: dropdown colours)
- 2026-12-06: Quick ticks in week view are allowed without claiming a lock. Each tick saves through the server-side lock check and is refused while another device holds the day. This keeps it safe without a lock round-trip per tick. (To decide: quick ticks)
- 2026-12-06: Exactly one default template exists at all times. It can be edited but not archived or deleted. To retire it, first make another template the default, which moves the flag. This means new days always have a template.
- 2026-12-06: Front end is vanilla JS (ES modules, no build step, supabase-js the only library); it gives full control over the journal editor and has nothing to build or upgrade. (To decide: front-end approach)
- 2026-12-06: Closing a tab saves on a best-effort basis, and the local draft is the guarantee; browsers can't promise a request finishes as a tab closes.
- 2026-12-06: On a phone, the month view is a compact per-day summary and the week view is a list; full habit boxes don't fit a seventh of a phone screen.
- 2026-12-06: Days exist only while they hold data (hidden values count). `save_day` deletes a row when a save leaves it empty, and the next input recreates it. The open page keeps the day's chosen template and sends it with every save, so nothing rolls back mid-edit. An empty day reverts to the default only when it is left or reloaded. This means no empty rows ever exist, even when a tab is killed.
- 2026-12-06: The editing lock is a database table enforced by the save function, with Realtime only for notification. Locks expire 3 minutes after a device goes quiet. Presence alone can't make a takeover safe against a sleeping device.
- 2026-12-06: Non-default templates in use can only be archived; unused ones can be deleted. This way no day loses its template.
- 2026-12-06: She can change her own password in the app (Phase 1); a forgotten password is reset by Jonathan from the dashboard, which avoids email setup in v1.
- 2026-12-06: Export menu with three formats, built in Phase 2 because the Free plan may have no backups. Restore waits for v2.
  - **Backup (JSON):** complete and restorable, with a format version.
  - **Spreadsheet (CSV):** for Sheets or Excel.
  - **Readable text (TXT):** for reading.
  - "Last backup" tracks JSON only, because it is the only complete format.
- 2026-12-06: CSV rather than .xlsx, and TXT rather than .doc; both alternatives would need a second library.
- 2026-12-06: Devices stay signed in until she signs out, and sign-out is per device. Both devices are hers, and the Free plan can't limit session length anyway (Pro only). Passwords are left to the device's password manager. (To decide: staying signed in)
- 2026-12-06: The login page remembers the last email on each device by default, with "Forget this email on this device" to clear it. Jonathan chose remember-by-default over opt-in to cut friction on daily use.
- 2026-12-07: Until v1 release, GitHub Pages follows the branch under test, not `main`. Pages switches to `main` only at go-live (on the release checklist). Testing on the real site works the same on PC and iPhone, and needs no local server.
- 2026-12-07: Visual design is one pass in Phase 6 (now "Look and feel, and phone layout"), after the month and week views exist, starting from her preferences and 2–3 mock-ups. Earlier phases keep a consistent baseline in shared CSS variables. Styling before every screen exists would be redone.
- 2026-12-07: "Last backup" also shows under the Settings button as a reminder, and turns red after 30 days, more than 10 edited days, or never. Jonathan asked for it so backups happen without having to remember.
- 2026-12-07: Export is PC only; phones and tablets hide it, and the share-sheet code is gone. Saving files on the iPhone isn't worth the trouble. The "Last backup" reminder still shows on the phone, as plain text.

## Prototype (reference only)

The prototype is preserved at tag `prototype-v0` (see it with `git show prototype-v0:app.js`) and is removed from `main` at the start of Phase 1. It was vanilla HTML/CSS/JS in `index.html`, `app.js` and `styles.css`. Everything was saved to `localStorage` under `journalApp` (the whole `appData` object) and `lastSaved`.

- **Data:** `appData = { settings: { viewPreference }, currentTemplateId, templates: { [id]: { id, created, named, layout } }, days: { "YYYY-MM-DD": { templateId, dropdowns, habits, counts, note } } }`, where `layout = { dropdowns: [{ id, label, options }], habits: [{ id, label, color, items }], counts: [{ id, label }], notes: bool }`.
- **Rendering:** `renderDayCell(date)` creates an entry the first time a date is rendered, binds it to the current template, and walks `template.layout` to build `innerHTML` with inline `onchange` handlers (`updateDropdown`, `updateCheckbox`, `updateCount`, `updateNote`). Each handler mutates state and rewrites all of localStorage.
- **Views:** `generateWeek()` (Sunday to Saturday) and `generateMonth()` (padded to whole weeks, 5 or 6 rows) in a 7-column CSS grid. `.today`, `.current-month` and `.other-month` styles. Show/Hide Template toggles a read-only template preview.

Its known flaws are the reasons the rebuild does things differently:

- Habits are stored by position (`[bool, ...]`), not by ID.
- Date keys use UTC (`toISOString()`), so evening entries in US time zones land on the next day.
- `setMonth(±1)` on the 29th–31st skips months.
- Notes gain whitespace on every edit (from the textarea template).
- Viewing a day creates a record.
- Labels are inserted unescaped into `innerHTML`.
- Export and Import buttons were never wired up.
- Templates could not be edited in the UI.
