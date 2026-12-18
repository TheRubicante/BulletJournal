-- 007: an optional title for each day (Phase 6)
-- Run once in the Supabase dashboard, after 006: SQL Editor, New query, paste, Run.
--
-- A day can have a title, such as "Birthday" or "Holiday", shown next to the date in the month
-- and week views and edited in the day view. It belongs to the day, not the template.
-- - days.title: up to 60 characters, '' when there is none.
-- - A title counts as data: a day with only a title is kept; one with nothing at all is deleted.
-- - save_day gains p_title. Null means "keep the day's current title", so saves that don't know
--   about titles (week-view quick ticks, older drafts, a page opened before this change) never
--   wipe one.
-- No existing data changes.

begin;

alter table public.days add column title text not null default '';
alter table public.days add constraint days_title_length check (char_length(title) <= 60);

-- The old save_day (without p_title) is replaced, not overloaded, so every call has one meaning.
drop function public.save_day(date, uuid, jsonb, text, text, text, boolean, boolean, timestamptz);

-- Same as in 003, plus the title. Returns { "status": "saved", "updated_at" },
-- { "status": "deleted" }, { "status": "locked", "device_id", "device_label" } or
-- { "status": "conflict" }; see 003 for p_require_lock and p_check_base.
create function public.save_day(
  p_date date,
  p_template_id uuid,
  p_values jsonb,
  p_journal text,
  p_device_label text,
  p_device_id text,
  p_require_lock boolean default true,
  p_check_base boolean default false,
  p_base_updated_at timestamptz default null,
  p_title text default null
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
  v_title text;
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
  if char_length(coalesce(p_title, '')) > 60 then
    raise exception 'The title is longer than 60 characters' using errcode = '22023';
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
  select d.updated_at, d.title into current_updated_at, v_title
  from public.days d where d.user_id = uid and d.date = p_date for update;
  if p_check_base and current_updated_at is distinct from p_base_updated_at then
    return jsonb_build_object('status', 'conflict');
  end if;

  -- Null keeps the current title.
  v_title := coalesce(p_title, v_title, '');

  if private.day_is_empty(v_values, v_journal) and v_title !~ '\S' then
    delete from public.days d where d.user_id = uid and d.date = p_date;
    return jsonb_build_object('status', 'deleted');
  end if;

  insert into public.days as d (user_id, date, template_id, field_values, journal, title, updated_at, updated_device)
  values (uid, p_date, p_template_id, v_values, v_journal, v_title, now(), left(coalesce(p_device_label, ''), 100))
  on conflict (user_id, date) do update
    set template_id = excluded.template_id,
        field_values = excluded.field_values,
        journal = excluded.journal,
        title = excluded.title,
        updated_at = excluded.updated_at,
        updated_device = excluded.updated_device
  returning d.updated_at into saved_at;

  return jsonb_build_object('status', 'saved', 'updated_at', saved_at);
end;
$$;

revoke execute on function public.save_day(date, uuid, jsonb, text, text, text, boolean, boolean, timestamptz, text) from public, anon;
grant execute on function public.save_day(date, uuid, jsonb, text, text, text, boolean, boolean, timestamptz, text) to authenticated;

commit;
