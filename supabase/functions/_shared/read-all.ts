/**
 * Reads every row of a query that the API caps (max_rows, 1,000 by default) without saying so.
 * The query needs a stable order. Pure, so it can be tested with Vitest.
 */

const PAGE_SIZE = 1000;

interface Page {
  data: unknown;
  error: { message: string } | null;
}

export async function readAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page>
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const rows: T[] = [];

  // Stop on an empty page, not a short one: the server's cap may be below PAGE_SIZE.
  for (;;) {
    const { data, error } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };

    const page = (data ?? []) as T[];
    if (page.length === 0) return { data: rows, error: null };
    rows.push(...page);
  }
}
