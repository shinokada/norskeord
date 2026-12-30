-- Migration 043: never treat an account with a live billing subscription as inactive
-- (ai-docs/implementation/inactive-accounts.md).
--
-- The webhook stores an unpaid subscription as plan = 'free', status = 'past_due'. It still
-- exists in Lemon Squeezy, so 'active' and 'past_due' are exempt whatever the plan.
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
    (select max(e.delivered_at) from public.email_log e
      where e.user_id = u.id and e.email_type = 'delete_warn_30'),
    (select max(e.delivered_at) from public.email_log e
      where e.user_id = u.id and e.email_type = 'delete_warn_7')
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.last_seen_at <= now() - make_interval(days => p_min_days)
    and u.email is not null
    and not exists (
      -- Exempt: a subscription that can still bill, or Plus paid ahead (including trials).
      -- Lapsed cancellations and expired trials are not exempt.
      select 1 from public.subscriptions s
      where s.user_id = u.id
        and (
          s.status in ('active', 'past_due')
          or (s.plan = 'plus' and coalesce(s.valid_until > now(), false))
        )
    );
$$;

revoke execute on function public.get_inactive_accounts(integer) from public, anon, authenticated;
grant execute on function public.get_inactive_accounts(integer) to service_role;
