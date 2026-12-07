-- Migration 038: celebrations (ai-docs/implementation/celebrations.md, Phase 1).
--
-- 1. profiles.last_streak_milestone / last_plus_milestone: the highest milestone already shown to
--    the learner in the current streak / current Plus membership. 0 = none. Written by
--    POST /api/celebrations (Phase 3); reset lazily when a streak breaks or the Plus clock restarts.
-- 2. subscriptions.plus_since: when the current continuous PAID Plus membership began.
--    - NULL for free users, for a free trial (status 'trial') and after the subscription expired.
--    - Set by upsert_subscription_if_newer (below) from the Lemon Squeezy event time.
--    - Kept on renewal, cancel, pause, resume and a plan change (the subscription id is the same).
--    - Restarted when the subscription id changes, or when the row was a trial / expired / inactive.
--    - Cleared when the plan becomes 'free' (expired, or unpaid).
--
-- Existing paying members get plus_since = NULL here. Run scripts/backfill-plus-since.ts right
-- after this migration to fill it from Lemon Squeezy. Until then, the next webhook event for such
-- a member stamps plus_since with that event's time; the script overwrites it when Lemon
-- Squeezy's created_at is earlier.
--
-- Safe to run before the app code that reads these columns is deployed: nothing reads them yet,
-- and hooks.server.ts must never select plus_since (it fails closed: a missing column would make
-- every paying user look free). Run in: Supabase Dashboard -> SQL Editor.

alter table public.profiles
  add column if not exists last_streak_milestone integer not null default 0
    check (last_streak_milestone >= 0),
  add column if not exists last_plus_milestone integer not null default 0
    check (last_plus_milestone >= 0);

comment on column public.profiles.last_streak_milestone is
  'Highest study-streak milestone (days) already celebrated in the current streak. 0 = none.';
comment on column public.profiles.last_plus_milestone is
  'Highest Plus-membership milestone (days) already celebrated. 0 = none.';

alter table public.subscriptions
  add column if not exists plus_since timestamptz;

comment on column public.subscriptions.plus_since is
  'Start of the current continuous paid Plus membership. NULL for free, trial and expired.';

-- ── upsert_subscription_if_newer ─────────────────────────────────────────────
-- Same signature, grants and stale-event guard as before (024 to 027); only plus_since is new.

create or replace function public.upsert_subscription_if_newer(
  p_user_id uuid,
  p_plan text,
  p_status text,
  p_billing_interval text,
  p_valid_until timestamptz,
  p_subscription_id text,
  p_customer_id text,
  p_order_id text,
  p_event_at timestamptz
)
returns boolean  -- true if the write was applied, false if skipped as stale
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row_count integer := 0;
begin
  insert into public.subscriptions (
    user_id, plan, status, billing_interval, valid_until,
    lemon_squeezy_subscription_id, lemon_squeezy_customer_id,
    lemon_squeezy_order_id, ls_event_at, plus_since
  )
  values (
    p_user_id, coalesce(p_plan, 'free'), p_status, p_billing_interval, p_valid_until,
    p_subscription_id, p_customer_id, p_order_id, p_event_at,
    case
      when coalesce(p_plan, 'free') = 'plus' and p_status in ('active', 'cancelled', 'past_due')
        then p_event_at
    end
  )
  on conflict (user_id) do update set
    plan = coalesce(p_plan, public.subscriptions.plan),
    status = p_status,
    billing_interval = coalesce(p_billing_interval, public.subscriptions.billing_interval),
    valid_until = p_valid_until,
    lemon_squeezy_subscription_id = p_subscription_id,
    lemon_squeezy_customer_id = p_customer_id,
    lemon_squeezy_order_id = p_order_id,
    ls_event_at = p_event_at,
    plus_since = case
      -- Free (expired or unpaid): the continuous membership is over.
      when coalesce(p_plan, public.subscriptions.plan) = 'free' then null
      -- First paid event, a trial turning paid, a comeback after expiry, or a different
      -- Lemon Squeezy subscription: the clock starts at this event.
      when public.subscriptions.plus_since is null
        or public.subscriptions.status in ('trial', 'expired', 'inactive')
        or public.subscriptions.lemon_squeezy_subscription_id is distinct from p_subscription_id
        then p_event_at
      -- Renewal, cancel, pause, resume, plan change: keep the clock.
      else public.subscriptions.plus_since
    end
  where
    public.subscriptions.ls_event_at is null
    or public.subscriptions.ls_event_at < p_event_at;

  get diagnostics v_row_count = row_count;
  return v_row_count > 0;
end;
$$;

revoke execute on function public.upsert_subscription_if_newer
  (uuid, text, text, text, timestamptz, text, text, text, timestamptz)
  from public, anon, authenticated;

grant execute on function public.upsert_subscription_if_newer
  (uuid, text, text, text, timestamptz, text, text, text, timestamptz)
  to service_role;
