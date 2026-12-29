import { describe, it, expect } from 'vitest';
import {
  planWarnings,
  type InactiveAccount
} from '../../../supabase/functions/send-deletion-warnings/plan.ts';

const now = new Date('2027-07-01T18:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();

function account(overrides: Partial<InactiveAccount> = {}): InactiveAccount {
  return {
    id: 'a',
    email: 'a@example.com',
    last_seen_at: daysAgo(160),
    warned_30_at: null,
    warned_7_at: null,
    ...overrides
  };
}

describe('planWarnings', () => {
  it('sends the first warning with 30 days notice, even to a long-inactive account', () => {
    const [warning] = planWarnings([account({ last_seen_at: daysAgo(400) })], now, 10);
    expect(warning.type).toBe('delete_warn_30');
    expect(warning.deletionDate).toBe('2027-08-01');
  });

  it('skips accounts inactive for less than 150 days', () => {
    expect(planWarnings([account({ last_seen_at: daysAgo(149) })], now, 10)).toEqual([]);
  });

  it('sends the final warning 23 days after the first, not before', () => {
    const early = account({ last_seen_at: daysAgo(180), warned_30_at: daysAgo(22) });
    const due = account({ last_seen_at: daysAgo(180), warned_30_at: daysAgo(23) });
    expect(planWarnings([early], now, 10)).toEqual([]);
    expect(planWarnings([due], now, 10)[0].type).toBe('delete_warn_7');
  });

  it('sends nothing after the final warning', () => {
    const done = account({
      last_seen_at: daysAgo(200),
      warned_30_at: daysAgo(30),
      warned_7_at: daysAgo(7)
    });
    expect(planWarnings([done], now, 10)).toEqual([]);
  });

  it('starts again when the warnings are older than the last visit', () => {
    const returned = account({ warned_30_at: daysAgo(400), warned_7_at: daysAgo(377) });
    expect(planWarnings([returned], now, 10)[0].type).toBe('delete_warn_30');
  });

  it('puts final warnings first and respects the limit', () => {
    const list = [
      account({ id: 'first', last_seen_at: daysAgo(300) }),
      account({ id: 'final', last_seen_at: daysAgo(180), warned_30_at: daysAgo(25) })
    ];
    expect(planWarnings(list, now, 1).map((w) => w.userId)).toEqual(['final']);
  });
});
