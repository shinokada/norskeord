/**
 * Edge Function: send-deletion-warnings
 *
 * Emails accounts that are about to be deleted for inactivity
 * (ai-docs/implementation/inactive-accounts.md). It deletes nothing.
 *
 * Deploy (the cron job sends no JWT, only x-cron-secret):
 *   npx supabase functions deploy send-deletion-warnings --no-verify-jwt
 *
 * Schedule before send-push-reminders, so warnings get the email budget first:
 *   0 18 * * *
 *
 * Secrets: RESEND_API_KEY, EMAIL_FROM, APP_URL, CRON_SECRET (shared with send-push-reminders).
 * Optional:
 *   EMAIL_DAILY_BUDGET     all logged emails per day (default 60)
 *   LIFECYCLE_DAILY_CAP    warnings per run (default 20)
 *   LIFECYCLE_EXEMPT_IDS   comma-separated user ids never warned (admin and test accounts)
 *
 * Query parameters: ?send=1 sends. Without it (or with ?dry_run=1) nothing is sent or written.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { Resend } from 'npm:resend';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { FIRST_WARNING_DAY, planWarnings, type InactiveAccount, type Warning } from './plan.ts';
import { readAll } from '../_shared/read-all.ts';

const DEFAULT_EMAIL_DAILY_BUDGET = 60;
const DEFAULT_LIFECYCLE_DAILY_CAP = 20;
/** A claim still undelivered after this long belongs to a run that stopped. */
const STALE_CLAIM_MS = 60 * 60 * 1000;

function readCount(name: string, fallback: number): number {
  const n = Number.parseInt(Deno.env.get(name) ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function subject(warning: Warning): string {
  return warning.type === 'delete_warn_7'
    ? 'Final notice: your Norskeord account will be deleted'
    : 'Your inactive Norskeord account';
}

function buildEmail(warning: Warning, appUrl: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<body style="font-family:sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;padding:24px 16px">
  <h1 style="font-size:20px">Inactive account notice</h1>
  <p style="font-size:15px;line-height:1.6">
    You have not used your Norskeord account for a long time. On or after
    <strong>${warning.deletionDate}</strong> (UTC), we will delete the account and all saved
    learning progress.
  </p>
  <p style="font-size:15px;line-height:1.6">
    To keep them, open <a href="${appUrl}">Norskeord</a> while signed in before that date.
  </p>
</body>
</html>`;
}

Deno.serve(async (req: Request) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret) return json({ error: 'Missing CRON_SECRET' }, 500);
  const digest = (s: string) => createHmac('sha256', 'send-deletion-warnings').update(s).digest();
  if (!timingSafeEqual(digest(req.headers.get('x-cron-secret') ?? ''), digest(cronSecret))) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const params = new URL(req.url).searchParams;
  const dryRun = params.get('send') !== '1' || params.get('dry_run') === '1';

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  // Prefer the secret key named "default", then any other, then the legacy service role key.
  const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<
    string,
    string
  >;
  const serviceKey =
    secretKeys['default'] ??
    Object.values(secretKeys)[0] ??
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const emailFrom = Deno.env.get('EMAIL_FROM');
  const appUrl = Deno.env.get('APP_URL');
  if (!supabaseUrl || !serviceKey || !resendKey || !emailFrom || !appUrl) {
    // Names only: never return or log the values.
    const missing = Object.entries({
      SUPABASE_URL: supabaseUrl,
      SUPABASE_SECRET_KEYS: serviceKey,
      RESEND_API_KEY: resendKey,
      EMAIL_FROM: emailFrom,
      APP_URL: appUrl
    })
      .filter(([, value]) => !value)
      .map(([name]) => name);
    return json({ error: 'Missing env vars', missing }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const todayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const budget = readCount('EMAIL_DAILY_BUDGET', DEFAULT_EMAIL_DAILY_BUDGET);
  const cap = readCount('LIFECYCLE_DAILY_CAP', DEFAULT_LIFECYCLE_DAILY_CAP);
  const exempt = new Set(
    (Deno.env.get('LIFECYCLE_EXEMPT_IDS') ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  );

  const countToday = () =>
    supabase
      .from('email_log')
      .select('id', { count: 'exact', head: true })
      .gte('sent_at', todayStart);

  const [accountsRes, countRes] = await Promise.all([
    readAll<InactiveAccount>((afterId, limit) => {
      const query = supabase.rpc('get_inactive_accounts', { p_min_days: FIRST_WARNING_DAY });
      return (afterId ? query.gt('id', afterId) : query).order('id').limit(limit);
    }),
    countToday()
  ]);

  // Fail closed: without the accounts or today's count, send nothing.
  if (accountsRes.error || countRes.error || countRes.count === null) {
    console.error(
      '[deletion-warnings] read failed:',
      accountsRes.error?.message ?? countRes.error?.message ?? 'no count returned'
    );
    return json({ error: 'Read failed' }, 500);
  }

  const accounts = (accountsRes.data ?? []).filter((a) => !exempt.has(a.id));
  const limit = Math.min(cap, Math.max(0, budget - countRes.count));
  const warnings = planWarnings(accounts, new Date(), limit);

  const summary = {
    dry_run: dryRun,
    inactive_accounts: accounts.length,
    first_warnings: warnings.filter((w) => w.type === 'delete_warn_30').length,
    final_warnings: warnings.filter((w) => w.type === 'delete_warn_7').length
  };

  if (dryRun) return json({ ok: true, ...summary });

  const resend = new Resend(resendKey);
  let sent = 0;
  let failed = 0;

  for (const warning of warnings) {
    // Rows from an earlier lapse would block the once-per-type unique index.
    const { error: oldError } = await supabase
      .from('email_log')
      .delete()
      .eq('user_id', warning.userId)
      .in('email_type', ['delete_warn_30', 'delete_warn_7'])
      .lt('sent_at', warning.lastSeenAt);

    // So would a claim from a run that stopped before the email was accepted.
    const { error: staleError } = await supabase
      .from('email_log')
      .delete()
      .eq('user_id', warning.userId)
      .eq('email_type', warning.type)
      .is('delivered_at', null)
      .lt('sent_at', new Date(Date.now() - STALE_CLAIM_MS).toISOString());

    const clearError = oldError ?? staleError;

    // Claim before sending, so overlapping runs cannot email anyone twice.
    const { data: claim, error: claimError } = clearError
      ? { data: null, error: clearError }
      : await supabase
          .from('email_log')
          .insert({ user_id: warning.userId, email_type: warning.type })
          .select('id')
          .single();

    if (claimError || !claim) {
      console.error(
        `[deletion-warnings] could not claim for user=${warning.userId}:`,
        claimError?.message ?? 'no row returned'
      );
      failed++;
      continue;
    }

    const release = async () => {
      const { error } = await supabase.from('email_log').delete().eq('id', claim.id);
      if (error) {
        // A row left behind would count as a warning that was never sent.
        console.error(
          `[deletion-warnings] RELEASE FAILED, delete email_log row ${claim.id}:`,
          error.message
        );
      }
    };

    const { count, error: recountError } = await countToday();
    if (recountError || count === null || count > budget) {
      await release();
      break;
    }

    const { error: sendError } = await resend.emails.send(
      {
        from: emailFrom,
        to: warning.email,
        subject: subject(warning),
        html: buildEmail(warning, appUrl)
      },
      // A retry with the same content is not sent twice while Resend still holds the key.
      { idempotencyKey: `${warning.type}/${warning.userId}/${warning.deletionDate}` }
    );

    if (sendError) {
      console.error(
        `[deletion-warnings] email failed for user=${warning.userId}:`,
        sendError.message
      );
      await release();
      failed++;
    } else {
      sent++;
      const { error: markError } = await supabase
        .from('email_log')
        .update({ delivered_at: new Date().toISOString() })
        .eq('id', claim.id);
      if (markError) {
        // The claim goes stale and the warning is sent again on a later run.
        console.error(
          `[deletion-warnings] sent but not marked, email_log row ${claim.id}:`,
          markError.message
        );
      }
    }

    await new Promise((r) => setTimeout(r, 600));
  }

  return json({ ok: true, ...summary, sent, failed });
});
