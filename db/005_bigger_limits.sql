-- 005: bigger template limits (Phase 6)
-- Run once in the Supabase dashboard, after 004: SQL Editor, New query, paste, Run.
--
-- Habit groups can have up to 10 habits (was 5), and dropdowns up to 25 options (was 5).
-- Only the check that save_template() uses changes; it is the same function as in 004 with
-- the two new limits. No data changes.

begin;

-- Returns a description of the first problem in a template's fields, or null if they are valid.
-- Limits: 5 habit groups of 1-10 habits, 4 dropdowns of 1-25 options, 3 numbers, 3 short texts.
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
        if jsonb_typeof(field -> 'habits') is distinct from 'array' or jsonb_array_length(field -> 'habits') not between 1 and 10 then
          return 'a habit group needs 1 to 10 habits';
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
        if jsonb_typeof(field -> 'options') is distinct from 'array' or jsonb_array_length(field -> 'options') not between 1 and 25 then
          return 'a dropdown needs 1 to 25 options';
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

revoke all on function private.template_fields_problem(jsonb) from public, anon, authenticated;

commit;
