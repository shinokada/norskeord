// ?set= on the vocabulary category page
// (ai-docs/implementation/vocabulary-practice-sets.md, Phase 4).

import { describe, expect, it } from 'vitest';
import { load } from '../routes/[level]/[category]/+page.server';
import { isPlusCategory } from '#lib/access.ts';
import { categoryCount } from '#lib/content-index.ts';
import { vocabSetIds, vocabSetsFor } from '#lib/vocab-sets.ts';
import type { VocabEntry } from '#lib/types.ts';

interface Result {
  entries: VocabEntry[];
  sets?: { id: string; label: string }[];
  selectedSet?: string | null;
  locked: boolean;
}

async function run(level: string, category: string, query = '', plan: 'free' | 'plus' = 'free') {
  const event = {
    params: { level, category },
    locals: { plan },
    url: new URL(`https://norskeord.no/${level}/${category}${query}`),
    setHeaders: () => {}
  };
  return (await load(event as unknown as Parameters<typeof load>[0])) as unknown as Result;
}

describe('category page: ?set=', () => {
  const total = categoryCount('A1', 'vocab', 'household-items');

  it('shows the whole category without ?set=, and lists its sets', async () => {
    const data = await run('a1', 'household-items');
    expect(data.entries).toHaveLength(total);
    expect(data.selectedSet).toBeNull();
    expect(data.sets?.map((s) => s.id)).toEqual(
      vocabSetsFor('A1', 'household-items').map((s) => s.id)
    );
  });

  it('narrows the deck to one set, for free users too', async () => {
    const data = await run('a1', 'household-items', '?set=del-2');
    expect(data.selectedSet).toBe('del-2');
    expect(data.entries.map((e) => e.id)).toEqual(vocabSetIds('A1', 'household-items', 'del-2'));
  });

  it('ignores an unknown set', async () => {
    for (const query of ['?set=del-999', '?set=nonsense']) {
      const data = await run('a1', 'household-items', query);
      expect(data.selectedSet).toBeNull();
      expect(data.entries).toHaveLength(total);
    }
  });

  it('gives a category without sets no chips', async () => {
    const data = await run('a1', 'greetings', '?set=del-1');
    expect(data.sets).toEqual([]);
    expect(data.selectedSet).toBeNull();
  });

  it('ignores ?set= on a locked teaser', async () => {
    // B2 law is a large Plus category.
    expect(isPlusCategory('b2', 'law')).toBe(true);
    const data = await run('b2', 'law', '?set=del-1');
    expect(data.locked).toBe(true);
    expect(data.entries).toEqual([]);
    expect(data.sets).toBeUndefined();
  });
});
