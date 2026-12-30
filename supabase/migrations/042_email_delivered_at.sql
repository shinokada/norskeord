-- Migration 042: a warning counts only once the email provider has accepted it
-- (ai-docs/implementation/inactive-accounts.md).
--
-- email_log.sent_at is set when a send is claimed. delivered_at is set after Resend accepts
-- the email. A claim without delivered_at is unfinished and is retried.
--
-- Run BEFORE redeploying send-deletion-warnings, in: Supabase Dashboard -> SQL Editor.

alter table public.email_log add column if not exists delivered_at timestamptz;

-- Warnings logged before this migration were delivered.
update public.email_log
set delivered_at = sent_at
where email_type in ('delete_warn_30', 'delete_warn_7') and delivered_at is null;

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
