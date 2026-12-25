import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';

// `celebrations.svelte.ts` imports the browser Supabase client and the progress loaders. The
// overlay only needs its state, so they are replaced here.
vi.mock('#lib/supabase.ts', () => ({ supabase: {} }));
vi.mock('#lib/progress.ts', () => ({
  buildLocalStudyDays: vi.fn(),
  getStreakFromStudyDays: vi.fn(),
  loadGrammarProgressMap: vi.fn(),
  loadProgressMap: vi.fn(),
  todayLocalDate: vi.fn()
}));
vi.mock('#lib/quiz-stats.ts', () => ({ loadQuizStatsOrNull: vi.fn() }));

// `afterNavigate` is captured so a test can call it the way SvelteKit would.
const nav = vi.hoisted(() => ({
  callback: null as null | ((navigation: { type: string }) => void)
}));
vi.mock('$app/navigation', () => ({
  afterNavigate: (callback: (navigation: { type: string }) => void) => {
    nav.callback = callback;
  }
}));

vi.mock('#lib/paraglide/messages.js', () => ({
  celebration_streak_title: () => 'Congratulations!',
  celebration_streak_body: ({ count }: { count: number }) => `${count} days in a row.`,
  celebration_plus_title: () => 'Thank you!',
  celebration_plus_body: ({ count }: { count: number }) => `Plus member for ${count} days.`,
  celebration_dismiss: () => 'Close'
}));

const { celebrationState, dismissCelebration } = await import('#lib/celebrations.svelte.ts');
const { default: CelebrationOverlay } = await import('./CelebrationOverlay.svelte');

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** jsdom has no matchMedia. `reduced` is the answer for the reduced-motion query. */
function stubMatchMedia(reduced: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === REDUCED_MOTION_QUERY ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia;
}

function show(kind: 'streak' | 'plus', milestone: number) {
  celebrationState.current = { kind, milestone };
  flushSync();
}

function card() {
  return screen.queryByTestId('celebration-card');
}

function cardText() {
  return card()?.textContent ?? '';
}

beforeEach(() => {
  stubMatchMedia(false);
  nav.callback = null;
});

afterEach(() => {
  vi.useRealTimers();
  dismissCelebration();
});

describe('CelebrationOverlay message card', () => {
  it('shows nothing while no celebration is due', () => {
    render(CelebrationOverlay);
    expect(card()).toBeNull();
  });

  it('shows the streak message with the day count', () => {
    render(CelebrationOverlay);
    show('streak', 35);
    expect(cardText()).toContain('Congratulations!');
    expect(cardText()).toContain('35 days in a row.');
  });

  it('shows the Plus thank-you with the day count', () => {
    render(CelebrationOverlay);
    show('plus', 90);
    expect(cardText()).toContain('Thank you!');
    expect(cardText()).toContain('Plus member for 90 days.');
  });

  it('announces itself politely and leaves the page clickable around the card', () => {
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    const region = container.querySelector('[role="status"]') as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.classList.contains('pointer-events-none')).toBe(true);
    expect(card()!.classList.contains('pointer-events-auto')).toBe(true);
  });

  it('sits above the bottom bar (z-40) and the toast (z-50 earlier in the DOM)', () => {
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    const region = container.querySelector('[role="status"]') as HTMLElement;
    expect(region.classList.contains('z-50')).toBe(true);
    expect(region.classList.contains('top-0')).toBe(true);
    expect(region.classList.contains('bottom-0')).toBe(false);
  });

  it('has a close label for screen readers', () => {
    render(CelebrationOverlay);
    show('streak', 7);
    expect(screen.getByRole('button', { name: /Close/ })).toBe(card());
  });
});

describe('CelebrationOverlay closing', () => {
  it('closes on a tap', async () => {
    render(CelebrationOverlay);
    show('streak', 7);
    await fireEvent.click(card()!);
    expect(celebrationState.current).toBeNull();
    expect(card()).toBeNull();
  });

  it('closes on Escape', async () => {
    render(CelebrationOverlay);
    show('streak', 7);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(celebrationState.current).toBeNull();
  });

  it('ignores other keys', async () => {
    render(CelebrationOverlay);
    show('streak', 7);
    await fireEvent.keyDown(window, { key: 'Enter' });
    expect(celebrationState.current).not.toBeNull();
  });

  it('closes by itself after about 6 seconds', () => {
    // Reduced motion, so no dynamic import is waiting on a real timer.
    stubMatchMedia(true);
    vi.useFakeTimers();
    render(CelebrationOverlay);
    show('streak', 7);

    vi.advanceTimersByTime(5900);
    flushSync();
    expect(card()).not.toBeNull();

    vi.advanceTimersByTime(200);
    flushSync();
    expect(celebrationState.current).toBeNull();
    expect(card()).toBeNull();
  });

  it('closes on a client-side navigation', () => {
    render(CelebrationOverlay);
    show('streak', 7);
    nav.callback!({ type: 'link' });
    flushSync();
    expect(celebrationState.current).toBeNull();
  });

  it('keeps a celebration that arrives during the first page load', () => {
    render(CelebrationOverlay);
    show('streak', 7);
    nav.callback!({ type: 'enter' });
    flushSync();
    expect(celebrationState.current).not.toBeNull();
  });
});

describe('CelebrationOverlay confetti', () => {
  it('loads svelte-confetti and shows it when motion is allowed', async () => {
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    await waitFor(() => expect(container.querySelector('.confetti-holder')).not.toBeNull());
    expect(container.querySelectorAll('.confetti').length).toBe(80);
  });

  it('uses fewer pieces for the Plus thank-you', async () => {
    const { container } = render(CelebrationOverlay);
    show('plus', 30);
    await waitFor(() => expect(container.querySelector('.confetti-holder')).not.toBeNull());
    expect(container.querySelectorAll('.confetti').length).toBe(30);
  });

  it('keeps the confetti out of the accessibility tree', async () => {
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    await waitFor(() => expect(container.querySelector('.confetti-holder')).not.toBeNull());
    expect(
      container.querySelector('.confetti-holder')!.parentElement!.getAttribute('aria-hidden')
    ).toBe('true');
  });

  it('shows only the message card under prefers-reduced-motion', async () => {
    stubMatchMedia(true);
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    // Give a wrongly started import time to finish before checking that nothing appeared.
    await new Promise((resolve) => setTimeout(resolve, 50));
    flushSync();
    expect(cardText()).toContain('Congratulations!');
    expect(container.querySelector('.confetti-holder')).toBeNull();
    expect(window.matchMedia).toHaveBeenCalledWith(REDUCED_MOTION_QUERY);
  });

  it('plays the confetti again for a second celebration', async () => {
    const { container } = render(CelebrationOverlay);
    show('streak', 7);
    await waitFor(() => expect(container.querySelector('.confetti-holder')).not.toBeNull());
    dismissCelebration();
    flushSync();
    expect(container.querySelector('.confetti-holder')).toBeNull();

    show('streak', 14);
    await waitFor(() => expect(container.querySelector('.confetti-holder')).not.toBeNull());
    expect(cardText()).toContain('14 days in a row.');
  });
});
