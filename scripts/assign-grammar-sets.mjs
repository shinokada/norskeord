#!/usr/bin/env node
/**
 * assign-grammar-sets.mjs
 *
 * Phase 1 of ai-docs/implementation/grammar-practice-sets.md (norskeord-private).
 * Assigns a `set` id to the questions of five (topic, level) groups in
 * src/lib/data/grammar.json:
 *
 *   nyanser-uttrykk      B1  (83)
 *   ordfamilie-avledning B2  (42)
 *   kommaregler          B2  (33)
 *   ordfamilie-avledning C   (44)
 *   kommaregler          C   (20)
 *
 * It never touches `uttrykk` C (uttrykk-1 to uttrykk-9 already exist).
 *
 * Default is a DRY RUN: grammar.json is not changed. A review report is written
 * to scripts/outputs/grammar-sets-dry-run.md. Nothing is written to grammar.json
 * without --apply.
 *
 * Usage (from project root):
 *   node scripts/assign-grammar-sets.mjs            # dry run + report
 *   node scripts/assign-grammar-sets.mjs --apply    # write `set` into grammar.json
 *   node scripts/assign-grammar-sets.mjs --allow-moves [--apply]
 *                                                   # also allow changing a question's existing set
 *   pnpm grammar:split                              # then regenerate level files
 *
 * Assignment is by question id (the ids are stable). To move a question to another set after the
 * first --apply, edit the GROUPS table below and run with --allow-moves: without it a question
 * that already carries a different set stops the run (protection against a wrong table silently
 * overwriting data). The report then lists every move under "Moves". Run `pnpm grammar:split`
 * and `pnpm test:unit` afterwards; the set sizes in the tests and in sets.ts must still agree.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GRAMMAR_FILE = resolve(__dirname, '../src/lib/data/grammar.json');
const REPORT_FILE = resolve(__dirname, 'outputs/grammar-sets-dry-run.md');
const APPLY = process.argv.includes('--apply');
const ALLOW_MOVES = process.argv.includes('--allow-moves');
// b1-forberede (7) is kept as its own set (decided 2026-12-10), so 7 is the minimum.
const MIN_SET_SIZE = 7;

/** Ids by number: r(1, 6) -> [1..6]. */
const r = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * Each group: topic, cefr, id prefix, and sets with their question numbers.
 * Numbers are the trailing NNN of the id (prefix + NNN).
 */
const GROUPS = [
  {
    topic: 'nyanser-uttrykk',
    cefr: 'B1',
    prefix: 'gq-nyanser-',
    sets: [
      { id: 'b1-hverdagsord', name: 'Hverdagsord', nums: r(19, 34) },
      { id: 'b1-forberede', name: 'Forberede og tid', nums: r(35, 41) },
      { id: 'b1-fatte', name: 'Fatte', nums: r(42, 51) },
      { id: 'b1-kalle-venne', name: 'Kalle og venne seg til', nums: r(52, 61) },
      { id: 'b1-bytte', name: 'Bytte og skifte', nums: r(62, 71) },
      { id: 'b1-miste', name: 'Miste og tape', nums: r(72, 81) },
      { id: 'b1-samme-like', name: 'Samme og like', nums: r(82, 91) },
      { id: 'b1-gjelder', name: 'Gjelder', nums: r(92, 101) }
    ]
  },
  {
    topic: 'ordfamilie-avledning',
    cefr: 'B2',
    prefix: 'gq-avled-',
    sets: [
      // Form of one word in another word class (noun / adjective / verb).
      { id: 'b2-ordklasse', name: 'Ordklasse', nums: [37, 38, 39, 41, 42, ...r(49, 56)] },
      // Pick the right member of a named word family.
      { id: 'b2-ordfamilier', name: 'Ordfamilier', nums: [...r(43, 48), ...r(57, 65)] },
      // Verb <-> noun (derived from phrasal verbs) and "Skriv om med substantivet".
      { id: 'b2-verb-til-subst', name: 'Verb til substantiv', nums: [40, ...r(66, 78)] }
    ]
  },
  {
    topic: 'kommaregler',
    cefr: 'B2',
    prefix: 'gq-komma-',
    sets: [
      // Subordinate clauses: selv om, fordi, hvis, etter at, når, siden, mens.
      { id: 'b2-bisetning', name: 'Bisetning', nums: [...r(1, 6), 44, 45, 46, 53] },
      // Lists, with and without a comma before «og» / «eller».
      {
        id: 'b2-opplisting',
        name: 'Opplisting og «og»',
        nums: [...r(7, 12), ...r(39, 43), ...r(47, 50)]
      },
      // Main clauses joined by «men» / «for».
      { id: 'b2-men-for', name: '«Men» og «for»', nums: [...r(33, 38), 51, 52] }
    ]
  },
  {
    topic: 'ordfamilie-avledning',
    cefr: 'C',
    prefix: 'gq-avled-',
    sets: [
      {
        id: 'c-substantiv',
        name: 'Substantiv fra verb',
        nums: [1, 2, 4, 5, 6, 8, 9, 87, 88, 90, 93, 101, 103, 105, 107, 111]
      },
      {
        id: 'c-adjektiv',
        name: 'Adjektiv og partisipp',
        nums: [3, 7, 81, 82, 85, 92, 97, 98, 100, 102, 104, 106, 110, 112]
      },
      {
        id: 'c-verb-omskriving',
        name: 'Verb og omskriving',
        // verbs: 010, 084, 089, 094, 095; root words: 079, 080 (skjær), 083 (gru),
        // 109 (flom); "Skriv om med substantivet": 086, 091, 096, 099, 108.
        nums: [10, 79, 80, 83, 84, 86, 89, 91, 94, 95, 96, 99, 108, 109]
      }
    ]
  },
  {
    topic: 'kommaregler',
    cefr: 'C',
    prefix: 'gq-komma-',
    sets: [
      { id: 'c-tilleggsinfo', name: 'Tilleggsopplysning', nums: r(13, 22) },
      { id: 'c-sitat', name: 'Sitat og direkte tale', nums: r(23, 32) }
    ]
  }
];

const pad3 = (n) => String(n).padStart(3, '0');

const questions = JSON.parse(readFileSync(GRAMMAR_FILE, 'utf-8'));
if (!Array.isArray(questions)) {
  console.error('grammar.json did not parse to an array');
  process.exit(1);
}
const byId = new Map(questions.map((q) => [q.id, q]));

const errors = [];
/** Questions that already carry a different set: { id, from, to }. */
const moves = [];
/** question id -> set id */
const assignment = new Map();
const report = [];

for (const g of GROUPS) {
  const inGroup = questions.filter((q) => q.topic === g.topic && q.cefr === g.cefr);
  const groupIds = new Set(inGroup.map((q) => q.id));
  const seen = new Set();

  report.push(`\n## ${g.topic} ${g.cefr} (${inGroup.length} questions)\n`);

  for (const s of g.sets) {
    const ids = s.nums.map((n) => g.prefix + pad3(n));
    for (const id of ids) {
      if (!byId.has(id)) errors.push(`${s.id}: id ${id} does not exist in grammar.json`);
      else if (!groupIds.has(id)) errors.push(`${s.id}: ${id} is not in ${g.topic} ${g.cefr}`);
      if (seen.has(id)) errors.push(`${s.id}: ${id} is assigned to more than one set`);
      seen.add(id);
      assignment.set(id, s.id);
      const q = byId.get(id);
      if (q && q.set && q.set !== s.id) moves.push({ id, from: q.set, to: s.id });
    }

    const small =
      ids.length < MIN_SET_SIZE ? '  ⚠ under ' + MIN_SET_SIZE + ': merge candidate' : '';
    report.push(`### \`${s.id}\` — ${s.name} (${ids.length})${small}\n`);
    report.push('| id | type | text | answer |');
    report.push('| --- | --- | --- | --- |');
    for (const id of ids) {
      const q = byId.get(id);
      if (!q) continue;
      const text = (q.sentence || q.source || q.prompt || q.optionA || '').toString();
      const ans = typeof q.answer === 'string' ? q.answer : '';
      const cell = (v, n) => v.replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, n);
      report.push(`| ${id} | ${q.type} | ${cell(text, 70)} | ${cell(ans, 40)} |`);
    }
    report.push('');
  }

  const missing = [...groupIds].filter((id) => !seen.has(id));
  if (missing.length > 0)
    errors.push(`${g.topic} ${g.cefr}: unassigned ids: ${missing.join(', ')}`);
}

// Guard: never touch the existing uttrykk sets.
for (const id of assignment.keys()) {
  if (byId.get(id)?.topic === 'uttrykk')
    errors.push(`${id} is an uttrykk question; must not be changed`);
}

if (moves.length > 0 && !ALLOW_MOVES) {
  errors.push(
    `${moves.length} question(s) already carry a different set (${moves
      .slice(0, 5)
      .map((mv) => `${mv.id}: ${mv.from} -> ${mv.to}`)
      .join(', ')}${moves.length > 5 ? ', ...' : ''}). ` +
      'If this move is intended, run again with --allow-moves.'
  );
}

if (errors.length > 0) {
  console.error('Assignment errors:');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}

// Summary table at the top of the report.
const summary = [
  '# Grammar sets: dry-run report',
  '',
  `Generated by scripts/assign-grammar-sets.mjs (${APPLY ? 'APPLIED' : 'dry run, grammar.json unchanged'}).`,
  ''
];
summary.push('| group | set | name | questions |', '| --- | --- | --- | --- |');
for (const g of GROUPS) {
  for (const s of g.sets) {
    summary.push(
      `| ${g.topic} ${g.cefr} | \`${s.id}\` | ${s.name} | ${s.nums.length}${s.nums.length < MIN_SET_SIZE ? ' ⚠' : ''} |`
    );
  }
}
if (moves.length > 0) {
  summary.push(
    '',
    '## Moves (questions whose set changes)',
    '',
    '| id | from | to |',
    '| --- | --- | --- |'
  );
  for (const mv of moves) summary.push(`| ${mv.id} | ${mv.from} | ${mv.to} |`);
  summary.push('');
}
mkdirSync(dirname(REPORT_FILE), { recursive: true });
writeFileSync(REPORT_FILE, [...summary, ...report].join('\n') + '\n', 'utf-8');

console.log(
  `Assigned ${assignment.size} questions to ${GROUPS.reduce((n, g) => n + g.sets.length, 0)} sets.`
);
console.log(`Report: ${REPORT_FILE}`);

if (!APPLY) {
  console.log('Dry run: grammar.json not changed. Re-run with --apply to write.');
  process.exit(0);
}

// Apply: insert `set` right after `topic` (same key order as the uttrykk questions).
const out = questions.map((q) => {
  const setId = assignment.get(q.id);
  if (!setId) return q;
  const next = {};
  for (const [k, v] of Object.entries(q)) {
    if (k === 'set') continue;
    next[k] = v;
    if (k === 'topic') next.set = setId;
  }
  return next;
});
// grammar.json is written with 2-space indent and no trailing newline.
writeFileSync(GRAMMAR_FILE, JSON.stringify(out, null, 2), 'utf-8');
console.log('grammar.json updated. Now run: pnpm grammar:split');
