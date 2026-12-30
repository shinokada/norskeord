/**
 * Decides which inactive accounts may be deleted (ai-docs/implementation/inactive-accounts.md).
 * Pure: no Deno or network imports, so it can be tested with Vitest.
 */

export const DELETE_AFTER_DAYS = 180;
/** Days of notice each warning promises. */
const FIRST_NOTICE_DAYS = 30;
const FINAL_NOTICE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InactiveAccount {
  id: string;
  last_seen_at: string;
  /** When the provider accepted each warning; null if never delivered. */
  warned_30_at: string | null;
  warned_7_at: string | null;
}

/** The start of the UTC day a warning named: rounded up, as send-deletion-warnings does. */
function promisedDay(sentAt: number, noticeDays: number): number {
  return Math.ceil((sentAt + noticeDays * DAY_MS) / DAY_MS) * DAY_MS;
}

/**
 * True only when the account is inactive long enough, both warnings were delivered
 * since the last visit, and both promised dates have arrived.
 */
export function canDelete(account: InactiveAccount, now: Date): boolean {
  const lastSeen = Date.parse(account.last_seen_at);
  // Comparisons with NaN are false, so an unreadable date never deletes.
  if (!(now.getTime() - lastSeen >= DELETE_AFTER_DAYS * DAY_MS)) return false;
  if (!account.warned_30_at || !account.warned_7_at) return false;

  const first = Date.parse(account.warned_30_at);
  const final = Date.parse(account.warned_7_at);
  if (!(first > lastSeen && final > first)) return false;

  return (
    now.getTime() >= promisedDay(first, FIRST_NOTICE_DAYS) &&
    now.getTime() >= promisedDay(final, FINAL_NOTICE_DAYS)
  );
}
