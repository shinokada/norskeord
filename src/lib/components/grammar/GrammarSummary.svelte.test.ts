import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/svelte';

// The summary only needs `page.data` (user and plan) and `checkCelebration`. Both are replaced,
// so this test is about the hook, not about the celebration logic (celebrations.test.ts).
const mockPage = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('$app/state', () => ({ page: mockPage }));

const check = vi.hoisted(() => vi.fn());
vi.mock('#lib/celebrations.svelte.ts', () => ({ checkCelebration: check }));

const messages = vi.hoisted(() => ({
  grammar_summary_done: () => 'Done',
  grammar_summary_score: () => 'Score',
  grammar_summary_due_soon: () => 'Due soon',
  grammar_summary_you_wrote: () => 'You wrote',
  grammar_summary_restart: () => 'Restart',
  grammar_summary_restart_hint: () => 'Hint',
  grammar_summary_next_level: () => 'Next level',
  grammar_level_scope_see_all: () => 'See all',
  flashcard_view_stats: () => 'View stats'
}));
vi.mock('#lib/paraglide/messages.js', () => messages);
vi.mock('#lib/paraglide/messages.js', () => messages);

const { default: GrammarSummary } = await import('./GrammarSummary.svelte');

const props = {
  results: [],
  total: 10,
  correctCount: 7,
  dueSoon: 0,
  onrestart: () => {}
};

describe('GrammarSummary celebration check', () => {
  it('checks once on mount for a guest', () => {
    mockPage.data = { user: null, plan: 'free' };
    render(GrammarSummary, props);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({
      trigger: 'session-complete',
      userId: null,
      plan: 'free'
    });
  });

  it('passes the user id and plan for a signed-in Plus learner', () => {
    mockPage.data = { user: { id: 'user-1' }, plan: 'plus' };
    render(GrammarSummary, props);
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({
      trigger: 'session-complete',
      userId: 'user-1',
      plan: 'plus'
    });
  });

  it('passes the real user id for a signed-in free learner', () => {
    mockPage.data = { user: { id: 'user-2' }, plan: 'free' };
    render(GrammarSummary, props);
    expect(check).toHaveBeenCalledWith({
      trigger: 'session-complete',
      userId: 'user-2',
      plan: 'free'
    });
  });
});
