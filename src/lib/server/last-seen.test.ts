import { describe, it, expect, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import { touchLastSeen } from './last-seen.ts';

function setup(cookie: string | undefined, error: { code: string; message: string } | null = null) {
  const rpc = vi.fn().mockResolvedValue({ error });
  const set = vi.fn();
  const supabase = { rpc } as unknown as SupabaseClient;
  const cookies = { get: () => cookie, set } as unknown as Cookies;
  return { supabase, cookies, rpc, set };
}

describe('touchLastSeen', () => {
  it('updates and remembers the user for a day', async () => {
    const { supabase, cookies, rpc, set } = setup(undefined);
    await touchLastSeen(supabase, cookies, 'user-1');
    expect(rpc).toHaveBeenCalledWith('touch_last_seen');
    expect(set).toHaveBeenCalledWith('last-seen', 'user-1', { path: '/', maxAge: 86400 });
  });

  it('skips the database when already recorded', async () => {
    const { supabase, cookies, rpc } = setup('user-1');
    await touchLastSeen(supabase, cookies, 'user-1');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('updates again for a different user on the same browser', async () => {
    const { supabase, cookies, rpc } = setup('user-1');
    await touchLastSeen(supabase, cookies, 'user-2');
    expect(rpc).toHaveBeenCalled();
  });

  it('does not set the cookie when the update fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { supabase, cookies, set } = setup(undefined, { code: 'x', message: 'y' });
    await touchLastSeen(supabase, cookies, 'user-1');
    expect(set).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
