-- 008: Notes, one text that persists across all days (Phase 6)
-- Run once in the Supabase dashboard, after 007: SQL Editor, New query, paste, Run.
--
-- Notes are one free-form text per user, shown below the journal on every day and on their
-- own Notes tab. They belong to no day and no template.
-- - notes: one row per user, created on the first save.
-- - save_notes(p_body, p_base_updated_at, p_device_label) saves only if the notes haven't changed
--   since p_base_updated_at (null = no notes saved yet). Otherwise it returns the current notes,
--   and the app adds its unsaved changes below a divider rather than overwriting
--   (js/notes-sync.js).
-- - Realtime is on, so a save on one device reaches the other at once.
-- No existing data changes.

begin;

create table public.notes (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  body            text not null default '',
  updated_at      timestamptz not null default now(),
  updated_device  text not null default '',
  constraint notes_body_length check (char_length(body) <= 200000),
  constraint notes_device_length check (char_length(updated_device) <= 100)
);

alter table public.notes enable row level security;
create policy "Users read their own notes" on public.notes
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.notes from anon, authenticated;
grant select on table public.notes to authenticated;

-- Returns { "status": "saved", "updated_at" }, or { "status": "conflict", "body", "updated_at" }
-- with the notes as they are now when they changed since p_base_updated_at.
create or replace function public.save_notes(p_body text, p_base_updated_at timestamptz, p_device_label text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  v_body text := coalesce(p_body, '');
  current_notes public.notes;
  saved_at timestamptz;
begin
  if char_length(v_body) > 200000 then
    raise exception 'The notes are too long' using errcode = '22023';
  end if;

  -- Two devices saving at once: the second waits here, then sees the first one's save.
  perform pg_advisory_xact_lock(hashtextextended('notes:' || uid::text, 0));

  select * into current_notes from public.notes n where n.user_id = uid;
  if current_notes.updated_at is distinct from p_base_updated_at then
    return jsonb_build_object('status', 'conflict',
      'body', coalesce(current_notes.body, ''), 'updated_at', current_notes.updated_at);
  end if;

  insert into public.notes as n (user_id, body, updated_at, updated_device)
  values (uid, v_body, now(), left(coalesce(p_device_label, ''), 100))
  on conflict (user_id) do update
    set body = excluded.body, updated_at = excluded.updated_at, updated_device = excluded.updated_device
  returning n.updated_at into saved_at;

  return jsonb_build_object('status', 'saved', 'updated_at', saved_at);
end;
$$;

alter publication supabase_realtime add table public.notes;

revoke all on all functions in schema private from public, anon, authenticated;
revoke execute on function public.save_notes(text, timestamptz, text) from public, anon;
grant execute on function public.save_notes(text, timestamptz, text) to authenticated;

commit;
