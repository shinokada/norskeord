import { redirect } from '@sveltejs/kit';
import { ADMIN_EMAIL } from '$app/env/private';
import type { LayoutServerLoad } from './$types';

/**
 * Auth guard for /admin and all sub-routes.
 * Only the single designated admin email may access anything under /admin.
 */
export const load: LayoutServerLoad = async ({ locals }) => {
  const email = locals.user?.email;
  if (!email || email !== ADMIN_EMAIL) {
    throw redirect(303, '/auth/login');
  }
  return {};
};
