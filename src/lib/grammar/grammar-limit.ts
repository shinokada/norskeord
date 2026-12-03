/**
 * Questions per grammar session (profiles.grammar_limit).
 *
 * Stored on the profile: a number (10/20/30/50) or NULL for "All questions". The column
 * default is 20. Guests and users with no profile row never have a value, so they get 20.
 *
 * Not the same as $lib/session-limit (that one is for flashcards).
 */

export const GRAMMAR_LIMIT_DEFAULT = 20;

/** Values the profile page offers. 'all' is stored as NULL. */
export const GRAMMAR_LIMIT_OPTIONS = ['10', '20', '30', '50', 'all'] as const;

/**
 * Turn the value from the root layout into a session size.
 *  - undefined (guest, or no profile row) -> 20
 *  - null (the learner chose "All questions") -> null, so the caller plays the whole pool
 *  - a number -> that number
 */
export function resolveGrammarLimit(profileValue: number | null | undefined): number | null {
  if (profileValue === undefined) return GRAMMAR_LIMIT_DEFAULT;
  return profileValue;
}

/**
 * Initial value for the <select> on /my-profile.
 * 'all' for a stored NULL, the number as a string, '20' when there is no value to show.
 */
export function seedGrammarLimit(
  profile: { grammar_limit?: number | null } | null | undefined
): string {
  if (!profile || profile.grammar_limit === undefined) return String(GRAMMAR_LIMIT_DEFAULT);
  return profile.grammar_limit === null ? 'all' : String(profile.grammar_limit);
}
