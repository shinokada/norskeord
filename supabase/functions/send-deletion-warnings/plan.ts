/**
 * Decides who gets which deletion warning (ai-docs/implementation/inactive-accounts.md).
 * Pure: no Deno or network imports, so it can be tested with Vitest.
 */

export const FIRST_WARNING_DAY = 150;
/** Days from the first warning to the earliest deletion date. */
const FIRST_NOTICE_DAYS = 30;
/** Days from the final warning to the earliest deletion date. */
const FINAL_NOTICE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InactiveAccount {
  id: string;
  email: string;
  last_seen_at: string;
  warned_30_at: string | null;
  warned_7_at: string | null;
}

export type WarningType = 'delete_warn_30' | 'delete_warn_7';

export interface Warning {
  userId: string;
  email: string;
  type: WarningType;
  lastSeenAt: string;
  /** "YYYY-MM-DD" (UTC). The account is deleted on or after this day. */
  deletionDate: string;
}

/** Rounded up to the next UTC day, so "on or after" never gives less notice than promised. */
function deletionDay(now: Date, noticeDays: number): string {
  const earliest = now.getTime() + noticeDays * DAY_MS;
  return new Date(Math.ceil(earliest / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/** A warning sent before the user's last visit belongs to an earlier lapse. */
function sentSinceLastVisit(sentAt: string | null, lastSeenAt: string): number | null {
  if (!sentAt) return null;
  const sent = Date.parse(sentAt);
  return sent > Date.parse(lastSeenAt) ? sent : null;
}

/** Final warnings first, then the longest inactive, cut to `limit`. */
export function planWarnings(accounts: InactiveAccount[], now: Date, limit: number): Warning[] {
  const warnings: Warning[] = [];

  for (const account of accounts) {
    const inactiveDays = (now.getTime() - Date.parse(account.last_seen_at)) / DAY_MS;
    if (inactiveDays < FIRST_WARNING_DAY) continue;

    const first = sentSinceLastVisit(account.warned_30_at, account.last_seen_at);
    const final = sentSinceLastVisit(account.warned_7_at, account.last_seen_at);
    if (final !== null) continue;

    let type: WarningType;
    let noticeDays: number;
    if (first === null) {
      type = 'delete_warn_30';
      noticeDays = FIRST_NOTICE_DAYS;
    } else {
      // Compare whole UTC days, so a run a few seconds early does not slip a day.
      const daysSinceFirst = Math.floor(now.getTime() / DAY_MS) - Math.floor(first / DAY_MS);
      if (daysSinceFirst < FIRST_NOTICE_DAYS - FINAL_NOTICE_DAYS) continue;
      type = 'delete_warn_7';
      noticeDays = FINAL_NOTICE_DAYS;
    }

    warnings.push({
      userId: account.id,
      email: account.email,
      type,
      lastSeenAt: account.last_seen_at,
      deletionDate: deletionDay(now, noticeDays)
    });
  }

  warnings.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'delete_warn_7' ? -1 : 1;
    return Date.parse(a.lastSeenAt) - Date.parse(b.lastSeenAt);
  });

  return warnings.slice(0, Math.max(0, limit));
}
