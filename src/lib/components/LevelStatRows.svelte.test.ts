// src/lib/components/LevelStatRows.svelte.test.ts
// Practice-set rows in LevelStatRows (ai-docs/implementation/grammar-practice-sets.md, Phase 3).
// jsdom does not run Tailwind, so these tests check the DOM (what renders, aria attributes, the
// `hidden` attribute, sessionStorage), not how it looks. Layout at 375px is a manual check.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/svelte';
import type { StatRow } from '#lib/stats.ts';
import { openKeyFor } from '#lib/stores/sets-open.svelte.ts';
import LevelStatRows from './LevelStatRows.svelte';

function row(key: string, overrides: Partial<StatRow> = {}): StatRow {
  return {
    key,
    label: key,
    href: `/grammar/${key}?level=C`,
    total: 10,
    seen: 0,
    review: 0,
    learning: 0,
    relearning: 0,
    due: 0,
    ...overrides
  };
}

const children = [
  row('uttrykk:uttrykk-1', { label: 'Del 1', total: 25, seen: 4, review: 4, due: 2 }),
  row('uttrykk:uttrykk-2', { label: 'Del 2', total: 25 }),
  row('uttrykk:uttrykk-3', { label: 'Del 3', total: 24 })
];
// A topic with progress inside its sets still starts collapsed.
const withSets = row('uttrykk', {
  label: 'Faste uttrykk',
  total: 74,
  seen: 4,
  review: 4,
  due: 2,
  children
});
const plain = row('kommaregler', { label: 'Kommaregler' });

const baseProps = {
  levelColor: 'bg-blue-500',
  level: 'C' as const,
  reviewType: 'grammar' as const
};
const KEY = openKeyFor('grammar', 'uttrykk', 'C');

beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LevelStatRows without practice sets', () => {
  it('renders no toggle, group or child rows', () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [plain, row('other')] } });
    expect(screen.queryByTestId('stat-row-toggle')).toBeNull();
    expect(screen.queryByTestId('stat-row-group')).toBeNull();
    expect(screen.queryByTestId('stat-row-children')).toBeNull();
    expect(screen.queryByTestId('stat-row-child')).toBeNull();
  });
});

describe('LevelStatRows with practice sets', () => {
  it('starts collapsed, even when the sets have progress', () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets, plain] } });
    const toggle = screen.getByTestId('stat-row-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const panel = screen.getByTestId('stat-row-children');
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
  });

  it('keeps the parent total and renders one child row per set', () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    expect(screen.getAllByTestId('stat-row-child')).toHaveLength(3);
    expect(screen.getByText('4/74')).toBeTruthy();
    expect(screen.getByText('4/25')).toBeTruthy();
  });

  it('opens on click, links to the set and remembers it for the session', async () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    const toggle = screen.getByTestId('stat-row-toggle');
    await fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('stat-row-children').hasAttribute('hidden')).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBe('1');

    await fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('opens a row that was open earlier in the session after mount', async () => {
    sessionStorage.setItem(KEY, '1');
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    await waitFor(() =>
      expect(screen.getByTestId('stat-row-toggle').getAttribute('aria-expanded')).toBe('true')
    );
    expect(screen.getByTestId('stat-row-children').hasAttribute('hidden')).toBe(false);
  });

  it('keeps the toggle outside the row link, so a click does not follow the link', () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    const toggle = screen.getByTestId('stat-row-toggle');
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.closest('a')).toBeNull();
  });

  it('links each set row to the topic page with ?set=', () => {
    const kids = [
      row('uttrykk:uttrykk-3', { label: 'Del 3', href: '/grammar/uttrykk?level=C&set=uttrykk-3' })
    ];
    render(LevelStatRows, {
      props: { ...baseProps, rows: [row('uttrykk', { label: 'Faste uttrykk', children: kids })] }
    });
    const link = screen
      .getAllByRole('link', { hidden: true })
      .find((a) => a.getAttribute('href')?.includes('set=uttrykk-3'));
    expect(link).toBeTruthy();
  });

  it('shows no due badge on set rows', () => {
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    const [first] = screen.getAllByTestId('stat-row-child');
    // Del 1 has due: 2, but set rows carry no badge or review link.
    expect(first.querySelector('a[href*="/review"]')).toBeNull();
    expect(first.querySelector('.bg-red-100')).toBeNull();
  });

  it('still renders, collapsed, when sessionStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(LevelStatRows, { props: { ...baseProps, rows: [withSets] } });
    expect(screen.getByTestId('stat-row-toggle').getAttribute('aria-expanded')).toBe('false');
  });

  it('works for vocabulary rows: own storage key, set links named with their category', async () => {
    const category = row('household-items', {
      label: 'Household Items',
      href: '/a1/household-items',
      children: [
        row('household-items:del-1', { label: 'Del 1', href: '/a1/household-items?set=del-1' })
      ]
    });
    render(LevelStatRows, {
      props: { ...baseProps, level: 'A1', reviewType: 'vocab', rows: [category] }
    });
    await fireEvent.click(screen.getByTestId('stat-row-toggle'));
    expect(sessionStorage.getItem(openKeyFor('vocab', 'household-items', 'A1'))).toBe('1');
    const link = screen.getByRole('link', { name: 'Household Items, Del 1' });
    expect(link.getAttribute('href')).toBe('/a1/household-items?set=del-1');
  });

  it('adds no toggle to a locked row', () => {
    render(LevelStatRows, {
      props: { ...baseProps, rows: [row('uttrykk', { locked: true }), plain] }
    });
    expect(screen.queryByTestId('stat-row-toggle')).toBeNull();
    expect(screen.getByTestId('stat-row-locked')).toBeTruthy();
  });
});
