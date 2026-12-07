-- 002: Phase 2 schema
-- Run once in the Supabase dashboard, after 001: SQL Editor, New query, paste, Run.
--
-- Tables: templates, days, user_settings. Row-level security is on for all three.
-- The app can only READ its own rows directly. Every write goes through a function below,
-- so the checks in those functions can't be skipped:
--   ensure_default_template()  makes sure the user has a default template; returns its id
--   save_day(...)              saves a day, or deletes it when the save leaves it empty
--   record_backup()            stores the time of the last JSON backup
-- Helpers that the app must not call directly live in the "private" schema, which the API doesn't expose.
-- The day_locks table and the lock check in save_day arrive in Phase 3.

begin;

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Tables

create table public.templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  short_name  text not null,
  is_default  boolean not null default false,
  archived    boolean not null default false,
  fields      jsonb not null default '[]'::jsonb, -- ordered array; the journal is implied, always last
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint templates_user_id_id_key unique (user_id, id),
  constraint templates_name_length check (char_length(name) between 1 and 60),
  constraint templates_short_name_length check (char_length(short_name) between 1 and 20),
  constraint templates_fields_array check (jsonb_typeof(fields) = 'array'),
  constraint templates_default_not_archived check (not (is_default and archived))
);

-- At most one default per user. ensure_default_template() makes sure there is at least one.
create unique index templates_one_default_per_user on public.templates (user_id) where is_default;

create table public.days (
  user_id         uuid not null references auth.users (id) on delete cascade,
  date            date not null,          -- local calendar date, never UTC
  template_id     uuid not null,
  field_values    jsonb not null default '{}'::jsonb, -- keyed by field id; never pruned
  journal         text not null default '',
  updated_at      timestamptz not null default now(),
  updated_device  text not null default '',
  primary key (user_id, date),
  -- The template must belong to the same user as the day.
  constraint days_template_fkey foreign key (user_id, template_id) references public.templates (user_id, id),
  constraint days_values_object check (jsonb_typeof(field_values) = 'object'),
  constraint days_journal_length check (char_length(journal) <= 200000),
  constraint days_device_length check (char_length(updated_device) <= 100)
);

-- For "used by N days" in the template editor (Phase 4).
create index days_user_template on public.days (user_id, template_id);

create table public.user_settings (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  last_backup_at  timestamptz -- last JSON backup, shared by all devices
);

-- ---------------------------------------------------------------------------
-- Row-level security: each user reads only their own rows. No direct writes.

alter table public.templates enable row level security;
alter table public.days enable row level security;
alter table public.user_settings enable row level security;

create policy "Users read their own templates" on public.templates
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Users read their own days" on public.days
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Users read their own settings" on public.user_settings
  for select to authenticated using (user_id = (select auth.uid()));

-- Supabase grants everything on new tables to the API roles by default; take it back.
revoke all on table public.templates, public.days, public.user_settings from anon, authenticated;
grant select on table public.templates, public.days, public.user_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Private helpers (not reachable through the API)

-- The signed-in user's id, or an error when nobody is signed in.
create or replace function private.current_user_id()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  return uid;
end;
$$;

-- Returns a description of the first problem in a day's values, or null if they are valid.
-- Values outlive fields, so this checks shapes and limits, not the current template:
--   habit group: { "<habitId>": true|false, ... }
--   dropdown:    "<optionId>"
--   number:      whole number 0..99
--   short text:  up to 50 characters
create or replace function private.day_values_problem(v jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  field_id text;
  field_value jsonb;
  habit_id text;
  habit_value jsonb;
  n numeric;
begin
  if v is null or jsonb_typeof(v) <> 'object' then
    return 'values must be an object';
  end if;
  if (select count(*) from jsonb_object_keys(v)) > 200 then
    return 'too many values';
  end if;
  for field_id, field_value in select key, value from jsonb_each(v) loop
    if char_length(field_id) > 64 then
      return 'field id too long';
    end if;
    case jsonb_typeof(field_value)
      when 'object' then
        if (select count(*) from jsonb_object_keys(field_value)) > 50 then
          return 'too many habits in one group';
        end if;
        for habit_id, habit_value in select key, value from jsonb_each(field_value) loop
          if char_length(habit_id) > 64 or jsonb_typeof(habit_value) <> 'boolean' then
            return 'habit values must be true or false';
          end if;
        end loop;
      when 'string' then
        if char_length(field_value #>> '{}') > 50 then
          return 'text longer than 50 characters';
        end if;
      when 'number' then
        n := (field_value #>> '{}')::numeric;
        if n <> trunc(n) or n < 0 or n > 99 then
          return 'numbers must be whole numbers from 0 to 99';
        end if;
      when 'null' then
        null;
      else
        return 'unsupported value';
    end case;
  end loop;
  return null;
end;
$$;

-- A day is empty when it has no ticks, no dropdown choice, no number, no short text,
-- and no journal text other than whitespace. Hidden values are in v too, so they count.
create or replace function private.day_is_empty(v jsonb, journal text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(journal, '') !~ '\S'
     and not exists (
       select 1
       from jsonb_each(coalesce(v, '{}'::jsonb)) as f (key, value)
       where (jsonb_typeof(f.value) = 'object'
              and exists (select 1 from jsonb_each(f.value) as h (key, value) where h.value = 'true'::jsonb))
          or (jsonb_typeof(f.value) = 'string' and (f.value #>> '{}') ~ '\S')
          or jsonb_typeof(f.value) = 'number'
     );
$$;

-- The fields of the first default template: made-up placeholders, renamed by the user in Phase 4.
create or replace function private.placeholder_fields()
returns jsonb
language sql
volatile
set search_path = ''
as $$
  select jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'type', 'habit_group', 'label', 'Group A', 'color', 'blue',
      'habits', jsonb_build_array(
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Habit 1'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Habit 2'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Habit 3'))),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'habit_group', 'label', 'Group B', 'color', 'green',
      'habits', jsonb_build_array(
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Habit 4'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Habit 5'))),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'dropdown', 'label', 'Mood',
      'options', jsonb_build_array(
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Option 1', 'text_color', '#1e5631', 'bg_color', '#d8f0dd'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Option 2', 'text_color', '#6b4e00', 'bg_color', '#fbeec2'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Option 3', 'text_color', '#7a1f1f', 'bg_color', '#f6d6d6'))),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'number', 'label', 'Count'),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'short_text', 'label', 'Note')
  );
$$;

-- ---------------------------------------------------------------------------
-- API functions (called by the app with supabase.rpc)

-- Returns the id of the user's default template, creating a placeholder one if the user has none.
-- Called when the app starts, so new days always have a template.
create or replace function public.ensure_default_template()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  template_id uuid;
begin
  -- Two devices starting at once must not both create a template.
  perform pg_advisory_xact_lock(hashtextextended('ensure_default_template:' || uid::text, 0));

  select t.id into template_id from public.templates t where t.user_id = uid and t.is_default;
  if found then
    return template_id;
  end if;

  insert into public.templates (user_id, name, short_name, is_default, fields)
  values (uid, 'Daily', 'Daily', true, private.placeholder_fields())
  returning id into template_id;
  return template_id;
end;
$$;

-- Saves one day for the signed-in user, or deletes it when the save leaves it empty
-- (no empty days are ever stored). The page sends its sticky template with every save.
-- Returns { "status": "saved", "updated_at": ... } or { "status": "deleted" }.
create or replace function public.save_day(
  p_date date,
  p_template_id uuid,
  p_values jsonb,
  p_journal text,
  p_device text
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
  problem text;
  saved_at timestamptz;
begin
  if p_date is null or p_template_id is null then
    raise exception 'A date and a template are required' using errcode = '22023';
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

  if private.day_is_empty(v_values, v_journal) then
    delete from public.days d where d.user_id = uid and d.date = p_date;
    return jsonb_build_object('status', 'deleted');
  end if;

  insert into public.days as d (user_id, date, template_id, field_values, journal, updated_at, updated_device)
  values (uid, p_date, p_template_id, v_values, v_journal, now(), left(coalesce(p_device, ''), 100))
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

-- Stores now() as the time of the last JSON backup and returns it.
create or replace function public.record_backup()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  backed_up_at timestamptz := now();
begin
  insert into public.user_settings (user_id, last_backup_at)
  values (uid, backed_up_at)
  on conflict (user_id) do update set last_backup_at = excluded.last_backup_at;
  return backed_up_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what

revoke all on schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

revoke execute on function public.ensure_default_template() from public, anon;
revoke execute on function public.save_day(date, uuid, jsonb, text, text) from public, anon;
revoke execute on function public.record_backup() from public, anon;
grant execute on function public.ensure_default_template() to authenticated;
grant execute on function public.save_day(date, uuid, jsonb, text, text) to authenticated;
grant execute on function public.record_backup() to authenticated;

commit;
