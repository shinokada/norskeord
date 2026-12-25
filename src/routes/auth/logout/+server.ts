import { redirect } from '@sveltejs/kit';
import { createSupabaseServerClient } from '#lib/server/supabase.ts';
import type { RequestHandler } from './$types';

/**
 * Signs the user out server-side and clears the auth cookie.
 * Called via a POST fetch from the Nav logout button.
 * Always redirects home, even if the user was already signed out.
 */
export const POST: RequestHandler = async ({ cookies }) => {
  const supabase = createSupabaseServerClient(cookies);
  const { error } = await supabase.auth.signOut();
  if (error) {
    // A failed global sign-out keeps the session, so clear it on this device at least.
    console.error('Global sign-out failed:', error.message);
    await supabase.auth.signOut({ scope: 'local' });
  }
  throw redirect(303, '/');
};
