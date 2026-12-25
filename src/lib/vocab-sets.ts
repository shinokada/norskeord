// src/lib/vocab-sets.ts
// Practice sets inside large vocabulary categories (see
// ai-docs/implementation/vocabulary-practice-sets.md, Phase 2).
//
// A category with more than 40 entries is split into numbered sets ("Del 1", "Del 2", ...).
// Each of its entries carries `set: "del-N"` in vocab-{level}.json, assigned once by
// scripts/assign-vocab-sets.mjs. scripts/build-content-index.mjs turns that into the slim,
// text-free src/lib/data/vocab-set-index.json read here: per level and category, the ids of
// each set, keyed by set number (not by position, so a set that empties leaves a gap and
// "Del N" keeps its meaning).
//
// Browser-safe on purpose, like content-index.ts: ids only, no entry text.
//
// Unlike grammar (grammar/sets.ts), set names are not stored: every set is "Del N", the same
// in every language, so there are no message keys.
import type { CEFRLevel } from '#lib/types.ts';
import vocabSetIndex from '#lib/data/vocab-set-index.json';

/** level -> category -> set number -> ids, in source-file order. Only categories with sets. */
export type VocabSetIndex = Record<CEFRLevel, Record<string, Record<string, string[]>>>;

export const VOCAB_SET_INDEX = vocabSetIndex as VocabSetIndex;

export interface VocabSetDef {
  /** The `set` value on the entries and the `?set=` value on the category page: 'del-1', ... */
  id: string;
  number: number;
  /** Display label, 'Del 1', ... (same in every language). */
  label: string;
  /** Number of entries in the set. */
  size: number;
}

/** 'del-3' for set number 3. */
export function vocabSetId(number: number): string {
  return `del-${number}`;
}

/** The set number of an id such as 'del-3', or null when it is not of that form. */
export function parseVocabSetId(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /^del-([1-9]\d*)$/.exec(raw);
  return match ? Number(match[1]) : null;
}

/** The ordered sets of a (level, category), or an empty array when it has none. */
export function vocabSetsFor(level: CEFRLevel, category: string): VocabSetDef[] {
  const sets = VOCAB_SET_INDEX[level]?.[category];
  if (!sets) return [];
  return Object.entries(sets)
    .map(([n, ids]) => ({
      id: vocabSetId(Number(n)),
      number: Number(n),
      label: `Del ${n}`,
      size: ids.length
    }))
    .sort((a, b) => a.number - b.number);
}

/** True when the (level, category) is split into sets. */
export function hasVocabSets(level: CEFRLevel, category: string): boolean {
  return vocabSetsFor(level, category).length > 0;
}

/** The set definition for an id inside a (level, category), or undefined for an unknown id. */
export function findVocabSet(
  level: CEFRLevel,
  category: string,
  setId: string | null | undefined
): VocabSetDef | undefined {
  if (!setId) return undefined;
  return vocabSetsFor(level, category).find((s) => s.id === setId);
}

/** The entry ids of one set, in source-file order, or undefined when there is no such set. */
export function vocabSetIds(
  level: CEFRLevel,
  category: string,
  setId: string | null | undefined
): string[] | undefined {
  const number = parseVocabSetId(setId);
  if (number === null) return undefined;
  return VOCAB_SET_INDEX[level]?.[category]?.[String(number)];
}

export interface VocabSetOfId {
  level: CEFRLevel;
  category: string;
  setId: string;
}

// id -> where the index puts it. Ids are unique across all content files, so one map is enough.
const SET_OF_ID = new Map<string, VocabSetOfId>();
for (const [level, categories] of Object.entries(VOCAB_SET_INDEX) as [
  CEFRLevel,
  Record<string, Record<string, string[]>>
][]) {
  for (const [category, sets] of Object.entries(categories)) {
    for (const [number, ids] of Object.entries(sets)) {
      const setId = vocabSetId(Number(number));
      for (const id of ids) SET_OF_ID.set(id, { level, category, setId });
    }
  }
}

/** Which set the index puts an entry id in, or undefined (no sets in its category, or unassigned). */
export function vocabSetOf(id: string): VocabSetOfId | undefined {
  return SET_OF_ID.get(id);
}
