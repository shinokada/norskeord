-- Migration 040: last activity (ai-docs/implementation/inactive-accounts.md, step 1).
--
-- profiles.last_seen_at: the last time the user made a signed-in request, to within a day.
-- Existing rows get the time this migration runs, so nobody counts as inactive from before it.
-- A user without a profiles row has no value and must never be deleted for inactivity.
--
-- Run BEFORE deploying the app code, in: Supabase Dashboard -> SQL Editor.

alter table public.profiles
  add column if not exists last_seen_at timestamptz not null default now();

comment on column public.profiles.last_seen_at is
  'Last signed-in request, updated at most once a day. Used to find inactive accounts.';

create or replace function public.touch_last_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
  set last_seen_at = now()
  where id = auth.uid()
    and last_seen_at < now() - interval '1 day';
$$;

revoke execute on function public.touch_last_seen() from public, anon;
grant execute on function public.touch_last_seen() to authenticated;
