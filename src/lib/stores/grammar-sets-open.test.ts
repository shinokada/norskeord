// src/lib/stores/grammar-sets-open.test.ts
// Open/closed memory for the practice-set rows on /my-progress
// (ai-docs/implementation/grammar-practice-sets.md, Phase 3).

import { describe, it, expect } from 'vitest';
import {
  GrammarSetsOpen,
  openKeyFor,
  readOpenFlag,
  writeOpenFlag
} from './grammar-sets-open.svelte';

/** A minimal in-memory sessionStorage. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k)
  };
}

/** Storage that throws on every call, like blocked storage. */
const blockedStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  }
};

describe('openKeyFor', () => {
  it('keys by topic and level', () => {
    expect(openKeyFor('uttrykk', 'C')).toBe('grammar-sets-open:uttrykk:C');
    expect(openKeyFor('kommaregler', 'B2')).not.toBe(openKeyFor('kommaregler', 'C'));
  });
});

describe('readOpenFlag / writeOpenFlag', () => {
  it('round-trips and removes the key when closed', () => {
    const s = fakeStorage();
    const key = openKeyFor('uttrykk', 'C');
    expect(readOpenFlag(key, s)).toBe(false);
    writeOpenFlag(key, true, s);
    expect(readOpenFlag(key, s)).toBe(true);
    writeOpenFlag(key, false, s);
    expect(readOpenFlag(key, s)).toBe(false);
    expect(s.data.size).toBe(0);
  });

  it('never throws when storage is blocked or missing', () => {
    expect(readOpenFlag('k', blockedStorage)).toBe(false);
    expect(() => writeOpenFlag('k', true, blockedStorage)).not.toThrow();
    expect(readOpenFlag('k', null)).toBe(false);
    expect(() => writeOpenFlag('k', true, null)).not.toThrow();
  });
});

describe('GrammarSetsOpen', () => {
  it('starts with everything collapsed', () => {
    const store = new GrammarSetsOpen(fakeStorage());
    expect(store.isOpen(openKeyFor('uttrykk', 'C'))).toBe(false);
  });

  it('load() opens only the rows remembered in this session', () => {
    const a = openKeyFor('uttrykk', 'C');
    const b = openKeyFor('kommaregler', 'C');
    const store = new GrammarSetsOpen(fakeStorage({ [a]: '1' }));
    store.load([a, b]);
    expect(store.isOpen(a)).toBe(true);
    expect(store.isOpen(b)).toBe(false);
  });

  it('toggle() flips the row and remembers it', () => {
    const s = fakeStorage();
    const key = openKeyFor('uttrykk', 'C');
    const store = new GrammarSetsOpen(s);
    store.toggle(key);
    expect(store.isOpen(key)).toBe(true);
    expect(s.data.get(key)).toBe('1');
    store.toggle(key);
    expect(store.isOpen(key)).toBe(false);
    expect(s.data.has(key)).toBe(false);
  });

  it('a later load() never overwrites a click', () => {
    const key = openKeyFor('uttrykk', 'C');
    const s = fakeStorage({ [key]: '1' });
    const store = new GrammarSetsOpen(s);
    store.load([key]);
    store.toggle(key); // user closes it
    store.load([key]); // e.g. the effect re-runs after a level change
    expect(store.isOpen(key)).toBe(false);
  });

  it('a fresh instance (a new visit to the page) reads the remembered state again', () => {
    const s = fakeStorage();
    const key = openKeyFor('uttrykk', 'C');
    new GrammarSetsOpen(s).toggle(key);
    const next = new GrammarSetsOpen(s);
    next.load([key]);
    expect(next.isOpen(key)).toBe(true);
  });

  it('still toggles for this page view when storage is blocked', () => {
    const key = openKeyFor('uttrykk', 'C');
    const store = new GrammarSetsOpen(blockedStorage);
    expect(() => store.load([key])).not.toThrow();
    expect(store.isOpen(key)).toBe(false);
    expect(() => store.toggle(key)).not.toThrow();
    expect(store.isOpen(key)).toBe(true);
  });
});
