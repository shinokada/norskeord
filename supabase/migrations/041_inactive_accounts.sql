-- Migration 041: inactive accounts (ai-docs/implementation/inactive-accounts.md, step 2).
--
-- get_inactive_accounts(p_min_days): users with no signed-in request for p_min_days days,
-- with the time each deletion warning was last sent. Plus subscribers and running trials are
-- never returned; expired trials are.
-- Users without a profiles row are never returned.
-- Service role only: the function reads auth.users.
--
-- Run in: Supabase Dashboard -> SQL Editor.

create or replace function public.get_inactive_accounts(p_min_days integer)
returns table (
  id uuid,
  email text,
  last_seen_at timestamptz,
  warned_30_at timestamptz,
  warned_7_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select
    u.id,
    u.email::text,
    p.last_seen_at,
    (select max(e.sent_at) from public.email_log e
      where e.user_id = u.id and e.email_type = 'delete_warn_30'),
    (select max(e.sent_at) from public.email_log e
      where e.user_id = u.id and e.email_type = 'delete_warn_7')
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.last_seen_at <= now() - make_interval(days => p_min_days)
    and u.email is not null
    and not exists (
      -- Exempt: active, paused or retrying (past_due, can resume billing), or paid ahead.
      -- Lapsed cancellations and expired trials keep plan = 'plus' but are not exempt.
      select 1 from public.subscriptions s
      where s.user_id = u.id
        and s.plan = 'plus'
        and (s.status in ('active', 'past_due') or coalesce(s.valid_until > now(), false))
    );
$$;

revoke execute on function public.get_inactive_accounts(integer) from public, anon, authenticated;
grant execute on function public.get_inactive_accounts(integer) to service_role;
