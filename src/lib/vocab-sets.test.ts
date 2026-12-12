import { describe, it, expect } from 'vitest';
import type { CEFRLevel } from '$lib/types';
import { CONTENT_INDEX, categoryCount } from '$lib/content-index';
import {
  VOCAB_SET_INDEX,
  findVocabSet,
  hasVocabSets,
  parseVocabSetId,
  vocabSetId,
  vocabSetIds,
  vocabSetOf,
  vocabSetsFor
} from './vocab-sets';

const LEVELS: CEFRLevel[] = ['A1', 'A2', 'B1', 'B2', 'C'];

// Same threshold as scripts/assign-vocab-sets.mjs and build-content-index.mjs.
const SET_THRESHOLD = 40;
// The plan's sanity range for a set (assign-vocab-sets.mjs aims for about 25).
const MIN_SET_SIZE = 12;
const MAX_SET_SIZE = 35;

const HINT =
  'Run node scripts/assign-vocab-sets.mjs (then --apply), then pnpm content:index, ' +
  'and commit the data submodule.';

describe('vocab-set-index.json against the content index', () => {
  it('has sets for exactly the vocabulary categories over 40 cards, each card in one set', () => {
    for (const level of LEVELS) {
      for (const [category, ids] of Object.entries(CONTENT_INDEX[level].vocab)) {
        const sets = VOCAB_SET_INDEX[level][category];
        if (ids.length > SET_THRESHOLD) {
          expect(
            sets,
            `${level} ${category} has ${ids.length} cards but no sets. ${HINT}`
          ).toBeDefined();
          const inSets = Object.values(sets).flat();
          expect(inSets.length, `${level} ${category}: set sizes do not add up. ${HINT}`).toBe(
            ids.length
          );
          expect(
            new Set(inSets),
            `${level} ${category}: set ids differ from the category. ${HINT}`
          ).toEqual(new Set(ids));
        } else {
          expect(
            sets,
            `${level} ${category} has ${ids.length} cards and must have no sets`
          ).toBeUndefined();
        }
      }
    }
  });

  it('lists only categories that exist in the content index', () => {
    for (const level of LEVELS) {
      for (const category of Object.keys(VOCAB_SET_INDEX[level])) {
        expect(CONTENT_INDEX[level].vocab[category], `${level} ${category}`).toBeDefined();
      }
    }
  });

  it('keeps every set between 12 and 35 cards, under valid set numbers', () => {
    for (const level of LEVELS) {
      for (const [category, sets] of Object.entries(VOCAB_SET_INDEX[level])) {
        for (const [n, ids] of Object.entries(sets)) {
          expect(parseVocabSetId(vocabSetId(Number(n))), `${level} ${category} set ${n}`).toBe(
            Number(n)
          );
          expect(ids.length, `${level} ${category} del-${n}`).toBeGreaterThanOrEqual(MIN_SET_SIZE);
          expect(ids.length, `${level} ${category} del-${n}`).toBeLessThanOrEqual(MAX_SET_SIZE);
        }
      }
    }
  });

  it('puts no id in two sets', () => {
    const all = LEVELS.flatMap((level) =>
      Object.values(VOCAB_SET_INDEX[level]).flatMap((sets) => Object.values(sets).flat())
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('parseVocabSetId / vocabSetId', () => {
  it('round-trips del-N', () => {
    expect(vocabSetId(3)).toBe('del-3');
    expect(parseVocabSetId('del-3')).toBe(3);
    expect(parseVocabSetId('del-12')).toBe(12);
  });

  it('rejects anything else', () => {
    for (const bad of ['', 'del-0', 'del-01', 'del-', 'del-x', 'Del-1', 'set-1', '1', ' del-1']) {
      expect(parseVocabSetId(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseVocabSetId(null)).toBeNull();
    expect(parseVocabSetId(undefined)).toBeNull();
  });
});

describe('vocabSetsFor and friends', () => {
  const LEVEL: CEFRLevel = 'A1';
  const CATEGORY = 'household-items';

  it('lists the sets of a category in order with their sizes', () => {
    const defs = vocabSetsFor(LEVEL, CATEGORY);
    expect(defs.length).toBeGreaterThanOrEqual(2);
    expect(defs.map((d) => d.number)).toEqual([...defs.map((d) => d.number)].sort((a, b) => a - b));
    for (const def of defs) {
      expect(def.id).toBe(`del-${def.number}`);
      expect(def.label).toBe(`Del ${def.number}`);
    }
    expect(defs.reduce((sum, d) => sum + d.size, 0)).toBe(categoryCount(LEVEL, 'vocab', CATEGORY));
  });

  it('returns no sets for a small or unknown category', () => {
    expect(vocabSetsFor('A1', 'greetings')).toEqual([]);
    expect(vocabSetsFor('A1', 'no-such-category')).toEqual([]);
    expect(hasVocabSets('A1', 'greetings')).toBe(false);
    expect(hasVocabSets(LEVEL, CATEGORY)).toBe(true);
  });

  it('finds a set by id and ignores unknown ids', () => {
    const first = vocabSetsFor(LEVEL, CATEGORY)[0];
    expect(findVocabSet(LEVEL, CATEGORY, first.id)).toEqual(first);
    expect(findVocabSet(LEVEL, CATEGORY, 'del-999')).toBeUndefined();
    expect(findVocabSet(LEVEL, CATEGORY, 'nonsense')).toBeUndefined();
    expect(findVocabSet(LEVEL, CATEGORY, null)).toBeUndefined();
    expect(findVocabSet('A1', 'greetings', 'del-1')).toBeUndefined();
  });

  it('returns the ids of a set, and undefined for an unknown one', () => {
    const first = vocabSetsFor(LEVEL, CATEGORY)[0];
    const ids = vocabSetIds(LEVEL, CATEGORY, first.id);
    expect(ids).toHaveLength(first.size);
    expect(vocabSetIds(LEVEL, CATEGORY, 'del-999')).toBeUndefined();
    expect(vocabSetIds(LEVEL, CATEGORY, 'nonsense')).toBeUndefined();
    expect(vocabSetIds(LEVEL, CATEGORY, undefined)).toBeUndefined();
    expect(vocabSetIds('A1', 'greetings', 'del-1')).toBeUndefined();
  });

  it('maps an entry id back to its level, category and set', () => {
    for (const def of vocabSetsFor(LEVEL, CATEGORY)) {
      const ids = vocabSetIds(LEVEL, CATEGORY, def.id)!;
      expect(vocabSetOf(ids[0])).toEqual({ level: LEVEL, category: CATEGORY, setId: def.id });
      expect(vocabSetOf(ids[ids.length - 1])).toEqual({
        level: LEVEL,
        category: CATEGORY,
        setId: def.id
      });
    }
  });

  it('has no set for an id in a small category or an unknown id', () => {
    const greetingId = CONTENT_INDEX.A1.vocab['greetings'][0];
    expect(vocabSetOf(greetingId)).toBeUndefined();
    expect(vocabSetOf('w-does-not-exist')).toBeUndefined();
  });
});
