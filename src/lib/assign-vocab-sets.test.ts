/**
 * Fixture test for scripts/assign-vocab-sets.mjs (Phase 1 of
 * ai-docs/implementation/vocabulary-practice-sets.md).
 *
 * The script runs as a real child process against a throwaway data tree in the OS temp dir
 * (`--data-dir`, `--out`), so no production data or tracked report file is touched. The tests
 * assert on exit codes, on the files it writes and on the report.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'assign-vocab-sets.mjs');

const tempRoots: string[] = [];
afterAll(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true });
});

type Entry = Record<string, unknown>;

let counter = 0;
/** A valid A1 entry in `category`; ids are unique across the whole test run. */
function entry(category: string, over: Entry = {}): Entry {
  counter++;
  return {
    id: `w-${String(900000 + counter)}`,
    norsk: 'kasse (en)',
    lemma: 'kasse',
    english: 'a crate',
    example: 'Det er en kasse.',
    example_english: 'It is a crate.',
    level: 'A1',
    category,
    part: 'noun',
    ...over
  };
}

function many(category: string, n: number, over: (i: number) => Entry = () => ({})): Entry[] {
  return Array.from({ length: n }, (_, i) => entry(category, over(i)));
}

/** Writes `entries` as vocab-a1.json in the standard format (2-space JSON, trailing newline). */
function makeTree(entries: Entry[], raw?: string) {
  const root = mkdtempSync(join(tmpdir(), 'vocab-sets-'));
  tempRoots.push(root);
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'vocab-a1.json');
  writeFileSync(file, raw ?? JSON.stringify(entries, null, 2) + '\n');
  return { root, dataDir, file, report: join(root, 'report.md') };
}

function run(tree: ReturnType<typeof makeTree>, extra: string[] = []) {
  const r = spawnSync(
    process.execPath,
    [SCRIPT, 'a1', `--data-dir=${tree.dataDir}`, `--out=${tree.report}`, ...extra],
    { cwd: ROOT, encoding: 'utf8' }
  );
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function read(tree: ReturnType<typeof makeTree>): Entry[] {
  return JSON.parse(readFileSync(tree.file, 'utf8'));
}

function setsOf(entries: Entry[], category: string): (string | undefined)[] {
  return entries.filter((e) => e.category === category).map((e) => e.set as string | undefined);
}

function countBy(values: (string | undefined)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[String(v)] = (out[String(v)] ?? 0) + 1;
  return out;
}

describe('assign-vocab-sets.mjs', { timeout: 30_000 }, () => {
  it('dry run changes no data and writes the report', () => {
    const tree = makeTree([...many('big', 41), ...many('small', 5)]);
    const before = readFileSync(tree.file, 'utf8');
    const r = run(tree);
    expect(r.status).toBe(0);
    expect(r.out).toContain('Dry run');
    expect(readFileSync(tree.file, 'utf8')).toBe(before);
    const report = readFileSync(tree.report, 'utf8');
    expect(report).toContain('dry run, nothing written');
    expect(report).toContain('| big | 41 | 2 | 21, 20 |');
  });

  it('--apply splits a category over 40 evenly in file order and leaves small ones alone', () => {
    const big = many('big', 41);
    const small = many('small', 40);
    const original = [...big, ...small];
    const tree = makeTree(original);
    const r = run(tree, ['--apply']);
    expect(r.status).toBe(0);
    const after = read(tree);
    const bigSets = setsOf(after, 'big');
    expect(countBy(bigSets)).toEqual({ 'del-1': 21, 'del-2': 20 });
    // File order: the first 21 entries are del-1, the rest del-2.
    expect(bigSets.slice(0, 21).every((s) => s === 'del-1')).toBe(true);
    expect(bigSets.slice(21).every((s) => s === 'del-2')).toBe(true);
    // A category with exactly 40 entries has no sets.
    expect(setsOf(after, 'small').every((s) => s === undefined)).toBe(true);
    // Same entries in the same order.
    expect(after.map((e) => e.id)).toEqual(original.map((e) => e.id));
  });

  it('keeps every field other than "set" unchanged', () => {
    const original = [...many('big', 60, (i) => ({ norsk: `ord${i} (en)` })), ...many('small', 3)];
    const tree = makeTree(original);
    expect(run(tree, ['--apply']).status).toBe(0);
    const after = read(tree);
    expect(
      after.map((e) => {
        const copy = { ...e };
        delete copy.set;
        return copy;
      })
    ).toEqual(original);
  });

  it('is idempotent: a second --apply changes nothing', () => {
    const tree = makeTree(many('big', 74));
    expect(run(tree, ['--apply']).status).toBe(0);
    const once = readFileSync(tree.file, 'utf8');
    const r = run(tree, ['--apply']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('0 assigned, 0 moved, 0 cleared');
    expect(readFileSync(tree.file, 'utf8')).toBe(once);
  });

  it('keeps existing sets and puts a new entry in the smallest set', () => {
    // del-1 has 21, del-2 has 20, then two new entries without a set (as after a merge).
    const base = many('big', 41, (i) => ({ set: i < 21 ? 'del-1' : 'del-2' }));
    const fresh = many('big', 2);
    const tree = makeTree([...base, ...fresh]);
    expect(run(tree, ['--apply']).status).toBe(0);
    const sets = setsOf(read(tree), 'big');
    expect(sets.slice(0, 21).every((s) => s === 'del-1')).toBe(true); // untouched
    expect(sets[41]).toBe('del-2'); // smallest (20 < 21)
    expect(sets[42]).toBe('del-1'); // now 21 vs 21, lowest number wins
  });

  it('opens the next set when every set is full (30 or more)', () => {
    const base = many('big', 60, (i) => ({ set: i < 30 ? 'del-1' : 'del-2' }));
    const tree = makeTree([...base, ...many('big', 1)]);
    expect(run(tree, ['--apply']).status).toBe(0);
    const sets = setsOf(read(tree), 'big');
    expect(sets[60]).toBe('del-3');
  });

  it('removes a set from a category at or under 40 and counts it as cleared', () => {
    const tree = makeTree(many('small', 5, () => ({ set: 'del-1' })));
    const r = run(tree, ['--apply']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('5 cleared');
    expect(setsOf(read(tree), 'small').every((s) => s === undefined)).toBe(true);
    expect(readFileSync(tree.file, 'utf8')).not.toContain('"set"');
  });

  it('treats a malformed set as unassigned', () => {
    const base = many('big', 45, (i) => ({ set: i < 22 ? 'del-1' : 'del-2' }));
    base[0].set = 'del-0';
    base[1].set = 'something';
    const tree = makeTree(base);
    expect(run(tree, ['--apply']).status).toBe(0);
    const sets = setsOf(read(tree), 'big');
    expect(sets.every((s) => s === 'del-1' || s === 'del-2')).toBe(true);
    expect(sets.slice(2, 22).every((s) => s === 'del-1')).toBe(true);
  });

  it('--rebalance re-splits a category evenly; --category limits what is touched', () => {
    const tree = makeTree([
      ...many('uneven', 50, () => ({ set: 'del-1' })),
      ...many('other', 50, () => ({ set: 'del-1' }))
    ]);
    const r = run(tree, ['--apply', '--rebalance', '--category=uneven']);
    expect(r.status).toBe(0);
    const after = read(tree);
    expect(countBy(setsOf(after, 'uneven'))).toEqual({ 'del-1': 25, 'del-2': 25 });
    expect(countBy(setsOf(after, 'other'))).toEqual({ 'del-1': 50 }); // not touched
  });

  it('warns about a very small set but still writes', () => {
    const base = many('big', 41, (i) => ({ set: i === 0 ? 'del-2' : 'del-1' }));
    const tree = makeTree(base);
    const r = run(tree);
    expect(r.status).toBe(0);
    expect(readFileSync(tree.report, 'utf8')).toContain('del-2 has only 1 entries');
  });

  it('refuses --apply when the file is not in the standard format, and writes nothing', () => {
    const entries = many('big', 41);
    const compact = JSON.stringify(entries); // no indentation, no trailing newline
    const tree = makeTree(entries, compact);
    const r = run(tree, ['--apply']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('not in the standard format');
    expect(readFileSync(tree.file, 'utf8')).toBe(compact);
  });

  it('refuses to open a set above the cap (del-99) and writes nothing', () => {
    const entries = many('big', 41, (i) => (i < 30 ? { set: 'del-99' } : {}));
    const tree = makeTree(entries);
    const before = readFileSync(tree.file, 'utf8');
    const r = run(tree, ['--apply']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('category big');
    expect(r.out).toContain('every set up to del-99 is full');
    expect(readFileSync(tree.file, 'utf8')).toBe(before);
  });

  it('exits 2 on a usage error', () => {
    const tree = makeTree(many('big', 41));
    const badLevel = spawnSync(process.execPath, [SCRIPT, 'zz', `--data-dir=${tree.dataDir}`], {
      cwd: ROOT,
      encoding: 'utf8'
    });
    expect(badLevel.status).toBe(2);
    const badOption = run(tree, ['--bogus']);
    expect(badOption.status).toBe(2);
    expect(badOption.out).toContain('unknown option --bogus');
  });

  it('exits 1 when a data file cannot be read', () => {
    const tree = makeTree([]);
    const r = spawnSync(
      process.execPath,
      [SCRIPT, 'a1', `--data-dir=${join(tree.root, 'missing')}`, `--out=${tree.report}`],
      { cwd: ROOT, encoding: 'utf8' }
    );
    expect(r.status).toBe(1);
  });
});
