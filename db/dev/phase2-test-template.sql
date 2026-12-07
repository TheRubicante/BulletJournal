-- DEVELOPMENT ONLY. Not part of the numbered schema files; never run it on her account.
--
-- Gives a TEST account a second, non-default template, and puts the day before yesterday
-- on it. Used by the Phase 2 test: on a day with a non-default template, delete the last
-- character and keep typing, and the template stays; leave or reload while it's empty, and
-- the day shows the default again.
--
-- 1. Replace REPLACE_WITH_TEST_ACCOUNT_EMAIL below with the test account's email.
-- 2. Run in the Supabase SQL Editor. Running it twice makes a second copy of the template.
-- If the day before yesterday already has a record on the test account, the insert fails and
-- nothing is created: pick another day by changing the "current_date - 2" below.

with test_user as (
  select id from auth.users where email = 'REPLACE_WITH_TEST_ACCOUNT_EMAIL'
),
test_template as (
  insert into public.templates (user_id, name, short_name, fields)
  select test_user.id, 'Test template', 'Test', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'type', 'habit_group', 'label', 'Test group', 'color', 'purple',
      'habits', jsonb_build_array(
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Test habit 1'),
        jsonb_build_object('id', gen_random_uuid(), 'label', 'Test habit 2'))),
    jsonb_build_object('id', gen_random_uuid(), 'type', 'short_text', 'label', 'Test note')
  )
  from test_user
  returning id, user_id
)
insert into public.days (user_id, date, template_id, journal, updated_device)
select user_id, current_date - 2, id, 'This day uses the test template.', 'SQL editor'
from test_template
returning date, template_id;
