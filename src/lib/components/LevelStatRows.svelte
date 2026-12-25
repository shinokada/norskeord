<script lang="ts">
  // Phase 2 (ai-docs/implementation/stats-page-improvement.md): the row-list
  // half of the old CategoryBarChart.svelte / UttrykkThemeChart.svelte
  // (both removed in Phase 4), extracted so Vocab, Uttrykk, and Grammar can
  // all render through one component once /stats groups by level first
  // (Phase 3). Unlike those two former components, this one has no
  // accordion wrapper and no level loop — it renders exactly the rows it's
  // given, for whichever single level the caller is currently showing.
  // Level selection lives in the level-tabs UI (Phase 3), not here.
  //
  // Grammar and vocabulary rows can carry `children` (practice sets, grammar-practice-sets.md and
  // vocabulary-practice-sets.md, Phase 3): a toggle button opens them as child rows under the
  // parent. They start collapsed; what the user opened is remembered for the browser session
  // (sets-open.svelte.ts).
  import {
    type StatRow,
    buildReviewHref,
    type ReviewType,
    LEARNING_REPS_THRESHOLD
  } from '#lib/stats.ts';
  import type { CEFRLevel } from '#lib/types.ts';
  import { SetsOpen, openKeyFor } from '#lib/stores/sets-open.svelte.ts';
  import * as m from '#lib/paraglide/messages.js';

  interface Props {
    rows: StatRow[];
    levelColor: string; // e.g. 'bg-green-500' — this level's "review" bar color
    emptyMessage?: string;
    /**
     * CEFR level these rows belong to. Required to build the due-badge's
     * review link (Step 4c, ai-docs/implementation/due-only.md) — omit
     * `reviewType` below to skip the link entirely.
     */
    level?: CEFRLevel;
    /**
     * When set, each row's due badge becomes its own link into a due-only
     * review session for that row (Step 4c; grammar added in Fix 3,
     * ai-docs/implementation/due-only-review-update.md). Omit to keep
     * today's plain (unclickable) badge.
     */
    reviewType?: ReviewType;
  }

  let { rows, levelColor, emptyMessage, level, reviewType }: Props = $props();

  // Grammar rows carry a section number (e.g. '9.1'); the column only exists when
  // at least one row has one, so vocab and uttrykk lists are unchanged.
  const hasSectionCol = $derived(rows.some((r) => r.sectionId));

  // Likewise the toggle column only exists when at least one row has practice sets, so
  // every list without sets renders exactly as before.
  const hasToggleCol = $derived(rows.some((r) => !r.locked && r.children && r.children.length > 0));

  // Open state of the set rows. Render collapsed on the server; read sessionStorage after
  // mount (an $effect never runs on the server). Re-runs when the level tab changes.
  const sets = new SetsOpen();
  // Only grammar and vocab rows have sets, and /my-progress passes reviewType for both.
  const contentType = $derived(reviewType ?? 'grammar');
  const keyOf = (row: StatRow) => openKeyFor(contentType, row.key, level ?? '');
  const panelIdOf = (row: StatRow) =>
    `${contentType}-sets-${row.key}-${(level ?? '').toLowerCase()}`;

  $effect(() => {
    sets.load(rows.filter((r) => r.children && r.children.length > 0).map(keyOf));
  });
</script>

<!-- One progress row. `parentLabel` is set for practice-set rows: indented, no section number,
     no toggle and no due badge (a spacer keeps the bar and counts aligned with the parent). -->
{#snippet statRow(row: StatRow, parentLabel?: string)}
  {const child = $derived(parentLabel !== undefined)}
  {const seenPct = $derived(row.total > 0 ? (row.seen / row.total) * 100 : 0)}
  {const reviewW = $derived(row.seen > 0 ? (row.review / row.seen) * seenPct : 0)}
  {const learningW = $derived(row.seen > 0 ? (row.learning / row.seen) * seenPct : 0)}
  {const relearningW = $derived(row.seen > 0 ? (row.relearning / row.seen) * seenPct : 0)}
  {const hasKids = $derived(!child && !!row.children && row.children.length > 0)}
  {const open = $derived(hasKids && sets.isOpen(keyOf(row)))}

  <div
    class="group relative flex items-center gap-2 px-4 py-2.5 transition-colors hover:bg-gray-50 sm:gap-3 dark:hover:bg-gray-800/50"
    data-testid={child ? 'stat-row-child' : undefined}
  >
    <!-- "Del 1" repeats under every parent, so a set link also names its parent. -->
    <a
      href={row.href}
      class="absolute inset-0 z-0"
      aria-label={child ? `${parentLabel}, ${row.label}` : row.label}
    ></a>
    <!-- Section number: its own link to the chapter page, above the row link.
       Fixed width keeps the names aligned; rows without one keep the gap. -->
    {#if hasSectionCol}
      {#if !child && row.sectionId && row.sectionHref}
        <a
          href={row.sectionHref}
          class="relative z-10 w-9 shrink-0 text-xs text-gray-500 tabular-nums hover:text-blue-600 hover:underline dark:text-gray-400 dark:hover:text-blue-400"
          title={row.sectionId}
          data-testid="stat-row-section"
        >
          {row.sectionId}
        </a>
      {:else}
        <span class="w-9 shrink-0" aria-hidden="true"></span>
      {/if}
    {/if}
    <!-- Label cell (row label already display-formatted by the stats.ts builder). When any row
       in the list has practice sets the cell starts with a 20px slot: the toggle button on a topic
       with sets, an empty spacer on every other row (set rows included), so label text lines up
       and set rows read as indented. The slot lives INSIDE the label's existing width instead of
       being a new column: at 375px a grammar row (section number, label, count, due) leaves only
       a few px for the bar, so an extra column would squeeze every bar to zero. The cell has no
       overflow clipping, so the toggle's enlarged tap area (before: pseudo-element) still works.
       The cell ignores pointer events so a click on the label reaches the row link underneath;
       the toggle opts back in and sits above the link (z-10). -->
    <div class="pointer-events-none relative z-[1] flex w-28 shrink-0 items-center sm:w-44">
      {#if hasToggleCol}
        {#if hasKids}
          <button
            type="button"
            class="pointer-events-auto relative z-10 flex h-6 w-5 shrink-0 items-center justify-center rounded text-gray-500 before:absolute before:-inset-x-1 before:-inset-y-2.5 hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-gray-400 dark:hover:text-blue-400"
            aria-expanded={open}
            aria-controls={panelIdOf(row)}
            aria-label={row.label}
            data-testid="stat-row-toggle"
            onclick={() => sets.toggle(keyOf(row))}
          >
            <svg
              class="h-3.5 w-3.5 transition-transform {open ? 'rotate-90' : ''}"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fill-rule="evenodd"
                d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                clip-rule="evenodd"
              />
            </svg>
          </button>
        {:else}
          <span class="w-5 shrink-0" aria-hidden="true"></span>
        {/if}
      {/if}
      <span
        class="min-w-0 flex-1 truncate text-xs font-medium text-gray-700 group-hover:text-blue-600 dark:text-gray-300 dark:group-hover:text-blue-400 {child
          ? 'pl-4'
          : ''}"
        title={row.label}
      >
        {row.label}
      </span>
    </div>

    <!-- Progress bar: full width = 100% of this row's total -->
    <div class="pointer-events-none relative z-[1] min-w-0 flex-1">
      <div
        class="h-4 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-indigo-900/40"
        title="{row.seen}/{row.total} cards seen"
      >
        <div class="flex h-full">
          {#if reviewW > 0}
            <div
              class="h-full transition-all {levelColor}"
              style="width: {reviewW}%"
              title="{m.stats_review()}: {row.review}"
            ></div>
          {/if}
          {#if learningW > 0}
            <div
              class="h-full bg-yellow-400 transition-all"
              style="width: {learningW}%"
              title="{m.stats_learning()}: {row.learning}"
            ></div>
          {/if}
          {#if relearningW > 0}
            <div
              class="h-full bg-orange-400 transition-all"
              style="width: {relearningW}%"
              title="{m.stats_forgotten()}: {row.relearning}"
            ></div>
          {/if}
        </div>
      </div>
    </div>

    <!-- Seen / total count -->
    <span
      class="pointer-events-none relative z-[1] w-12 shrink-0 text-right text-xs text-gray-700 tabular-nums sm:w-14 dark:text-gray-300"
    >
      {row.seen}/{row.total}
    </span>

    <!-- Due badge — its own link into a due-only review session when
       reviewType is set (Step 4c); otherwise a plain badge like today.
       Set rows (child) show no badge for now: due-by-set links are Phase 5. -->
    <span class="relative z-[1] w-10 shrink-0 text-right">
      {#if row.due > 0 && !child}
        {const href = $derived(buildReviewHref(row, level, reviewType))}
        {#if href}
          <!-- The before: pseudo-element stretches the tap area to roughly the
             full row height (≈48px) without changing how the pill looks,
             so it's easy to hit on mobile and doesn't bleed into the
             neighbouring rows. -->
          <a
            {href}
            class="relative z-10 inline-block min-w-8 rounded-full bg-red-100 px-2.5 py-1 text-center text-sm font-semibold text-red-600 before:absolute before:-inset-x-1 before:-inset-y-2.5 hover:bg-red-200 dark:bg-red-900/40 dark:text-red-400 dark:hover:bg-red-900/60"
            title={m.stats_due_review_title({ count: row.due })}
            aria-label={m.stats_due_review_title({ count: row.due })}
          >
            {row.due}
          </a>
        {:else}
          <span
            class="inline-block min-w-8 rounded-full bg-red-100 px-2.5 py-1 text-center text-sm font-semibold text-red-600 dark:bg-red-900/40 dark:text-red-400"
            title={m.stats_due_count({ count: row.due })}
          >
            <span aria-hidden="true">{row.due}</span>
            <span class="sr-only">{m.stats_due_count({ count: row.due })}</span>
          </span>
        {/if}
      {/if}
    </span>
  </div>
{/snippet}

{#if rows.length === 0}
  {#if emptyMessage}
    <p class="px-1 py-2 text-xs text-gray-600 dark:text-gray-300">{emptyMessage}</p>
  {/if}
{:else}
  <div class="overflow-hidden rounded-xl border border-gray-200 dark:border-white/10">
    <div class="divide-y divide-gray-100 bg-white dark:divide-gray-700/60 dark:bg-indigo-950/60">
      {#each rows as row (row.key)}
        {#if row.locked}
          <!-- Locked teaser (free users, grammar): title and question count only, linking to the
               topic page. No bar, no due badge, no review link. -->
          <div
            class="group relative flex items-center gap-2 px-4 py-2.5 opacity-80 transition-colors hover:bg-gray-50 hover:opacity-100 sm:gap-3 dark:hover:bg-gray-800/50"
            data-testid="stat-row-locked"
          >
            <a href={row.href} class="absolute inset-0 z-0" aria-label={row.label}></a>
            {#if hasSectionCol}
              <span
                class="pointer-events-none relative z-[1] w-9 shrink-0 text-xs text-gray-500 tabular-nums dark:text-gray-400"
              >
                {row.sectionId ?? ''}
              </span>
            {/if}
            <span aria-hidden="true" class="pointer-events-none relative z-[1] shrink-0 text-xs">
              🔒
            </span>
            <span
              class="pointer-events-none relative z-[1] min-w-0 flex-1 truncate text-xs font-medium text-gray-700 group-hover:text-blue-600 dark:text-gray-300 dark:group-hover:text-blue-400"
              title={row.label}
            >
              {row.label}
            </span>
            <span
              class="pointer-events-none relative z-[1] shrink-0 text-right text-xs text-gray-500 tabular-nums dark:text-gray-400"
            >
              {row.total}
            </span>
          </div>
        {:else if row.children && row.children.length > 0}
          <!-- Topic with practice sets: the row, then its set rows (collapsed by default). The
               panel is always in the DOM and hidden with the `hidden` attribute, so aria-controls
               always points at an element. -->
          <div data-testid="stat-row-group">
            {@render statRow(row)}
            <div
              id={panelIdOf(row)}
              hidden={!sets.isOpen(keyOf(row))}
              class="divide-y divide-gray-100 border-t border-gray-100 bg-gray-50/60 dark:divide-gray-700/60 dark:border-gray-700/60 dark:bg-indigo-950/40"
              data-testid="stat-row-children"
            >
              {#each row.children as child (child.key)}
                {@render statRow(child, row.label)}
              {/each}
            </div>
          </div>
        {:else}
          {@render statRow(row)}
        {/if}
      {/each}
    </div>

    <!-- Legend -->
    <div
      class="flex flex-wrap gap-4 border-t border-gray-100 bg-gray-50 px-4 py-2 text-xs text-gray-700 dark:border-gray-700/60 dark:bg-indigo-900/40 dark:text-gray-300"
    >
      <span class="flex items-center gap-1.5">
        <span class="inline-block h-2 w-3 rounded-sm {levelColor}"></span>
        {m.stats_review()}
      </span>
      <span class="flex items-center gap-1.5">
        <span class="inline-block h-2 w-3 rounded-sm bg-yellow-400"></span>
        {m.stats_learning()}
      </span>
      <span class="flex items-center gap-1.5">
        <span class="inline-block h-2 w-3 rounded-sm bg-orange-400"></span>
        {m.stats_forgotten()}
      </span>
      <span class="flex items-center gap-1.5">
        <span class="inline-block h-2 w-3 rounded-sm bg-gray-100 dark:bg-gray-700"></span>
        {m.stats_new()}
      </span>
      <!-- What "Familiar" (blue) means, and why a familiar card can still show a due badge. -->
      <p class="w-full text-gray-500 dark:text-gray-400" data-testid="stat-familiar-hint">
        {m.stats_familiar_hint({ count: LEARNING_REPS_THRESHOLD })}
      </p>
    </div>
  </div>
{/if}
