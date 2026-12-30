/**
 * Reads every row of a query that the API caps (max_rows, 1,000 by default) without saying so.
 * Pages by ID, not by position: rows can leave the result between pages (a user signs in),
 * which would shift later rows past an offset. Pure, so it can be tested with Vitest.
 */

const PAGE_SIZE = 1000;

interface Page {
  data: unknown;
  error: { message: string } | null;
}

/** fetchPage must return rows with an ID greater than afterId, ordered by ID. */
export async function readAll<T extends { id: string }>(
  fetchPage: (afterId: string | null, limit: number) => PromiseLike<Page>
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const rows: T[] = [];
  let afterId: string | null = null;

  // Stop on an empty page, not a short one: the server's cap may be below PAGE_SIZE.
  for (;;) {
    const { data, error }: Page = await fetchPage(afterId, PAGE_SIZE);
    if (error) return { data: null, error };

    const page = (data ?? []) as T[];
    if (page.length === 0) return { data: rows, error: null };
    rows.push(...page);
    afterId = page[page.length - 1].id;
  }
}
