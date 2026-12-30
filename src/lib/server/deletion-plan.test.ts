import { describe, it, expect } from 'vitest';
import {
  canDelete,
  type InactiveAccount
} from '../../../supabase/functions/delete-inactive-accounts/plan.ts';

const now = new Date('2027-07-01T17:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();

function account(overrides: Partial<InactiveAccount> = {}): InactiveAccount {
  return {
    id: 'a',
    last_seen_at: daysAgo(200),
    warned_30_at: daysAgo(40),
    warned_7_at: daysAgo(10),
    ...overrides
  };
}

describe('canDelete', () => {
  it('allows deletion after 180 days and both warnings', () => {
    expect(canDelete(account(), now)).toBe(true);
  });

  it('requires 180 inactive days', () => {
    expect(canDelete(account({ last_seen_at: daysAgo(179) }), now)).toBe(false);
  });

  it('requires both warnings to be delivered', () => {
    expect(canDelete(account({ warned_30_at: null }), now)).toBe(false);
    expect(canDelete(account({ warned_7_at: null }), now)).toBe(false);
  });

  it('ignores warnings sent before the last visit', () => {
    const returned = account({ warned_30_at: daysAgo(400), warned_7_at: daysAgo(377) });
    expect(canDelete(returned, now)).toBe(false);
  });

  it('waits for the date named in the final warning', () => {
    // Sent 7 days ago at 18:00, so the email named the following day.
    const sent = '2027-06-24T18:00:00Z';
    const recent = account({ warned_7_at: sent });
    expect(canDelete(recent, new Date('2027-07-01T23:59:00Z'))).toBe(false);
    expect(canDelete(recent, new Date('2027-07-02T00:00:00Z'))).toBe(true);
  });

  it('waits for the date named in the first warning', () => {
    expect(canDelete(account({ warned_30_at: daysAgo(29), warned_7_at: daysAgo(10) }), now)).toBe(
      false
    );
  });

  it('never deletes on an unreadable date', () => {
    expect(canDelete(account({ last_seen_at: 'not a date' }), now)).toBe(false);
  });
});
