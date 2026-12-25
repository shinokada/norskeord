import { describe, it, expect } from 'vitest';
import {
  getDistractors,
  buildMCQuestion,
  buildFillQuestion,
  buildTypeQuestion,
  buildQuizSession,
  levenshtein,
  bareLemma,
  fsrsRatingToWrite
} from './quiz';
import type { VocabEntry, CardProgress } from '#lib/types.ts';
import { vocabKey } from '#lib/progress.ts';
import { createEmptyCard } from 'ts-fsrs';

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeEntry(overrides: Partial<VocabEntry> = {}): VocabEntry {
  // Unique id per norsk so id-keyed bugs (progress lookups) aren't masked by
  // fixtures sharing one id. Override `id` to build siblings with the same norsk.
  const norsk = overrides.norsk ?? 'jobbe';
  return {
    id: `w-test-${norsk}`,
    norsk: 'jobbe',
    english: 'to work',
    spanish: 'trabajar',
    ukrainian: 'працювати',
    example: 'Jeg liker å jobbe her.',
    example_english: 'I like to work here.',
    example_spanish: 'Me gusta trabajar aquí.',
    example_ukrainian: 'Мені подобається працювати тут.',
    level: 'B1',
    category: 'work',
    part: 'verb',
    ...overrides
  };
}

function makeProgress(daysUntilDue: number): CardProgress {
  const due = new Date();
  due.setDate(due.getDate() + daysUntilDue);
  return {
    fsrs: { ...createEmptyCard(), due },
    seenCount: 1,
    lastSeen: new Date().toISOString(),
    level: 'B1',
    category: 'work'
  };
}

// A pool large enough for distractor tests
const POOL: VocabEntry[] = [
  makeEntry({ norsk: 'jobbe', english: 'to work' }),
  makeEntry({ norsk: 'reise', english: 'to travel', category: 'travel' }),
  makeEntry({ norsk: 'spise', english: 'to eat', category: 'food' }),
  makeEntry({ norsk: 'sove', english: 'to sleep', category: 'health' }),
  makeEntry({ norsk: 'lese', english: 'to read', category: 'education' }),
  makeEntry({ norsk: 'skrive', english: 'to write', category: 'education' }),
  makeEntry({ norsk: 'snakke', english: 'to speak', category: 'communication' }),
  makeEntry({ norsk: 'høre', english: 'to listen', category: 'communication' }),
  makeEntry({
    norsk: 'gå',
    english: 'to walk',
    level: 'A1',
    category: 'verbs'
  }),
  makeEntry({
    norsk: 'komme',
    english: 'to come',
    level: 'A1',
    category: 'verbs'
  })
];

const TARGET = POOL[0]; // 'jobbe'

// ── levenshtein ───────────────────────────────────────────────────────────────

describe('levenshtein', () => {
  it('returns 0 for identical strings', () => {
    expect(levenshtein('jobbe', 'jobbe')).toBe(0);
  });

  it('returns 1 for a single substitution', () => {
    expect(levenshtein('jobbe', 'jobbе')).toBeLessThanOrEqual(1); // same letters, subtle
    expect(levenshtein('cat', 'bat')).toBe(1);
  });

  it('returns 1 for a single insertion', () => {
    expect(levenshtein('jobbe', 'jobbbe')).toBe(1);
  });

  it('returns 1 for a single deletion', () => {
    expect(levenshtein('jobbe', 'jobe')).toBe(1);
  });

  it('returns correct distance for longer differences', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });

  it('handles empty strings', () => {
    expect(levenshtein('', '')).toBe(0);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('', 'abc')).toBe(3);
  });

  it('is symmetric', () => {
    expect(levenshtein('jobbe', 'jobbet')).toBe(levenshtein('jobbet', 'jobbe'));
  });

  it('handles Norwegian characters', () => {
    expect(levenshtein('kjøre', 'kjore')).toBe(1);
    expect(levenshtein('bål', 'bal')).toBe(1);
  });
});

// ── getDistractors ────────────────────────────────────────────────────────────

describe('getDistractors', () => {
  it('returns exactly n entries', () => {
    const result = getDistractors(TARGET, POOL, 3);
    expect(result).toHaveLength(3);
  });

  it('never includes the target entry itself', () => {
    for (let i = 0; i < 20; i++) {
      const result = getDistractors(TARGET, POOL, 3);
      expect(result).not.toContain(TARGET);
    }
  });

  it('never includes an entry with the same english translation', () => {
    const result = getDistractors(TARGET, POOL, 3);
    for (const d of result) {
      expect(d.english).not.toBe(TARGET.english);
    }
  });

  it('never includes a sibling sense with the same norsk', () => {
    const target = makeEntry({ id: 'w-000001', norsk: 'bank (en)', english: 'bank (money)' });
    const sibling = makeEntry({ id: 'w-000002', norsk: 'bank (en)', english: 'bench' });
    const pool = [target, sibling, ...POOL];
    for (let i = 0; i < 30; i++) {
      expect(getDistractors(target, pool, 3)).not.toContain(sibling);
    }
  });

  it('never includes an entry that shares the target lemma (e.g. a plural card)', () => {
    const target = makeEntry({ norsk: 'bok (en)', lemma: 'bok', english: 'book' });
    const plural = makeEntry({ norsk: 'bøker (pl.)', lemma: 'bok', english: 'books' });
    const pool = [target, plural, ...POOL];
    for (let i = 0; i < 30; i++) {
      expect(getDistractors(target, pool, 3)).not.toContain(plural);
    }
  });

  it('falls back to the bare norsk when comparing entries without a lemma', () => {
    const target = makeEntry({ norsk: 'fot (en)', english: 'foot' });
    const other = makeEntry({ norsk: 'fot (et)', english: 'unit of length' });
    const pool = [target, other, ...POOL];
    for (let i = 0; i < 30; i++) {
      expect(getDistractors(target, pool, 3)).not.toContain(other);
    }
  });

  it('prefers entries from the same CEFR level', () => {
    // All B1 distractors should come from B1 when pool is large enough
    const b1Pool = POOL.filter((e) => e.level === 'B1');
    const result = getDistractors(TARGET, POOL, 3);
    // We have 6 other B1 entries — all 3 distractors should be B1
    for (const d of result) {
      expect(d.level).toBe('B1');
    }
    expect(b1Pool.length).toBeGreaterThanOrEqual(3);
  });

  it('falls back to other levels when same-level pool is too small', () => {
    // Create a target whose level has only 1 other entry. Deliberately not a
    // monolingual level (B2/C) — those gate distractors on `definition`,
    // which is a separate concern from the same-level-pool fallback this
    // test is checking.
    const smallPool: VocabEntry[] = [
      makeEntry({ norsk: 'sjelden', english: 'rarely', level: 'A2', category: 'archaic' }),
      makeEntry({ norsk: 'aldri', english: 'never', level: 'A2', category: 'archaic' }),
      ...POOL
    ];
    const a2Target = smallPool[0];
    // Only 1 other A2 entry — needs to pad from B1/A1 pool
    const result = getDistractors(a2Target, smallPool, 3);
    expect(result).toHaveLength(3);
    expect(result).not.toContain(a2Target);
  });

  it('returns fewer than n when pool is exhausted', () => {
    const tinyPool: VocabEntry[] = [TARGET, makeEntry({ norsk: 'reise', english: 'to travel' })];
    const result = getDistractors(TARGET, tinyPool, 3);
    expect(result.length).toBeLessThanOrEqual(3);
    expect(result).not.toContain(TARGET);
  });

  it('returns a different order on repeated calls (shuffle)', () => {
    const results = Array.from({ length: 20 }, () =>
      getDistractors(TARGET, POOL, 3).map((e) => e.norsk)
    );
    const unique = new Set(results.map((r) => r.join(',')));
    // With 20 draws from a 7-entry same-level pool, we expect at least 2 distinct orderings
    expect(unique.size).toBeGreaterThan(1);
  });
});

// ── buildMCQuestion ───────────────────────────────────────────────────────────

describe('buildMCQuestion', () => {
  it('returns a question with type "mc"', () => {
    const q = buildMCQuestion(TARGET, POOL);
    expect(q.type).toBe('mc');
  });

  it('has exactly 4 options', () => {
    const q = buildMCQuestion(TARGET, POOL);
    expect(q.options).toHaveLength(4);
  });

  it('includes the correct answer in options', () => {
    const q = buildMCQuestion(TARGET, POOL);
    expect(q.options).toContain(TARGET.english);
  });

  it('correctIndex points to the correct answer', () => {
    const q = buildMCQuestion(TARGET, POOL);
    expect(q.options[q.correctIndex]).toBe(TARGET.english);
  });

  it('prompt is the Norwegian word in noreng direction', () => {
    const q = buildMCQuestion(TARGET, POOL, 'noreng');
    expect(q.prompt).toBe(TARGET.norsk);
  });

  it('prompt is the English word in engnor direction', () => {
    const q = buildMCQuestion(TARGET, POOL, 'engnor');
    expect(q.prompt).toBe(TARGET.english);
  });

  it('correct answer is the Norwegian word in engnor direction', () => {
    const q = buildMCQuestion(TARGET, POOL, 'engnor');
    expect(q.options[q.correctIndex]).toBe(TARGET.norsk);
  });

  it('all options are unique', () => {
    const q = buildMCQuestion(TARGET, POOL);
    const unique = new Set(q.options);
    expect(unique.size).toBe(q.options.length);
  });

  it('engnor options never repeat the target norsk when a sibling sense exists', () => {
    const target = makeEntry({ id: 'w-000001', norsk: 'bank (en)', english: 'bank (money)' });
    const sibling = makeEntry({ id: 'w-000002', norsk: 'bank (en)', english: 'bench' });
    const pool = [target, sibling, ...POOL];
    for (let i = 0; i < 30; i++) {
      const q = buildMCQuestion(target, pool, 'engnor');
      expect(q.options.filter((o) => o === target.norsk)).toHaveLength(1);
    }
  });

  it('noreng options never include a sibling translation as a second correct answer', () => {
    const target = makeEntry({ id: 'w-000001', norsk: 'bank (en)', english: 'bank (money)' });
    const sibling = makeEntry({ id: 'w-000002', norsk: 'bank (en)', english: 'bench' });
    const pool = [target, sibling, ...POOL];
    for (let i = 0; i < 30; i++) {
      const q = buildMCQuestion(target, pool, 'noreng');
      expect(q.options).not.toContain('bench');
    }
  });

  it('correct answer appears at different positions across calls (shuffle)', () => {
    const positions = new Set(
      Array.from({ length: 40 }, () => buildMCQuestion(TARGET, POOL).correctIndex)
    );
    expect(positions.size).toBeGreaterThan(1);
  });

  it('entry reference is the original entry', () => {
    const q = buildMCQuestion(TARGET, POOL);
    expect(q.entry).toBe(TARGET);
  });
});

// ── bareLemma ─────────────────────────────────────────────────────────────────

describe('bareLemma', () => {
  it('strips a trailing (en) article', () => {
    expect(bareLemma('fot (en)')).toBe('fot');
  });

  it('strips a trailing (et) article', () => {
    expect(bareLemma('hus (et)')).toBe('hus');
  });

  it('strips a trailing (ei) article', () => {
    expect(bareLemma('ku (ei)')).toBe('ku');
  });

  it('leaves a word with no article unchanged', () => {
    expect(bareLemma('jobbe')).toBe('jobbe');
  });

  it('does not strip a parenthetical that is not a gender article', () => {
    expect(bareLemma('bank (finansinstitusjon)')).toBe('bank (finansinstitusjon)');
  });

  it('strips a leading å infinitive marker', () => {
    expect(bareLemma('å gifte seg')).toBe('gifte seg');
  });

  it('strips a dual-gender article combo', () => {
    expect(bareLemma('tann (en/ei)')).toBe('tann');
  });

  it('strips a three-way gender article combo', () => {
    expect(bareLemma('eple (en/ei/et)')).toBe('eple');
  });

  it('strips both a leading å and a trailing gender article', () => {
    expect(bareLemma('å håpe (et)')).toBe('håpe');
  });

  it('does not strip "å" when it is not a leading infinitive marker', () => {
    expect(bareLemma('gå')).toBe('gå');
  });
});

// ── buildFillQuestion ─────────────────────────────────────────────────────────

describe('buildFillQuestion', () => {
  it('returns a question with type "fill"', () => {
    const q = buildFillQuestion(TARGET);
    expect(q.type).toBe('fill');
  });

  it('answer is the Norwegian word', () => {
    const q = buildFillQuestion(TARGET);
    expect(q.answer).toBe(TARGET.norsk);
  });

  it('answer strips a gender article so the bare lemma is graded', () => {
    const withArticle = makeEntry({
      norsk: 'fot (en)',
      english: 'foot',
      example: 'Jeg har vondt i foten.',
      example_english: 'My foot hurts.'
    });
    const q = buildFillQuestion(withArticle);
    expect(q.answer).toBe('fot');
  });

  it('sentence contains "________" when the word appears verbatim in example', () => {
    // TARGET.example = 'Jeg liker å jobbe her.' and TARGET.norsk = 'jobbe'
    const q = buildFillQuestion(TARGET);
    expect(q.sentence).toContain('________');
  });

  it('falls back to a "Hva er..." prompt when norsk does not appear verbatim', () => {
    // The entry example uses an inflected form of the verb
    const inflected = makeEntry({
      norsk: 'kjøre',
      english: 'to drive',
      example: 'Han kjørte bilen.', // 'kjørte' ≠ 'kjøre'
      example_english: 'He drove the car.'
    });
    const q = buildFillQuestion(inflected);
    expect(q.sentence).toContain('Hva er det norske ordet for');
    expect(q.sentence).toContain(inflected.english);
    expect(q.isFallback).toBe(true);
  });

  it('uses the Norwegian definition prompt as the fallback at a monolingual level', () => {
    const inflected = makeEntry({
      norsk: 'kjøre',
      level: 'B2',
      definition: 'bevege seg i bil',
      example: 'Han kjørte bilen.'
    });
    const q = buildFillQuestion(inflected);
    expect(q.sentence).toBe('Hvilket ord betyr: «bevege seg i bil»?');
    expect(q.isFallback).toBe(true);
  });

  it('is not a fallback when the word appears verbatim in the example', () => {
    expect(buildFillQuestion(TARGET).isFallback).toBe(false);
  });

  it('entry reference is the original entry', () => {
    const q = buildFillQuestion(TARGET);
    expect(q.entry).toBe(TARGET);
  });
});

// ── buildTypeQuestion ─────────────────────────────────────────────────────────

describe('buildTypeQuestion', () => {
  it('returns a question with type "type"', () => {
    const q = buildTypeQuestion(TARGET);
    expect(q.type).toBe('type');
  });

  it('prompt is the English word', () => {
    const q = buildTypeQuestion(TARGET);
    expect(q.prompt).toBe(TARGET.english);
  });

  it('answer is the Norwegian word', () => {
    const q = buildTypeQuestion(TARGET);
    expect(q.answer).toBe(TARGET.norsk);
  });

  it('answer strips a gender article so the bare lemma is graded', () => {
    const withArticle = makeEntry({ norsk: 'hus (et)', english: 'house' });
    const q = buildTypeQuestion(withArticle);
    expect(q.answer).toBe('hus');
  });

  it('entry reference is the original entry', () => {
    const q = buildTypeQuestion(TARGET);
    expect(q.entry).toBe(TARGET);
  });
});

// ── buildQuizSession ──────────────────────────────────────────────────────────

describe('buildQuizSession', () => {
  it('returns the requested number of questions when pool is large enough', () => {
    const session = buildQuizSession(POOL, POOL, {}, 5);
    expect(session).toHaveLength(5);
  });

  it('never puts two senses of the same word back to back when others are available', () => {
    const senseA = makeEntry({
      id: 'w-100001',
      norsk: 'gang (en)',
      lemma: 'gang',
      sense: 'hvor ofte',
      english: 'time, occasion'
    });
    const senseB = makeEntry({
      id: 'w-100002',
      norsk: 'gang (en)',
      lemma: 'gang',
      sense: 'korridor',
      english: 'hallway'
    });
    const entries = [senseA, senseB, ...POOL];

    // The pool order is random, so repeat to cover many shuffles.
    for (let run = 0; run < 50; run++) {
      const session = buildQuizSession(entries, entries, {}, entries.length);
      expect(session).toHaveLength(entries.length);
      const indexes = session
        .map((q, i) => (q.entry.lemma === 'gang' ? i : -1))
        .filter((i) => i >= 0);
      expect(indexes).toHaveLength(2);
      expect(indexes[1] - indexes[0]).toBeGreaterThan(1);
    }
  });

  it('defaults to 10 questions when count is omitted', () => {
    // POOL has 10 entries — all new (no progress)
    const session = buildQuizSession(POOL, POOL, {});
    expect(session).toHaveLength(10);
  });

  it('respects count=5', () => {
    const session = buildQuizSession(POOL, POOL, {}, 5);
    expect(session).toHaveLength(5);
  });

  it('respects count=15 when pool has enough entries', () => {
    // Build a pool of 20 entries
    const bigPool = Array.from({ length: 20 }, (_, i) =>
      makeEntry({ norsk: `word${i}`, english: `word ${i} en` })
    );
    const session = buildQuizSession(bigPool, bigPool, {}, 15);
    expect(session).toHaveLength(15);
  });

  it('respects count=20 when pool has enough entries', () => {
    const bigPool = Array.from({ length: 25 }, (_, i) =>
      makeEntry({ norsk: `word${i}`, english: `word ${i} en` })
    );
    const session = buildQuizSession(bigPool, bigPool, {}, 20);
    expect(session).toHaveLength(20);
  });

  it('returns fewer questions when entries are fewer than count', () => {
    const tiny = POOL.slice(0, 3);
    const session = buildQuizSession(tiny, POOL, {}, 10);
    expect(session).toHaveLength(3);
  });

  it('each question has a valid type', () => {
    const session = buildQuizSession(POOL, POOL, {}, 8);
    for (const q of session) {
      expect(['mc', 'fill', 'type']).toContain(q.type);
    }
  });

  it('distributes question types roughly 50% mc, 25% fill, 25% type', () => {
    const session = buildQuizSession(POOL, POOL, {}, 8);
    const counts = { mc: 0, fill: 0, type: 0 };
    for (const q of session) counts[q.type]++;
    expect(counts.mc).toBe(4);
    expect(counts.fill).toBe(2);
    expect(counts.type).toBe(2);
  });

  it('places overdue cards before new cards', () => {
    const overdueEntry = makeEntry({ norsk: 'jobbe', english: 'to work' });
    const newEntry = makeEntry({ norsk: 'reise', english: 'to travel' });

    const progressMap: Record<string, CardProgress> = {
      [vocabKey(overdueEntry)]: makeProgress(-1) // overdue by 1 day
    };

    // Run several times to account for the internal shuffle within each group
    const overdueFirst = Array.from({ length: 20 }, () => {
      const session = buildQuizSession([newEntry, overdueEntry], POOL, progressMap, 2);
      return session[0].entry.norsk === 'jobbe';
    });

    // Overdue card should always be first since there is only one overdue entry
    expect(overdueFirst.every(Boolean)).toBe(true);
  });

  it('orders overdue, then new, then soonest-due top-up', () => {
    const overdue = makeEntry({ norsk: 'jobbe', english: 'to work' });
    const fresh = makeEntry({ norsk: 'reise', english: 'to travel' });
    const later = makeEntry({ norsk: 'spise', english: 'to eat' });
    const soon = makeEntry({ norsk: 'sove', english: 'to sleep' });

    const progressMap: Record<string, CardProgress> = {
      [vocabKey(overdue)]: makeProgress(-1),
      [vocabKey(later)]: makeProgress(10),
      [vocabKey(soon)]: makeProgress(2)
    };

    const session = buildQuizSession([later, soon, fresh, overdue], POOL, progressMap, 4);
    expect(session.map((q) => q.entry.norsk)).toEqual(['jobbe', 'reise', 'sove', 'spise']);
  });

  it('tops up with soonest-due cards when every card has progress and none is due', () => {
    const entries = Array.from({ length: 6 }, (_, i) =>
      makeEntry({ norsk: `word${i}`, english: `word ${i} en` })
    );
    // word0 is due in 6 days, word1 in 5, ... word5 in 1 day
    const progressMap: Record<string, CardProgress> = {};
    entries.forEach((e, i) => {
      progressMap[vocabKey(e)] = makeProgress(6 - i);
    });

    const session = buildQuizSession(entries, POOL, progressMap, 4);
    expect(session).toHaveLength(4);
    expect(session.map((q) => q.entry.norsk)).toEqual(['word5', 'word4', 'word3', 'word2']);
  });

  it('does not pad with not-yet-due cards when due + new already fill count', () => {
    const fresh = Array.from({ length: 3 }, (_, i) =>
      makeEntry({ norsk: `new${i}`, english: `new ${i} en` })
    );
    const waiting = makeEntry({ norsk: 'waiting', english: 'waiting en' });
    const progressMap: Record<string, CardProgress> = {
      [vocabKey(waiting)]: makeProgress(1)
    };

    const session = buildQuizSession([...fresh, waiting], POOL, progressMap, 3);
    expect(session).toHaveLength(3);
    expect(session.map((q) => q.entry.norsk)).not.toContain('waiting');
  });

  it('treats siblings with the same norsk independently', () => {
    const a = makeEntry({ id: 'w-000001', norsk: 'bank (en)', english: 'bank (money)' });
    const b = makeEntry({ id: 'w-000002', norsk: 'bank (en)', english: 'bench' });
    // Only the first sense has been studied (and is overdue).
    const progressMap: Record<string, CardProgress> = {
      'w-000001': makeProgress(-1)
    };

    const session = buildQuizSession([b, a], POOL, progressMap, 2);
    expect(session.map((q) => q.entry.id)).toEqual(['w-000001', 'w-000002']);
  });

  it('tops up with not-yet-due cards instead of returning an empty session', () => {
    const futureEntry = makeEntry({ norsk: 'jobbe', english: 'to work' });
    const progressMap: Record<string, CardProgress> = {
      [vocabKey(futureEntry)]: makeProgress(5) // due in 5 days
    };
    const session = buildQuizSession([futureEntry], POOL, progressMap, 1);
    expect(session).toHaveLength(1);
    expect(session[0].entry).toBe(futureEntry);
  });

  it('returns empty array when entries is empty', () => {
    expect(buildQuizSession([], POOL, {}, 10)).toHaveLength(0);
  });

  it('all questions reference entries from the provided entries array', () => {
    const session = buildQuizSession(POOL, POOL, {}, 5);
    for (const q of session) {
      expect(POOL).toContain(q.entry);
    }
  });
});

// ── fsrsRatingToWrite (quiz-progress.md, Phase 1) ─────────────────────────────

describe('fsrsRatingToWrite', () => {
  describe('multiple choice (guessable)', () => {
    it('writes nothing for a correct answer on an unseen card', () => {
      expect(fsrsRatingToWrite('mc', 'good', false)).toBeNull();
    });

    it('writes nothing for a correct answer on a seen card', () => {
      expect(fsrsRatingToWrite('mc', 'good', true)).toBeNull();
    });

    it('rates a wrong answer as again when the card already has progress', () => {
      expect(fsrsRatingToWrite('mc', 'again', true)).toBe('again');
    });

    it('never creates progress for an unseen card, even on a wrong answer', () => {
      expect(fsrsRatingToWrite('mc', 'again', false)).toBeNull();
    });
  });

  describe.each(['fill', 'type'] as const)('%s (recall)', (type) => {
    it.each(['good', 'hard', 'again'] as const)('writes the %s rating as is', (rating) => {
      expect(fsrsRatingToWrite(type, rating, true)).toBe(rating);
      expect(fsrsRatingToWrite(type, rating, false)).toBe(rating);
    });
  });
});
