/**
 * POST /api/celebrations
 *
 * Decides whether a signed-in learner has just reached a celebration milestone (a study streak
 * or a paid Plus membership), stores the milestone so it is never shown twice, and returns it.
 * Plan: ai-docs/implementation/celebrations.md (Phase 3). The rules live in
 * `#lib/celebrations.ts` (`evaluateCelebration`); this endpoint only reads, applies and stores.
 *
 * Body (JSON):
 *   - { trigger: 'session-complete', streak: number }  an integer from 0 to 100000. The client
 *       computes the streak (it already holds the study days) and has counted today.
 *   - { trigger: 'my-progress' }  the Plus fallback: only a Plus milestone is evaluated and the
 *       streak is left alone. Only meaningful for a Plus plan; any other plan gets null.
 *
 * Response: { celebration: { kind: 'streak' | 'plus', milestone: number } | null } (always 200
 * when the request is valid). It is null, never an error, whenever anything cannot be read or
 * stored, so a hiccup never shows a celebration that is not recorded and never loops.
 *
 * Auth: requires a valid session cookie (locals.user). Uses the user-scoped client
 * (locals.supabase), not the service role.
 *
 * The stored milestone is written only if it is still what this request read (a conditional
 * update), so two tabs finishing a session at once cannot both celebrate the same milestone.
 * A learner with no profile row yet gets null: the row is created by onboarding, and this
 * endpoint does not create it (that could change onboarding behaviour).
 */
import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { evaluateCelebration, plusDays, stateChanged } from '#lib/celebrations.ts';

const MAX_STREAK = 100_000;

const NO_STORE = { 'Cache-Control': 'no-store' };

function none() {
  return json({ celebration: null }, { headers: NO_STORE });
}

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.user) error(401, { message: 'Unauthorized' });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    error(400, { message: 'Invalid JSON.' });
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    error(400, { message: 'Invalid request body.' });
  }
  const body = raw as Record<string, unknown>;

  const trigger = body.trigger;
  if (trigger !== 'session-complete' && trigger !== 'my-progress') {
    error(422, { message: 'Invalid trigger.' });
  }

  let streak: number | null = null;
  if (trigger === 'session-complete') {
    const value = body.streak;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_STREAK) {
      error(422, { message: 'Invalid streak.' });
    }
    streak = value;
  } else if (locals.plan !== 'plus') {
    // The Plus fallback has nothing to evaluate for any other plan.
    return none();
  }

  const userId = locals.user.id;

  const { data: profile, error: profileError } = await locals.supabase
    .from('profiles')
    .select('last_streak_milestone, last_plus_milestone')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) {
    console.error('[celebrations] profile read failed:', profileError.message);
    return none();
  }
  if (!profile) return none(); // no profile row yet: see the header comment

  const previous = {
    lastStreak: Number(profile.last_streak_milestone) || 0,
    lastPlus: Number(profile.last_plus_milestone) || 0
  };

  // Days of continuous paid membership. Null for a free learner, a trial (plus_since is NULL)
  // and an expired subscription. A failed read must not look like "not a member": that would
  // reset the stored Plus milestone and replay it later, so it ends the request instead.
  let days: number | null = null;
  // False when the membership state could not be confirmed. The stored Plus milestone is then
  // left as it is: clearing it would replay a milestone once the state is readable again.
  let plusStateKnown = true;
  if (locals.plan === 'plus') {
    const { data: subscription, error: subscriptionError } = await locals.supabase
      .from('subscriptions')
      .select('plus_since')
      .eq('user_id', userId)
      .maybeSingle();
    if (subscriptionError) {
      console.error('[celebrations] subscription read failed:', subscriptionError.message);
      return none();
    }
    days = plusDays((subscription?.plus_since as string | null | undefined) ?? null, new Date());
  } else if (previous.lastPlus > 0) {
    // `locals.plan` is 'free' both for a learner who is not a member and when the read in
    // hooks.server.ts failed (it fails closed). With a stored Plus milestone, a second read
    // tells them apart: only a successful read that shows no paid membership may clear it.
    // This costs one query, only for a learner who has such a milestone.
    const { data: subscription, error: subscriptionError } = await locals.supabase
      .from('subscriptions')
      .select('plus_since')
      .eq('user_id', userId)
      .maybeSingle();
    if (subscriptionError) {
      console.error('[celebrations] subscription read failed:', subscriptionError.message);
      plusStateKnown = false;
    } else if (subscription?.plus_since) {
      // The row still shows a paid membership while the plan says free (a failed read in the
      // hooks, or a membership past its end date that the expiry webhook has not cleared yet).
      // Not confirmed as ended, so keep the marker. The streak is still evaluated below.
      plusStateKnown = false;
    }
  }

  const evaluation = evaluateCelebration({
    // 'my-progress' leaves the streak alone: feeding the stored milestone back in neither
    // celebrates nor resets it.
    streak: streak ?? previous.lastStreak,
    plusDays: days,
    ...previous
  });
  const { celebration } = evaluation;
  const next = plusStateKnown
    ? evaluation.next
    : { ...evaluation.next, lastPlus: previous.lastPlus };

  if (stateChanged(previous, next)) {
    const { data: updated, error: updateError } = await locals.supabase
      .from('profiles')
      .update({ last_streak_milestone: next.lastStreak, last_plus_milestone: next.lastPlus })
      .eq('id', userId)
      .eq('last_streak_milestone', previous.lastStreak)
      .eq('last_plus_milestone', previous.lastPlus)
      .select('id');
    if (updateError) {
      console.error('[celebrations] profile update failed:', updateError.message);
      return none();
    }
    // Nothing matched: another request stored a milestone after we read. Let it have the show.
    if (!updated || updated.length === 0) return none();
  }

  return json({ celebration }, { headers: NO_STORE });
};
