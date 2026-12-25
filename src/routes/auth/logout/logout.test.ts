import { describe, it, expect, vi, beforeEach } from 'vitest';

const signOut = vi.fn();
vi.mock('#lib/server/supabase.ts', () => ({
  createSupabaseServerClient: () => ({ auth: { signOut } })
}));

import { POST } from './+server';

async function run() {
  const event = { cookies: {} } as unknown as Parameters<typeof POST>[0];
  try {
    await POST(event);
  } catch (e) {
    const r = e as { status?: number; location?: string };
    return { status: r.status, location: r.location };
  }
  throw new Error('expected a redirect');
}

beforeEach(() => {
  signOut.mockReset();
});

describe('POST /auth/logout', () => {
  it('signs out globally once and redirects home', async () => {
    signOut.mockResolvedValue({ error: null });
    const r = await run();
    expect(r).toEqual({ status: 303, location: '/' });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('clears the local session when global sign-out fails', async () => {
    signOut.mockResolvedValueOnce({ error: { message: 'fetch failed' } });
    signOut.mockResolvedValueOnce({ error: null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await run();
    expect(r).toEqual({ status: 303, location: '/' });
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(signOut).toHaveBeenLastCalledWith({ scope: 'local' });
  });
});
