import { describe, it, expect } from 'vitest';
import {
  GRAMMAR_LIMIT_DEFAULT,
  GRAMMAR_LIMIT_OPTIONS,
  resolveGrammarLimit,
  seedGrammarLimit
} from './grammar-limit';

describe('resolveGrammarLimit', () => {
  it('gives the default of 20 for a guest or a user with no profile row (undefined)', () => {
    expect(resolveGrammarLimit(undefined)).toBe(20);
    expect(GRAMMAR_LIMIT_DEFAULT).toBe(20);
  });

  it('keeps null, which means "All questions"', () => {
    expect(resolveGrammarLimit(null)).toBeNull();
  });

  it('passes a stored number through', () => {
    for (const n of [10, 20, 30, 50]) {
      expect(resolveGrammarLimit(n)).toBe(n);
    }
  });
});

describe('seedGrammarLimit', () => {
  it('gives "20" when there is no profile', () => {
    expect(seedGrammarLimit(null)).toBe('20');
    expect(seedGrammarLimit(undefined)).toBe('20');
  });

  it('gives "20" when the profile has no grammar_limit field', () => {
    expect(seedGrammarLimit({})).toBe('20');
  });

  it('gives "all" for a stored NULL', () => {
    expect(seedGrammarLimit({ grammar_limit: null })).toBe('all');
  });

  it('gives the number as a string', () => {
    expect(seedGrammarLimit({ grammar_limit: 30 })).toBe('30');
    expect(seedGrammarLimit({ grammar_limit: 10 })).toBe('10');
  });

  it('always gives a value that the select offers', () => {
    const seeds = [
      seedGrammarLimit(null),
      seedGrammarLimit({}),
      seedGrammarLimit({ grammar_limit: null }),
      ...[10, 20, 30, 50].map((n) => seedGrammarLimit({ grammar_limit: n }))
    ];
    for (const s of seeds) {
      expect(GRAMMAR_LIMIT_OPTIONS as readonly string[]).toContain(s);
    }
  });
});
