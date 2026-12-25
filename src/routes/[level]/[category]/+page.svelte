<script lang="ts">
  import { VocabFlashcardPage } from '#lib';
  import { page } from '$app/state';
  import { languageStore } from '#lib/stores/language.svelte.ts';
  import {
    categoryLabel,
    partitionUttrykkThemes,
    UTTRYKK_OTHERS_THEME
  } from '#lib/vocab-helpers.ts';
  import * as m from '#lib/paraglide/messages.js';
  import LockedTeaser from '#lib/components/LockedTeaser.svelte';

  let { data } = $props();

  // Null on a locked page: the teaser must not advertise a free LearningResource.
  const learningResourceSchemaJson = $derived(
    data.learningResourceSchema ? JSON.stringify(data.learningResourceSchema) : ''
  );

  /**
   * Phase 2/3 (ai-docs/implementation/quiz-i18n-and-categories.md): label
   * for the "Studying: X" breadcrumb — used both for an active ?theme=
   * filter (A1–B2 uttrykk) and, as of Phase 3, for the plain category name
   * on every category page (see studyingLabel below). Both share the same
   * `category_{level}_{slug}` i18n keys via the shared categoryLabel()
   * helper; 'others' is the one theme value with no real category slug, so
   * it's special-cased here rather than in the shared helper.
   */
  function themeLabel(level: string, slug: string): string {
    if (slug === UTTRYKK_OTHERS_THEME) return 'Others';
    return categoryLabel(level, slug);
  }

  const levelLower = $derived(data.level.toLowerCase());

  // Practice sets: chips "All" and "Del N" (vocabulary-practice-sets.md, Phase 4).
  const sets = $derived(data.sets ?? []);
  const selectedSet = $derived(data.selectedSet ?? null);

  /** Link to one set (null = the whole category), keeping the C page's `?from=uttrykk`. */
  function setHref(id: string | null): string {
    const query = [data.section === 'uttrykk' && 'from=uttrykk', id && `set=${id}`]
      .filter(Boolean)
      .join('&');
    return `/${levelLower}/${data.category}${query ? `?${query}` : ''}`;
  }

  // A search result (?word= / ?id=) opens the whole category, so no set is marked as next.
  const nextSet = $derived.by(() => {
    const i = sets.findIndex((s) => s.id === page.url.searchParams.get('set'));
    const next = i === -1 ? undefined : sets[i + 1];
    return next ? { label: next.label, href: setHref(next.id) } : null;
  });

  // Phase 3: unconditional "Studying: X" label — falls back to the plain
  // category slug when no ?theme= filter is active, instead of only ever
  // resolving for A1–B2's uttrykk-with-theme case as before.
  const studyingLabel = $derived(themeLabel(levelLower, data.selectedTheme ?? data.category));

  /**
   * Header label for VocabFlashcardPage's H1 ("B1 · Vocabulary" /
   * "B1 · Uttrykk (Phrases)") — which section the deck belongs to, not the
   * specific category (that's already shown by the "Studying: X" breadcrumb
   * above). Reuses the existing i18n'd stats_vocabulary_heading /
   * stats_uttrykk_heading keys rather than introducing new ones.
   */
  const sectionLabel = $derived(
    data.section === 'uttrykk' ? m.stats_uttrykk_heading() : m.stats_vocabulary_heading()
  );

  const selectedThemeCount = $derived(
    data.selectedTheme === UTTRYKK_OTHERS_THEME
      ? partitionUttrykkThemes(data.themes).othersCount
      : (data.themes.find((t) => t.theme === data.selectedTheme)?.count ?? 0)
  );
</script>

<svelte:head>
  {#if learningResourceSchemaJson}
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html '<scr' +
      'ipt type="application/ld+json">' +
      learningResourceSchemaJson +
      '</scr' +
      'ipt>'}
  {/if}
</svelte:head>

{#if data.locked && data.teaser}
  <LockedTeaser
    level={data.level}
    category={data.category}
    categoryName={studyingLabel}
    {sectionLabel}
    section={data.section}
    front={data.teaser.front}
    totalCount={data.teaser.totalCount}
  />
{:else if data.entries.length > 0}
  <!-- Phase 3 (ai-docs/implementation/quiz-i18n-and-categories.md): the
       "Studying: X" breadcrumb is now unconditional — every category page
       shows it, not just uttrykk-with-theme. When data.selectedTheme is set
       (A1–B2 uttrykk theme filter) it keeps its count + "Study all" link;
       otherwise it falls back to the plain category name via studyingLabel. -->
  <!-- On small screens the compact top bar already shows the category title, so the plain
       "Studying: X" line is hidden below md. It stays whenever it carries more than the title: the
       ?theme= count and "Study all" link, or the C uttrykk note. Desktop is unchanged. -->
  <div
    class={[
      'mx-auto mt-4 flex w-full max-w-lg flex-col items-center gap-1 px-2 text-sm text-gray-600 dark:text-gray-300',
      !data.selectedTheme && !data.uttrykkContext && 'max-md:hidden'
    ]}
  >
    <div class="flex items-center justify-center gap-2">
      <span>
        Studying: <strong class="font-semibold text-gray-800 dark:text-gray-100">
          {studyingLabel}
        </strong>{#if data.selectedTheme}
          ({selectedThemeCount}){/if}
      </span>
      {#if data.selectedTheme}
        <span aria-hidden="true">·</span>
        <a
          href="/{levelLower}/uttrykk"
          class="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          Study all
        </a>
      {/if}
    </div>
    {#if data.uttrykkContext}
      <!-- Phase 8 (ai-docs/implementation/uttrykk-category.md): C has no
           separate uttrykk deck — this page is the same combined vocab+idiom
           category deck whether reached via the Vocabulary pill or the
           Uttrykk pill. This note sits alongside the Studying breadcrumb
           above (rather than replacing it, as it did pre-Phase 3) so a
           visitor who arrived via that pill still gets a "you're in
           Uttrykk territory" cue in addition to the same category-name
           breadcrumb every other category page now shows. -->
      <div class="flex items-center justify-center gap-2">
        <span>
          💬 Includes <strong class="font-semibold text-gray-800 dark:text-gray-100">
            {data.uttrykkContext.count} fixed expressions
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        <a
          href={data.uttrykkContext.backHref}
          class="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          Back to Uttrykk
        </a>
      </div>
    {/if}
  </div>
  {#if sets.length > 0}
    {#snippet setChip(label: string, id: string | null)}
      {#if id === selectedSet}
        <span
          aria-current="page"
          class="rounded-full bg-indigo-600 px-3 py-1 text-sm text-white dark:bg-indigo-500"
        >
          {label}
        </span>
      {:else}
        <a
          href={setHref(id)}
          data-sveltekit-reset="false"
          class="rounded-full bg-gray-100 px-3 py-1 text-sm text-gray-700 hover:bg-gray-200 focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:outline-none dark:bg-indigo-900/40 dark:text-gray-200 dark:hover:bg-indigo-900/60"
        >
          {label}
        </a>
      {/if}
    {/snippet}
    <nav
      aria-label={m.grammar_sets_label()}
      class="mx-auto mt-3 flex w-full max-w-lg flex-wrap justify-center gap-2 px-2"
      data-testid="vocab-set-chips"
    >
      {@render setChip(m.grammar_sets_all(), null)}
      {#each sets as s (s.id)}
        {@render setChip(s.label, s.id)}
      {/each}
    </nav>
  {/if}
  <VocabFlashcardPage
    entries={data.entries}
    level={data.level}
    {sectionLabel}
    {nextSet}
    language={languageStore.current}
    prevCategory={data.prevCategory}
    nextCategory={data.nextCategory}
    nextLocked={data.nextLocked}
  />
{:else}
  <div class="py-16 text-center">
    <h1 class="text-gray-700 dark:text-gray-300">{studyingLabel}</h1>
    <p class="mt-4 text-gray-600 dark:text-gray-300">
      {m.vocab_page_no_entries()}
    </p>
  </div>
{/if}
