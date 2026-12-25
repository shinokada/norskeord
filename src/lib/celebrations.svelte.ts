/**
 * Celebrations, client side (ai-docs/implementation/celebrations.md, Phase 3).
 *
 * `checkCelebration` is called once when a session ends (and once on /my-progress for the Plus
 * fallback). It works out the learner's streak from fresh data, asks the server (signed in) or
 * local storage (guest) whether a milestone is due, and sets `celebrationState.current` for the
 * overlay (Phase 4). It never throws and never blocks: any failure means no celebration.
 *
 * Fresh data, not component state: on the last card the completion screen can show before the
 * answer is saved, so a component's own progress map is already stale at that moment.
 */
import { supabase } from '#lib/supabase.ts';
import {
  buildLocalStudyDays,
  getStreakFromStudyDays,
  loadGrammarProgressMap,
  loadProgressMap,
  todayLocalDate
} from '#lib/progress.ts';
import { loadQuizStatsOrNull } from '#lib/quiz-stats.ts';
import { evaluateCelebration, stateChanged, type Celebration } from '#lib/celebrations.ts';

export type CelebrationTrigger = 'session-complete' | 'my-progress';

export interface CheckCelebrationOptions {
  trigger: CelebrationTrigger;
  /** The signed-in user's id, or null for a guest. */
  userId: string | null;
  plan: 'free' | 'plus';
}

/** What the overlay shows. `current` is null when nothing is due. */
export const celebrationState = $state<{ current: Celebration | null }>({ current: null });

export function dismissCelebration(): void {
  celebrationState.current = null;
}

/** localStorage key for a guest's highest celebrated streak milestone. */
export const GUEST_STREAK_KEY = 'celebrated:streak';

const STUDY_DAYS_PAGE_SIZE = 1000;
const STUDY_DAYS_MAX_PAGES = 10;

let inFlight = false;

/**
 * Every study_days row of a Plus user, newest first, or null when a read failed. Unlike
 * loadStudyDays (progress.ts) a failure is reported: reading it as "no study days" would look
 * like a broken streak and reset the stored milestone.
 */
async function fetchStudyDays(userId: string): Promise<Record<string, number> | null> {
  const days: Record<string, number> = {};
  for (let page = 0; page < STUDY_DAYS_MAX_PAGES; page++) {
    const from = page * STUDY_DAYS_PAGE_SIZE;
    const { data, error } = await supabase
      .from('study_days')
      .select('day, cards')
      .eq('user_id', userId)
      .order('day', { ascending: false })
      .range(from, from + STUDY_DAYS_PAGE_SIZE - 1);
    if (error || !data) {
      console.error('[celebrations] study_days read failed', error);
      return null;
    }
    for (const row of data as { day: string; cards: number }[]) days[row.day] = row.cards;
    if (data.length < STUDY_DAYS_PAGE_SIZE) return days;
  }
  return days;
}

/**
 * The per-day activity map the streak is counted from. Plus users (trial included) have a
 * study_days table; free and guest users have local progress and quiz stats, exactly as
 * /my-progress derives it. Null when a read failed.
 */
async function collectStudyDays(
  userId: string | null,
  plan: 'free' | 'plus'
): Promise<Record<string, number> | null> {
  if (userId && plan === 'plus') return fetchStudyDays(userId);
  const [progressMap, quizStats] = await Promise.all([
    loadProgressMap(),
    loadQuizStatsOrNull(null)
  ]);
  if (!quizStats) return null;
  return buildLocalStudyDays(progressMap, loadGrammarProgressMap(), quizStats);
}

function isCelebration(value: unknown): value is Celebration {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.kind === 'streak' || v.kind === 'plus') &&
    typeof v.milestone === 'number' &&
    Number.isInteger(v.milestone) &&
    v.milestone > 0
  );
}

async function askServer(body: Record<string, unknown>): Promise<void> {
  const res = await fetch('/api/celebrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) return;
  const data = (await res.json()) as { celebration?: unknown };
  if (isCelebration(data.celebration)) celebrationState.current = data.celebration;
}

/** The guest's stored streak milestone, or null when storage is blocked. */
function readGuestMilestone(): number | null {
  try {
    return Number.parseInt(localStorage.getItem(GUEST_STREAK_KEY) ?? '0', 10) || 0;
  } catch {
    return null;
  }
}

/** A guest has no server row: the same rules, with the milestone kept in localStorage. */
function checkGuest(streak: number): void {
  const last = readGuestMilestone();
  // Storage blocked: without a place to remember it, skip rather than replay.
  if (last === null) return;
  const previous = { lastStreak: last, lastPlus: 0 };
  const { celebration, next } = evaluateCelebration({ streak, plusDays: null, ...previous });
  if (stateChanged(previous, next)) {
    try {
      localStorage.setItem(GUEST_STREAK_KEY, String(next.lastStreak));
    } catch {
      return; // not stored, so not shown
    }
  }
  if (celebration) celebrationState.current = celebration;
}

/**
 * Checks for a due celebration and, if there is one, sets `celebrationState.current`.
 *
 * - 'session-complete': call once when a session ends. Counts today as studied (finishing a
 *   session means the learner studied today, even if the last answer is not saved yet).
 * - 'my-progress': the Plus fallback (a Plus milestone reached on a day with no session). Does
 *   nothing for a guest or a free learner, and does not look at the streak.
 *
 * At most one check runs at a time, and nothing is started while a celebration is showing.
 */
export async function checkCelebration(options: CheckCelebrationOptions): Promise<void> {
  if (inFlight || celebrationState.current) return;
  inFlight = true;
  try {
    const { trigger, userId, plan } = options;

    if (trigger === 'my-progress') {
      if (!userId || plan !== 'plus') return;
      await askServer({ trigger });
      return;
    }

    const days = await collectStudyDays(userId, plan);
    if (!days) return;
    const today = todayLocalDate();
    days[today] = Math.max(days[today] ?? 0, 1);
    const streak = getStreakFromStudyDays(days);

    if (userId) await askServer({ trigger, streak });
    else checkGuest(streak);
  } catch (error) {
    console.error('[celebrations] check failed', error);
  } finally {
    inFlight = false;
  }
}
