import type { Cookies } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';

const COOKIE = 'last-seen';
const ONE_DAY_SECONDS = 60 * 60 * 24;

/**
 * Records that a signed-in user was active (ai-docs/implementation/inactive-accounts.md).
 * The cookie holds the user id, so the database is called at most once a day per browser.
 * Never throws: tracking must not break a request.
 */
export async function touchLastSeen(
  supabase: SupabaseClient,
  cookies: Cookies,
  userId: string
): Promise<void> {
  try {
    if (cookies.get(COOKIE) === userId) return;

    const { error } = await supabase.rpc('touch_last_seen');
    if (error) {
      console.error('[last-seen] update failed:', error.code, error.message);
      return;
    }

    cookies.set(COOKIE, userId, { path: '/', maxAge: ONE_DAY_SECONDS });
  } catch (error) {
    console.error('[last-seen] update failed:', error);
  }
}
