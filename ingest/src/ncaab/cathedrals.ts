/**
 * The "Cathedrals" bucket list (02_basketball.md): college basketball's storied arenas, kept by
 * hand in seed/ncaab_cathedrals.json, by venue key. Dean edits the file; this writes the list.
 *
 *   node --import tsx ingest/src/ncaab/cathedrals.ts [--check]
 *
 * A key the venues table does not hold stops the run, so a typo never shrinks the list quietly.
 * Any game at the arena counts, men's or women's: the list is about the building.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { upsertRows } from '@jinx/core';

import { createDb, selectAll } from '../db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CATHEDRALS_FILE = path.join(ROOT, 'seed', 'ncaab_cathedrals.json');

export interface CathedralsFile {
  slug: string;
  title: string;
  description: string;
  venues: { key: string; name: string }[];
}

export function validateCathedrals(f: CathedralsFile): string[] {
  const problems: string[] = [];
  if (!/^[a-z0-9-]+$/.test(f.slug ?? '')) problems.push('slug must be lowercase words and dashes');
  if (!f.title) problems.push('title is required');
  if (/—/.test(`${f.title}${f.description}`)) problems.push('no em dash in UI copy');
  if (!Array.isArray(f.venues) || f.venues.length < 2) problems.push('at least two venues');
  const keys = (f.venues ?? []).map((v) => v.key);
  if (new Set(keys).size !== keys.length) problems.push('a venue is listed twice');
  return problems;
}

export function bucketListRow(f: CathedralsFile, venueIds: readonly string[]) {
  return {
    slug: f.slug,
    title: f.title,
    description: f.description,
    is_curated: true,
    definition: {
      type: 'distinct_venues',
      target: venueIds.length,
      filter: { venue_ids: [...venueIds] },
    },
  };
}

async function main(): Promise<void> {
  const f = JSON.parse(readFileSync(CATHEDRALS_FILE, 'utf8')) as CathedralsFile;
  const problems = validateCathedrals(f);
  if (problems.length > 0) throw new Error(`seed/ncaab_cathedrals.json: ${problems.join('; ')}`);
  if (process.argv.includes('--check')) {
    console.log(`${f.venues.length} venues, no problems`);
    return;
  }
  const db = createDb();
  const keys = f.venues.map((v) => v.key);
  const rows = await selectAll<{ id: string; key: string }>(db, 'venues', 'id, key', (q) =>
    q.in('key', keys).order('key'),
  );
  const byKey = new Map(rows.map((r) => [r.key, r.id]));
  const missing = keys.filter((k) => !byKey.has(k));
  if (missing.length > 0) throw new Error(`venues not in the table: ${missing.join(', ')}`);
  await upsertRows(
    db,
    'bucket_lists',
    [
      bucketListRow(
        f,
        keys.map((k) => byKey.get(k)!),
      ),
    ],
    'slug',
  );
  console.log(`${f.title}: ${keys.length} arenas`);
}

const isEntrypoint =
  process.argv[1] != null && /[\\/]ncaab[\\/]cathedrals\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
