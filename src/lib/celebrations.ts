/**
 * Celebration milestones (ai-docs/implementation/celebrations.md, Phase 2).
 *
 * Pure logic only: no Supabase, no DOM, no clock of its own. The caller supplies the streak, the
 * number of Plus days and the last milestones already shown, and gets back what to celebrate and
 * what to store. Used by POST /api/celebrations (signed-in users) and by the client module
 * (guests, with localStorage).
 */

/** Study-streak milestones in days: weekly steps early, sparse later. */
export const STREAK_MILESTONES: readonly number[] = [7, 14, 35, 70, 140, 210, 365];

/** Paid Plus-membership milestones in days: 1, 3, 6 and 12 months. */
export const PLUS_MILESTONES: readonly number[] = [30, 90, 180, 365];

/** After the last listed milestone, one more every this many days (every year). */
export const YEARLY_STEP = 365;

export type CelebrationKind = 'streak' | 'plus';

export interface Celebration {
  kind: CelebrationKind;
  milestone: number;
}

/** The highest milestones already celebrated. 0 = none. */
export interface MilestoneState {
  lastStreak: number;
  lastPlus: number;
}

export interface EvaluationInput extends MilestoneState {
  /** Current study streak in days (the caller has already counted today when it should). */
  streak: number;
  /** Days of continuous paid Plus membership, or null when the learner is not a paid member. */
  plusDays: number | null;
}

export interface Evaluation {
  /** What to show now, or null. At most one: the streak wins when both are due. */
  celebration: Celebration | null;
  /** What to store. Equal to the input state when nothing changed. */
  next: MilestoneState;
}

/** The highest milestone in the list, or after it (every `step` days), that is <= value. */
function highestAtOrBelow(value: number, list: readonly number[], step: number): number | null {
  const last = list[list.length - 1];
  if (value >= last + step) return last + Math.floor((value - last) / step) * step;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] <= value) return list[i];
  }
  return null;
}

/**
 * The milestone to celebrate for `value` days, or null.
 *
 * It is the highest milestone m with last < m <= value. A skipped tier is not queued: a learner
 * at day 40 who last celebrated 14 gets 35 once and never sees 21 or 28.
 */
export function milestoneReached(
  value: number,
  last: number,
  list: readonly number[],
  step: number = YEARLY_STEP
): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const m = highestAtOrBelow(Math.floor(value), list, step);
  return m !== null && m > last ? m : null;
}

/**
 * Lazy reset: when the current value is below the stored milestone, the streak broke (or the
 * membership restarted), so the stored milestone no longer applies and milestones can be
 * celebrated again.
 */
export function resetIfBroken(value: number, last: number): number {
  return value < last ? 0 : last;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whole days of continuous paid Plus membership. Null when there is no start date (free, trial,
 * expired) or the date cannot be read. Counted in 24-hour units, so a daylight-saving change does
 * not move a milestone. A start date in the future counts as 0.
 */
export function plusDays(plusSince: string | Date | null | undefined, now: Date): number | null {
  if (plusSince === null || plusSince === undefined) return null;
  const start = plusSince instanceof Date ? plusSince : new Date(plusSince);
  if (Number.isNaN(start.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / DAY_MS));
}

/** True when two milestone states differ, so the caller knows whether a write is needed. */
export function stateChanged(a: MilestoneState, b: MilestoneState): boolean {
  return a.lastStreak !== b.lastStreak || a.lastPlus !== b.lastPlus;
}

/**
 * Decide what to celebrate and what to store.
 *
 * 1. Lazy reset of both stored milestones (a broken streak, a lapsed or restarted membership).
 * 2. A streak milestone wins. The Plus milestone is then left untouched, so it is still due on
 *    the next trigger.
 * 3. Otherwise a Plus milestone, only for a paid member (plusDays is not null).
 */
export function evaluateCelebration(input: EvaluationInput): Evaluation {
  const lastStreak = resetIfBroken(input.streak, input.lastStreak);
  // Not a paid member (null): any stored Plus milestone belongs to a membership that ended.
  const lastPlus = resetIfBroken(input.plusDays ?? 0, input.lastPlus);

  const streakMilestone = milestoneReached(input.streak, lastStreak, STREAK_MILESTONES);
  if (streakMilestone !== null) {
    return {
      celebration: { kind: 'streak', milestone: streakMilestone },
      next: { lastStreak: streakMilestone, lastPlus }
    };
  }

  const plusMilestone =
    input.plusDays === null ? null : milestoneReached(input.plusDays, lastPlus, PLUS_MILESTONES);
  if (plusMilestone !== null) {
    return {
      celebration: { kind: 'plus', milestone: plusMilestone },
      next: { lastStreak, lastPlus: plusMilestone }
    };
  }

  return { celebration: null, next: { lastStreak, lastPlus } };
}
