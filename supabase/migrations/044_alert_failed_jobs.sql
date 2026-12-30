-- Migration 044: email an alert when a scheduled Edge Function call fails.
--
-- Runs inside the database (pg_cron + pg_net), so it does not depend on the Edge Functions
-- or their secrets. pg_net keeps responses for 6 hours by default and does not record the
-- URL, so the check runs at 20:00 UTC, after the 18:00 and 19:00 jobs.
--
-- Needs three Vault secrets (create them in the SQL Editor, never in a file):
--   alert_resend_api_key, alert_email_from, alert_email_to
--
-- Test: select public.alert_failed_jobs(true);   -- sends a test email
--
-- Run in: Supabase Dashboard -> SQL Editor.

create or replace function public.alert_failed_jobs(p_test boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_from text;
  v_to text;
  v_count integer;
  v_details text;
begin
  select
    max(decrypted_secret) filter (where name = 'alert_resend_api_key'),
    max(decrypted_secret) filter (where name = 'alert_email_from'),
    max(decrypted_secret) filter (where name = 'alert_email_to')
  into v_key, v_from, v_to
  from vault.decrypted_secrets;

  if v_key is null or v_from is null or v_to is null then
    raise exception 'alert_failed_jobs: a Vault secret is missing';
  end if;

  select
    count(*),
    string_agg(
      format(
        '%s UTC | status %s | %s',
        to_char(r.created at time zone 'UTC', 'YYYY-MM-DD HH24:MI'),
        coalesce(r.status_code::text, 'none'),
        left(coalesce(r.error_msg, r.content, ''), 300)
      ),
      E'\n' order by r.created
    )
  into v_count, v_details
  from net._http_response r
  where r.created > now() - interval '6 hours'
    and (
      r.status_code is null
      or r.status_code >= 300
      or r.timed_out
      -- The send functions answer 200 even when some emails failed.
      or r.content ~ '"(email_)?failed":\s*[1-9]'
      -- send-push-reminders skips every email, still with 200, if it cannot read email_log.
      or r.content ~ '"email_log_readable":\s*false'
    );

  if v_count = 0 and not p_test then
    return 0;
  end if;

  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_key,
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'from', v_from,
      'to', v_to,
      'subject',
        case when p_test then 'Norskeord alert test'
             else format('Norskeord: %s failed scheduled call(s)', v_count) end,
      'text', coalesce(v_details, 'No failures in the last 6 hours.')
    )
  );

  return v_count;
end;
$$;

revoke execute on function public.alert_failed_jobs(boolean) from public, anon, authenticated, service_role;

-- The send functions reply only after the last email, so give the calls time to finish.
-- Otherwise a slow run is recorded as timed out and raises a false alert.
select cron.alter_job(
  job_id := jobid,
  command := regexp_replace(command, '(\mbody\s*:=)', 'timeout_milliseconds := 60000, \1')
)
from cron.job
where command like '%/functions/v1/send-%'
  and command not like '%timeout_milliseconds%';

-- cron.schedule with an existing name updates that job.
select cron.schedule('alert-failed-jobs', '0 20 * * *', 'select public.alert_failed_jobs();');
