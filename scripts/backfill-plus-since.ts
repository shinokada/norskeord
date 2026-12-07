/**
 * backfill-plus-since.ts
 *
 * One-off backfill for migration 038 (ai-docs/implementation/celebrations.md, decision 11).
 * Sets subscriptions.plus_since for existing paying members from the `created_at` of their
 * Lemon Squeezy subscription, so a member who joined long ago does not start at day 0.
 *
 * Which rows: plan 'plus', status active / cancelled / past_due, with a Lemon Squeezy
 * subscription id (trial rows have none, so they are never touched).
 *
 * Rule per row, comparing Lemon Squeezy's created_at with the stored plus_since:
 *   - plus_since is NULL, or later than created_at  -> set it to created_at
 *     (a webhook that arrived after migration 038 may have stamped a renewal date; the
 *      earlier real start wins)
 *   - plus_since is already equal or earlier        -> leave it
 *   - Lemon Squeezy says the subscription is expired, or cannot find it -> report, leave it
 *
 * Dry run by default: prints one line per row and writes nothing. Pass --write to apply.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/backfill-plus-since.ts           # dry run
 *   npx tsx --env-file=.env scripts/backfill-plus-since.ts --write   # apply
 *
 * Env vars required:
 *   PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   LEMONSQUEEZY_API_KEY      (Lemon Squeezy dashboard -> Settings -> API; a read-only use)
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const lsKey = process.env.LEMONSQUEEZY_API_KEY;

if (!supabaseUrl || !serviceKey || !lsKey) {
  console.error(
    'Missing env: PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and LEMONSQUEEZY_API_KEY are required.'
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey);
const shouldWrite = process.argv.includes('--write');

interface SubscriptionRow {
  user_id: string;
  status: string;
  plus_since: string | null;
  lemon_squeezy_subscription_id: string;
}

const PAGE_SIZE = 500;
// Lemon Squeezy allows 300 requests a minute; stay well under it.
const DELAY_MS = 400;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadRows(): Promise<SubscriptionRow[]> {
  const rows: SubscriptionRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('subscriptions')
      .select('user_id, status, plus_since, lemon_squeezy_subscription_id')
      .eq('plan', 'plus')
      .in('status', ['active', 'cancelled', 'past_due'])
      .not('lemon_squeezy_subscription_id', 'is', null)
      .order('user_id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`subscriptions select failed: ${error.message}`);
    rows.push(...(data as SubscriptionRow[]));
    if (data.length < PAGE_SIZE) return rows;
  }
}

type LsResult =
  | { kind: 'ok'; createdAt: string; status: string }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

async function fetchLsSubscription(id: string): Promise<LsResult> {
  const res = await fetch(
    `https://api.lemonsqueezy.com/v1/subscriptions/${encodeURIComponent(id)}`,
    {
      headers: { Accept: 'application/vnd.api+json', Authorization: `Bearer ${lsKey}` }
    }
  );
  if (res.status === 404) return { kind: 'not-found' };
  if (!res.ok) return { kind: 'error', message: `HTTP ${res.status}` };
  const json = (await res.json()) as {
    data?: { attributes?: { created_at?: string; status?: string } };
  };
  const attrs = json.data?.attributes;
  if (!attrs?.created_at || Number.isNaN(new Date(attrs.created_at).getTime())) {
    return { kind: 'error', message: 'no valid created_at in the response' };
  }
  return { kind: 'ok', createdAt: attrs.created_at, status: attrs.status ?? 'unknown' };
}

async function main() {
  const rows = await loadRows();
  if (rows.length === 0) {
    console.log('No paying members found.');
    return;
  }
  console.log(`${rows.length} paying row(s). Mode: ${shouldWrite ? 'WRITE' : 'dry run'}\n`);

  const counts = { set: 0, keep: 0, skipped: 0, failed: 0 };

  for (const row of rows) {
    const label = `${row.user_id}  sub ${row.lemon_squeezy_subscription_id}  (${row.status})`;
    const ls = await fetchLsSubscription(row.lemon_squeezy_subscription_id);
    await sleep(DELAY_MS);

    if (ls.kind === 'error') {
      console.log(`[err ] ${label}: ${ls.message}`);
      counts.failed++;
      continue;
    }
    if (ls.kind === 'not-found' || ls.status === 'expired') {
      const why =
        ls.kind === 'not-found' ? 'not found in Lemon Squeezy' : 'expired in Lemon Squeezy';
      console.log(`[skip] ${label}: ${why}`);
      counts.skipped++;
      continue;
    }

    const createdAt = new Date(ls.createdAt).toISOString();
    const stored = row.plus_since ? new Date(row.plus_since).toISOString() : null;
    if (stored && stored <= createdAt) {
      console.log(
        `[keep] ${label}: plus_since ${stored} is not later than created_at ${createdAt}`
      );
      counts.keep++;
      continue;
    }

    console.log(`[set ] ${label}: ${stored ?? 'NULL'} -> ${createdAt}`);
    if (shouldWrite) {
      const { error } = await supabase
        .from('subscriptions')
        .update({ plus_since: createdAt })
        .eq('user_id', row.user_id)
        .eq('lemon_squeezy_subscription_id', row.lemon_squeezy_subscription_id);
      if (error) {
        console.log(`[err ] ${label}: update failed: ${error.message}`);
        counts.failed++;
        continue;
      }
    }
    counts.set++;
  }

  console.log(
    `\n${shouldWrite ? 'Done' : 'Dry run'}. set ${counts.set}, keep ${counts.keep}, ` +
      `skipped ${counts.skipped}, failed ${counts.failed}.`
  );
  if (!shouldWrite) console.log('Nothing written. Re-run with --write to apply.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
