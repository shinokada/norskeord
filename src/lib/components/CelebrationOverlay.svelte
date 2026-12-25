<script lang="ts">
  /**
   * Celebration overlay (ai-docs/implementation/celebrations.md, Phase 4).
   *
   * Mounted once in the root layout. It shows the celebration that `checkCelebration` put in
   * `celebrationState` (src/lib/celebrations.svelte.ts): a small message card, plus confetti for
   * the learner who has not asked for reduced motion.
   *
   * - The card sits at the top of the screen, under the top bar. The bottom bar (z-40) and the
   *   Continue buttons are at the bottom, so nothing here can cover them. The container ignores
   *   pointer events; only the card takes taps.
   * - svelte-confetti is loaded with a dynamic import on the first celebration, so the initial
   *   bundle is unchanged. With `prefers-reduced-motion: reduce` it is not loaded at all.
   * - Closes on tap, on Escape, after about 6 seconds, and on the next client-side navigation.
   */
  import { afterNavigate } from '$app/navigation';
  import { celebrationState, dismissCelebration } from '#lib/celebrations.svelte.ts';
  import * as m from '#lib/paraglide/messages.js';

  type ConfettiComponent = typeof import('svelte-confetti').Confetti;

  const SHOW_MS = 6000;

  const STREAK_CONFETTI = {
    amount: 80,
    duration: 3000,
    size: 9,
    x: [-1, 1] as [number, number],
    fallDistance: '50vh',
    cone: true,
    colorArray: ['#f59e0b', '#f97316', '#ef4444', '#6366f1', '#22c55e', '#3b82f6']
  };

  // The thank-you for Plus members is lighter than the streak burst.
  const PLUS_CONFETTI = {
    amount: 30,
    duration: 2200,
    size: 8,
    x: [-0.7, 0.7] as [number, number],
    fallDistance: '40vh',
    cone: true,
    rounded: true,
    colorArray: ['#6366f1', '#818cf8', '#a5b4fc', '#fbbf24']
  };

  const current = $derived(celebrationState.current);
  const confettiProps = $derived(current?.kind === 'plus' ? PLUS_CONFETTI : STREAK_CONFETTI);

  let Confetti = $state.raw<ConfettiComponent | null>(null);

  // Read when a celebration appears, not once at start-up, so a change of the system setting
  // counts. A celebration only exists in the browser, so `window` is there.
  const motionAllowed = $derived(
    current !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  $effect(() => {
    if (!motionAllowed || Confetti) return;
    let cancelled = false;
    import('svelte-confetti')
      .then((module) => {
        if (!cancelled) Confetti = module.Confetti;
      })
      .catch((error) => {
        // No confetti is not an error for the learner: the message card still shows.
        console.error('[celebrations] svelte-confetti failed to load', error);
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!current) return;
    const timer = setTimeout(dismissCelebration, SHOW_MS);
    return () => clearTimeout(timer);
  });

  // A celebration belongs to the screen where it started. `enter` is the first page load, where
  // a check that finished early must not be dismissed.
  afterNavigate(({ type, shallow }) => {
    if (shallow && type === 'goto') return;
    if (type !== 'enter') dismissCelebration();
  });

  function onKeydown(event: KeyboardEvent) {
    if (current && event.key === 'Escape') dismissCelebration();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div role="status" aria-live="polite" class="pointer-events-none fixed inset-x-0 top-0 z-50">
  {#if current}
    {const isStreak = $derived(current.kind === 'streak')}
    {#key current}
      <div class="flex justify-center px-4 pt-[calc(env(safe-area-inset-top)+4.5rem)] md:pt-24">
        {#if Confetti && motionAllowed}
          <div class="absolute top-[35vh] left-1/2" aria-hidden="true">
            <Confetti {...confettiProps} />
          </div>
        {/if}
        <button
          type="button"
          onclick={dismissCelebration}
          data-testid="celebration-card"
          class="animate-in fade-in slide-in-from-top-2 pointer-events-auto relative flex min-h-12 w-full max-w-sm items-center gap-3 rounded-2xl border px-4 py-3 text-left shadow-lg duration-300 motion-reduce:animate-none {isStreak
            ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/60 dark:bg-blue-950 dark:text-amber-50'
            : 'border-indigo-200 bg-indigo-50 text-indigo-950 dark:border-indigo-400/60 dark:bg-blue-950 dark:text-indigo-50'}"
        >
          <span class="text-3xl" aria-hidden="true">{isStreak ? '🔥' : '💙'}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-base font-semibold">
              {isStreak ? m.celebration_streak_title() : m.celebration_plus_title()}
            </span>
            <span class="block text-sm">
              {isStreak
                ? m.celebration_streak_body({ count: current.milestone })
                : m.celebration_plus_body({ count: current.milestone })}
            </span>
          </span>
          <span class="shrink-0 text-lg opacity-60" aria-hidden="true">✕</span>
          <span class="sr-only">{m.celebration_dismiss()}</span>
        </button>
      </div>
    {/key}
  {/if}
</div>
