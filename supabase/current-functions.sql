
-- NOTE: Functions are not exported by Supabase's schema dump tool.
-- Manually maintained.

-- ── upsert_study_day ──────────────────────────────────────────────────────────
-- Increments the card count for a given user/day, inserting if absent.
-- Called from the client via supabase.rpc('upsert_study_day', { p_user_id, p_day }).
-- SET search_path = '' prevents search_path injection (Supabase linter 0011).
-- REVOKE on anon ensures only authenticated users can call this RPC.
-- Deployed via: Supabase Dashboard → SQL Editor

CREATE OR REPLACE FUNCTION public.upsert_study_day(p_user_id uuid, p_day date)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.study_days (user_id, day, cards)
  VALUES (p_user_id, p_day, 1)
  ON CONFLICT (user_id, day)
  DO UPDATE SET cards = public.study_days.cards + 1;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_study_day(uuid, date) FROM anon;

-- ── upsert_subscription_if_newer ─────────────────────────────────────────────
-- Applies a Lemon Squeezy subscription webhook event only if it's newer than
-- whatever is currently stored, guarding against out-of-order/retried
-- webhook deliveries overwriting newer state with stale data.
-- p_plan / p_billing_interval are nullable: pass NULL to leave the stored
-- value unchanged (used by branches like cancelled/paused/resumed that don't
-- intend to touch plan or billing_interval). p_valid_until has no such
-- preserve semantics — every caller always passes an explicit intended
-- value, including intentional NULL on subscription_expired.
-- Called from src/routes/api/lemon/webhook/+server.ts via
-- supabase.rpc('upsert_subscription_if_newer', { ... }).
-- SET search_path = '' prevents search_path injection (Supabase linter 0011).
-- Only service_role may call this: it's SECURITY DEFINER and takes p_user_id
-- as a raw parameter with no ownership check, so PUBLIC/anon/authenticated
-- are explicitly revoked and only service_role is granted EXECUTE.
-- Deployed via: Supabase Dashboard → SQL Editor (024, 025, 026, 027, 038)
-- 038 (celebrations.md): also maintains subscriptions.plus_since, the start of the current
-- continuous PAID Plus membership. Set on the first paid event, a trial turning paid, a comeback
-- after expiry, or a different Lemon Squeezy subscription id; kept on renewal, cancel, pause,
-- resume and plan change; NULL when the plan is free. Backfilled by scripts/backfill-plus-since.ts.

CREATE OR REPLACE FUNCTION public.upsert_subscription_if_newer(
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
RETURNS boolean  -- true if the write was applied, false if skipped as stale
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row_count integer := 0;
BEGIN
  INSERT INTO public.subscriptions (
    user_id, plan, status, billing_interval, valid_until,
    lemon_squeezy_subscription_id, lemon_squeezy_customer_id,
    lemon_squeezy_order_id, ls_event_at, plus_since
  )
  VALUES (
    p_user_id, COALESCE(p_plan, 'free'), p_status, p_billing_interval, p_valid_until,
    p_subscription_id, p_customer_id, p_order_id, p_event_at,
    CASE
      WHEN COALESCE(p_plan, 'free') = 'plus' AND p_status IN ('active', 'cancelled', 'past_due')
        THEN p_event_at
    END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    plan = COALESCE(p_plan, public.subscriptions.plan),
    status = p_status,
    billing_interval = COALESCE(p_billing_interval, public.subscriptions.billing_interval),
    valid_until = p_valid_until,
    lemon_squeezy_subscription_id = p_subscription_id,
    lemon_squeezy_customer_id = p_customer_id,
    lemon_squeezy_order_id = p_order_id,
    ls_event_at = p_event_at,
    plus_since = CASE
      -- Free (expired or unpaid): the continuous membership is over.
      WHEN COALESCE(p_plan, public.subscriptions.plan) = 'free' THEN NULL
      -- First paid event, a trial turning paid, a comeback after expiry, or a different
      -- Lemon Squeezy subscription: the clock starts at this event.
      WHEN public.subscriptions.plus_since IS NULL
        OR public.subscriptions.status IN ('trial', 'expired', 'inactive')
        OR public.subscriptions.lemon_squeezy_subscription_id IS DISTINCT FROM p_subscription_id
        THEN p_event_at
      -- Renewal, cancel, pause, resume, plan change: keep the clock.
      ELSE public.subscriptions.plus_since
    END
  WHERE
    public.subscriptions.ls_event_at IS NULL
    OR public.subscriptions.ls_event_at < p_event_at;

  GET DIAGNOSTICS v_row_count = ROW_COUNT;
  RETURN v_row_count > 0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_subscription_if_newer
  (uuid, text, text, text, timestamptz, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.upsert_subscription_if_newer
  (uuid, text, text, text, timestamptz, text, text, text, timestamptz)
  TO service_role;

-- ── start_trial ───────────────────────────────────────────────────────────────
-- Starts the 30-day Plus trial (plan 'plus', status 'trial', valid_until = now + p_days)
-- and returns the end date, or NULL when the email or the account is not allowed a trial.
-- p_email_key is an HMAC-SHA-256 of the normalised email (src/lib/server/trial-email.ts),
-- stored in trial_claims, which has no user_id so a claim survives account deletion.
-- The claim is made first and given back if the account is not eligible (had a trial,
-- has paid, or is Plus right now: the same rule as hooks.server.ts).
-- Called from POST /api/trial/start with the service role client.
-- SET search_path = '' prevents search_path injection (Supabase linter 0011).
-- Only service_role may call it: SECURITY DEFINER with a raw p_user_id parameter.
-- Deployed via: Supabase Dashboard → SQL Editor (034)

CREATE OR REPLACE FUNCTION public.start_trial(
  p_user_id uuid,
  p_email_key text,
  p_days int DEFAULT 30
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ends timestamptz;
  v_claimed text;
BEGIN
  INSERT INTO public.trial_claims (email_key) VALUES (p_email_key)
  ON CONFLICT (email_key) DO NOTHING
  RETURNING email_key INTO v_claimed;
  IF v_claimed IS NULL THEN
    RETURN NULL;  -- this email already had a trial
  END IF;

  INSERT INTO public.subscriptions (user_id, plan, status, valid_until, trial_started_at)
  VALUES (p_user_id, 'plus', 'trial', now() + make_interval(days => p_days), now())
  ON CONFLICT (user_id) DO UPDATE SET
    plan = 'plus',
    status = 'trial',
    valid_until = now() + make_interval(days => p_days),
    trial_started_at = now()
  WHERE public.subscriptions.trial_started_at IS NULL            -- never had a trial
    AND public.subscriptions.lemon_squeezy_subscription_id IS NULL -- never paid
    AND NOT (public.subscriptions.plan = 'plus'                  -- not Plus right now
             AND (public.subscriptions.status = 'active'
                  OR coalesce(public.subscriptions.valid_until > now(), false)))
  RETURNING valid_until INTO v_ends;

  IF v_ends IS NULL THEN
    DELETE FROM public.trial_claims WHERE email_key = p_email_key;
  END IF;
  RETURN v_ends;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.start_trial(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_trial(uuid, text, int) TO service_role;

-- ── get_welcome_sequence_candidates ──────────────────────────────────────────
-- Returns users who signed up ~24 hours ago and haven't received a welcome
-- sequence email yet. Called by the welcome-sequence Edge Function / cron.
-- Internal only — not callable by end users.
-- SET search_path = '' prevents search_path injection (Supabase linter 0011).
-- REVOKE on anon + authenticated locks it down (Supabase linter 0028/0029).

CREATE OR REPLACE FUNCTION public.get_welcome_sequence_candidates()
RETURNS TABLE (id uuid, email text, created_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, u.email, u.created_at
  FROM auth.users u
  WHERE u.created_at >= now() - interval '25 hours'
    AND u.created_at <= now() - interval '23 hours'
    AND u.email_confirmed_at IS NOT NULL
    AND u.email IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.email_log el
      WHERE el.user_id = u.id
        AND el.email_type = 'welcome_sequence'
    );
$$;

REVOKE EXECUTE ON FUNCTION public.get_welcome_sequence_candidates() FROM anon;
REVOKE EXECUTE ON FUNCTION public.get_welcome_sequence_candidates() FROM authenticated;

-- ── get_emails_for_users ──────────────────────────────────────────────────────
-- Used by send-push-reminders (migration 035). Email address, account age and
-- last study day (NULL = never studied) for a set of users. Service role only.
CREATE OR REPLACE FUNCTION public.get_emails_for_users(p_ids uuid[])
RETURNS TABLE (id uuid, email text, created_at timestamptz, last_study_day date)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    u.id,
    u.email::text,
    u.created_at,
    (SELECT max(sd.day) FROM public.study_days sd WHERE sd.user_id = u.id)
  FROM auth.users u
  WHERE u.id = ANY(p_ids)
    AND u.email IS NOT NULL;
$$;

REVOKE EXECUTE ON FUNCTION public.get_emails_for_users(uuid[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_emails_for_users(uuid[]) TO service_role;

-- ── pg_cron: send-push-reminders ──────────────────────────────────────────────
-- Calls the send-push-reminders Edge Function daily at 19:00 UTC (21:00 Oslo).
-- Set up via: Supabase Dashboard → Integrations → Cron → Edit
-- JWT verification is OFF on the Edge Function (Settings → Verify JWT: off),
-- The function itself requires the CRON_SECRET in an x-cron-secret header and only
-- sends when the URL has ?send=1 (otherwise it is a dry run).
--
-- To update: paste the command from ./current-cron-push-notification.sql into the
-- cron job's command field in the dashboard, replacing <CRON_SECRET> with the real
-- value. Never commit the real value; the placeholder below must stay a placeholder.

SELECT cron.schedule(
  'send-push-reminders',
  '0 19 * * *',
  $$
    SELECT net.http_post(
      url    := 'https://yyohrwgwoubvwjhwnaec.supabase.co/functions/v1/send-push-reminders?send=1',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', '<CRON_SECRET>'
      ),
      body    := '{}'::jsonb
    );
  $$
);

-- ── pg_cron: cleanup-trial-claims ─────────────────────────────────────────────
-- Deletes trial claims older than 12 months (free-trial.md, decision 10), so the email
-- hash is not kept for ever. The account's own trial_started_at stays on its
-- subscriptions row, so only a NEW account with the same email can get another trial.
-- Runs monthly, on the 1st at 04:00 UTC.
--
-- To deploy: Supabase Dashboard → Integrations → Cron → + New cron job
--   Name:     cleanup-trial-claims
--   Schedule: 0 4 1 * *
--   Command:  paste the DELETE statement below

SELECT cron.schedule(
  'cleanup-trial-claims',
  '0 4 1 * *',
  $$
    DELETE FROM public.trial_claims
    WHERE claimed_at < now() - interval '12 months';
  $$
);

-- ── pg_cron: cleanup-unconfirmed-users ────────────────────────────────────────
-- Deletes auth.users rows where the email was never confirmed after 7 days.
-- Runs daily at 03:00 UTC (05:00 Oslo) — quiet hours, low traffic.
-- All dependent public.* rows (profiles, subscriptions, study_days, etc.)
-- are removed automatically via ON DELETE CASCADE.
-- See also: ./cleanup-unconfirmed-users.sql
--
-- To deploy: Supabase Dashboard → Integrations → Cron → + New cron job
--   Name:     cleanup-unconfirmed-users
--   Schedule: 0 3 * * *
--   Command:  paste the DELETE statement below

SELECT cron.schedule(
  'cleanup-unconfirmed-users',
  '0 3 * * *',
  $$
    DELETE FROM auth.users
    WHERE email_confirmed_at IS NULL
      AND created_at < now() - INTERVAL '7 days';
  $$
);
