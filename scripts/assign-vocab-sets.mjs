#!/usr/bin/env node
/**
 * assign-vocab-sets.mjs
 *
 * Phase 1 of ai-docs/implementation/vocabulary-practice-sets.md. Splits every vocabulary
 * category with MORE than THRESHOLD (40) entries into numbered sets ("Del 1", "Del 2", ...)
 * by writing a `set` field ("del-1", "del-2", ...) on each entry of
 * src/lib/data/vocab-{a1,a2,b1,b2,c}.json. Nothing else in an entry changes.
 *
 * Rules (all decided 2026-12-11, see the plan doc):
 *   - Sets are per category (a category already belongs to one level), ids are del-N.
 *   - First assignment of a category: an even split in FILE ORDER (the order the words were
 *     added; position in the file, not id order) into max(2, round(n / TARGET)) sets of about
 *     TARGET (25) entries, so there is no tiny last set.
 *   - Idempotent and stable: an entry that already has a valid `set` keeps it. Entries without
 *     one (new entries from the pipeline merge) go to the smallest set that has fewer than
 *     FILL_LIMIT (30) entries, or open the next set number when every set is full.
 *   - `--rebalance` ignores existing sets of the categories it processes and splits them
 *     evenly again. Use it with --category (or one level) and read the report first: it moves
 *     entries between sets, which changes what "Del 2" contains.
 *   - A category at or under THRESHOLD has no sets. A `set` found on one of its entries is
 *     removed (this is also the repair after an entry moved to a smaller category).
 *   - Only vocab files are processed. Uttrykk entries on C pages are never touched.
 *
 * A `set` is only meaningful together with the category it was assigned in. Whatever moves an
 * entry to another category (reclass scripts, admin editor) should drop `set`. The script
 * cannot tell a stale `del-2` from a real one, so it only reports sets that are too small or
 * too large, or whose numbers have gaps.
 *
 * Dry run by default: writes the report and changes no data. With --apply it writes the
 * files (temp file + rename, same 2-space JSON format as merge-to-production.mjs and the
 * reclass scripts) and verifies by reading them back. There is no .bak: commit first, git is
 * the safety net. It refuses to --apply when re-serialising a file would change more than the
 * `set` fields (a reformat would bury the real change in the diff).
 *
 * Usage (from project root):
 *   node scripts/assign-vocab-sets.mjs                       # dry run, all levels
 *   node scripts/assign-vocab-sets.mjs b1 b2                 # dry run, two levels
 *   node scripts/assign-vocab-sets.mjs b2 --category=law     # one category
 *   node scripts/assign-vocab-sets.mjs --apply               # write the files
 *   node scripts/assign-vocab-sets.mjs b2 --category=law --rebalance --apply
 *   --data-dir=<dir>   read and write vocab-{level}.json in another tree (used by the tests)
 *   --out=<file>       report path (default scripts/outputs/vocab-sets-dry-run.md, or
 *                      vocab-sets-applied.md with --apply)
 *
 * Exit codes: 0 ok, 1 verification failed or a file could not be read or written, 2 usage.
 * After --apply: run `pnpm content:index` (the set index is written there, Phase 1b), then
 * commit the data submodule first and the main repo pointer second.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const THRESHOLD = 40; // a category with MORE entries than this gets sets
export const TARGET = 25; // aim for about this many entries per set
export const FILL_LIMIT = 30; // a set at or above this takes no more new entries
export const MIN_SET = 12; // report sets smaller than this
export const MAX_SET = 35; // report sets larger than this
export const LEVELS = ['a1', 'a2', 'b1', 'b2', 'c'];
// Highest set number accepted. A category needs about 6 sets at most (143 entries / 25), so a bigger
// number is a typo or a hand edit; rejecting it keeps every loop over set numbers short.
export const MAX_SET_NUMBER = 99;

const SET_RE = /^del-([1-9]\d?)$/;

/** The number in a valid set id ("del-3" gives 3, up to MAX_SET_NUMBER), or null for anything else. */
export function setNumber(value) {
  const m = typeof value === 'string' ? SET_RE.exec(value) : null;
  return m ? Number(m[1]) : null;
}

/** Sizes of an even split of n entries: max(2, round(n / TARGET)) sets, sizes differ by at most 1. */
export function evenSizes(n) {
  const k = Math.max(2, Math.round(n / TARGET));
  const base = Math.floor(n / k);
  const extra = n % k;
  return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * The wanted `set` of each entry of ONE category, aligned with `entries` (file order).
 * A string is the set id, null means "no set" (the category is at or under THRESHOLD).
 */
export function planCategory(entries, { rebalance = false } = {}) {
  const n = entries.length;
  if (n <= THRESHOLD) return entries.map(() => null);

  const have = entries.map((e) => (rebalance ? null : setNumber(e.set)));
  const wanted = new Array(n);

  if (have.every((h) => h === null)) {
    // First assignment of this category (or --rebalance): even split in file order.
    let i = 0;
    evenSizes(n).forEach((size, s) => {
      for (let j = 0; j < size; j++) wanted[i++] = `del-${s + 1}`;
    });
    return wanted;
  }

  const sizes = new Map(); // set number -> entries currently in it
  have.forEach((h, i) => {
    if (h === null) return;
    wanted[i] = `del-${h}`;
    sizes.set(h, (sizes.get(h) ?? 0) + 1);
  });
  // Entries without a valid set, in file order: smallest set below FILL_LIMIT (lowest number on
  // a tie), or the next set number when every set is full.
  have.forEach((h, i) => {
    if (h !== null) return;
    let best = null;
    for (const num of [...sizes.keys()].sort((a, b) => a - b)) {
      if (sizes.get(num) < FILL_LIMIT && (best === null || sizes.get(num) < sizes.get(best))) {
        best = num;
      }
    }
    if (best === null) best = Math.max(...sizes.keys()) + 1;
    if (best > MAX_SET_NUMBER) {
      throw new Error(
        `every set up to del-${MAX_SET_NUMBER} is full, so a new one would be del-${best} (above the cap)`
      );
    }
    sizes.set(best, (sizes.get(best) ?? 0) + 1);
    wanted[i] = `del-${best}`;
  });
  return wanted;
}

/** Plans one whole file. Returns the wanted set per entry index (null = none) and per-category facts. */
export function planFile(entries, { rebalance = false, category = null } = {}) {
  const byCategory = new Map();
  entries.forEach((e, i) => {
    if (category !== null && e.category !== category) return;
    if (!byCategory.has(e.category)) byCategory.set(e.category, []);
    byCategory.get(e.category).push(i);
  });

  const wanted = new Map(); // entry index -> set id or null
  const categories = [];
  for (const [cat, indices] of [...byCategory].sort((a, b) => a[0].localeCompare(b[0]))) {
    let plan;
    try {
      plan = planCategory(
        indices.map((i) => entries[i]),
        { rebalance }
      );
    } catch (err) {
      throw new Error(`category ${cat}: ${err.message}`, { cause: err });
    }
    indices.forEach((entryIndex, k) => wanted.set(entryIndex, plan[k]));
    const sizes = new Map();
    for (const s of plan) if (s !== null) sizes.set(s, (sizes.get(s) ?? 0) + 1);
    const numbers = [...sizes.keys()].map((s) => setNumber(s)).sort((a, b) => a - b);
    const gaps = [];
    for (let x = 1; x <= (numbers.at(-1) ?? 0); x++) if (!numbers.includes(x)) gaps.push(x);
    categories.push({
      category: cat,
      count: indices.length,
      sets: numbers.map((num) => ({ num, size: sizes.get(`del-${num}`) })),
      gaps
    });
  }
  return { wanted, categories };
}

/** Applies the plan to a copy of the entries. Counts what changed. */
export function applyPlan(entries, wanted) {
  const after = structuredClone(entries);
  const counts = { assigned: 0, moved: 0, cleared: 0, unchanged: 0 };
  for (const [i, want] of wanted) {
    const entry = after[i];
    const had = entry.set;
    if (want === null) {
      if ('set' in entry) {
        delete entry.set;
        counts.cleared++;
      }
      continue;
    }
    if (had === want) {
      counts.unchanged++;
    } else if (setNumber(had) === null) {
      entry.set = want;
      counts.assigned++;
    } else {
      entry.set = want;
      counts.moved++;
    }
  }
  return { after, counts };
}

/** Throws a list of problems when `after` is not `before` plus the wanted `set` fields. */
export function verify(before, after, wanted) {
  const problems = [];
  if (before.length !== after.length) {
    problems.push(`entry count changed: ${before.length} -> ${after.length}`);
    return problems;
  }
  const strip = (e) => {
    const rest = { ...e };
    delete rest.set;
    return JSON.stringify(rest);
  };
  for (let i = 0; i < before.length; i++) {
    if (before[i].id !== after[i].id) problems.push(`order changed at index ${i}`);
    else if (strip(before[i]) !== strip(after[i])) {
      problems.push(`${before[i].id}: a field other than "set" changed`);
    }
    if (wanted.has(i)) {
      const want = wanted.get(i);
      if (want === null && 'set' in after[i]) problems.push(`${after[i].id}: set not removed`);
      if (want !== null && after[i].set !== want)
        problems.push(`${after[i].id}: set is not ${want}`);
    }
    if (problems.length >= 20) break;
  }
  return problems;
}

/** JSON the way the project writes data files (merge-to-production.mjs, reclass saveJSON). */
export function serialize(entries) {
  return JSON.stringify(entries, null, 2) + '\n';
}

function writeAtomic(filePath, text) {
  const tmp = `${filePath}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, filePath);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = {
    levels: [],
    apply: false,
    rebalance: false,
    category: null,
    dataDir: null,
    out: null
  };
  for (const a of argv) {
    if (a === '--apply') opts.apply = true;
    else if (a === '--rebalance') opts.rebalance = true;
    else if (a.startsWith('--category=')) opts.category = a.slice('--category='.length);
    else if (a.startsWith('--data-dir=')) opts.dataDir = a.slice('--data-dir='.length);
    else if (a.startsWith('--out=')) opts.out = a.slice('--out='.length);
    else if (a.startsWith('--')) return { error: `unknown option ${a}` };
    else opts.levels.push(a.toLowerCase());
  }
  for (const flag of ['category', 'dataDir', 'out']) {
    if (opts[flag] === '')
      return { error: `--${flag === 'dataDir' ? 'data-dir' : flag} needs a value` };
  }
  for (const l of opts.levels) {
    if (!LEVELS.includes(l)) return { error: `unknown level "${l}" (use ${LEVELS.join(', ')})` };
  }
  if (opts.levels.length === 0) opts.levels = [...LEVELS];
  return { opts };
}

function reportMarkdown({ apply, rebalance, results, warnings }) {
  const lines = [];
  lines.push(`# Vocabulary sets ${apply ? '(applied)' : '(dry run, nothing written)'}`);
  lines.push('');
  lines.push(
    `Threshold: more than ${THRESHOLD} entries. Target about ${TARGET} per set, fill limit ${FILL_LIMIT}. ` +
      `${rebalance ? 'Mode: --rebalance (existing sets ignored).' : 'Existing valid sets are kept.'}`
  );
  lines.push('');
  lines.push('| Level | Categories with sets | Sets | Assigned | Moved | Cleared | Unchanged |');
  lines.push('| ----- | -------------------- | ---- | -------- | ----- | ------- | --------- |');
  for (const r of results) {
    const withSets = r.categories.filter((c) => c.sets.length > 0);
    const nSets = withSets.reduce((n, c) => n + c.sets.length, 0);
    lines.push(
      `| ${r.level.toUpperCase()} | ${withSets.length} | ${nSets} | ${r.counts.assigned} | ${r.counts.moved} | ${r.counts.cleared} | ${r.counts.unchanged} |`
    );
  }
  for (const r of results) {
    const withSets = r.categories.filter((c) => c.sets.length > 0);
    if (withSets.length === 0) continue;
    lines.push('');
    lines.push(`## ${r.level.toUpperCase()}`);
    lines.push('');
    lines.push('| Category | Entries | Sets | Sizes |');
    lines.push('| -------- | ------- | ---- | ----- |');
    for (const c of withSets) {
      lines.push(
        `| ${c.category} | ${c.count} | ${c.sets.length} | ${c.sets.map((s) => s.size).join(', ')} |`
      );
    }
  }
  lines.push('');
  lines.push('## Warnings');
  lines.push('');
  if (warnings.length === 0) lines.push('None.');
  else for (const w of warnings) lines.push(`- ${w}`);
  lines.push('');
  return lines.join('\n');
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(
      `${parsed.error}\nUsage: node scripts/assign-vocab-sets.mjs [level ...] [--category=slug] [--rebalance] [--apply] [--data-dir=dir] [--out=file]`
    );
    return 2;
  }
  const { opts } = parsed;
  const here = dirname(fileURLToPath(import.meta.url));
  const dataDir = resolve(opts.dataDir ?? join(here, '../src/lib/data'));
  const outFile = resolve(
    opts.out ??
      join(here, 'outputs', opts.apply ? 'vocab-sets-applied.md' : 'vocab-sets-dry-run.md')
  );

  const results = [];
  const warnings = [];
  const writes = []; // { path, text, before, wanted, level }
  let failed = false;

  for (const level of opts.levels) {
    const path = join(dataDir, `vocab-${level}.json`);
    let raw;
    let entries;
    try {
      raw = readFileSync(path, 'utf8');
      entries = JSON.parse(raw);
    } catch (err) {
      console.error(`Cannot read ${path}: ${err.message}`);
      failed = true;
      continue;
    }
    if (!Array.isArray(entries)) {
      console.error(`${path} is not a JSON array`);
      failed = true;
      continue;
    }

    let planned;
    try {
      planned = planFile(entries, { rebalance: opts.rebalance, category: opts.category });
    } catch (err) {
      console.error(`${level.toUpperCase()}: cannot plan sets, nothing written: ${err.message}`);
      failed = true;
      continue;
    }
    const { wanted, categories } = planned;
    const { after, counts } = applyPlan(entries, wanted);
    results.push({ level, categories, counts });

    for (const c of categories) {
      for (const s of c.sets) {
        if (s.size < MIN_SET)
          warnings.push(
            `${level.toUpperCase()} ${c.category}: del-${s.num} has only ${s.size} entries`
          );
        if (s.size > MAX_SET)
          warnings.push(`${level.toUpperCase()} ${c.category}: del-${s.num} has ${s.size} entries`);
      }
      if (c.gaps.length > 0) {
        warnings.push(
          `${level.toUpperCase()} ${c.category}: set numbers ${c.gaps.join(', ')} are missing (a set was emptied; numbering is kept so "Del N" stays stable)`
        );
      }
    }

    const problems = verify(entries, after, wanted);
    if (problems.length > 0) {
      console.error(
        `${level.toUpperCase()}: verification failed, nothing written:\n  ${problems.join('\n  ')}`
      );
      failed = true;
      continue;
    }

    const changed = counts.assigned + counts.moved + counts.cleared;
    if (opts.apply && changed > 0) {
      // Re-serialising the untouched file must give the same bytes, or the diff would be mostly noise.
      if (serialize(entries) !== raw) {
        console.error(
          `${level.toUpperCase()}: ${path} is not in the standard format (2-space JSON, trailing newline). ` +
            'Re-writing it would change more than the set fields. Nothing written.'
        );
        failed = true;
        continue;
      }
      writes.push({ path, text: serialize(after), before: entries, wanted, level });
    }
  }

  for (const w of writes) {
    writeAtomic(w.path, w.text);
    const back = JSON.parse(readFileSync(w.path, 'utf8'));
    const problems = verify(w.before, back, w.wanted);
    if (problems.length > 0) {
      console.error(
        `${w.level.toUpperCase()}: read-back verification FAILED:\n  ${problems.join('\n  ')}`
      );
      failed = true;
    }
  }

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(
    outFile,
    reportMarkdown({ apply: opts.apply, rebalance: opts.rebalance, results, warnings }),
    'utf8'
  );

  for (const r of results) {
    const withSets = r.categories.filter((c) => c.sets.length > 0);
    console.log(
      `${r.level.toUpperCase()}: ${withSets.length} categories with sets, ` +
        `${withSets.reduce((n, c) => n + c.sets.length, 0)} sets; ` +
        `${r.counts.assigned} assigned, ${r.counts.moved} moved, ${r.counts.cleared} cleared, ${r.counts.unchanged} unchanged`
    );
  }
  if (warnings.length > 0) console.log(`${warnings.length} warning(s), see the report.`);
  console.log(`Report: ${outFile}`);
  if (!opts.apply)
    console.log('Dry run: no data files were changed. Re-run with --apply to write them.');
  else if (!failed)
    console.log(
      'Written. Next: pnpm content:index, then commit the data submodule, then the pointer.'
    );
  return failed ? 1 : 0;
}

// Run only when executed directly, so the functions above can be imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main());
}
