<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import {
    loadProgressMap,
    loadProgressMapFromSupabaseOrNull,
    loadGrammarProgressMap,
    loadGrammarProgressFromSupabaseOrNull,
    getStreakFromStudyDays,
    buildLocalStudyDays,
    loadStudyDays,
    buildActivityGrid,
    resetProgressInSupabase,
    clearUserProgress
  } from '#lib/progress.ts';
  import type { ActivityCell } from '#lib/progress.ts';
  import { getLiveOwner, purgeParkedProgress } from '#lib/parked-progress.ts';
  import { CONTENT_INDEX } from '#lib/content-index.ts';
  import { estimateCefr, TARGET_SHARE, type Area, type LevelMastery } from '#lib/cefr-estimate.ts';
  import { resolveEntry, type ResolvedEntry } from '#lib/content-lookup.ts';
  import { filterProgressForPlan, freeGrammarRows, freeStatRows } from '#lib/free-progress.ts';
  import { isFreeGrammarTopic } from '#lib/access.ts';
  import type { CardProgress, CEFRLevel } from '#lib/types.ts';
  import { localeStore } from '#lib/localeStore.svelte.ts';
  import * as m from '#lib/paraglide/messages.js';
  import {
    vocabCategoryStatsForLevel,
    uttrykkThemeStatsForLevel,
    grammarTopicStatsForLevel,
    progressBucket
  } from '#lib/stats.ts';
  import { buildGrammarProgress } from '#lib/grammar/progress.ts';
  import {
    loadClozeStatsOrNull,
    loadQuizStatsOrNull,
    summariseClozeStats,
    summariseQuizStats,
    quizAccuracy,
    type QuizStatsMap
  } from '#lib/quiz-stats.ts';
  import { clozeStatRowsForLevel } from '#lib/cloze-stats.ts';
  import { checkCelebration } from '#lib/celebrations.svelte.ts';
  import type { QuizCategoryCount } from '#lib/quiz-gate.ts';
  // Counts only (level, category, vocab, uttrykk), no content, so it is safe in the client.
  import clozeCounts from '#lib/data/cloze-counts.json';
  import LevelStatRows from '#lib/components/LevelStatRows.svelte';
  import ClozeStatsPanel from '#lib/components/ClozeStatsPanel.svelte';
  import ContentTypeSummary from '#lib/components/ContentTypeSummary.svelte';
  import ProgressHubCard from '#lib/components/ProgressHubCard.svelte';
  import QuizStatsPanel from '#lib/components/QuizStatsPanel.svelte';
  import ActivityChart from '#lib/components/ActivityChart.svelte';
  import DueBadge from '#lib/components/DueBadge.svelte';
  import TrialEndedNotice from '#lib/components/TrialEndedNotice.svelte';
  import PlusUpsell from '#lib/components/PlusUpsell.svelte';

  // ── State ────────────────────────────────────────────────────────────────────
  let progressMap = $state<Record<string, CardProgress>>({});
  // Grammar progress is a separate store (keyed by question id). The level/category
  // fields on these CardProgress entries carry the CEFR level and the topic.
  let grammarMap = $state<Record<string, CardProgress>>({});
  // Quiz stats (attempts / correct per word) are a third store, separate from FSRS state
  // (quiz-progress.md). They have no schedule, so they never feed a due count.
  let quizStats = $state<QuizStatsMap>({});
  // Sentences stats (cloze_progress / `cloze-stats-` keys): the same counts, a separate store
  // (cloze-quiz.md, Phase 3). They feed only the Sentences section of the Quiz tab.
  let clozeStats = $state<QuizStatsMap>({});
  let confirmReset = $state(false);
  let resetting = $state(false);
  let mounted = $state(false);
  // Grammar is the largest read, so it loads on its own and never holds the page back.
  let grammarStatus = $state<'loading' | 'ok' | 'error'>('loading');
  // A Plus read (vocab, quiz or sentences) failed: the numbers may be incomplete.
  let loadFailed = $state(false);
  let retrying = $state(false);
  // Bumped when a reset starts and again when it clears the maps. A load that began before that
  // must not put the deleted progress back on screen when its response arrives.
  let resetEpoch = 0;
  // Counts grammar requests. Only the newest may apply its result, so an older read that finishes
  // late (the initial one after a successful retry) cannot overwrite it.
  let grammarRequestId = 0;

  // Activity chart state
  let activityCells = $state<ActivityCell[]>([]);
  let streak = $state(0);
  let activityLoading = $state(true);

  // 3-A: plan gate
  let user = $derived(page.data.user);
  let displayName = $derived(page.data.displayName as string | null);
  let plan = $derived(page.data.plan as 'free' | 'plus');
  let isPlus = $derived(plan === 'plus');

  // ── Derived totals ────────────────────────────────────────────────────────────
  // Free users only see stats for cards they can still study: progress in categories
  // that are Plus-only now is left out of every number below (src/lib/free-progress.ts).
  // The stored progress is untouched, and Plus users see their full map. Streak and the
  // activity chart still use the raw maps, since studying on a day is real either way.
  const visibleMap = $derived(filterProgressForPlan(progressMap, isPlus, resolveEntry));

  // ── Grammar totals ─────────────────────────────────────────────────────────
  const isNb = $derived(localeStore.current === 'nb');
  // Grammar is rolled up through grammar/progress.ts, which resolves every
  // card's topic and level live from its id (not the stored snapshot).
  // Free users' grammar numbers cover only what the policy lets them practise
  // (FREE_GRAMMAR_TOPICS via isFreeGrammarTopic), in both totals and progress.
  const grammarProgress = $derived(
    buildGrammarProgress(grammarMap, new Date(), isPlus ? undefined : isFreeGrammarTopic)
  );
  const grammarSeen = $derived(grammarProgress.overall.seen);

  // Quiz totals and per-level breakdown, with levels resolved live from each id.
  const quizSummary = $derived(summariseQuizStats(quizStats, (id) => resolveEntry(id)?.level));
  const quizCardAccuracy = $derived(quizAccuracy(quizSummary.total));

  // Sentences totals and per-level breakdown, resolved the same way (live level per id).
  const clozeSummary = $derived(summariseClozeStats(clozeStats, (id) => resolveEntry(id)?.level));

  const levels = ['A1', 'A2', 'B1', 'B2', 'C'] as const;

  const levelColors: Record<CEFRLevel, string> = {
    A1: 'bg-green-500',
    A2: 'bg-teal-500',
    B1: 'bg-blue-500',
    B2: 'bg-indigo-500',
    C: 'bg-purple-500'
  };

  const levelTextColors: Record<CEFRLevel, string> = {
    A1: 'text-green-700 dark:text-green-400',
    A2: 'text-teal-700 dark:text-teal-400',
    B1: 'text-blue-700 dark:text-blue-400',
    B2: 'text-indigo-700 dark:text-indigo-400',
    C: 'text-purple-700 dark:text-purple-400'
  };

  interface LevelStat {
    level: CEFRLevel;
    seen: number;
    learning: number;
    review: number;
    relearning: number;
    due: number;
  }

  /** A progress row paired with its *live* resolved location (Phase 5,
   * permanent-structural-fix.md) — content-lookup.ts's resolveEntry(),
   * not the stored CardProgress.level/.category snapshot, which goes
   * stale the moment an entry moves level/category/vocab↔uttrykk without
   * being reviewed again. Built once from progressMap and reused by every
   * summary stat below (vocab/uttrykk split, per-level bars, CEFR estimate)
   * so none of them re-read the stale stored fields directly. An id that no
   * longer resolves anywhere (entry deleted outright, not moved) is simply
   * absent here — dropped silently, same convention as stats.ts. */
  interface ResolvedCard {
    card: CardProgress;
    resolved: ResolvedEntry;
  }

  function resolveCards(map: Record<string, CardProgress>): ResolvedCard[] {
    const out: ResolvedCard[] = [];
    for (const [id, card] of Object.entries(map)) {
      const resolved = resolveEntry(id);
      if (resolved) out.push({ card, resolved });
    }
    return out;
  }

  /**
   * Shared by the Vocabulary and Uttrykk blocks' free-tier per-level summary
   * card — each filters resolvedCards down to its own content type first
   * (see vocabResolvedCards/uttrykkResolvedCards below), then calls this
   * against the full A1..C levels list so the active level's card can just
   * look itself up. Levels are read from each card's *live* resolved
   * location (`resolved.level`), not the stored `CardProgress.level`
   * snapshot — so a card moved to a different level since it was last
   * reviewed still buckets under its current level immediately, matching
   * vocabCategoryStatsForLevel/uttrykkThemeStatsForLevel in stats.ts.
   */
  function buildLevelStats(cards: ResolvedCard[], levelsList: readonly CEFRLevel[]): LevelStat[] {
    const now = new Date();
    return levelsList.map((level) => {
      const lvlCards = cards.filter((rc) => rc.resolved.level === level).map((rc) => rc.card);
      return {
        level,
        seen: lvlCards.length,
        learning: lvlCards.filter((c) => progressBucket(c) === 'learning').length,
        review: lvlCards.filter((c) => progressBucket(c) === 'review').length,
        relearning: lvlCards.filter((c) => progressBucket(c) === 'relearning').length,
        due: lvlCards.filter((c) => new Date(c.fsrs.due) <= now).length
      };
    });
  }

  // All progress rows paired with their live-resolved location. Recomputed
  // whenever progressMap changes (mount, reset, etc.) — cheap, see Phase 1's
  // Performance notes (permanent-structural-fix.md): resolveEntry() is a
  // single Map lookup per id against content already loaded for this route.
  const resolvedCards = $derived<ResolvedCard[]>(resolveCards(visibleMap));

  // Display totals come from the resolved cards, not from visibleMap. filterProgressForPlan
  // keeps ids that resolve nowhere (deleted entries), and resolveCards drops them, so counting
  // visibleMap would show a total, enable Share and hide the empty state for cards that are
  // never displayed. visibleMap itself stays as it is, for storage and plan filtering.
  const allCards = $derived(resolvedCards.map((rc) => rc.card));
  const totalSeen = $derived(allCards.length);

  const byState = $derived({
    learning: allCards.filter((c) => progressBucket(c) === 'learning').length,
    review: allCards.filter((c) => progressBucket(c) === 'review').length,
    relearning: allCards.filter((c) => progressBucket(c) === 'relearning').length
  });

  // ── Vocabulary vs. Uttrykk split ──────────────────────────────────────────
  // Split by each card's *live* resolved type (Phase 5,
  // permanent-structural-fix.md), not the stored `CardProgress.category`
  // sentinel this used to filter on. That sentinel-based check (category
  // === 'uttrykk', plus a key-based UTTRYKK_C_KEYS lookup for C, whose
  // uttrykk entries carry real category slugs rather than the sentinel) was
  // exact at review time but went stale the moment an entry moved vocab↔
  // uttrykk without being reviewed again — `resolved.type` (which file the
  // id currently resolves in, from content-lookup.ts) replaces both checks
  // uniformly across all five levels, live.
  const vocabResolvedCards = $derived(resolvedCards.filter((rc) => rc.resolved.type === 'vocab'));
  const uttrykkResolvedCards = $derived(
    resolvedCards.filter((rc) => rc.resolved.type === 'uttrykk')
  );
  const vocabCards = $derived(vocabResolvedCards.map((rc) => rc.card));
  const uttrykkCards = $derived(uttrykkResolvedCards.map((rc) => rc.card));

  function computeDueToday(cards: CardProgress[]): number {
    const now = new Date();
    return cards.filter((c) => new Date(c.fsrs.due) <= now).length;
  }

  const vocabSeen = $derived(vocabCards.length);
  const vocabDue = $derived(computeDueToday(vocabCards));
  const vocabLevelStats = $derived<LevelStat[]>(buildLevelStats(vocabResolvedCards, levels));

  const uttrykkSeen = $derived(uttrykkCards.length);
  const uttrykkDue = $derived(computeDueToday(uttrykkCards));
  // All five levels now — C is included via the key-based split above, using
  // its own real category slugs as "themes" (see uttrykkThemeStatsForLevel
  // in stats.ts).
  const uttrykkLevelStats = $derived<LevelStat[]>(buildLevelStats(uttrykkResolvedCards, levels));

  const vocabMastered = $derived(vocabCards.filter((c) => progressBucket(c) === 'review').length);
  const uttrykkMastered = $derived(
    uttrykkCards.filter((c) => progressBucket(c) === 'review').length
  );
  const grammarDue = $derived(grammarProgress.overall.due);

  // Sum of all three content types, shown as the plain "Due today" number above
  // the tabs. Each type's "Study due now" button lives in the panel header
  // (vocab/uttrykk -> /review?type=..., grammar -> /review/grammar).
  const totalDueToday = $derived(vocabDue + uttrykkDue + grammarDue);

  // ── Content-type tabs (my-progress-update.md) ───────────────────────────────
  // The four hub cards are the tabs. Restored in onMount: ?tab= wins, then the
  // last-used tab from localStorage, then 'vocab'.
  type ProgressTab = 'vocab' | 'uttrykk' | 'grammar' | 'quiz';
  const PROGRESS_TABS: readonly ProgressTab[] = ['vocab', 'uttrykk', 'grammar', 'quiz'];
  const ACTIVE_TAB_KEY = 'stats-active-tab';
  const PANEL_ID = 'progress-panel';

  function isProgressTab(v: string | null | undefined): v is ProgressTab {
    return !!v && (PROGRESS_TABS as readonly string[]).includes(v);
  }

  let activeTab = $state<ProgressTab>('vocab');

  function setActiveTab(tab: ProgressTab) {
    activeTab = tab;
    try {
      localStorage.setItem(ACTIVE_TAB_KEY, tab);
    } catch {
      /* ignore */
    }
    // Keep the tab in the URL (no new history entry) so refresh/share keeps it.
    try {
      const url = new URL(page.url.href);
      url.searchParams.set('tab', tab);
      // url is built from page.url (already base-aware), so resolve() is not needed.
      // eslint-disable-next-line svelte/no-navigation-without-resolve
      goto(url, { shallow: true, replace: true, state: page.state });
    } catch {
      /* ignore */
    }
  }

  /**
   * Arrow / Home / End navigation for the content-type tabs (ARIA tabs pattern,
   * automatic activation): Left/Right move with wrap-around, Home/End jump to the
   * first/last tab. Selection and focus move together, so the focus ring and the
   * panel always agree. Wired onto each card button (not the tablist div) so the
   * handler sits on an interactive element.
   */
  function onProgressTabKeydown(e: KeyboardEvent) {
    const current = PROGRESS_TABS.findIndex(
      (t) => `tab-${t}` === (e.currentTarget as HTMLElement).id
    );
    if (current === -1) return;
    const last = PROGRESS_TABS.length - 1;
    let next: number;
    switch (e.key) {
      case 'ArrowRight':
        next = current === last ? 0 : current + 1;
        break;
      case 'ArrowLeft':
        next = current === 0 ? last : current - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }
    e.preventDefault();
    const tab = PROGRESS_TABS[next];
    setActiveTab(tab);
    document.getElementById(`tab-${tab}`)?.focus();
  }

  // Due per level for the level-tab badges: only the active tab's content type,
  // so the badge matches what the panel below shows. Per-type totals stay on
  // the cards, and totalDueToday stays the combined number. Quiz has no schedule, so its
  // tab never shows a due badge.
  const dueByLevel = $derived<Record<CEFRLevel, number>>(
    Object.fromEntries(
      levels.map((lvl) => [
        lvl,
        activeTab === 'vocab'
          ? (vocabLevelStats.find((s) => s.level === lvl)?.due ?? 0)
          : activeTab === 'uttrykk'
            ? (uttrykkLevelStats.find((s) => s.level === lvl)?.due ?? 0)
            : activeTab === 'grammar'
              ? grammarProgress.byLevel[lvl].due
              : 0
      ])
    ) as Record<CEFRLevel, number>
  );

  const activeTabDue = $derived(
    activeTab === 'vocab'
      ? vocabDue
      : activeTab === 'uttrykk'
        ? uttrykkDue
        : activeTab === 'grammar'
          ? grammarDue
          : 0
  );
  const activeTabIcon = $derived(
    activeTab === 'vocab'
      ? '📖'
      : activeTab === 'uttrykk'
        ? '💬'
        : activeTab === 'grammar'
          ? '📐'
          : '🧠'
  );
  // The button studies the selected level only (the badge next to it shows the same
  // number); the secondary link below studies every level's due cards. Both /review and
  // /review/grammar read ?level=.
  const activeReviewHref = $derived.by(() => {
    const level = encodeURIComponent(activeLevel);
    return activeTab === 'grammar'
      ? `/review/grammar?level=${level}`
      : `/review?type=${activeTab}&level=${level}`;
  });
  const activeReviewAllHref = $derived(
    activeTab === 'grammar' ? '/review/grammar' : `/review?type=${activeTab}`
  );

  // ── Level tabs (Phase 3) ─────────────────────────────────────────────────────
  const ACTIVE_LEVEL_KEY = 'stats-active-level';

  function isCEFRLevel(v: string): v is CEFRLevel {
    return (levels as readonly string[]).includes(v);
  }

  let activeLevel = $state<CEFRLevel>('A1');

  function setActiveLevel(level: CEFRLevel) {
    activeLevel = level;
    try {
      localStorage.setItem(ACTIVE_LEVEL_KEY, level);
    } catch {
      /* ignore */
    }
  }

  // ── Per-level rows (my-progress-update.md) ───────────────────────────────
  // Per-level rows for the three content-type blocks — same StatRow shape
  // for all three (see stats.ts), rendered through the one LevelStatRows
  // component (Phase 2).
  // Free users see A1 in full and, above A1, only rows for the 3 free categories per level
  // (freeStatRows); Plus sees every row.
  const vocabRowsForActiveLevel = $derived(
    freeStatRows(vocabCategoryStatsForLevel(activeLevel, visibleMap), activeLevel, 'vocab', isPlus)
  );
  const uttrykkRowsForActiveLevel = $derived(
    freeStatRows(uttrykkThemeStatsForLevel(activeLevel, visibleMap), activeLevel, 'uttrykk', isPlus)
  );
  // Free users see the topics that are free at this level first, then the rest as locked
  // teasers that link to the topic page (freeGrammarRows). Plus sees all.
  const grammarRowsForActiveLevel = $derived(
    freeGrammarRows(grammarTopicStatsForLevel(activeLevel, grammarMap, isNb), activeLevel, isPlus)
  );

  // Sentences bars for the active level (Quiz tab): totals from cloze-counts.json, limited to
  // what a free user's plan reaches; practiced / mastered from the Sentences stats.
  const clozeRowsForActiveLevel = $derived(
    clozeStatRowsForLevel(
      activeLevel,
      clozeStats,
      clozeCounts as unknown as QuizCategoryCount[],
      isPlus,
      resolveEntry
    )
  );

  // Free-tier per-level summary cards — the vocabLevelStats/uttrykkLevelStats
  // arrays always have one entry per level (buildLevelStats maps over all
  // five unconditionally), so these lookups always resolve.
  const activeVocabLevelStat = $derived(vocabLevelStats.find((ls) => ls.level === activeLevel)!);
  const activeUttrykkLevelStat = $derived(
    uttrykkLevelStats.find((ls) => ls.level === activeLevel)!
  );

  // Live-resolved per-level grammar numbers (grammar/progress.ts), not the
  // stored CardProgress.level snapshot.
  const grammarSeenForActiveLevel = $derived(grammarProgress.byLevel[activeLevel].seen);
  const grammarDueForActiveLevel = $derived(grammarProgress.byLevel[activeLevel].due);
  const grammarMasteredForActiveLevel = $derived(grammarProgress.byLevel[activeLevel].review);

  // ── CEFR estimate ─────────────────────────────────────────────────────────────
  // Plus only: free users can reach too little above A1 for a level to mean anything.
  // Null while the data is incomplete, so a failed read never shows a level that is too low.
  const cefrEstimate = $derived.by(() => {
    if (!isPlus || loadFailed || grammarStatus !== 'ok') return null;
    const byLevel = Object.fromEntries(
      levels.map((level) => {
        const words = (type: 'vocab' | 'uttrykk') => ({
          total: Object.values(CONTENT_INDEX[level][type]).reduce(
            (sum, ids) => sum + ids.length,
            0
          ),
          mastered: resolvedCards.filter(
            (rc) =>
              rc.resolved.level === level &&
              rc.resolved.type === type &&
              progressBucket(rc.card) === 'review'
          ).length
        });
        const grammar = grammarProgress.byLevel[level];
        return [
          level,
          {
            vocab: words('vocab'),
            uttrykk: words('uttrykk'),
            grammar: { total: grammar.total, mastered: grammar.review }
          }
        ];
      })
    ) as Record<CEFRLevel, LevelMastery>;
    return estimateCefr(byLevel);
  });

  const cefrText = $derived.by(() => {
    if (!cefrEstimate) return '';
    const { reached, next } = cefrEstimate;
    if (!next) return m.stats_level_top();
    if (!reached) return m.stats_level_none();
    return m.stats_level_reached({ level: reached, next });
  });

  const areas: Area[] = ['vocab', 'uttrykk', 'grammar'];
  const areaLabels: Record<Area, () => string> = {
    vocab: () => m.stats_vocabulary_heading(),
    uttrykk: () => m.stats_uttrykk_heading(),
    grammar: () => m.stats_grammar_heading()
  };

  // ── Share / clipboard ───────────────────────────────────────────────────────
  let copied = $state(false);

  function buildShareText(): string {
    const parts: string[] = [];

    if (byState.review > 0) {
      parts.push(m.stats_share_memorized({ count: byState.review }));
    } else if (totalSeen > 0) {
      parts.push(m.stats_share_explored({ count: totalSeen }));
    }

    if (cefrEstimate?.reached) {
      parts.push(m.stats_share_currently_at({ level: cefrEstimate.reached }));
    }

    if (streak >= 3) parts.push(m.stats_share_streak({ count: streak }));

    return parts.join(' · ') + ' 🇳🇴 norskeord.no';
  }

  async function handleShare() {
    const text = buildShareText();
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 2500);
    } catch {
      // Fallback: prompt with pre-filled text
      prompt(m.stats_share_copy_prompt(), text);
    }
  }

  // Loads the grammar store. For guest/free users this is a synchronous localStorage read, so
  // grammarMap is already set when the call returns. For Plus users a failed read keeps the
  // current map and raises grammarStatus = 'error' instead of passing as "no grammar progress".
  async function loadGrammar(userId: string | undefined) {
    const epoch = resetEpoch;
    const requestId = ++grammarRequestId;
    if (isPlus && userId) {
      grammarStatus = 'loading';
      const map = await loadGrammarProgressFromSupabaseOrNull(userId);
      if (epoch !== resetEpoch || requestId !== grammarRequestId) return;
      if (map) {
        grammarMap = map;
        grammarStatus = 'ok';
      } else {
        grammarStatus = 'error';
      }
    } else {
      grammarMap = loadGrammarProgressMap();
      grammarStatus = 'ok';
    }
  }

  // Loads vocab, quiz and sentences stats in parallel. A Plus read that fails keeps what the
  // page already has and sets loadFailed, so the banner can offer a retry.
  async function loadMain(userId: string | undefined) {
    const epoch = resetEpoch;
    const plusId = isPlus && userId ? userId : null;
    const [vocab, quiz, cloze] = await Promise.all([
      plusId ? loadProgressMapFromSupabaseOrNull(plusId) : loadProgressMap(),
      loadQuizStatsOrNull(plusId),
      loadClozeStatsOrNull(plusId)
    ]);
    if (epoch !== resetEpoch) return;
    if (vocab) progressMap = vocab;
    if (quiz) quizStats = quiz;
    if (cloze) clozeStats = cloze;
    loadFailed = !vocab || !quiz || !cloze;
  }

  async function retryLoad() {
    retrying = true;
    const userId = page.data.user?.id as string | undefined;
    try {
      await Promise.all([loadGrammar(userId), loadMain(userId)]);
    } finally {
      retrying = false;
    }
  }

  onMount(async () => {
    const userId = page.data.user?.id as string | undefined;

    // Start grammar first so its request overlaps the others; the page does not wait for it.
    void loadGrammar(userId);
    await loadMain(userId);
    mounted = true;

    // Restore the active level tab, or default to where cefrEstimate (just
    // recomputed above via progressMap) says the learner currently is.
    try {
      const saved = localStorage.getItem(ACTIVE_LEVEL_KEY);
      if (saved && isCEFRLevel(saved)) {
        activeLevel = saved;
      } else {
        // The level with the most cards seen.
        const counts = levels.map(
          (level) => resolvedCards.filter((rc) => rc.resolved.level === level).length
        );
        const most = Math.max(...counts);
        if (most > 0) activeLevel = levels[counts.indexOf(most)];
      }
    } catch {
      /* ignore */
    }

    // Restore the active content tab: a valid ?tab= wins, then the last-used
    // tab from localStorage, then the 'vocab' default.
    try {
      const fromUrl = page.url.searchParams.get('tab');
      const saved = localStorage.getItem(ACTIVE_TAB_KEY);
      if (isProgressTab(fromUrl)) activeTab = fromUrl;
      else if (isProgressTab(saved)) activeTab = saved;
    } catch {
      /* ignore */
    }

    if (isPlus && userId) {
      streak = 0; // streak comes from study_days below
      // study_days already counts grammar reviews (saveGrammarProgress calls
      // recordStudyDay), so no separate grammar handling is needed here.
      const studyDays = await loadStudyDays(userId).catch(() => ({}) as Record<string, number>);
      // 53 weeks (a year) for Plus: the chart shows all of it on a wide screen and 26 weeks
      // on a narrow one (ActivityChart.svelte).
      activityCells = buildActivityGrid(studyDays, 53);
      // Same local-date rule the study_days rows are written with (todayLocalDate), and the
      // same function the free/guest branch below and the celebrations use. Counting with UTC
      // dates (toISOString) was off by one for part of each day for learners ahead of or
      // behind UTC.
      streak = getStreakFromStudyDays(studyDays);
    } else {
      // Free/guest: derive streak + activity from vocab, grammar AND quiz activity, so a
      // grammar-only or multiple-choice-only session still counts. There is no study_days
      // table for these users; see buildLocalStudyDays.
      const localStudyDays = buildLocalStudyDays(progressMap, grammarMap, quizStats);
      streak = getStreakFromStudyDays(localStudyDays);
      activityCells = buildActivityGrid(localStudyDays, 26);
    }

    activityLoading = false;

    // Plus fallback for a milestone reached on a day with no session (celebrations.md, Phase 5).
    // It does nothing for a guest or a free learner. It runs after the page has loaded, so a slow
    // check never holds the stats back.
    void checkCelebration({ trigger: 'my-progress', userId: userId ?? null, plan });
  });

  async function handleReset() {
    if (!confirmReset) return;
    resetting = true;
    resetEpoch++;
    try {
      const userId = page.data.user?.id as string | undefined;
      // The page can be stale: another tab may have logged out and logged in as someone else, so
      // the live keys now belong to that account. Reset nothing in that case (not Supabase, not
      // localStorage) and reload so the page shows the current session. A free user has no server
      // copy, so wiping another account's live keys cannot be undone. Signed-in pages only: a
      // guest page may legitimately show keys whose owner marker is a session that expired.
      const liveOwner = getLiveOwner();
      if (userId && liveOwner && liveOwner !== userId) {
        location.reload();
        return;
      }
      if (userId && isPlus) {
        // Plus: Supabase is the only store — wipe vocab + grammar + quiz + study days
        await resetProgressInSupabase(userId);
        // Also clear leftovers of a failed migration (live keys and parked blobs), or the next
        // login would upload the old progress again. resetProgressInSupabase logs a failed
        // delete and never throws, so this runs either way; the user asked for a full reset.
        clearUserProgress();
        purgeParkedProgress(userId);
      } else {
        // Guest / free: wipe localStorage (clears the progress-, grammar-, quiz-stats- and
        // cloze-stats- keys), plus this account's parked blobs when signed in
        clearUserProgress();
        if (userId) purgeParkedProgress(userId);
      }
      resetEpoch++;
      progressMap = {};
      grammarMap = {};
      quizStats = {};
      clozeStats = {};
      activityCells = buildActivityGrid({}, isPlus ? 53 : 26);
      // The reset is the new truth: clear a failure banner and a grammar status that an
      // invalidated load can no longer update.
      loadFailed = false;
      grammarStatus = 'ok';
      streak = 0;
    } finally {
      confirmReset = false;
      resetting = false;
    }
  }
</script>

<div class="mx-auto max-w-4xl px-4 py-10 text-left">
  <!-- Header -->
  <div class="mb-8 flex items-start justify-between gap-4">
    <div>
      <h1>
        {displayName ? m.stats_title_named({ name: displayName }) : m.stats_title()}
      </h1>
      <p class="mt-1 text-gray-500 dark:text-gray-300">
        {isPlus
          ? m.stats_subtitle_plus()
          : user
            ? m.stats_subtitle_free()
            : m.stats_subtitle_guest()}
      </p>
      {#if !isPlus}
        <p class="mt-2 text-sm text-indigo-600 dark:text-indigo-400">
          🔁 {user ? m.stats_sync_upsell_free() : m.stats_sync_upsell_guest()}
          <a
            href="/plus"
            class="ml-1 font-semibold underline underline-offset-2 hover:text-indigo-800 dark:hover:text-indigo-200"
          >
            {m.stats_sync_upsell_cta()}
          </a>
        </p>
      {/if}
    </div>
    {#if mounted && totalSeen > 0}
      <button
        type="button"
        onclick={handleShare}
        class="shrink-0 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium transition
          {copied
          ? 'border-green-400 bg-green-50 text-green-700 dark:border-green-600 dark:bg-green-900/20 dark:text-green-400'
          : 'text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800'}"
      >
        {copied ? m.stats_share_copied() : m.stats_share_button()}
      </button>
    {/if}
  </div>

  <!-- End of a Plus trial: the page looks empty for this user, so say why (free-trial.md). -->
  <TrialEndedNotice variant="note" />

  {#if mounted && (loadFailed || grammarStatus === 'error')}
    <div
      role="alert"
      class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
    >
      <p>{m.stats_load_error()}</p>
      <button
        type="button"
        onclick={retryLoad}
        disabled={retrying}
        class="rounded-lg border border-amber-400 px-3 py-1.5 font-medium hover:bg-amber-100 disabled:opacity-60 dark:border-amber-600 dark:hover:bg-amber-900/40"
      >
        {m.stats_load_retry()}
      </button>
    </div>
  {/if}

  {#if !mounted}
    <p class="text-gray-600 dark:text-gray-300">{m.stats_loading()}</p>
  {:else if !loadFailed && grammarStatus === 'ok' && totalSeen === 0 && grammarSeen === 0 && quizSummary.total.answered === 0 && clozeSummary.total.answered === 0}
    <!-- Empty state -->
    <div
      class="rounded-xl border border-gray-200 bg-white p-10 text-center shadow-sm dark:border-white/10 dark:bg-indigo-950/60"
    >
      <p class="text-2xl">📚</p>
      <p class="mt-3 text-lg font-medium dark:text-white">{m.stats_empty_heading()}</p>
      <p class="mt-1 text-gray-500 dark:text-gray-300">{m.stats_empty_body()}</p>
      <a
        href="/"
        class="mt-5 inline-block rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
      >
        {m.stats_start_studying()}
      </a>
    </div>
  {:else}
    <!-- Hub: four cards that act as the content-type tabs (my-progress-update.md,
         quiz-progress.md). Study-due buttons, the grammar detail link and "Start quiz"
         live in the panel header. Two columns below sm so four cards fit a phone. -->
    <div class="mb-6">
      <p class="mb-3 text-sm text-gray-600 dark:text-gray-300">
        {m.stats_due_today()}:
        <span
          class="font-semibold {totalDueToday > 0
            ? 'text-red-600 dark:text-red-400'
            : 'text-gray-500 dark:text-gray-400'}"
        >
          {totalDueToday}
        </span>
      </p>
      <div
        class="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4"
        role="tablist"
        aria-label={m.stats_content_type_tabs()}
      >
        <ProgressHubCard
          id="tab-vocab"
          panelId={PANEL_ID}
          icon="📖"
          title={m.stats_vocabulary_heading()}
          seen={vocabSeen}
          mastered={vocabMastered}
          due={vocabDue}
          active={activeTab === 'vocab'}
          onSelect={() => setActiveTab('vocab')}
          onKeydown={onProgressTabKeydown}
        />
        <ProgressHubCard
          id="tab-uttrykk"
          panelId={PANEL_ID}
          icon="💬"
          title={m.stats_uttrykk_heading()}
          seen={uttrykkSeen}
          mastered={uttrykkMastered}
          due={uttrykkDue}
          active={activeTab === 'uttrykk'}
          onSelect={() => setActiveTab('uttrykk')}
          onKeydown={onProgressTabKeydown}
        />
        <ProgressHubCard
          id="tab-grammar"
          panelId={PANEL_ID}
          icon="📐"
          title={m.stats_grammar_heading()}
          seen={grammarSeen}
          mastered={grammarProgress.overall.review}
          due={grammarDue}
          active={activeTab === 'grammar'}
          onSelect={() => setActiveTab('grammar')}
          onKeydown={onProgressTabKeydown}
        />
        <ProgressHubCard
          id="tab-quiz"
          panelId={PANEL_ID}
          icon="🧠"
          title={m.stats_quiz_heading()}
          primary={quizCardAccuracy === null ? '–' : `${quizCardAccuracy}%`}
          primaryLabel={m.stats_quiz_accuracy_label()}
          secondary={m.stats_quiz_answered_count({ count: quizSummary.total.answered })}
          active={activeTab === 'quiz'}
          onSelect={() => setActiveTab('quiz')}
          onKeydown={onProgressTabKeydown}
        />
      </div>
    </div>
    <!-- ── Level tabs ───────────────────────────────────────── -->
    <div
      class="mb-6 flex gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-white/10 dark:bg-indigo-900/30"
      role="tablist"
      aria-label={m.stats_by_level()}
    >
      {#each levels as lvl (lvl)}
        <button
          type="button"
          role="tab"
          aria-selected={activeLevel === lvl}
          onclick={() => setActiveLevel(lvl)}
          aria-label={dueByLevel[lvl] > 0
            ? m.stats_level_tab_due_aria({ level: lvl, count: dueByLevel[lvl] })
            : lvl}
          class="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-semibold transition-colors {activeLevel ===
          lvl
            ? `${levelColors[lvl]} text-white`
            : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5'}"
        >
          {lvl}
          {#if dueByLevel[lvl] > 0}
            <span
              class="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-xs leading-5 font-bold text-white ring-1 ring-white/70"
              aria-hidden="true"
            >
              {dueByLevel[lvl] > 99 ? '99+' : dueByLevel[lvl]}
            </span>
          {/if}
        </button>
      {/each}
    </div>

    <!-- ── Content panel: header ────────────────────────────────────────────────────── -->
    <div id={PANEL_ID} role="tabpanel" aria-labelledby="tab-{activeTab}">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <h2 class="!my-0">
            {activeTabIcon}
            {activeTab === 'vocab'
              ? m.stats_vocabulary_heading()
              : activeTab === 'uttrykk'
                ? m.stats_uttrykk_heading()
                : activeTab === 'grammar'
                  ? m.stats_grammar_heading()
                  : m.stats_quiz_heading()}
          </h2>
          <DueBadge count={dueByLevel[activeLevel]} />
        </div>
        <div class="flex flex-wrap items-center gap-3">
          {#if activeTab === 'quiz'}
            <a
              href="/quiz?level={encodeURIComponent(activeLevel)}"
              class="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 focus:ring-4 focus:ring-blue-300 focus:outline-none"
            >
              <span aria-hidden="true">🧠</span>
              {m.quiz_start()}
            </a>
          {/if}
          {#if activeTab === 'grammar'}
            <a
              href="/my-progress/grammar"
              class="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {m.stats_all_grammar_topics()}
            </a>
          {/if}
          {#if activeTabDue > dueByLevel[activeLevel]}
            <a
              href={activeReviewAllHref}
              class="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {m.stats_study_all_due({ count: activeTabDue })}
            </a>
          {/if}
          {#if dueByLevel[activeLevel] > 0}
            <a
              href={activeReviewHref}
              class="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 focus:ring-4 focus:ring-red-300 focus:outline-none"
            >
              <span aria-hidden="true">📌</span>
              {m.stats_study_due_now()}
            </a>
          {/if}
        </div>
      </div>

      <!-- ── Content panel: Vocabulary ─────────────────────────────────────────────────────────── -->
      {#if activeTab === 'vocab'}
        <ContentTypeSummary
          stat={activeVocabLevelStat}
          level={activeLevel}
          levelColor={levelColors[activeLevel]}
          levelTextColor={levelTextColors[activeLevel]}
        />
        {#if vocabRowsForActiveLevel.length > 0}
          <div class="mb-8">
            <LevelStatRows
              rows={vocabRowsForActiveLevel}
              levelColor={levelColors[activeLevel]}
              level={activeLevel}
              reviewType="vocab"
            />
          </div>
        {/if}
        {#if !isPlus && activeLevel !== 'A1'}
          <PlusUpsell
            heading={m.stats_plus_category_heading()}
            body={m.stats_plus_category_body()}
          />
        {/if}

        <!-- ── Content panel: Uttrykk ──────────────────────────────────────────── -->
      {:else if activeTab === 'uttrykk'}
        <ContentTypeSummary
          stat={activeUttrykkLevelStat}
          level={activeLevel}
          levelColor={levelColors[activeLevel]}
          levelTextColor={levelTextColors[activeLevel]}
        />
        {#if uttrykkRowsForActiveLevel.length > 0}
          <div class="mb-8">
            <LevelStatRows
              rows={uttrykkRowsForActiveLevel}
              levelColor={levelColors[activeLevel]}
              level={activeLevel}
              reviewType="uttrykk"
            />
          </div>
        {/if}
        {#if !isPlus && activeLevel !== 'A1'}
          <PlusUpsell heading={m.stats_plus_theme_heading()} body={m.stats_plus_theme_body()} />
        {/if}

        <!-- ── Content panel: Grammar (closes the panel) ─────────────────────────────────────────────── -->
      {:else if activeTab === 'quiz'}
        <!-- Content panel: Quiz. The Grammar comment above labels the last branch below. -->
        <QuizStatsPanel summary={quizSummary.byLevel[activeLevel]} />
        <!-- Sentences (cloze-quiz.md, Phase 5): its own counts and per-category bars. -->
        <ClozeStatsPanel
          summary={clozeSummary.byLevel[activeLevel]}
          rows={clozeRowsForActiveLevel}
          levelColor={levelColors[activeLevel]}
          practiceHref="/quiz?mode=sentences&level={encodeURIComponent(activeLevel)}"
        />
        {#if !isPlus && activeLevel !== 'A1'}
          <PlusUpsell
            testid="cloze-plus-upsell"
            heading={m.stats_plus_category_heading()}
            body={m.stats_plus_category_body()}
          />
        {/if}
      {:else}
        <div
          class="mb-3 grid grid-cols-3 divide-x divide-gray-100 overflow-hidden rounded-xl border border-gray-200 dark:divide-white/10 dark:border-white/10"
        >
          {#each [{ label: m.stats_grammar_practiced(), value: grammarSeenForActiveLevel, color: 'text-gray-800 dark:text-white' }, { label: m.stats_grammar_due(), value: grammarDueForActiveLevel, color: 'text-red-600 dark:text-red-400' }, { label: m.stats_grammar_mastered(), value: grammarMasteredForActiveLevel, color: 'text-green-600 dark:text-green-400' }] as stat (stat.label)}
            <div class="bg-white p-4 text-center dark:bg-indigo-950/60">
              <p class="text-2xl font-bold {stat.color}">{stat.value}</p>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-300">{stat.label}</p>
            </div>
          {/each}
        </div>
        {#if grammarStatus === 'loading'}
          <p class="mb-3 text-sm text-gray-600 dark:text-gray-300">{m.stats_grammar_loading()}</p>
        {/if}
        <!-- Grammar rows: free topics first, then locked teasers for free users (freeGrammarRows). -->
        {#if grammarRowsForActiveLevel.length > 0}
          <div class="mb-8">
            <LevelStatRows
              rows={grammarRowsForActiveLevel}
              levelColor={levelColors[activeLevel]}
              level={activeLevel}
              reviewType="grammar"
            />
          </div>
        {/if}
      {/if}
    </div>

    <!-- ── CEFR estimate and activity chart ─────────────────────────────────────────────── -->
    {#if (totalSeen > 0 || grammarSeen > 0) && cefrEstimate}
      <div
        class="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-3 sm:p-5 dark:border-blue-800 dark:bg-blue-900/20"
      >
        <p class="text-sm font-semibold tracking-wide text-blue-600 uppercase dark:text-blue-400">
          {m.stats_cefr_label()}
        </p>
        <p class="mt-1 text-base text-gray-800 dark:text-gray-200">{cefrText}</p>
        <table class="mt-3 w-full table-fixed text-left text-gray-800 dark:text-gray-200">
          <caption class="mb-2 text-left text-xs text-gray-600 dark:text-gray-400">
            {m.stats_level_caption()}
          </caption>
          <thead>
            <tr>
              <td class="w-8 sm:w-12"></td>
              {#each areas as area (area)}
                <th
                  scope="col"
                  class="pl-2 text-xs font-semibold wrap-break-word sm:pl-4 sm:text-sm"
                >
                  {areaLabels[area]()}
                  <span class="block font-normal text-gray-600 dark:text-gray-400">
                    {m.stats_level_goal({ goal: String(Math.round(TARGET_SHARE[area] * 100)) })}
                  </span>
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each cefrEstimate.levels as row (row.level)}
              <tr>
                <th
                  scope="row"
                  class="text-sm font-semibold {row.level === cefrEstimate.next
                    ? 'text-blue-600 dark:text-blue-400'
                    : ''}"
                >
                  {row.level}
                </th>
                {#each areas as area (area)}
                  {const result = $derived(row.areas.find((a) => a.area === area))}
                  <td class="py-1.5 pl-2 align-top sm:pl-4">
                    {#if result}
                      <!-- The percentage below carries the value, so the bar is decorative. -->
                      <div
                        class="relative h-2 rounded-full bg-gray-200 dark:bg-gray-700"
                        aria-hidden="true"
                      >
                        <div
                          class="h-full rounded-full {result.passed
                            ? 'bg-green-500'
                            : 'bg-blue-500'}"
                          style:width="{result.pct}%"
                        ></div>
                        <div
                          class="absolute -top-0.5 -bottom-0.5 w-0.5 bg-gray-700 dark:bg-gray-200"
                          style:left="{result.targetPct}%"
                        ></div>
                      </div>
                      <span class="text-xs tabular-nums">
                        {result.pct}%
                        {#if result.passed}<span aria-hidden="true">✓</span>{/if}
                      </span>
                    {:else}
                      <span class="text-xs">–</span>
                    {/if}
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    <div
      class="mb-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-indigo-950/60"
    >
      <p class="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
        {m.stats_activity_heading()}
      </p>

      <ActivityChart cells={activityCells} {streak} loading={activityLoading} {isPlus} />
    </div>

    <!-- ── Reset ──────────────────────────────────────────────────────────────── -->
    <div class="mt-8 border-t border-white/10 pt-8">
      <h2 class="mb-2 text-red-600 dark:text-red-400">
        {m.stats_danger_zone()}
      </h2>
      <p class="mb-4 text-sm text-gray-500 dark:text-gray-300">
        {user ? m.stats_danger_body_signed_in() : m.stats_danger_body_guest()}
      </p>

      {#if confirmReset}
        <div class="flex flex-wrap items-center gap-3">
          <p class="text-sm font-medium text-red-600 dark:text-red-400">
            {m.stats_confirm_question()}
          </p>
          <button
            onclick={handleReset}
            disabled={resetting}
            class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {resetting ? m.stats_resetting() : m.stats_confirm_yes()}
          </button>
          <button
            onclick={() => (confirmReset = false)}
            disabled={resetting}
            class="rounded-lg border border-white/20 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-white/10 disabled:opacity-60 dark:text-gray-300"
          >
            {m.stats_cancel()}
          </button>
        </div>
      {:else}
        <button
          onclick={() => (confirmReset = true)}
          class="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          {m.stats_reset_button()}
        </button>
      {/if}
    </div>
  {/if}
</div>
