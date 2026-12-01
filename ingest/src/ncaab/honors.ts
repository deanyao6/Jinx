/**
 * College basketball honors into player_honors, from the hand-kept seed/ncaab_awards.json.
 *
 *   node --import tsx ingest/src/ncaab/honors.ts [--check]
 *
 * No free structured source carries these, so the file is kept by hand from public record, every
 * row with its source: the Wooden Award, the Naismith Trophy, the Final Four's Most Outstanding
 * Player and the first-team All-Americans, men's and women's, 2016 on. Each row names the player
 * by ESPN's athlete id, the id the box scores (game_appearances) use, so nothing is looked up by
 * name at load time. The file's rows replace what the last run loaded: deleting a line removes
 * the honor.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NCAAB_SPORTS, upsertRows, type NcaabSport } from '@jinx/core';

import { createDb } from '../db.js';
import { ensurePlayers, refreshAllStats } from '../famous/players.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const NCAAB_AWARDS_FILE = path.join(ROOT, 'seed', 'ncaab_awards.json');
const SOURCE = 'seed/ncaab_awards.json';
/** The honor kinds of migration 20261201020000. */
export const NCAAB_HONORS: ReadonlySet<string> = new Set([
  'wooden',
  'naismith',
  'most_outstanding_player',
  'all_american',
]);
/** One winner a season for each of these. */
const SINGLE = new Set(['wooden', 'naismith', 'most_outstanding_player']);

export interface NcaabAwardRow {
  sport: NcaabSport;
  season: number;
  honor: string;
  espn_id: string;
  name: string;
  school?: string;
  source?: string;
  /** Set when a women's All-America row is one selector's team, not a consensus (AP). */
  selector?: string;
}

/** Shape checks: a bad row stops the run rather than loading half a file. */
export function validateNcaabAwards(rows: readonly NcaabAwardRow[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const winners = new Map<string, string>();
  rows.forEach((r, i) => {
    const at = `row ${i + 1} (${r.sport} ${r.season} ${r.honor} ${r.name})`;
    if (!(NCAAB_SPORTS as readonly string[]).includes(r.sport))
      problems.push(`${at}: sport must be ncaamb or ncaawb`);
    if (!Number.isInteger(r.season) || r.season < 2000 || r.season > 2100)
      problems.push(`${at}: season must be a start year`);
    if (!NCAAB_HONORS.has(r.honor))
      problems.push(`${at}: honor must be one of ${[...NCAAB_HONORS].join(', ')}`);
    if (!/^\d+$/.test(r.espn_id ?? ''))
      problems.push(`${at}: espn_id is ESPN's athlete id, digits only`);
    if (!r.name) problems.push(`${at}: name is required`);
    if (!/^https?:\/\//.test(r.source ?? '')) problems.push(`${at}: every row needs its source`);
    // 2019-20 had no tournament, so no Most Outstanding Player.
    if (r.honor === 'most_outstanding_player' && r.season === 2019)
      problems.push(`${at}: there was no 2020 tournament`);
    const key = `${r.sport}:${r.season}:${r.honor}:${r.espn_id}`;
    if (seen.has(key)) problems.push(`${at}: listed twice`);
    seen.add(key);
    if (SINGLE.has(r.honor)) {
      const k = `${r.sport}:${r.season}:${r.honor}`;
      if (winners.has(k)) problems.push(`${at}: ${winners.get(k)} already holds it`);
      winners.set(k, r.name);
    }
  });
  return problems;
}

export function readNcaabAwards(file = NCAAB_AWARDS_FILE): NcaabAwardRow[] {
  return JSON.parse(readFileSync(file, 'utf8')) as NcaabAwardRow[];
}

async function main(): Promise<void> {
  const rows = readNcaabAwards();
  const problems = validateNcaabAwards(rows);
  if (problems.length > 0) throw new Error(`${SOURCE}:\n  ${problems.join('\n  ')}`);
  if (process.argv.includes('--check')) {
    console.log(`${rows.length} rows, no problems`);
    return;
  }
  const db = createDb();
  const out = new Map<string, Record<string, unknown>>();
  for (const sport of NCAAB_SPORTS) {
    const mine = rows.filter((r) => r.sport === sport);
    if (mine.length === 0) continue;
    const ids = await ensurePlayers(
      db,
      sport,
      `espn_${sport}`,
      mine.map((r) => ({ providerPlayerId: r.espn_id, fullName: r.name })),
    );
    for (const r of mine) {
      const playerId = ids.get(r.espn_id)!;
      out.set(`${playerId}:${r.season}:${r.honor}`, {
        player_id: playerId,
        season: r.season,
        honor: r.honor,
        source: SOURCE,
      });
    }
  }
  const { error } = await db.from('player_honors').delete().eq('source', SOURCE);
  if (error) throw new Error(`clear college basketball honors: ${error.message}`);
  await upsertRows(db, 'player_honors', [...out.values()], 'player_id,season,honor');
  console.log(`${out.size} college basketball honor rows`);
  await refreshAllStats(db);
}

const isEntrypoint = process.argv[1] != null && /[\\/]ncaab[\\/]honors\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
