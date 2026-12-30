import { describe, it, expect, vi } from 'vitest';
import { readAll } from '../../../supabase/functions/_shared/read-all.ts';

interface Row {
  id: string;
}

const makeRows = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(5, '0') }));

/** Behaves like the query: rows after afterId, at most min(limit, cap) of them. */
const server =
  (rows: () => Row[], cap = 1000) =>
  (afterId: string | null, limit: number): Promise<{ data: Row[]; error: null }> =>
    Promise.resolve({
      data: rows()
        .filter((r) => afterId === null || r.id > afterId)
        .slice(0, Math.min(limit, cap)),
      error: null
    });

describe('readAll', () => {
  const rows = makeRows(2500);

  it('reads past the page size', async () => {
    expect((await readAll<Row>(server(() => rows))).data).toEqual(rows);
  });

  it('reads everything when the server cap is smaller than the page', async () => {
    expect((await readAll<Row>(server(() => rows, 300))).data).toEqual(rows);
  });

  it('skips nothing when a row leaves the result between pages', async () => {
    let current = makeRows(1002);
    const fetchPage = server(() => current);
    const result = await readAll<Row>(async (afterId, limit) => {
      const page = await fetchPage(afterId, limit);
      current = current.filter((r) => r.id !== '00000');
      return page;
    });
    expect(result.data).toContainEqual({ id: '01000' });
    expect(result.data).toHaveLength(1002);
  });

  it('returns no rows at all when a later page fails', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 'a' }], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(await readAll(fetchPage)).toEqual({ data: null, error: { message: 'boom' } });
  });
});
