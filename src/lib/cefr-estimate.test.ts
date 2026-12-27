import { describe, expect, it } from 'vitest';
import { estimateCefr, type LevelMastery } from './cefr-estimate';
import type { CEFRLevel } from '#lib/types.ts';

const of = (mastered: number, total = 100) => ({ total, mastered });

const level = (vocab: number, uttrykk: number, grammar: number): LevelMastery => ({
  vocab: of(vocab),
  uttrykk: of(uttrykk),
  grammar: of(grammar)
});

const levels = (
  over: Partial<Record<CEFRLevel, LevelMastery>> = {}
): Record<CEFRLevel, LevelMastery> => ({
  A1: level(0, 0, 0),
  A2: level(0, 0, 0),
  B1: level(0, 0, 0),
  B2: level(0, 0, 0),
  C: level(0, 0, 0),
  ...over
});

describe('estimateCefr', () => {
  it('reaches nothing without familiar cards', () => {
    expect(estimateCefr(levels())).toMatchObject({ reached: null, next: 'A1' });
  });

  it('needs vocabulary, uttrykk and grammar', () => {
    expect(estimateCefr(levels({ A1: level(59, 90, 90) })).reached).toBeNull();
    expect(estimateCefr(levels({ A1: level(90, 49, 90) })).reached).toBeNull();
    expect(estimateCefr(levels({ A1: level(90, 90, 49) })).reached).toBeNull();
    expect(estimateCefr(levels({ A1: level(60, 50, 50) })).reached).toBe('A1');
  });

  it('does not skip a level', () => {
    const result = estimateCefr(levels({ A1: level(70, 60, 60), B1: level(100, 100, 100) }));
    expect(result).toMatchObject({ reached: 'A1', next: 'A2' });
  });

  it('reports each area of a level', () => {
    expect(estimateCefr(levels({ A1: level(6, 0, 100) })).levels[0].areas).toEqual([
      { area: 'vocab', pct: 6, targetPct: 60, passed: false },
      { area: 'uttrykk', pct: 0, targetPct: 50, passed: false },
      { area: 'grammar', pct: 100, targetPct: 50, passed: true }
    ]);
  });

  it('rounds the share down from the counts, without floating-point loss', () => {
    const a1: LevelMastery = { vocab: of(29, 50), uttrykk: of(2, 3), grammar: of(0, 0) };
    const result = estimateCefr(levels({ A1: a1 }));
    expect(result.levels[0].areas.map((a) => a.pct)).toEqual([58, 66]);
  });

  it('reports every level, including those above the next one', () => {
    const result = estimateCefr(levels({ B1: level(0, 0, 40) }));
    expect(result.levels.map((l) => l.level)).toEqual(['A1', 'A2', 'B1', 'B2', 'C']);
    expect(result.levels[2].areas[2]).toMatchObject({ area: 'grammar', pct: 40 });
  });

  it('leaves out an area with no content', () => {
    const a1: LevelMastery = { vocab: of(6, 10), uttrykk: of(5, 10), grammar: of(0, 0) };
    const result = estimateCefr(levels({ A1: a1 }));
    expect(result.reached).toBe('A1');
  });

  it('has no next level once C is reached', () => {
    const all = level(80, 80, 80);
    const result = estimateCefr({ A1: all, A2: all, B1: all, B2: all, C: all });
    expect(result).toMatchObject({ reached: 'C', next: null });
  });
});
