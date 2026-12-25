// src/lib/grammar/sets.ts
// Practice sets inside large grammar topics (see
// ai-docs/implementation/grammar-practice-sets.md, Phase 1).
//
// A set belongs to one (topic, level). Each grammar question in such a group
// carries `set` (a set id) in grammar.json; assignment is done by
// scripts/assign-grammar-sets.mjs. Set ids are unique within a topic and start
// with the level (`b1-fatte`), except the existing idiom sets `uttrykk-1` to
// `uttrykk-9`, which keep their ids.
//
// Labels are Norwegian only, like the rest of the grammar content, so they need
// no message keys. Keep this file in sync with the SETS table in the script
// (grammar-data.test.ts checks that every set id here exists in grammar.json and
// vice versa).

import type { CEFRLevel, GrammarTopic } from '#lib/types.ts';

export interface GrammarSetDef {
  /** Value of `set` on the questions. */
  id: string;
  /** Short label (the row title truncates at about 25 to 30 characters). */
  titleNb: string;
}

type SetsByLevel = Partial<Record<CEFRLevel, readonly GrammarSetDef[]>>;

const IDIOM_SETS: readonly GrammarSetDef[] = Array.from({ length: 9 }, (_, i) => ({
  id: `uttrykk-${i + 1}`,
  titleNb: `Del ${i + 1}`
}));

/** Ordered sets per topic and level. Topics or levels not listed have no sets. */
export const GRAMMAR_SETS: Partial<Record<GrammarTopic, SetsByLevel>> = {
  'nyanser-uttrykk': {
    B1: [
      { id: 'b1-hverdagsord', titleNb: 'Hverdagsord' },
      { id: 'b1-forberede', titleNb: 'Forberede og tid' },
      { id: 'b1-fatte', titleNb: 'Fatte' },
      { id: 'b1-kalle-venne', titleNb: 'Kalle og venne seg til' },
      { id: 'b1-bytte', titleNb: 'Bytte og skifte' },
      { id: 'b1-miste', titleNb: 'Miste og tape' },
      { id: 'b1-samme-like', titleNb: 'Samme og like' },
      { id: 'b1-gjelder', titleNb: 'Gjelder' }
    ]
  },
  'ordfamilie-avledning': {
    B2: [
      { id: 'b2-ordklasse', titleNb: 'Ordklasse' },
      { id: 'b2-ordfamilier', titleNb: 'Ordfamilier' },
      { id: 'b2-verb-til-subst', titleNb: 'Verb til substantiv' }
    ],
    C: [
      { id: 'c-substantiv', titleNb: 'Substantiv fra verb' },
      { id: 'c-adjektiv', titleNb: 'Adjektiv og partisipp' },
      { id: 'c-verb-omskriving', titleNb: 'Verb og omskriving' }
    ]
  },
  kommaregler: {
    B2: [
      { id: 'b2-bisetning', titleNb: 'Bisetning' },
      { id: 'b2-opplisting', titleNb: 'Opplisting og «og»' },
      { id: 'b2-men-for', titleNb: '«Men» og «for»' }
    ],
    C: [
      { id: 'c-tilleggsinfo', titleNb: 'Tilleggsopplysning' },
      { id: 'c-sitat', titleNb: 'Sitat og direkte tale' }
    ]
  },
  uttrykk: { C: IDIOM_SETS }
};

/** The ordered sets of a (topic, level), or an empty array when it has none. */
export function setsFor(topic: GrammarTopic, level: CEFRLevel): readonly GrammarSetDef[] {
  return GRAMMAR_SETS[topic]?.[level] ?? [];
}

/** True when the (topic, level) is split into sets. */
export function hasSets(topic: GrammarTopic, level: CEFRLevel): boolean {
  return setsFor(topic, level).length > 0;
}

/** The set definition for an id inside a (topic, level), or undefined for an unknown id. */
export function findSet(
  topic: GrammarTopic,
  level: CEFRLevel,
  setId: string | null | undefined
): GrammarSetDef | undefined {
  if (!setId) return undefined;
  return setsFor(topic, level).find((s) => s.id === setId);
}
