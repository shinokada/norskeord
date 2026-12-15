#!/usr/bin/env node
/**
 * split-c-uttrykk-large-groups-3.mjs
 *
 * Splits four large C uttrykk categories in uttrykk-c.json into nine smaller ones.
 * Only `category` changes.
 *
 *   success-and-failure                     → smooth-going-and-success, failure-and-collapse,
 *                                             trouble-and-predicaments
 *   embodied-emotion-idiomatic-expressions  → fear-shock-and-freezing, mood-body-and-behaviour
 *   reprimand-and-insult                    → scolding-and-punishment, insults-mockery-and-anger
 *   power-and-confrontation                 → power-control-and-rivalry,
 *                                             confrontation-and-going-too-far
 *
 * The id → category assignments are read from the reviewed mapping file in
 * norskeord-private, so review edits are made there, not in this script.
 *
 * Usage:
 *   node scripts/split-c-uttrykk-large-groups-3.mjs --dry-run   ← try this first
 *   node scripts/split-c-uttrykk-large-groups-3.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATA_FILE = path.join(PROJECT_ROOT, 'src/lib/data/uttrykk-c.json');
const MAPPING_FILE = path.resolve(
  PROJECT_ROOT,
  '../norskeord-private/ai-docs/implementation/c-uttrykk-category-mapping.json'
);

const DRY_RUN = process.argv.slice(2).includes('--dry-run');

const SOURCE_SLUGS = new Set([
  'success-and-failure',
  'embodied-emotion-idiomatic-expressions',
  'reprimand-and-insult',
  'power-and-confrontation'
]);

function fail(message, lines = []) {
  console.error(`❌ ${message}`);
  for (const line of lines) console.error(`   ${line}`);
  process.exit(1);
}

function main() {
  if (DRY_RUN) console.log('🔍 DRY RUN — no files will be modified\n');

  const mapping = JSON.parse(fs.readFileSync(MAPPING_FILE, 'utf8'));
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  const data = JSON.parse(raw);
  const byId = new Map(data.map((e) => [e.id, e]));
  const existingSlugs = new Set(data.map((e) => e.category));

  const slugById = new Map();
  for (const [slug, ids] of Object.entries(mapping)) {
    if (SOURCE_SLUGS.has(slug)) fail(`New slug is also a source slug: ${slug}`);
    if (existingSlugs.has(slug)) fail(`New slug already exists in uttrykk-c.json: ${slug}`);
    if (!/^[a-z]+(-[a-z]+)*$/.test(slug)) fail(`Malformed slug: ${slug}`);
    for (const id of ids) {
      if (slugById.has(id)) fail(`Id is mapped twice: ${id}`);
      slugById.set(id, slug);
    }
  }

  // Every source entry must be mapped.
  const unmapped = data.filter((e) => SOURCE_SLUGS.has(e.category) && !slugById.has(e.id));
  if (unmapped.length > 0) {
    fail(
      `${unmapped.length} source entries have no mapping — aborting:`,
      unmapped.map((e) => `${e.id}  [${e.category}]  ${e.norsk}`)
    );
  }

  // Every mapped id must exist and still sit in a source category.
  const bad = [...slugById.keys()].filter((id) => !SOURCE_SLUGS.has(byId.get(id)?.category));
  if (bad.length > 0) {
    fail(`${bad.length} mapped ids are missing or already moved — aborting:`, [bad.join(', ')]);
  }

  console.log(`Entries to reassign: ${slugById.size}\n\nNew group sizes:`);
  for (const [slug, ids] of Object.entries(mapping)) {
    console.log(`  ${slug.padEnd(32)} ${ids.length}`);
  }

  const newData = data.map((e) =>
    slugById.has(e.id) ? { ...e, category: slugById.get(e.id) } : e
  );

  // No source slug may be left after the move.
  const left = newData.filter((e) => SOURCE_SLUGS.has(e.category));
  if (left.length > 0) fail(`${left.length} entries still have a source category — aborting.`);

  console.log(`\nC uttrykk categories: ${new Set(newData.map((e) => e.category)).size}`);

  const out = JSON.stringify(newData, null, 2) + '\n';
  if (JSON.stringify(data, null, 2) + '\n' !== raw) {
    console.log(
      '⚠️  uttrykk-c.json is not in standard JSON.stringify format, so a real run will also reformat it.'
    );
  }

  if (DRY_RUN) {
    console.log('\n✅ Dry run complete — no files written.');
    return;
  }

  const bakPath = DATA_FILE + '.bak-large-groups-3';
  try {
    fs.copyFileSync(DATA_FILE, bakPath, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    if (err.code === 'EEXIST') {
      fail(`Backup already exists at ${bakPath} — delete or move it first, then re-run.`);
    }
    throw err;
  }

  fs.writeFileSync(DATA_FILE, out, 'utf8');
  console.log(`\n✅ Done — reassigned ${slugById.size} entries in uttrykk-c.json.`);
  console.log(`   Backup: ${bakPath} (delete after committing)`);
  console.log('   Next: node scripts/build-content-index.mjs && node scripts/generate-stats.mjs');
  console.log('         then pnpm cloze:build');
}

main();
