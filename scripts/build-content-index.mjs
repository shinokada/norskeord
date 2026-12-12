#!/usr/bin/env node
/**
 * build-content-index.mjs
 *
 * Derives a slim, text-free content index from the ten vocab and uttrykk files
 * (src/lib/data/{vocab,uttrykk}-{a1,a2,b1,b2,c}.json, the single source of truth).
 *
 * Writes:
 *   - src/lib/data/content-index.json
 *       { [level]: { vocab: { [category]: [id, ...] }, uttrykk: { [category]: [id, ...] } } }
 *   - src/lib/data/vocab-set-index.json
 *       { [level]: { [category]: { [setNumber]: [id, ...] } } }
 *       The practice sets of vocabulary categories over 40 entries (the `set: "del-N"` field
 *       that assign-vocab-sets.mjs stores on each entry), ids in file order, keyed by set
 *       number (not position, so a set that empties leaves a gap and "Del N" keeps its meaning).
 *       Ids only, like content-index.json. A missing, malformed or stale `set` is skipped with
 *       a warning and never fails the build (an admin edit can leave one behind); the hard
 *       checks belong in check-vocab.ts. See ai-docs/implementation/vocabulary-practice-sets.md.
 *
 * Why: stats.ts, content-lookup.ts and uttrykk-c-stats.ts only need to know which
 * category an id is in and how many entries a category has. Importing the full
 * content files into them put every vocab and uttrykk entry, Plus ones included,
 * in the client bundle (ai-docs/implementation/stats-content-gating.md). The index
 * holds ids only: no norsk text, no translations, no examples.
 *
 * Categories are sorted; ids keep the order of their source file, so diffs stay
 * small and stable.
 *
 * Safety checks: exits non-zero, and writes nothing, when an id is missing, an
 * entry has no category, an id appears twice (ids are unique across vocab AND
 * uttrykk), or the index counts do not add up to the source files.
 *
 * Usage (from project root):
 *   pnpm content:index
 *   node scripts/build-content-index.mjs
 *
 * Run automatically by `pnpm dev` and `pnpm build`. The admin editors
 * (routes/admin/vocab, routes/admin/uttrykk) write the content files directly, so
 * the index is refreshed on the next dev or build run.
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, '../src/lib/data');
const OUT_FILE = resolve(DATA_DIR, 'content-index.json');
const SET_OUT_FILE = resolve(DATA_DIR, 'vocab-set-index.json');

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C'];
const TYPES = ['vocab', 'uttrykk'];

// Same threshold as scripts/assign-vocab-sets.mjs: only categories with MORE entries than this
// have sets. A `set` on an entry in a smaller category is ignored (the assign script clears it).
const SET_MIN_CATEGORY_SIZE = 40;
const SET_PATTERN = /^del-([1-9]\d*)$/;

const errors = [];
const seen = new Map(); // id -> file it was first seen in
const index = {};
const vocabSetInput = {}; // level -> category -> [{ id, set }] in file order
let sourceTotal = 0;

for (const level of LEVELS) {
  index[level] = {};
  vocabSetInput[level] = {};
  for (const type of TYPES) {
    const file = `${type}-${level.toLowerCase()}.json`;
    let entries;
    try {
      entries = JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf-8'));
    } catch (err) {
      errors.push(
        `${file}: cannot read or parse (${err.message}). ` +
          'Is the src/lib/data submodule checked out? (git submodule update --init)'
      );
      index[level][type] = {};
      continue;
    }

    if (!Array.isArray(entries)) {
      errors.push(`${file} did not parse to an array (got ${typeof entries})`);
      continue;
    }
    sourceTotal += entries.length;

    const byCategory = {};
    for (const e of entries) {
      if (typeof e?.id !== 'string' || e.id === '') {
        errors.push(`${file}: an entry has no id (norsk: ${JSON.stringify(e?.norsk)})`);
        continue;
      }
      if (typeof e.category !== 'string' || e.category === '') {
        errors.push(`${file}: ${e.id} has no category`);
        continue;
      }
      if (seen.has(e.id)) {
        errors.push(`duplicate id ${e.id}: in ${seen.get(e.id)} and ${file}`);
        continue;
      }
      seen.set(e.id, file);
      (byCategory[e.category] ??= []).push(e.id);
      if (type === 'vocab') {
        (vocabSetInput[level][e.category] ??= []).push({ id: e.id, set: e.set });
      }
    }

    index[level][type] = Object.fromEntries(
      Object.keys(byCategory)
        .sort()
        .map((category) => [category, byCategory[category]])
    );
  }
}

const indexTotal = LEVELS.reduce(
  (sum, level) =>
    sum +
    TYPES.reduce(
      (s, type) =>
        s + Object.values(index[level][type] ?? {}).reduce((n, ids) => n + ids.length, 0),
      0
    ),
  0
);
if (errors.length === 0 && indexTotal !== sourceTotal) {
  errors.push(`Index holds ${indexTotal} ids, the source files hold ${sourceTotal}`);
}

if (errors.length > 0) {
  console.error(`Content index not written, ${errors.length} problem(s):`);
  for (const e of errors.slice(0, 20)) console.error(`  ${e}`);
  if (errors.length > 20) console.error(`  ...and ${errors.length - 20} more`);
  process.exit(1);
}

// One category per line (inline id arrays) keeps the file small and diffs readable.
function serialize() {
  const levels = LEVELS.map((level) => {
    const types = TYPES.map((type) => {
      const cats = Object.entries(index[level][type]).map(
        ([category, ids]) => `      ${JSON.stringify(category)}: ${JSON.stringify(ids)}`
      );
      const body = cats.length > 0 ? `{\n${cats.join(',\n')}\n    }` : '{}';
      return `    ${JSON.stringify(type)}: ${body}`;
    });
    return `  ${JSON.stringify(level)}: {\n${types.join(',\n')}\n  }`;
  });
  return `{\n${levels.join(',\n')}\n}\n`;
}

const out = serialize();
writeFileSync(OUT_FILE, out, 'utf-8');

const bytes = Buffer.byteLength(out, 'utf-8');
console.log(
  `✅  content-index.json: ${indexTotal} ids across ${LEVELS.length} levels ` +
    `(${(bytes / 1024).toFixed(1)} KB)`
);

// ── Vocabulary practice sets ───────────────────────────────────────────────────

const setWarnings = [];
const setIndex = {};
let setCategoryCount = 0;
let setCount = 0;
let setIdCount = 0;

for (const level of LEVELS) {
  setIndex[level] = {};
  for (const category of Object.keys(vocabSetInput[level]).sort()) {
    const items = vocabSetInput[level][category];
    const hasSets = items.length > SET_MIN_CATEGORY_SIZE;
    const bySet = {};
    for (const { id, set } of items) {
      if (set === undefined) {
        if (hasSets) setWarnings.push(`${level} ${category}: ${id} has no set`);
        continue;
      }
      if (!hasSets) {
        setWarnings.push(
          `${level} ${category}: ${id} has set ${JSON.stringify(set)} but the category has ` +
            `${items.length} entries (${SET_MIN_CATEGORY_SIZE} or fewer)`
        );
        continue;
      }
      const match = typeof set === 'string' ? SET_PATTERN.exec(set) : null;
      if (!match) {
        setWarnings.push(`${level} ${category}: ${id} has a malformed set ${JSON.stringify(set)}`);
        continue;
      }
      (bySet[Number(match[1])] ??= []).push(id);
    }
    const numbers = Object.keys(bySet)
      .map(Number)
      .sort((a, b) => a - b);
    if (numbers.length === 0) continue;
    setIndex[level][category] = Object.fromEntries(numbers.map((n) => [String(n), bySet[n]]));
    setCategoryCount += 1;
    setCount += numbers.length;
    setIdCount += numbers.reduce((n, k) => n + bySet[k].length, 0);
  }
}

// One set per line (inline id arrays): small file, readable diffs.
function serializeSets() {
  const levels = LEVELS.map((level) => {
    const cats = Object.entries(setIndex[level]).map(([category, sets]) => {
      const lines = Object.entries(sets).map(
        ([n, ids]) => `      ${JSON.stringify(n)}: ${JSON.stringify(ids)}`
      );
      return `    ${JSON.stringify(category)}: {\n${lines.join(',\n')}\n    }`;
    });
    const body = cats.length > 0 ? `{\n${cats.join(',\n')}\n  }` : '{}';
    return `  ${JSON.stringify(level)}: ${body}`;
  });
  return `{\n${levels.join(',\n')}\n}\n`;
}

const setOut = serializeSets();
writeFileSync(SET_OUT_FILE, setOut, 'utf-8');

console.log(
  `✅  vocab-set-index.json: ${setCount} sets, ${setIdCount} ids across ` +
    `${setCategoryCount} categories (${(Buffer.byteLength(setOut, 'utf-8') / 1024).toFixed(1)} KB)`
);
if (setWarnings.length > 0) {
  console.warn(
    `⚠️   ${setWarnings.length} vocabulary set problem(s), skipped in the set index ` +
      '(run node scripts/assign-vocab-sets.mjs, then --apply if it reports changes):'
  );
  for (const w of setWarnings.slice(0, 10)) console.warn(`  ${w}`);
  if (setWarnings.length > 10) console.warn(`  ...and ${setWarnings.length - 10} more`);
}
