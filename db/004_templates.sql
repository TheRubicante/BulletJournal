-- 004: Phase 4, the template editor
-- Run once in the Supabase dashboard, after 003: SQL Editor, New query, paste, Run.
--
-- New API functions (all writes to templates go through these):
--   save_template(...)          creates or edits a template; moves the default flag
--   set_template_archived(...)  archives or unarchives a template (never the default)
--   delete_template(...)        deletes a template that no day uses (never the default)
--   template_day_counts()       { "<templateId>": number of days using it }
--   template_value_counts(...)  for one template: how many days use it, and on how many days
--                               each habit, dropdown option or other field is filled in
--   apply_template(...)         bulk apply: sets a template on the days in a date range that
--                               have a record, skipping days open on a device
-- Realtime is turned on for templates, so a template edited on one device reaches the other.

begin;

-- ---------------------------------------------------------------------------
-- Private helpers

-- Returns a description of the first problem in a template's fields, or null if they are valid.
-- Limits: 5 habit groups of 1-5 habits, 4 dropdowns of 1-5 options, 3 numbers, 3 short texts.
create or replace function private.template_fields_problem(f jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  field jsonb;
  item jsonb;
  field_ids text[] := '{}';
  item_ids text[];
  n_groups int := 0;
  n_dropdowns int := 0;
  n_numbers int := 0;
  n_texts int := 0;
begin
  if f is null or jsonb_typeof(f) <> 'array' then
    return 'fields must be a list';
  end if;
  if char_length(f::text) > 50000 then
    return 'the template is too large';
  end if;

  for field in select value from jsonb_array_elements(f) loop
    if jsonb_typeof(field) is distinct from 'object' then
      return 'every field must be an object';
    end if;
    if jsonb_typeof(field -> 'id') is distinct from 'string' or char_length(field ->> 'id') not between 1 and 64 then
      return 'every field needs an id';
    end if;
    if (field ->> 'id') = any (field_ids) then
      return 'two fields share an id';
    end if;
    field_ids := field_ids || (field ->> 'id');
    if jsonb_typeof(field -> 'label') is distinct from 'string'
       or (field ->> 'label') !~ '\S' or char_length(field ->> 'label') > 40 then
      return 'every field needs a name of 1 to 40 characters';
    end if;

    case field ->> 'type'
      when 'habit_group' then
        n_groups := n_groups + 1;
        if coalesce(field ->> 'color', '') not in ('blue', 'green', 'red', 'purple', 'orange', 'teal', 'pink', 'yellow', 'gray') then
          return 'unknown habit group colour';
        end if;
        if jsonb_typeof(field -> 'habits') is distinct from 'array' or jsonb_array_length(field -> 'habits') not between 1 and 5 then
          return 'a habit group needs 1 to 5 habits';
        end if;
        item_ids := '{}';
        for item in select value from jsonb_array_elements(field -> 'habits') loop
          if jsonb_typeof(item) is distinct from 'object'
             or jsonb_typeof(item -> 'id') is distinct from 'string' or char_length(item ->> 'id') not between 1 and 64 then
            return 'every habit needs an id';
          end if;
          if (item ->> 'id') = any (item_ids) then
            return 'two habits in a group share an id';
          end if;
          item_ids := item_ids || (item ->> 'id');
          if jsonb_typeof(item -> 'label') is distinct from 'string'
             or (item ->> 'label') !~ '\S' or char_length(item ->> 'label') > 40 then
            return 'every habit needs a name of 1 to 40 characters';
          end if;
        end loop;

      when 'dropdown' then
        n_dropdowns := n_dropdowns + 1;
        if jsonb_typeof(field -> 'options') is distinct from 'array' or jsonb_array_length(field -> 'options') not between 1 and 5 then
          return 'a dropdown needs 1 to 5 options';
        end if;
        item_ids := '{}';
        for item in select value from jsonb_array_elements(field -> 'options') loop
          if jsonb_typeof(item) is distinct from 'object'
             or jsonb_typeof(item -> 'id') is distinct from 'string' or char_length(item ->> 'id') not between 1 and 64 then
            return 'every option needs an id';
          end if;
          if (item ->> 'id') = any (item_ids) then
            return 'two options in a dropdown share an id';
          end if;
          item_ids := item_ids || (item ->> 'id');
          if jsonb_typeof(item -> 'label') is distinct from 'string'
             or (item ->> 'label') !~ '\S' or char_length(item ->> 'label') > 40 then
            return 'every option needs a name of 1 to 40 characters';
          end if;
          if coalesce(jsonb_typeof(item -> 'text_color'), 'null') <> 'null' and coalesce(item ->> 'text_color', '') !~ '^#[0-9a-fA-F]{6}$' then
            return 'option colours must look like #1e5631';
          end if;
          if coalesce(jsonb_typeof(item -> 'bg_color'), 'null') <> 'null' and coalesce(item ->> 'bg_color', '') !~ '^#[0-9a-fA-F]{6}$' then
            return 'option colours must look like #1e5631';
          end if;
        end loop;

      when 'number' then
        n_numbers := n_numbers + 1;
      when 'short_text' then
        n_texts := n_texts + 1;
      else
        return 'unknown field type';
    end case;
  end loop;

  if n_groups > 5 then return 'at most 5 habit groups'; end if;
  if n_dropdowns > 4 then return 'at most 4 dropdowns'; end if;
  if n_numbers > 3 then return 'at most 3 numbers'; end if;
  if n_texts > 3 then return 'at most 3 short texts'; end if;
  return null;
end;
$$;

-- Serialises template changes for one user, so two devices can't both move the default flag.
create or replace function private.lock_templates(uid uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('templates:' || uid::text, 0));
$$;

-- ---------------------------------------------------------------------------
-- API functions

-- Creates (p_id null) or edits a template. Returns { "status": "saved", "template": <the row> },
-- or { "status": "conflict" } when the template changed since p_base_updated_at (edited on another
-- device). p_is_default true makes it the default and unarchives it; the current default can't
-- be un-defaulted here, only replaced by making another template the default.
create or replace function public.save_template(
  p_id uuid,
  p_name text,
  p_short_name text,
  p_fields jsonb,
  p_is_default boolean,
  p_base_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  v_name text := btrim(coalesce(p_name, ''));
  v_short text := btrim(coalesce(p_short_name, ''));
  v_default boolean := coalesce(p_is_default, false);
  current_template public.templates;
  saved public.templates;
  problem text;
begin
  perform private.lock_templates(uid);

  if char_length(v_name) not between 1 and 60 then
    raise exception 'A template name of 1 to 60 characters is required' using errcode = '22023';
  end if;
  if char_length(v_short) not between 1 and 20 then
    raise exception 'A short name of 1 to 20 characters is required' using errcode = '22023';
  end if;
  problem := private.template_fields_problem(p_fields);
  if problem is not null then
    raise exception 'Invalid template: %', problem using errcode = '22023';
  end if;
  if exists (select 1 from public.templates t
             where t.user_id = uid and lower(t.short_name) = lower(v_short) and t.id is distinct from p_id) then
    raise exception 'Another template already has the short name "%"', v_short using errcode = '22023';
  end if;

  if p_id is not null then
    select * into current_template from public.templates t where t.id = p_id and t.user_id = uid for update;
    if not found then
      raise exception 'Unknown template' using errcode = '22023';
    end if;
    if current_template.updated_at is distinct from p_base_updated_at then
      return jsonb_build_object('status', 'conflict');
    end if;
    if current_template.is_default and not v_default then
      raise exception 'This is the default template. To change the default, tick "Use as default" on another template.'
        using errcode = '22023';
    end if;
  end if;

  if v_default then
    update public.templates t set is_default = false, updated_at = now()
    where t.user_id = uid and t.is_default and t.id is distinct from p_id;
  end if;

  if p_id is null then
    insert into public.templates (user_id, name, short_name, is_default, fields)
    values (uid, v_name, v_short, v_default, p_fields)
    returning * into saved;
  else
    update public.templates t
    set name = v_name, short_name = v_short, fields = p_fields, is_default = v_default,
        archived = t.archived and not v_default, updated_at = now()
    where t.id = p_id
    returning * into saved;
  end if;

  return jsonb_build_object('status', 'saved', 'template', to_jsonb(saved));
end;
$$;

-- Archives or unarchives a template. Archived templates are hidden from the day view's template
-- menu but still render their days. Returns { "status": "saved", "template": <the row> }.
create or replace function public.set_template_archived(p_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  current_template public.templates;
  saved public.templates;
begin
  perform private.lock_templates(uid);
  select * into current_template from public.templates t where t.id = p_id and t.user_id = uid for update;
  if not found then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  if current_template.is_default and coalesce(p_archived, false) then
    raise exception 'The default template can''t be archived. Make another template the default first.' using errcode = '22023';
  end if;
  update public.templates t set archived = coalesce(p_archived, false), updated_at = now()
  where t.id = p_id
  returning * into saved;
  return jsonb_build_object('status', 'saved', 'template', to_jsonb(saved));
end;
$$;

-- Deletes a template that no day uses and that isn't the default. Returns { "status": "deleted" }.
create or replace function public.delete_template(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  current_template public.templates;
  used int;
begin
  perform private.lock_templates(uid);
  select * into current_template from public.templates t where t.id = p_id and t.user_id = uid for update;
  if not found then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  if current_template.is_default then
    raise exception 'The default template can''t be deleted. Make another template the default first.' using errcode = '22023';
  end if;
  select count(*) into used from public.days d where d.user_id = uid and d.template_id = p_id;
  if used > 0 then
    raise exception 'This template is used by % days, so it can only be archived.', used using errcode = '22023';
  end if;
  delete from public.templates t where t.id = p_id;
  return jsonb_build_object('status', 'deleted');
end;
$$;

-- { "<templateId>": number of days using it } for every template that some day uses.
create or replace function public.template_day_counts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.template_id, s.n), '{}'::jsonb)
  from (
    select d.template_id, count(*) as n
    from public.days d
    where d.user_id = private.current_user_id()
    group by d.template_id
  ) s;
$$;

-- For one template: { "days": N, "units": { "<unit>": number of days } }, where a unit is one
-- filled-in value, named the same way as in js/template-rules.js:
--   "<groupId>/<habitId>"     a ticked habit
--   "<dropdownId>=<optionId>" a dropdown choice (for fields the template has as a dropdown)
--   "<fieldId>"               any other filled-in value: a number, a short text, or a value
--                             for a field the template no longer has
-- The editor compares these with the edited template to warn about data it would hide.
create or replace function public.template_value_counts(p_template_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  template_fields jsonb;
  dropdown_ids text[];
  day_count int;
  units jsonb;
begin
  select t.fields into template_fields from public.templates t where t.id = p_template_id and t.user_id = uid;
  if not found then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  select coalesce(array_agg(f ->> 'id'), '{}') into dropdown_ids
  from jsonb_array_elements(template_fields) f
  where f ->> 'type' = 'dropdown';

  select count(*) into day_count from public.days d where d.user_id = uid and d.template_id = p_template_id;

  select coalesce(jsonb_object_agg(u.unit, u.n), '{}'::jsonb) into units
  from (
    select x.unit, count(*) as n
    from public.days d
    cross join lateral (
      -- ticked habits
      select e.key || '/' || h.key as unit
      from jsonb_each(d.field_values) e
      cross join lateral jsonb_each(case when jsonb_typeof(e.value) = 'object' then e.value else '{}'::jsonb end) h
      where h.value = 'true'::jsonb
      union
      -- dropdown choices, numbers and short texts
      select case when e.key = any (dropdown_ids) and jsonb_typeof(e.value) = 'string'
                  then e.key || '=' || (e.value #>> '{}')
                  else e.key end
      from jsonb_each(d.field_values) e
      where (jsonb_typeof(e.value) = 'string' and (e.value #>> '{}') ~ '\S')
         or jsonb_typeof(e.value) = 'number'
    ) x
    where d.user_id = uid and d.template_id = p_template_id
    group by x.unit
  ) u;

  return jsonb_build_object('days', day_count, 'units', units);
end;
$$;

-- Bulk apply: sets p_template_id on every day from p_from to p_to that has a record and uses a
-- different template. Days with no record are left alone (an empty day shows the default anyway).
-- Days locked by any device within the last 3 minutes are skipped and listed.
-- Returns { "status": "applied", "changed": N, "already": N, "skipped": ["YYYY-MM-DD", ...] }.
create or replace function public.apply_template(
  p_from date,
  p_to date,
  p_template_id uuid,
  p_device_label text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := private.current_user_id();
  target public.templates;
  already int;
  changed int;
  skipped jsonb;
begin
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose a start date on or before the end date' using errcode = '22023';
  end if;
  select * into target from public.templates t where t.id = p_template_id and t.user_id = uid;
  if not found then
    raise exception 'Unknown template' using errcode = '22023';
  end if;
  if target.archived then
    raise exception 'An archived template can''t be applied. Unarchive it first.' using errcode = '22023';
  end if;

  select count(*) into already
  from public.days d
  where d.user_id = uid and d.date between p_from and p_to and d.template_id = p_template_id;

  select coalesce(jsonb_agg(to_char(d.date, 'YYYY-MM-DD') order by d.date), '[]'::jsonb) into skipped
  from public.days d
  join public.day_locks l on l.user_id = d.user_id and l.date = d.date
  where d.user_id = uid and d.date between p_from and p_to and d.template_id <> p_template_id
    and l.heartbeat_at >= now() - private.lock_ttl();

  update public.days d
  set template_id = p_template_id, updated_at = now(), updated_device = left(coalesce(p_device_label, ''), 100)
  where d.user_id = uid and d.date between p_from and p_to and d.template_id <> p_template_id
    and not exists (
      select 1 from public.day_locks l
      where l.user_id = uid and l.date = d.date and l.heartbeat_at >= now() - private.lock_ttl()
    );
  get diagnostics changed = row_count;

  return jsonb_build_object('status', 'applied', 'changed', changed, 'already', already, 'skipped', skipped);
end;
$$;

-- ---------------------------------------------------------------------------
-- Realtime: deliver template changes to the user's other device.

alter publication supabase_realtime add table public.templates;

-- ---------------------------------------------------------------------------
-- Who may call what

revoke all on all functions in schema private from public, anon, authenticated;

revoke execute on function public.save_template(uuid, text, text, jsonb, boolean, timestamptz) from public, anon;
revoke execute on function public.set_template_archived(uuid, boolean) from public, anon;
revoke execute on function public.delete_template(uuid) from public, anon;
revoke execute on function public.template_day_counts() from public, anon;
revoke execute on function public.template_value_counts(uuid) from public, anon;
revoke execute on function public.apply_template(date, date, uuid, text) from public, anon;
grant execute on function public.save_template(uuid, text, text, jsonb, boolean, timestamptz) to authenticated;
grant execute on function public.set_template_archived(uuid, boolean) to authenticated;
grant execute on function public.delete_template(uuid) to authenticated;
grant execute on function public.template_day_counts() to authenticated;
grant execute on function public.template_value_counts(uuid) to authenticated;
grant execute on function public.apply_template(date, date, uuid, text) to authenticated;

commit;
