/**
 * Pure due-deck helpers extracted from VocabFlashcardPage.svelte's Fix 1
 * work (ai-docs/implementation/due-only-review-update.md) so the core
 * shuffle/deal/loop logic can be unit tested without mounting the
 * component. VocabFlashcardPage.svelte owns the actual `$state` (the pool,
 * the deal index) and calls these as plain functions on that state.
 */

import type { CardProgress, VocabEntry } from './types';
import { vocabKey } from './progress';

// Default cap on never-seen cards in a due-only pool when the caller passes no limit.
// VocabFlashcardPage passes the user's "Cards per session" setting instead (null = All
// cards = no cap), so this only applies to callers that don't know the setting. The cap
// exists so a huge backlog of brand-new cards doesn't crowd out actually-overdue ones.
export const NEW_CARD_SESSION_LIMIT = 20;

/** Fisher–Yates shuffle (returns a new array, does not mutate the input). */
export function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The fixed pool of due+new cards for one due-only visit: every card whose
 * FSRS due date has passed, plus up to `newCardLimit` never-seen cards
 * (randomly chosen, since "new" cards have no due date to sort by).
 * `newCardLimit` is the user's "Cards per session" setting: a number caps the
 * new cards at that many, `null` (All cards) takes every new card. It defaults
 * to NEW_CARD_SESSION_LIMIT for callers that don't pass one. Overdue cards are
 * never capped.
 *
 * `entries` should already reflect any mode-specific filtering the caller
 * wants applied before due-scoping (e.g. VocabFlashcardPage filters out
 * entries with no `definition` for defnor mode before calling this) — this
 * function does no filtering of its own beyond the due/new split.
 *
 * Computed once per fresh visit (not re-derived on Restart) — see
 * VocabFlashcardPage's `buildDeck()`, which only calls this when
 * `isRestart` is false. That's what makes Restart loop the same batch
 * instead of shrinking toward empty as cards get rated (Fix 1).
 */
export function computeDuePool(
  entries: VocabEntry[],
  progressMap: Record<string, CardProgress>,
  now: Date = new Date(),
  newCardLimit: number | null = NEW_CARD_SESSION_LIMIT
): VocabEntry[] {
  const overdue: VocabEntry[] = [];
  const newCards: VocabEntry[] = [];

  for (const e of entries) {
    const p = progressMap[vocabKey(e)];
    if (!p) {
      newCards.push(e);
    } else if (new Date(p.fsrs.due) <= now) {
      overdue.push(e);
    }
  }

  const shuffledNew = shuffle(newCards);
  const newCapped = newCardLimit === null ? shuffledNew : shuffledNew.slice(0, newCardLimit);
  return [...overdue, ...newCapped];
}

export interface DealResult<T> {
  /** The next chunk to show, up to `limit` items (or the whole pool if `limit` is null). */
  chunk: T[];
  /** The pool, reshuffled if dealing wrapped around to the start. */
  pool: T[];
  /** The updated deal index — pass this back in on the next call. */
  dealIndex: number;
}

/**
 * Deals the next `limit`-sized chunk from `pool`, starting at `dealIndex`.
 * When `dealIndex` has reached the end of the pool, reshuffles the whole
 * pool and starts dealing from the top again — so repeated calls loop
 * through the full pool indefinitely (full coverage before any repeats)
 * instead of ever returning an empty chunk once every card has been dealt
 * at least once. This is what makes "Shuffle & Restart" loop the same
 * fixed batch (Fix 1) rather than shrinking toward empty.
 *
 * `limit: null` means "no session cap" — deals (and, when it wraps,
 * re-deals) the entire pool in one chunk.
 */
export function dealChunk<T>(pool: T[], dealIndex: number, limit: number | null): DealResult<T> {
  if (pool.length === 0) {
    return { chunk: [], pool, dealIndex };
  }

  let workingPool = pool;
  let idx = dealIndex;
  if (idx >= workingPool.length) {
    workingPool = shuffle(workingPool);
    idx = 0;
  }

  const chunkSize = limit ?? workingPool.length;
  const chunk = workingPool.slice(idx, idx + chunkSize);
  idx += chunk.length;

  return { chunk, pool: workingPool, dealIndex: idx };
}

/**
 * The cards for one "all cards" session, used where there is no due mode (free and guest
 * users). Cards the person has never rated come first, then cards already seen, each group in
 * random order; the first `limit` are kept (`null` = no cap) and shuffled so the session does
 * not show every new card before every old one.
 *
 * A plain random sample of the category ignores progress: with 20 cards per session and 74 in
 * the category, an unseen card is no more likely than a seen one, so the category is never
 * worked through. Picking unseen first means each session moves the "seen" count forward until
 * the category is complete, after which the sample is random again.
 *
 * `progressMap` must already be loaded, or every card reads as unseen.
 */
export function pickUnseenFirst(
  entries: VocabEntry[],
  progressMap: Record<string, CardProgress>,
  limit: number | null
): VocabEntry[] {
  const unseen: VocabEntry[] = [];
  const seen: VocabEntry[] = [];
  for (const e of entries) {
    if (progressMap[vocabKey(e)]) seen.push(e);
    else unseen.push(e);
  }
  const ordered = [...shuffle(unseen), ...shuffle(seen)];
  return shuffle(limit === null ? ordered : ordered.slice(0, limit));
}
