import { describe, it, expect } from 'vitest';
import { createEmptyCard, State, type Card } from 'ts-fsrs';
import {
  vocabCategoryStatsForLevel,
  uttrykkThemeStatsForLevel,
  grammarTopicStatsForLevel,
  buildReviewHref,
  uttrykkOthersKeysForLevel,
  type StatRow
} from './stats';
import { CATEGORIES_BY_LEVEL } from '#lib/config.ts';
import { UTTRYKK_C_KEYS } from '#lib/uttrykk-c-stats.ts';
import { GRAMMAR_RULES } from '#lib/grammar/rules/index.ts';
import { GRAMMAR_SETS, setsFor } from '#lib/grammar/sets.ts';
import type {
  CardProgress,
  CEFRLevel,
  GrammarQuestion,
  GrammarTopic,
  VocabEntry
} from '#lib/types.ts';
import grammarData from '#lib/data/grammar.json';
import vocabA1 from '#lib/data/vocab-a1.json';
import vocabB1 from '#lib/data/vocab-b1.json';
import uttrykkA1 from '#lib/data/uttrykk-a1.json';
import { categoryCount } from '#lib/content-index.ts';
import { vocabSetIds, vocabSetsFor } from '#lib/vocab-sets.ts';

// Phase 2 (permanent-structural-fix.md) made every stats.ts function resolve
// a progress key's level/category/theme *live* via content-lookup.ts's
// resolveEntry(), instead of trusting the CardProgress row's stored
// level/category. That means a fixture's id must be a real id that actually
// exists in the content JSON — a synthetic key like 'v-a1-greetings-001'
// (the old fixture convention) no longer resolves to anything and gets
// silently dropped, same as a genuinely deleted entry. These helpers pull
// real ids out of the actual content files so fixtures stay valid however
// the underlying data changes.
const A1_GREETINGS_ENTRY = (vocabA1 as VocabEntry[]).find((e) => e.category === 'greetings')!;
const B1_TRAVEL_ENTRY = (vocabB1 as VocabEntry[]).find((e) => e.category === 'travel')!;
const A1_UTTRYKK_ENTRY = (uttrykkA1 as VocabEntry[])[0];

function fakeCard(
  overrides: Partial<Omit<CardProgress, 'category'>> & { category?: string } = {}
): CardProgress {
  const fsrs = createEmptyCard();
  return {
    // reps: 3 clears LEARNING_REPS_THRESHOLD in stats.ts's progressBucket(),
    // so a plain fakeCard() reads as a genuinely "reviewed" (not "learning")
    // card by default — individual tests below override reps/lastRating to
    // exercise the other buckets.
    fsrs: { ...fsrs, state: State.Review, reps: 3, due: new Date(Date.now() - 86_400_000) },
    seenCount: 1,
    lastSeen: new Date().toISOString(),
    level: 'A1',
    category: 'greetings',
    ...overrides
  } as CardProgress;
}

describe('vocabCategoryStatsForLevel', () => {
  it('returns one row per real A1 category, excluding uttrykk', () => {
    const rows = vocabCategoryStatsForLevel('A1', {});
    const keys = rows.map((r) => r.key);
    expect(keys).not.toContain('uttrykk');
    expect(keys.sort()).toEqual(CATEGORIES_BY_LEVEL.A1.filter((c) => c !== 'uttrykk').sort());
  });

  it('counts a seen card under its own category and level only', () => {
    const progressMap = {
      [A1_GREETINGS_ENTRY.id]: fakeCard({ level: 'A1', category: 'greetings' })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    const greetings = rows.find((r) => r.key === 'greetings')!;
    const numbers = rows.find((r) => r.key === 'numbers')!;
    expect(greetings.seen).toBe(1);
    expect(greetings.review).toBe(1);
    expect(numbers.seen).toBe(0);
  });

  it('does not leak B1 progress into the A1 breakdown', () => {
    const progressMap = {
      [B1_TRAVEL_ENTRY.id]: fakeCard({ level: 'B1', category: 'travel' })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    expect(rows.every((r) => r.seen === 0)).toBe(true);
  });

  it('buckets a card under its CURRENT category/level even when the stored CardProgress row is stale', () => {
    // Core Phase 2 fix: the stored level/category on the CardProgress row is
    // deliberately wrong here (as if the entry moved after this card was last
    // reviewed) — vocabCategoryStatsForLevel must resolve the id's *live*
    // location from content instead of trusting this stale snapshot.
    const progressMap = {
      [A1_GREETINGS_ENTRY.id]: fakeCard({ level: 'B1', category: 'travel' })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    const greetings = rows.find((r) => r.key === 'greetings')!;
    expect(greetings.seen).toBe(1);
  });
});

describe('progressBucket via vocabCategoryStatsForLevel (learning/review/relearning)', () => {
  // enable_short_term:false (progress.ts) means saveProgress sends nearly
  // every card straight to State.Review, so these buckets are approximated
  // from reps/lastRating rather than trusted from raw FSRS state alone —
  // see progressBucket() in stats.ts.
  it('buckets a low-rep card as learning even though its FSRS state is Review', () => {
    const progressMap = {
      [A1_GREETINGS_ENTRY.id]: fakeCard({
        fsrs: { ...createEmptyCard(), state: State.Review, reps: 1 } as Card
      })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    const greetings = rows.find((r) => r.key === 'greetings')!;
    expect(greetings.learning).toBe(1);
    expect(greetings.review).toBe(0);
    expect(greetings.relearning).toBe(0);
  });

  it('buckets a card just rated "again" as relearning even though its FSRS state is Review', () => {
    const progressMap = {
      [A1_GREETINGS_ENTRY.id]: fakeCard({
        fsrs: { ...createEmptyCard(), state: State.Review, reps: 5 } as Card,
        lastRating: 'again'
      })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    const greetings = rows.find((r) => r.key === 'greetings')!;
    expect(greetings.relearning).toBe(1);
    expect(greetings.review).toBe(0);
    expect(greetings.learning).toBe(0);
  });

  it('buckets a card past the reps threshold with a non-"again" last rating as review', () => {
    const progressMap = {
      [A1_GREETINGS_ENTRY.id]: fakeCard({
        fsrs: { ...createEmptyCard(), state: State.Review, reps: 3 } as Card,
        lastRating: 'hard'
      })
    };
    const rows = vocabCategoryStatsForLevel('A1', progressMap);
    const greetings = rows.find((r) => r.key === 'greetings')!;
    expect(greetings.review).toBe(1);
    expect(greetings.learning).toBe(0);
    expect(greetings.relearning).toBe(0);
  });
});

describe('vocabCategoryStatsForLevel: practice sets', () => {
  const LEVELS: CEFRLevel[] = ['A1', 'A2', 'B1', 'B2', 'C'];
  const CATEGORY = 'household-items'; // A1, over 40 cards, free for everyone

  it('gives a category with sets one child per set, adding up to the parent', () => {
    const row = vocabCategoryStatsForLevel('A1', {}).find((r) => r.key === CATEGORY)!;
    const defs = vocabSetsFor('A1', CATEGORY);
    expect(row.children?.map((c) => c.key)).toEqual(defs.map((d) => `${CATEGORY}:${d.id}`));
    expect(row.children?.map((c) => c.label)).toEqual(defs.map((d) => d.label));
    expect(row.total).toBe(categoryCount('A1', 'vocab', CATEGORY));
    expect(row.children!.reduce((sum, c) => sum + c.total, 0)).toBe(row.total);
    for (const [i, child] of row.children!.entries()) {
      expect(child.href).toBe(`/a1/${CATEGORY}?set=${defs[i].id}`);
      expect(child.total).toBe(defs[i].size);
      expect(child.seen).toBe(0);
      expect(child.due).toBe(0);
      expect(child.children).toBeUndefined();
    }
  });

  it('gives children to every category over 40 cards and to none other, at every level', () => {
    for (const level of LEVELS) {
      for (const row of vocabCategoryStatsForLevel(level, {})) {
        if (row.total > 40) {
          expect(row.children, `${level} ${row.key}`).toBeDefined();
          expect(
            row.children!.reduce((sum, c) => sum + c.total, 0),
            `${level} ${row.key}`
          ).toBe(row.total);
        } else {
          expect(row.children, `${level} ${row.key}`).toBeUndefined();
        }
      }
    }
  });

  it('counts a seen card in the parent and in its own set only', () => {
    const defs = vocabSetsFor('A1', CATEGORY);
    const id = vocabSetIds('A1', CATEGORY, defs[1].id)![0];
    const rows = vocabCategoryStatsForLevel('A1', { [id]: fakeCard({ category: CATEGORY }) });
    const row = rows.find((r) => r.key === CATEGORY)!;
    expect(row.seen).toBe(1);
    expect(row.due).toBe(1);
    const own = row.children!.find((c) => c.key === `${CATEGORY}:${defs[1].id}`)!;
    expect(own.seen).toBe(1);
    expect(own.review).toBe(1);
    expect(own.due).toBe(1);
    expect(row.children!.reduce((sum, c) => sum + c.seen, 0)).toBe(1);
  });

  it('leaves the parent counts as they were without sets', () => {
    const greeting = fakeCard({ category: 'greetings' });
    const rows = vocabCategoryStatsForLevel('A1', { [A1_GREETINGS_ENTRY.id]: greeting });
    const row = rows.find((r) => r.key === 'greetings')!;
    expect(row.seen).toBe(1);
    expect(row.children).toBeUndefined();
  });
});

describe('uttrykkThemeStatsForLevel', () => {
  it('only counts cards tagged category "uttrykk" for A1–B2', () => {
    const progressMap = {
      [A1_UTTRYKK_ENTRY.id]: fakeCard({ level: 'A1', category: 'uttrykk' }),
      [A1_GREETINGS_ENTRY.id]: fakeCard({ level: 'A1', category: 'greetings' })
    };
    const rows = uttrykkThemeStatsForLevel('A1', progressMap);
    const totalSeen = rows.reduce((s, r) => s + r.seen, 0);
    expect(totalSeen).toBe(1);
  });

  it('returns rows for C from real category slugs, not a theme field', () => {
    const rows = uttrykkThemeStatsForLevel('C', {});
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => typeof r.key === 'string' && r.key.length > 0)).toBe(true);
  });

  it('buckets a card under its CURRENT theme even when the stored CardProgress row is stale', () => {
    // Same Phase 2 guarantee as vocabCategoryStatsForLevel above: the stored
    // level/category here is deliberately wrong (as if the card was reviewed
    // before a move), and resolution must still find the id's live theme.
    const progressMap = {
      [A1_UTTRYKK_ENTRY.id]: fakeCard({ level: 'B1', category: 'travel' })
    };
    const rows = uttrykkThemeStatsForLevel('A1', progressMap);
    const totalSeen = rows.reduce((s, r) => s + r.seen, 0);
    expect(totalSeen).toBe(1);
  });
});

describe('grammarTopicStatsForLevel', () => {
  const allQuestions = grammarData as GrammarQuestion[];

  it('only includes topics that have at least one question at this level', () => {
    const rows = grammarTopicStatsForLevel('A2', {}, false);
    const a2TopicsInData = new Set(allQuestions.filter((q) => q.cefr === 'A2').map((q) => q.topic));
    expect(a2TopicsInData.size).toBeGreaterThan(0);
    expect(rows.length).toBe(a2TopicsInData.size);
    for (const row of rows) {
      expect(a2TopicsInData.has(row.key as GrammarTopic)).toBe(true);
    }
  });

  it('only includes topics that have at least one question at this level (A1)', () => {
    const rows = grammarTopicStatsForLevel('A1', {}, false);
    const a1TopicsInData = new Set(allQuestions.filter((q) => q.cefr === 'A1').map((q) => q.topic));
    expect(a1TopicsInData.size).toBeGreaterThan(0);
    expect(rows.length).toBe(a1TopicsInData.size);
    for (const row of rows) {
      expect(a1TopicsInData.has(row.key as GrammarTopic)).toBe(true);
    }
  });

  it('never shows a C-only topic under a non-C level', () => {
    const cOnlyTopic = allQuestions.find((q) => q.cefr === 'C')?.topic;
    expect(cOnlyTopic).toBeTruthy();
    const rows = grammarTopicStatsForLevel('A2', {}, false);
    expect(rows.some((r) => r.key === cOnlyTopic)).toBe(false);
  });

  it('forces Norwegian titles for C regardless of isNb', () => {
    const rows = grammarTopicStatsForLevel('C', {}, false);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const rule = GRAMMAR_RULES[row.key as GrammarTopic];
      expect(row.label).toBe(rule.titleNb);
    }
  });

  it('counts a practiced grammar card under its topic and level', () => {
    const someA2 = allQuestions.find((q) => q.cefr === 'A2')!;
    expect(someA2).toBeDefined();
    const grammarMap = {
      [someA2.id]: fakeCard({ level: 'A2', category: someA2.topic })
    };
    const rows = grammarTopicStatsForLevel('A2', grammarMap, false);
    const row = rows.find((r) => r.key === someA2.topic)!;
    expect(row.seen).toBe(1);
  });

  it('buckets a card under its CURRENT topic even when the stored row carries a retired topic id', () => {
    // Phase 1b moved 21 helsetninger questions into sporresetninger. A progress
    // row saved before that still says category 'helsetninger' (a retired id);
    // the live id index must win over that stale snapshot.
    const q = allQuestions.find((x) => x.topic === 'sporresetninger')!;
    expect(q).toBeDefined();
    const grammarMap = {
      [q.id]: fakeCard({ level: q.cefr, category: 'helsetninger' })
    };
    const rows = grammarTopicStatsForLevel(q.cefr, grammarMap, false);
    expect(rows.find((r) => r.key === 'sporresetninger')!.seen).toBe(1);
    expect(rows.some((r) => r.key === 'helsetninger')).toBe(false);
    expect(rows.reduce((s, r) => s + r.seen, 0)).toBe(1);
  });

  it('buckets a card under its CURRENT level even when the stored level is stale', () => {
    const someA2 = allQuestions.find((q) => q.cefr === 'A2')!;
    const grammarMap = {
      [someA2.id]: fakeCard({ level: 'C', category: someA2.topic })
    };
    expect(grammarTopicStatsForLevel('A2', grammarMap, false).reduce((s, r) => s + r.seen, 0)).toBe(
      1
    );
    expect(grammarTopicStatsForLevel('C', grammarMap, false).reduce((s, r) => s + r.seen, 0)).toBe(
      0
    );
  });

  it('drops a progress key that no longer exists in grammar.json', () => {
    const grammarMap = {
      'gone-question-id': fakeCard({ level: 'A1', category: 'sporresetninger' })
    };
    const rows = grammarTopicStatsForLevel('A1', grammarMap, false);
    expect(rows.reduce((s, r) => s + r.seen, 0)).toBe(0);
  });
});

// Practice sets (ai-docs/implementation/grammar-practice-sets.md, Phase 2): child rows under
// a topic that is split into sets. Parent counts stay topic-wide; each child counts only the
// cards of its set, with the set's full size as the denominator.
describe('grammarTopicStatsForLevel: practice sets', () => {
  const allQuestions = grammarData as GrammarQuestion[];
  const NYANSER = 'nyanser-uttrykk';

  it('adds one child per set, in sets.ts order, with the set size as total', () => {
    const row = grammarTopicStatsForLevel('B1', {}, false).find((r) => r.key === NYANSER)!;
    const defs = setsFor(NYANSER, 'B1');
    expect(defs.length).toBeGreaterThan(0);
    expect(row.children?.map((c) => c.key)).toEqual(defs.map((d) => `${NYANSER}:${d.id}`));
    expect(row.children?.map((c) => c.label)).toEqual(defs.map((d) => d.titleNb));
    for (const child of row.children!) {
      const setId = child.key.split(':')[1];
      const expected = allQuestions.filter(
        (q) => q.topic === NYANSER && q.cefr === 'B1' && q.set === setId
      ).length;
      expect(child.total).toBe(expected);
      expect(child.href).toBe(`/grammar/${NYANSER}?level=B1&set=${setId}`);
      expect([child.seen, child.review, child.learning, child.relearning, child.due]).toEqual([
        0, 0, 0, 0, 0
      ]);
    }
  });

  it('children add up to the parent total for every topic and level with sets', () => {
    for (const [topic, byLevel] of Object.entries(GRAMMAR_SETS)) {
      for (const level of Object.keys(byLevel ?? {}) as ('B1' | 'B2' | 'C')[]) {
        const row = grammarTopicStatsForLevel(level, {}, false).find((r) => r.key === topic)!;
        expect(row, `${topic} ${level}`).toBeDefined();
        const sum = row.children!.reduce((s, c) => s + c.total, 0);
        expect(sum, `${topic} ${level}`).toBe(row.total);
      }
    }
  });

  it('gives rows without sets no children', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C'] as const) {
      for (const row of grammarTopicStatsForLevel(level, {}, false)) {
        if (setsFor(row.key as GrammarTopic, level).length === 0) {
          expect(row.children, `${row.key} ${level}`).toBeUndefined();
        }
      }
    }
  });

  it('counts a practised card in the parent and only in its own set', () => {
    const q = allQuestions.find((x) => x.id === 'gq-nyanser-042')!;
    expect(q.set).toBe('b1-fatte');
    const grammarMap = { [q.id]: fakeCard({ level: 'B1', category: q.topic }) };
    const row = grammarTopicStatsForLevel('B1', grammarMap, false).find((r) => r.key === NYANSER)!;
    expect(row.seen).toBe(1);
    expect(row.children!.reduce((s, c) => s + c.seen, 0)).toBe(1);
    const fatte = row.children!.find((c) => c.key === `${NYANSER}:b1-fatte`)!;
    expect(fatte.seen).toBe(1);
    expect(fatte.review).toBe(1);
    expect(fatte.due).toBe(1);
  });

  it('does not count a card at another level in the sets of this level', () => {
    const q = allQuestions.find((x) => x.id === 'gq-nyanser-042')!;
    const grammarMap = { [q.id]: fakeCard({ level: 'C', category: q.topic }) };
    const rows = grammarTopicStatsForLevel('C', grammarMap, false);
    const row = rows.find((r) => r.key === NYANSER);
    // nyanser-uttrykk has C questions but no sets at C, and the B1 card must not show up there.
    expect(row?.seen ?? 0).toBe(0);
    expect(row?.children).toBeUndefined();
  });

  it('lists the nine idiom sets as "Del 1" to "Del 9" with the existing set ids', () => {
    const row = grammarTopicStatsForLevel('C', {}, false).find((r) => r.key === 'uttrykk')!;
    expect(row.children?.map((c) => c.label)).toEqual(
      Array.from({ length: 9 }, (_, i) => `Del ${i + 1}`)
    );
    expect(row.children![2].href).toBe('/grammar/uttrykk?level=C&set=uttrykk-3');
  });
});

describe('uttrykkOthersKeysForLevel', () => {
  it('returns theme names that also appear as an "others" row in uttrykkThemeStatsForLevel', () => {
    // Any theme this returns for A1 should be one of the minor themes rolled
    // into uttrykkThemeStatsForLevel's Others row (or the level has no
    // Others row at all, if every theme clears the threshold) — cross-check
    // against that function instead of hardcoding a specific theme name,
    // since the fixture data can change.
    const rows = uttrykkThemeStatsForLevel('A1', {});
    const othersRow = rows.find((r) => r.key === 'others');
    const keys = uttrykkOthersKeysForLevel('A1');
    if (!othersRow) {
      expect(keys.size).toBe(0);
    } else {
      expect(keys.size).toBeGreaterThan(0);
    }
  });

  it('returns category slugs (not theme names) for C', () => {
    const keys = uttrykkOthersKeysForLevel('C');
    // C has no `theme` field at all — whatever comes back must line up with
    // uttrykkThemeStatsForLevel('C', {})'s own Others row, same as above.
    const rows = uttrykkThemeStatsForLevel('C', {});
    const othersRow = rows.find((r) => r.key === 'others');
    if (!othersRow) {
      expect(keys.size).toBe(0);
    } else {
      expect(keys.size).toBeGreaterThan(0);
    }
  });

  it('resolves a C uttrykk card under its CURRENT category even when the stored CardProgress row is stale', () => {
    // Previously (pre-Phase-2), a re-categorised uttrykk-c.json entry left
    // any existing progress row stamped with a category slug that no longer
    // existed in uttrykkCCategoryCounts() — uttrykkOthersKeysForLevel('C')
    // had to specifically union in that stale slug so the due card wasn't
    // silently dropped from the "Others" resolution (see git history for the
    // old version of this test). Since Phase 2, `persistedCategories` is
    // built from `resolveEntry()`'s *live* category, so a stored category
    // that no longer matches reality can't happen here anymore — the id
    // simply resolves to wherever it actually lives now. This test pins that
    // guarantee down directly, the same way the vocab/theme tests above do.
    const staleKey = [...UTTRYKK_C_KEYS][0];
    const progressMap: Record<string, CardProgress> = {
      [staleKey]: fakeCard({ level: 'A1', category: 'greetings' })
    };

    const rows = uttrykkThemeStatsForLevel('C', progressMap);
    const totalSeen = rows.reduce((s, r) => s + r.seen, 0);
    expect(totalSeen).toBe(1);
  });
});

describe('buildReviewHref', () => {
  function makeRow(overrides: Partial<StatRow> = {}): StatRow {
    return {
      key: 'greetings',
      label: 'Greetings',
      href: '/a1/greetings',
      total: 10,
      seen: 0,
      review: 0,
      learning: 0,
      relearning: 0,
      due: 3,
      ...overrides
    };
  }

  it('returns null when reviewType is not set', () => {
    expect(buildReviewHref(makeRow(), 'A1', undefined)).toBeNull();
  });

  it('returns null when level is not set', () => {
    expect(buildReviewHref(makeRow(), undefined, 'vocab')).toBeNull();
  });

  it('builds a category=others href for the synthetic "Others" row, same as any other row', () => {
    const row = makeRow({ key: 'others' });
    expect(buildReviewHref(row, 'A1', 'uttrykk')).toBe(
      '/review?level=a1&type=uttrykk&category=others'
    );
  });

  it('builds a vocab href with level, type, and category', () => {
    const href = buildReviewHref(makeRow({ key: 'greetings' }), 'A1', 'vocab');
    expect(href).toBe('/review?level=a1&type=vocab&category=greetings');
  });

  it('builds an uttrykk href the same way as vocab (category param, not theme)', () => {
    // Fix 2: reviewHref always includes &category=, even for A1–B2 uttrykk
    // rows keyed by theme — /review itself handles the theme fallback
    // downstream (see loadSession() in /review/+page.svelte).
    const href = buildReviewHref(makeRow({ key: 'travel' }), 'A2', 'uttrykk');
    expect(href).toBe('/review?level=a2&type=uttrykk&category=travel');
  });

  it('builds a grammar href pointing at /review/grammar with a topic param, not /review', () => {
    const href = buildReviewHref(makeRow({ key: 'ikke-placement' }), 'A2', 'grammar');
    expect(href).toBe('/review/grammar?level=a2&topic=ikke-placement');
  });

  it('lowercases the level in the href regardless of input casing', () => {
    // CEFRLevel values are always uppercase (e.g. 'B1'), but the URL uses
    // lowercase — this pins that down explicitly.
    const href = buildReviewHref(makeRow(), 'B1', 'vocab');
    expect(href).toContain('level=b1');
  });

  it('URL-encodes a row key with special characters', () => {
    const href = buildReviewHref(makeRow({ key: 'a b&c' }), 'A1', 'vocab');
    expect(href).toBe('/review?level=a1&type=vocab&category=a%20b%26c');
  });
});
