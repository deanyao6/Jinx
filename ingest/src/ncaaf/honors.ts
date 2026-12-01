/**
 * College football honors into player_honors, from the hand-kept seed/ncaaf_awards.json.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx ingest/src/ncaaf/honors.ts [--check]
 *
 * No free structured source carries the Heisman vote or the consensus All-America team, so the
 * file is kept by hand from public record, every row with its source: the Heisman winner, the
 * other finalists, and consensus All-Americans, 2016 on. Each row names the player by ESPN's
 * athlete id, the id game_appearances uses for college football, and the id is in the file:
 * nothing here looks a name up on a host a runner might not reach (the lesson of 2026-11-29).
 * The file's rows replace what the last run loaded, so deleting a line removes the honor.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NCAAF_PROVIDER, upsertRows } from '@jinx/core';

import { createDb } from '../db.js';
import { ensurePlayers, refreshAllStats } from '../famous/players.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const NCAAF_AWARDS_FILE = path.join(ROOT, 'seed', 'ncaaf_awards.json');
const SOURCE = 'seed/ncaaf_awards.json';
/** The honor kinds of migration 20261201010000. */
export const NCAAF_HONORS: ReadonlySet<string> = new Set([
  'heisman',
  'heisman_finalist',
  'all_american',
]);

export interface NcaafAwardRow {
  season: number;
  honor: string;
  espn_id: string;
  name: string;
  school?: string;
  source?: string;
}

/** Shape checks: a bad row stops the run rather than loading half a file. */
export function validateNcaafAwards(rows: readonly NcaafAwardRow[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const winners = new Map<number, string>();
  rows.forEach((r, i) => {
    const at = `row ${i + 1} (${r.season} ${r.honor} ${r.name})`;
    if (!Number.isInteger(r.season) || r.season < 2000 || r.season > 2100)
      problems.push(`${at}: season must be a year`);
    if (!NCAAF_HONORS.has(r.honor))
      problems.push(`${at}: honor must be one of ${[...NCAAF_HONORS].join(', ')}`);
    if (!/^\d+$/.test(r.espn_id ?? ''))
      problems.push(`${at}: espn_id is ESPN's athlete id, digits only`);
    if (!r.name) problems.push(`${at}: name is required`);
    if (!/^https?:\/\//.test(r.source ?? '')) problems.push(`${at}: every row needs its source`);
    const key = `${r.season}:${r.honor}:${r.espn_id}`;
    if (seen.has(key)) problems.push(`${at}: listed twice`);
    seen.add(key);
    if (r.honor === 'heisman') {
      if (winners.has(r.season))
        problems.push(`${at}: ${winners.get(r.season)} already won the ${r.season} Heisman`);
      winners.set(r.season, r.name);
    }
  });
  // The winner is not also a finalist: the finalist rows are the others at the ceremony.
  for (const r of rows)
    if (
      r.honor === 'heisman_finalist' &&
      rows.some((w) => w.honor === 'heisman' && w.season === r.season && w.espn_id === r.espn_id)
    )
      problems.push(`${r.season} ${r.name}: the winner is not listed as a finalist too`);
  return problems;
}

export function readNcaafAwards(file = NCAAF_AWARDS_FILE): NcaafAwardRow[] {
  return JSON.parse(readFileSync(file, 'utf8')) as NcaafAwardRow[];
}

async function main(): Promise<void> {
  const rows = readNcaafAwards();
  const problems = validateNcaafAwards(rows);
  if (problems.length > 0) throw new Error(`${SOURCE}:\n  ${problems.join('\n  ')}`);
  if (process.argv.includes('--check')) {
    console.log(`${rows.length} rows, no problems`);
    return;
  }
  const db = createDb();
  const ids = await ensurePlayers(
    db,
    'ncaaf',
    NCAAF_PROVIDER,
    rows.map((r) => ({ providerPlayerId: r.espn_id, fullName: r.name })),
  );
  const out = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const playerId = ids.get(r.espn_id)!;
    out.set(`${playerId}:${r.season}:${r.honor}`, {
      player_id: playerId,
      season: r.season,
      honor: r.honor,
      source: SOURCE,
    });
  }
  const { error } = await db.from('player_honors').delete().eq('source', SOURCE);
  if (error) throw new Error(`clear college football honors: ${error.message}`);
  await upsertRows(db, 'player_honors', [...out.values()], 'player_id,season,honor');
  console.log(`${out.size} college football honor rows`);
  await refreshAllStats(db);
}

const isEntrypoint = process.argv[1] != null && /[\\/]ncaaf[\\/]honors\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
