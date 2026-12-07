import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from './+server';

// The endpoint talks to Supabase only through locals.supabase. This fake records every filtered
// update and answers the two reads (profiles, subscriptions) from the fixture.

interface Fixture {
  profile: { last_streak_milestone: number; last_plus_milestone: number } | null;
  profileError: { message: string } | null;
  subscription: { plus_since: string | null } | null;
  subscriptionError: { message: string } | null;
  updateRows: { id: string }[] | null;
  updateError: { message: string } | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** An ISO timestamp `days` whole days (and an hour) before now. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS - 60 * 60 * 1000).toISOString();
}

function setup(
  overrides: Partial<Fixture> = {},
  plan: 'free' | 'plus' = 'free',
  user: { id: string } | null = { id: 'u1' }
) {
  const fixture: Fixture = {
    profile: { last_streak_milestone: 0, last_plus_milestone: 0 },
    profileError: null,
    subscription: null,
    subscriptionError: null,
    updateRows: [{ id: 'u1' }],
    updateError: null,
    ...overrides
  };
  const updates: { values: unknown; filters: Record<string, unknown> }[] = [];
  const reads: string[] = [];

  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let values: unknown = null;
    const builder = {
      select: () => builder,
      update: (v: unknown) => {
        values = v;
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      maybeSingle: () => {
        reads.push(table);
        return Promise.resolve(
          table === 'profiles'
            ? { data: fixture.profile, error: fixture.profileError }
            : { data: fixture.subscription, error: fixture.subscriptionError }
        );
      },
      // An update chain is awaited directly, after .select('id').
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        updates.push({ values, filters });
        return Promise.resolve({ data: fixture.updateRows, error: fixture.updateError }).then(
          resolve,
          reject
        );
      }
    };
    return builder;
  };

  const locals = { user, plan, supabase: { from } };

  async function post(body: unknown) {
    const request = new Request('http://localhost/api/celebrations', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    return POST({ request, locals } as never);
  }

  return { post, updates, reads };
}

async function celebrationOf(res: Response) {
  return ((await res.json()) as { celebration: { kind: string; milestone: number } | null })
    .celebration;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/celebrations: request checks', () => {
  it('rejects a guest with 401', async () => {
    const { post } = setup({}, 'free', null);
    await expect(post({ trigger: 'session-complete', streak: 7 })).rejects.toMatchObject({
      status: 401
    });
  });

  it('rejects invalid JSON with 400', async () => {
    const { post } = setup();
    await expect(post('not json')).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a body that is not an object with 400', async () => {
    const { post } = setup();
    await expect(post([1, 2])).rejects.toMatchObject({ status: 400 });
  });

  it('rejects an unknown trigger with 422', async () => {
    const { post } = setup();
    await expect(post({ trigger: 'login', streak: 7 })).rejects.toMatchObject({ status: 422 });
    await expect(post({ streak: 7 })).rejects.toMatchObject({ status: 422 });
  });

  it.each([-1, 1.5, '7', null, 100_001])('rejects streak %j with 422', async (streak) => {
    const { post } = setup();
    await expect(post({ trigger: 'session-complete', streak })).rejects.toMatchObject({
      status: 422
    });
  });

  it('requires a streak for session-complete', async () => {
    const { post } = setup();
    await expect(post({ trigger: 'session-complete' })).rejects.toMatchObject({ status: 422 });
  });

  it('answers with Cache-Control: no-store', async () => {
    const { post } = setup();
    const res = await post({ trigger: 'session-complete', streak: 1 });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('POST /api/celebrations: streak', () => {
  it('celebrates a streak milestone and stores it with a conditional update', async () => {
    const { post, updates, reads } = setup();
    const res = await post({ trigger: 'session-complete', streak: 7 });
    expect(await celebrationOf(res)).toEqual({ kind: 'streak', milestone: 7 });
    expect(updates).toEqual([
      {
        values: { last_streak_milestone: 7, last_plus_milestone: 0 },
        filters: { id: 'u1', last_streak_milestone: 0, last_plus_milestone: 0 }
      }
    ]);
    expect(reads).toEqual(['profiles']); // a free plan never reads subscriptions
  });

  it('does nothing below the first milestone', async () => {
    const { post, updates } = setup();
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 6 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('does not replay a stored milestone', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 7, last_plus_milestone: 0 }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('stores a reset when the streak broke, without celebrating', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 35, last_plus_milestone: 0 }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 2 }))).toBeNull();
    expect(updates).toHaveLength(1);
    expect(updates[0].values).toEqual({ last_streak_milestone: 0, last_plus_milestone: 0 });
  });
});

describe('POST /api/celebrations: failures never show or loop', () => {
  it('returns null when there is no profile row, and writes nothing', async () => {
    const { post, updates } = setup({ profile: null });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('returns null when the profile read fails', async () => {
    const { post, updates } = setup({ profile: null, profileError: { message: 'boom' } });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('returns null when the update fails (not stored, so not shown)', async () => {
    const { post } = setup({ updateError: { message: 'boom' } });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toBeNull();
  });

  it('returns null when another request already stored a milestone (no row matched)', async () => {
    const { post } = setup({ updateRows: [] });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toBeNull();
  });

  it('writes nothing when the subscription read fails (it would reset the Plus milestone)', async () => {
    const { post, updates } = setup(
      {
        profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
        subscriptionError: { message: 'boom' }
      },
      'plus'
    );
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 2 }))).toBeNull();
    expect(updates).toEqual([]);
  });
});

describe('POST /api/celebrations: Plus membership', () => {
  it('celebrates 30 days for a paid member', async () => {
    const { post, updates, reads } = setup({ subscription: { plus_since: daysAgo(31) } }, 'plus');
    const res = await post({ trigger: 'session-complete', streak: 2 });
    expect(await celebrationOf(res)).toEqual({ kind: 'plus', milestone: 30 });
    expect(updates[0].values).toEqual({ last_streak_milestone: 0, last_plus_milestone: 30 });
    expect(reads).toEqual(['profiles', 'subscriptions']);
  });

  it('gives a trial no Plus celebration (plus_since is NULL)', async () => {
    const { post, updates } = setup({ subscription: { plus_since: null } }, 'plus');
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 2 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('shows the streak first when both are due, and leaves Plus for the next trigger', async () => {
    const { post, updates } = setup(
      {
        profile: { last_streak_milestone: 14, last_plus_milestone: 30 },
        subscription: { plus_since: daysAgo(91) }
      },
      'plus'
    );
    const res = await post({ trigger: 'session-complete', streak: 35 });
    expect(await celebrationOf(res)).toEqual({ kind: 'streak', milestone: 35 });
    expect(updates[0].values).toEqual({ last_streak_milestone: 35, last_plus_milestone: 30 });
  });

  it('resets the stored Plus milestone when a successful read shows no paid membership', async () => {
    const { post, updates, reads } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
      subscription: { plus_since: null }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 3 }))).toBeNull();
    expect(updates[0].values).toEqual({ last_streak_milestone: 0, last_plus_milestone: 0 });
    expect(reads).toEqual(['profiles', 'subscriptions']);
  });

  it('also resets it when the learner has no subscription row at all', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
      subscription: null
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 3 }))).toBeNull();
    expect(updates[0].values).toEqual({ last_streak_milestone: 0, last_plus_milestone: 0 });
  });

  it('does not read subscriptions for a free learner with no stored Plus milestone', async () => {
    const { post, reads } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 0 }
    });
    await post({ trigger: 'session-complete', streak: 3 });
    expect(reads).toEqual(['profiles']);
  });
});

describe('POST /api/celebrations: Plus marker when the plan says free but membership is unconfirmed', () => {
  // locals.plan is 'free' when the read in hooks.server.ts failed (it fails closed).

  it('keeps the Plus milestone when the second subscription read also fails', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
      subscriptionError: { message: 'boom' }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 3 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('keeps the Plus milestone when the row still shows a paid membership', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
      subscription: { plus_since: daysAgo(100) }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 3 }))).toBeNull();
    expect(updates).toEqual([]);
  });

  it('still celebrates a streak and stores it without touching the Plus milestone', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 90 },
      subscriptionError: { message: 'boom' }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 7 }))).toEqual({
      kind: 'streak',
      milestone: 7
    });
    expect(updates).toHaveLength(1);
    expect(updates[0].values).toEqual({ last_streak_milestone: 7, last_plus_milestone: 90 });
    expect(updates[0].filters).toEqual({
      id: 'u1',
      last_streak_milestone: 0,
      last_plus_milestone: 90
    });
  });

  it('does not celebrate Plus from the row alone (the plan decides who is a paid member)', async () => {
    const { post, updates } = setup({
      profile: { last_streak_milestone: 0, last_plus_milestone: 30 },
      subscription: { plus_since: daysAgo(100) }
    });
    expect(await celebrationOf(await post({ trigger: 'session-complete', streak: 3 }))).toBeNull();
    expect(updates).toEqual([]);
  });
});

describe('POST /api/celebrations: my-progress (the Plus fallback)', () => {
  it('does nothing for a free plan and reads nothing', async () => {
    const { post, updates, reads } = setup({}, 'free');
    expect(await celebrationOf(await post({ trigger: 'my-progress' }))).toBeNull();
    expect(updates).toEqual([]);
    expect(reads).toEqual([]);
  });

  it('celebrates a Plus milestone and leaves the streak milestone as it was', async () => {
    const { post, updates } = setup(
      {
        profile: { last_streak_milestone: 14, last_plus_milestone: 0 },
        subscription: { plus_since: daysAgo(31) }
      },
      'plus'
    );
    expect(await celebrationOf(await post({ trigger: 'my-progress' }))).toEqual({
      kind: 'plus',
      milestone: 30
    });
    expect(updates[0].values).toEqual({ last_streak_milestone: 14, last_plus_milestone: 30 });
  });

  it('never celebrates or resets the streak', async () => {
    const { post, updates } = setup(
      {
        profile: { last_streak_milestone: 35, last_plus_milestone: 30 },
        subscription: { plus_since: daysAgo(31) }
      },
      'plus'
    );
    expect(await celebrationOf(await post({ trigger: 'my-progress' }))).toBeNull();
    expect(updates).toEqual([]);
  });
});
