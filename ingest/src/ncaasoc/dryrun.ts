/**
 * The backfill without a database (session C): reads every season through the soccer cache,
 * parses it exactly as backfill.ts would, and prints what would be written.
 *
 *   npx tsx ingest/src/ncaasoc/dryrun.ts [--from 2016 --to 2026]
 */
import { COLLEGE_SOCCER_SPORTS } from '@jinx/core';

import { readSeason } from './boards.js';
import { readCupFile } from './college_cup.js';
import { cupMap } from './cup.js';
import { espnSoccer } from './espn.js';
import { missingTeams, planGames } from './plan.js';
import { divisionOneTeams } from './teams.js';

const num = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const client = espnSoccer();
for (const sport of COLLEGE_SOCCER_SPORTS) {
  const di = divisionOneTeams(sport);
  const outside = new Set<string>();
  let total = 0;
  for (let season = num('from', 2016); season <= num('to', 2026); season++) {
    const events = await readSeason(client, sport, season, (id) => di.has(id));
    const games = planGames(sport, events, cupMap(readCupFile(season)?.[sport]));
    for (const t of missingTeams(events, new Set(di.keys()))) outside.add(t.id);
    total += games.length;
    console.log(
      `${sport} ${season}: ${games.length} matches, ${games.filter((g) => g.status === 'final').length} finals, ${games.filter((g) => g.isTie).length} draws, ${games.filter((g) => g.decisionMethod === 'shootout').length} shootouts, ${games.filter((g) => g.gameType === 'postseason').length} College Cup, ${games.filter((g) => !g.providerVenueId).length} without a venue`,
    );
  }
  console.log(
    `${sport}: ${total} matches, ${outside.size} outside teams; ${client.requests} requests`,
  );
}
