/**
 * Edge Function: delete-inactive-accounts
 *
 * Permanently deletes accounts that were inactive for 180 days and received both warnings
 * (ai-docs/implementation/inactive-accounts.md).
 *
 * Deploy (the cron job sends no JWT, only x-cron-secret):
 *   npx supabase functions deploy delete-inactive-accounts --no-verify-jwt
 *
 * Secrets: CRON_SECRET.
 * Optional:
 *   LIFECYCLE_DELETE_CAP   deletions per run (default 10)
 *   LIFECYCLE_EXEMPT_IDS   comma-separated user ids never deleted (shared with the warnings)
 *
 * Query parameters: ?delete=1 deletes. Without it (or with ?dry_run=1) nothing is changed.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DELETE_AFTER_DAYS, canDelete, type InactiveAccount } from './plan.ts';
import { readAll } from '../_shared/read-all.ts';

const DEFAULT_DELETE_CAP = 10;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req: Request) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret) return json({ error: 'Missing CRON_SECRET' }, 500);
  const digest = (s: string) => createHmac('sha256', 'delete-inactive-accounts').update(s).digest();
  if (!timingSafeEqual(digest(req.headers.get('x-cron-secret') ?? ''), digest(cronSecret))) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const params = new URL(req.url).searchParams;
  const dryRun = params.get('delete') !== '1' || params.get('dry_run') === '1';

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<
    string,
    string
  >;
  const serviceKey =
    secretKeys['default'] ??
    Object.values(secretKeys)[0] ??
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return json({ error: 'Missing Supabase env vars' }, 500);

  const supabase = createClient(supabaseUrl, serviceKey);
  const capSetting = Number.parseInt(Deno.env.get('LIFECYCLE_DELETE_CAP') ?? '', 10);
  const cap = Number.isFinite(capSetting) && capSetting >= 0 ? capSetting : DEFAULT_DELETE_CAP;
  const exempt = new Set(
    (Deno.env.get('LIFECYCLE_EXEMPT_IDS') ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  );

  // Returns null when the read fails, so nothing is deleted on bad data.
  const eligible = async (): Promise<InactiveAccount[] | null> => {
    const { data, error } = await readAll<InactiveAccount>((afterId, limit) => {
      const query = supabase.rpc('get_inactive_accounts', { p_min_days: DELETE_AFTER_DAYS });
      return (afterId ? query.gt('id', afterId) : query).order('id').limit(limit);
    });
    if (error) {
      console.error('[delete-inactive] read failed:', error.message);
      return null;
    }
    const now = new Date();
    return (data ?? []).filter((a) => !exempt.has(a.id) && canDelete(a, now));
  };

  const accounts = await eligible();
  if (!accounts) return json({ error: 'Read failed' }, 500);

  const batch = accounts.slice(0, cap).map((a) => a.id);

  if (dryRun) {
    return json({ ok: true, dry_run: true, eligible: accounts.length, would_delete: batch });
  }

  let deleted = 0;
  let skipped = 0;
  let failed = 0;

  for (const id of batch) {
    // Read again just before deleting: the user may have returned or subscribed.
    const current = await eligible();
    if (!current) {
      failed++;
      break;
    }
    if (!current.some((a) => a.id === id)) {
      skipped++;
      continue;
    }

    const { error } = await supabase.auth.admin.deleteUser(id);
    if (error) {
      console.error(`[delete-inactive] delete failed for user=${id}:`, error.message);
      failed++;
    } else {
      console.log(`[delete-inactive] deleted user=${id}`);
      deleted++;
    }
  }

  // A non-2xx status makes failures visible to monitoring.
  return json(
    { ok: failed === 0, dry_run: false, eligible: accounts.length, deleted, skipped, failed },
    failed === 0 ? 200 : 500
  );
});
