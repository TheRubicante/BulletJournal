-- 003: Phase 3 editing lock
-- Run once in the Supabase dashboard, after 002: SQL Editor, New query, paste, Run.
--
-- One device per day (docs/build-plan.md section 4):
--   claim_lock(...)   claims or refreshes this device's lock on a day; with p_force it takes over
--   release_lock(...) gives the lock up when the device leaves the day
--   save_day(...)     now refuses saves from a device that doesn't hold the day's lock
-- Locks expire 3 minutes after the last heartbeat (the app beats every 30 s while visible).
-- Realtime publishes day_locks so the other device hears about a takeover at once.
--
-- This replaces save_day with a new signature, so the Phase 2 app can't save after this runs:
-- test on the Phase 3 branch from then on.

begin;

-- ---------------------------------------------------------------------------
-- Table

create table public.day_locks (
  user_id       uuid not null references auth.users (id) on delete cascade,
  date          date not null,
  device_id     text not null,              -- "<browser id>/<tab id>", made in the browser
  device_label  text not null default '',   -- e.g. "iPhone app", shown to the other device
  heartbeat_at  timestamptz not null default now(),
  primary key (user_id, date),
  constraint day_locks_device_id_length check (char_length(device_id) between 1 and 100),
  constraint day_locks_device_label_length check (char_length(device_label) <= 100)
);

alter table public.day_locks enable row level security;
create policy "Users read their own locks" on public.day_locks
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.day_locks from anon, authenticated;
grant select on table public.day_locks to authenticated;

-- Realtime delivers lock changes to the user's other devices (row-level security still applies).
alter publication supabase_realtime add table public.day_locks;

create or replace function private.lock_ttl()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '3 minutes';
$$;

-- ---------------------------------------------------------------------------
-- claim_lock: claim, refresh (heartbeat) or take over the lock on a day.
-- Returns { "status": "claimed" } or
--         { "status": "held", "device_id", "device_label", "heartbeat_at" } when another device
--         holds a live lock and p_force is false.

create or replace function public.claim_lock(
  p_date date,
  p_device_id text,
  p_device_label text,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  label text := left(coalesce(p_device_label, ''), 100);
  held_lock public.day_locks;
begin
  if p_date is null or coalesce(p_device_id, '') = '' then
    raise exception 'A date and a device are required' using errcode = '22023';
  end if;

  -- Tidy away this user's long-dead locks (tabs closed without releasing).
  delete from public.day_locks l where l.user_id = uid and l.heartbeat_at < now() - interval '1 day';

  insert into public.day_locks (user_id, date, device_id, device_label)
  values (uid, p_date, p_device_id, label)
  on conflict (user_id, date) do nothing;
  if found then
    return jsonb_build_object('status', 'claimed');
  end if;

  select * into held_lock from public.day_locks l where l.user_id = uid and l.date = p_date for update;
  if not found then
    return public.claim_lock(p_date, p_device_id, p_device_label, p_force); -- released meanwhile: try again
  end if;

  if held_lock.device_id = p_device_id or held_lock.heartbeat_at < now() - private.lock_ttl() or p_force then
    update public.day_locks l
       set device_id = p_device_id, device_label = label, heartbeat_at = now()
     where l.user_id = uid and l.date = p_date;
    return jsonb_build_object('status', 'claimed');
  end if;

  return jsonb_build_object(
    'status', 'held',
    'device_id', held_lock.device_id,
    'device_label', held_lock.device_label,
    'heartbeat_at', held_lock.heartbeat_at
  );
end;
$$;

-- release_lock: gives up this device's lock on a day. Does nothing if another device holds it.
create or replace function public.release_lock(p_date date, p_device_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
begin
  delete from public.day_locks l where l.user_id = uid and l.date = p_date and l.device_id = p_device_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_day, now lock-aware.
--
-- p_require_lock = true (the day view): saves only if p_device_id holds the day's lock, live or
--   expired, and refreshes its heartbeat. A device that lost the lock to a takeover is refused,
--   even if it was asleep when that happened.
-- p_require_lock = false (leftover drafts, and week-view quick ticks in Phase 5): saves unless
--   another device holds a live lock.
-- p_check_base = true: saves only if the day's updated_at is still p_base_updated_at (null = the
--   day had no record), so an old draft can't overwrite newer text.
--
-- Returns { "status": "saved", "updated_at" }, { "status": "deleted" },
--         { "status": "locked", "device_id", "device_label" } (device fields null when no lock exists),
--         or { "status": "conflict" }.

drop function public.save_day(date, uuid, jsonb, text, text);

create function public.save_day(
  p_date date,
  p_template_id uuid,
  p_values jsonb,
  p_journal text,
  p_device_label text,
  p_device_id text,
  p_require_lock boolean default true,
  p_check_base boolean default false,
  p_base_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  v_values jsonb := coalesce(p_values, '{}'::jsonb);
  v_journal text := coalesce(p_journal, '');
  held_lock public.day_locks;
  has_lock boolean;
  current_updated_at timestamptz;
  problem text;
  saved_at timestamptz;
begin
  if p_date is null or p_template_id is null or coalesce(p_device_id, '') = '' then
    raise exception 'A date, a template and a device are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.templates t where t.id = p_template_id and t.user_id = uid) then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  problem := private.day_values_problem(v_values);
  if problem is not null then
    raise exception 'Invalid values: %', problem using errcode = '22023';
  end if;
  if char_length(v_journal) > 200000 then
    raise exception 'The journal text is too long' using errcode = '22023';
  end if;

  -- The lock check.
  select * into held_lock from public.day_locks l where l.user_id = uid and l.date = p_date for update;
  has_lock := found;
  if p_require_lock then
    if not has_lock or held_lock.device_id <> p_device_id then
      return jsonb_build_object('status', 'locked',
        'device_id', held_lock.device_id, 'device_label', held_lock.device_label);
    end if;
    update public.day_locks l set heartbeat_at = now() where l.user_id = uid and l.date = p_date;
  elsif has_lock and held_lock.device_id <> p_device_id and held_lock.heartbeat_at >= now() - private.lock_ttl() then
    return jsonb_build_object('status', 'locked',
      'device_id', held_lock.device_id, 'device_label', held_lock.device_label);
  end if;

  -- The base check.
  if p_check_base then
    select d.updated_at into current_updated_at from public.days d where d.user_id = uid and d.date = p_date for update;
    if current_updated_at is distinct from p_base_updated_at then
      return jsonb_build_object('status', 'conflict');
    end if;
  end if;

  if private.day_is_empty(v_values, v_journal) then
    delete from public.days d where d.user_id = uid and d.date = p_date;
    return jsonb_build_object('status', 'deleted');
  end if;

  insert into public.days as d (user_id, date, template_id, field_values, journal, updated_at, updated_device)
  values (uid, p_date, p_template_id, v_values, v_journal, now(), left(coalesce(p_device_label, ''), 100))
  on conflict (user_id, date) do update
    set template_id = excluded.template_id,
        field_values = excluded.field_values,
        journal = excluded.journal,
        updated_at = excluded.updated_at,
        updated_device = excluded.updated_device
  returning d.updated_at into saved_at;

  return jsonb_build_object('status', 'saved', 'updated_at', saved_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what

revoke all on all functions in schema private from public, anon, authenticated;

revoke execute on function public.claim_lock(date, text, text, boolean) from public, anon;
revoke execute on function public.release_lock(date, text) from public, anon;
revoke execute on function public.save_day(date, uuid, jsonb, text, text, text, boolean, boolean, timestamptz) from public, anon;
grant execute on function public.claim_lock(date, text, text, boolean) to authenticated;
grant execute on function public.release_lock(date, text) to authenticated;
grant execute on function public.save_day(date, uuid, jsonb, text, text, text, boolean, boolean, timestamptz) to authenticated;

commit;
