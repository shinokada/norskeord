// src/lib/cefr-estimate.ts
// Vocabulary + uttrykk + grammar level shown on /my-progress (Plus only).
// "Familiar" means the card is in the FSRS "review" bucket.
// A level is reached only when every level below it is reached too.

import type { CEFRLevel } from '#lib/types.ts';

export type Area = 'vocab' | 'uttrykk' | 'grammar';

export const TARGET_SHARE: Record<Area, number> = { vocab: 0.6, uttrykk: 0.5, grammar: 0.5 };

const AREAS: readonly Area[] = ['vocab', 'uttrykk', 'grammar'];

const ORDER: readonly CEFRLevel[] = ['A1', 'A2', 'B1', 'B2', 'C'];

export interface MasteryCounts {
  total: number;
  mastered: number;
}

export type LevelMastery = Record<Area, MasteryCounts>;

export interface AreaResult {
  area: Area;
  /** Familiar share, rounded down. */
  pct: number;
  targetPct: number;
  passed: boolean;
}

export interface CefrEstimate {
  /** Highest level reached, or null before A1. */
  reached: CEFRLevel | null;
  /** The level being worked towards, or null when C is reached. */
  next: CEFRLevel | null;
  /** Every level from A1 to C, each with one entry per area that has content. */
  levels: { level: CEFRLevel; areas: AreaResult[] }[];
}

const share = ({ total, mastered }: MasteryCounts) => (total === 0 ? 0 : mastered / total);

/** An area without any content at a level is left out. */
const areaResults = (level: LevelMastery): AreaResult[] =>
  AREAS.filter((area) => level[area].total > 0).map((area) => ({
    area,
    // Multiply before dividing: (29 / 50) * 100 is 57.999..., which would floor to 57.
    pct: Math.floor((level[area].mastered * 100) / level[area].total),
    targetPct: Math.round(TARGET_SHARE[area] * 100),
    passed: share(level[area]) >= TARGET_SHARE[area]
  }));

function isReached(level: LevelMastery): boolean {
  const results = areaResults(level);
  return results.length > 0 && results.every((r) => r.passed);
}

export function estimateCefr(byLevel: Record<CEFRLevel, LevelMastery>): CefrEstimate {
  let reached: CEFRLevel | null = null;
  let next: CEFRLevel | null = null;
  for (const level of ORDER) {
    if (!isReached(byLevel[level])) {
      next = level;
      break;
    }
    reached = level;
  }
  const levels = ORDER.map((level) => ({ level, areas: areaResults(byLevel[level]) }));
  return { reached, next, levels };
}
