/**
 * Fill or check `seed/college_cup_{year}.json` from ESPN's boards (session C; the rules are in
 * cup.ts). Reads the soccer cache, never the database.
 *
 *   npx tsx ingest/src/ncaasoc/college_cup.ts --check [--from 2016 --to 2026]
 *   npx tsx ingest/src/ncaasoc/college_cup.ts --write --season 2025
 *
 * `--check` exits non-zero when a frame's bracket does not add up or the file's games differ
 * from what the boards give now; `--write` writes the games back, and refuses a frame with
 * problems.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { COLLEGE_SOCCER_SPORTS, type CollegeSoccerEvent, type EspnCollegeClient } from '@jinx/core';

import { boardTtl, seasonDays } from './boards.js';
import { assignRounds, type CupFile } from './cup.js';
import { espnSoccer } from './espn.js';
import { REPO, divisionOneTeams } from './teams.js';

export const cupPath = (season: number) => path.join(REPO, `seed/college_cup_${season}.json`);

export function readCupFile(season: number): CupFile | null {
  const p = cupPath(season);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as CupFile) : null;
}

function num(name: string): number | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : null;
}

/** The events of the board days from `from` to `to`, each with the day it was read from. */
async function window(
  client: EspnCollegeClient,
  sport: (typeof COLLEGE_SOCCER_SPORTS)[number],
  season: number,
  from: string,
  to: string,
): Promise<{ events: CollegeSoccerEvent[]; day: Map<string, string> }> {
  const day = new Map<string, string>();
  const byId = new Map<string, CollegeSoccerEvent>();
  for (const d of seasonDays(season).filter((x) => x >= from && x <= to)) {
    const board = (await client.scoreboard(sport, d, boardTtl(d, Date.now()))) as unknown as {
      events: CollegeSoccerEvent[];
    };
    for (const e of board.events) {
      if (e.season?.year !== season) continue;
      byId.set(e.id, e);
      day.set(e.id, d);
    }
  }
  return { events: [...byId.values()], day };
}

async function main() {
  const write = process.argv.includes('--write');
  const one = num('season');
  const from = one ?? num('from') ?? 2016;
  const to = one ?? num('to') ?? 2026;
  const client = espnSoccer();
  let failed = 0;
  for (let season = from; season <= to; season++) {
    const file = readCupFile(season);
    if (!file) {
      console.log(`${season}: no seed/college_cup_${season}.json`);
      failed++;
      continue;
    }
    for (const sport of COLLEGE_SOCCER_SPORTS) {
      const frame = file[sport];
      const di = divisionOneTeams(sport);
      const { events, day } = await window(
        client,
        sport,
        season,
        frame.first_round[0],
        frame.final,
      );
      const r = assignRounds(
        sport,
        frame,
        events,
        (id) => day.get(id)!,
        (id) => di.has(id),
        (id) => di.get(id) ?? id,
      );
      const counts = Object.values(r.counts).join('/');
      const changed = JSON.stringify(r.games) !== JSON.stringify(frame.games ?? {});
      console.log(
        `${season} ${sport}: ${counts}, champion ${r.champion ?? 'not yet'}${r.problems.length ? `; ${r.problems.length} problems` : ''}${changed ? '; games differ from the file' : ''}`,
      );
      for (const p of r.problems) console.log(`  ${p}`);
      if (r.problems.length && !(season === new Date().getUTCFullYear() && !r.champion)) failed++;
      if (write && !r.problems.length) frame.games = r.games;
      else if (write && r.problems.length && !r.champion)
        frame.games = r.games; // under way
      else if (!write && changed) failed++;
    }
    if (write) writeFileSync(cupPath(season), JSON.stringify(file, null, 2) + '\n');
  }
  if (failed) {
    console.log(`${failed} problem(s)`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('college_cup.ts')) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
