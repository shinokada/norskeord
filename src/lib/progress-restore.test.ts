import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CardProgress, VocabEntry } from '#lib/types.ts';

vi.mock('#lib/supabase.ts', () => ({ supabase: { from: vi.fn() } }));

import { supabase } from '#lib/supabase.ts';
import { restoreProgressToSupabase } from './progress';

// Undo for a Plus user must put the card back exactly as it was. Going through saveProgress would
// run FSRS again and count another review, so a reload would show an advanced card.

const entry = { id: 'w-000001', level: 'A1', category: 'home' } as unknown as VocabEntry;

const previous = {
  fsrs: {
    due: new Date('2026-12-20T10:00:00.000Z'),
    stability: 4.2,
    difficulty: 5.1,
    elapsed_days: 2,
    scheduled_days: 5,
    learning_steps: 0,
    reps: 3,
    lapses: 1,
    state: 2,
    last_review: new Date('2026-12-15T10:00:00.000Z')
  },
  seenCount: 3,
  lastSeen: '2026-12-15T10:00:00.000Z',
  lastRating: 'good',
  level: 'A1',
  category: 'home'
} as unknown as CardProgress;

describe('restoreProgressToSupabase', () => {
  beforeEach(() => {
    vi.mocked(supabase.from).mockReset();
  });

  it('upserts the previous state unchanged (no new review, seenCount not incremented)', async () => {
    const abortSignal = vi.fn().mockResolvedValue({ error: null });
    const upsert = vi.fn().mockReturnValue({ abortSignal });
    vi.mocked(supabase.from).mockReturnValue({ upsert } as never);

    const ok = await restoreProgressToSupabase('user-1', entry, previous);

    expect(ok).toBe(true);
    // The write has a deadline: an aborted request cannot land later over a newer state.
    expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(supabase.from).toHaveBeenCalledWith('card_progress');
    expect(upsert).toHaveBeenCalledTimes(1);
    const [row, options] = upsert.mock.calls[0];
    expect(options).toEqual({ onConflict: 'user_id,vocab_id' });
    expect(row).toMatchObject({
      user_id: 'user-1',
      vocab_id: 'w-000001',
      due: '2026-12-20T10:00:00.000Z',
      stability: 4.2,
      difficulty: 5.1,
      reps: 3,
      lapses: 1,
      state: 2,
      last_review: '2026-12-15T10:00:00.000Z',
      seen_count: 3,
      last_seen: '2026-12-15T10:00:00.000Z'
    });
  });

  it('logs a failed upsert and returns false without throwing', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const abortSignal = vi.fn().mockResolvedValue({ error: { message: 'boom' } });
    const upsert = vi.fn().mockReturnValue({ abortSignal });
    vi.mocked(supabase.from).mockReturnValue({ upsert } as never);

    await expect(restoreProgressToSupabase('user-1', entry, previous)).resolves.toBe(false);
    expect(spy).toHaveBeenCalled();
  });

  it('returns false when the request throws (for example an abort after the deadline)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const abortSignal = vi.fn().mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    const upsert = vi.fn().mockReturnValue({ abortSignal });
    vi.mocked(supabase.from).mockReturnValue({ upsert } as never);

    await expect(restoreProgressToSupabase('user-1', entry, previous)).resolves.toBe(false);
    expect(spy).toHaveBeenCalled();
  });
});
