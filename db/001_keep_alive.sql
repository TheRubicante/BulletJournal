-- 001: keep_alive()
-- Run once in the Supabase dashboard: SQL Editor, New query, paste, Run.
--
-- Free Supabase projects pause after a week with little activity.
-- .github/workflows/keep-alive.yml calls this function twice a week so that never happens.
-- It reads no tables, so it is safe for anyone with the public key to call.

create or replace function public.keep_alive()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select 'ok'::text;
$$;

revoke execute on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
