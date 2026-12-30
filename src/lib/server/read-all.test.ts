import { describe, it, expect, vi } from 'vitest';
import { readAll } from '../../../supabase/functions/_shared/read-all.ts';

const rows = Array.from({ length: 2500 }, (_, i) => i);
const serverWithCap =
  (cap: number) =>
  (from: number, to: number): Promise<{ data: number[]; error: null }> =>
    Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + cap)), error: null });

describe('readAll', () => {
  it('reads past the page size', async () => {
    expect((await readAll<number>(serverWithCap(1000))).data).toEqual(rows);
  });

  it('reads everything when the server cap is smaller than the page', async () => {
    expect((await readAll<number>(serverWithCap(300))).data).toEqual(rows);
  });

  it('returns no rows at all when a later page fails', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ data: [1], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(await readAll(fetchPage)).toEqual({ data: null, error: { message: 'boom' } });
  });
});
