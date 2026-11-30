/**
 * The college soccer Elo grid (session C, docs/elo-backtest.md), offline: it reads the seasons
 * from ESPN's daily boards through the soccer cache, never the database, so it runs before any
 * game is loaded.
 *
 *   npx tsx ingest/src/ncaasoc/elo_sweep.ts --sport ncaaws [--from 2016] [--score-from 2026]
 *
 * Scored by three-way log loss (home, draw, away) over the finals of --score-from on, every
 * final counted, draws and shootouts as draws (the goals were level), each side with at least
 * --min-prior games behind it. The constant model at the scored seasons' base rates is printed
 * first: a grid that cannot beat it has learned nothing.
 */
import {
  parseCollegeSoccerEvent,
  runEloThreeWay,
  type EloGameInput,
  type ThreeWayParams,
} from '@jinx/core';

import { readSeason } from './boards.js';
import { espnSoccer, soccerSport } from './espn.js';
import { divisionOneTeams } from './teams.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const sport = soccerSport(arg('sport', ''));
const from = Number(arg('from', '2016'));
const to = Number(arg('to', '2026'));
const scoreFrom = Number(arg('score-from', '2026'));
const minPrior = Number(arg('min-prior', '10'));

const client = espnSoccer();
const di = divisionOneTeams(sport);
const games: EloGameInput[] = [];
for (let season = from; season <= to; season++) {
  for (const e of await readSeason(client, sport, season, (id) => di.has(id))) {
    const g = parseCollegeSoccerEvent(sport, e);
    if (g.status !== 'final') continue;
    games.push({
      id: g.providerGameId,
      season: g.season,
      scheduledStart: g.scheduledStart,
      homeTeamId: g.homeProviderTeamId,
      awayTeamId: g.awayProviderTeamId,
      homeScore: g.homeScore,
      awayScore: g.awayScore,
      isNeutralSite: g.isNeutralSite,
    });
  }
}
console.log(`${sport}: ${games.length} finals, ${from}-${to}; ${client.requests} requests`);

const scored = games.filter((g) => g.season >= scoreFrom);
const rate = { home: 0, draw: 0, away: 0 };
for (const g of scored) {
  if (g.homeScore! > g.awayScore!) rate.home++;
  else if (g.homeScore! < g.awayScore!) rate.away++;
  else rate.draw++;
}
const n = scored.length;
const constant =
  -(
    rate.home * Math.log(rate.home / n) +
    rate.draw * Math.log(rate.draw / n) +
    rate.away * Math.log(rate.away / n)
  ) / n;
console.log(
  `constant model over ${n} finals from ${scoreFrom}: home ${(rate.home / n).toFixed(3)}, draw ${(rate.draw / n).toFixed(3)}, away ${(rate.away / n).toFixed(3)}: ${constant.toFixed(4)}`,
);

const results: { line: string; loss: number; params: ThreeWayParams }[] = [];
for (const k of [30, 40, 50, 60, 75, 90, 110, 130])
  for (const homeAdv of [30, 45, 60, 75, 90])
    for (const draw of [0.5, 0.55, 0.6, 0.65, 0.7])
      for (const reg of [0, 0.05, 0.1, 0.2])
        for (const mov of [false, true]) {
          const params = {
            k,
            homeAdv,
            seasonRegression: reg,
            base: 1500,
            movMultiplier: mov,
            draw,
          };
          const run = runEloThreeWay(games, params, {
            minPriorGames: minPrior,
            scoreFromSeason: scoreFrom,
          });
          results.push({
            line: `K=${k} home=${homeAdv} draw=${draw} reg=${reg.toFixed(3)} mov=${mov}: ${run.logLoss!.toFixed(4)} over ${run.scoredGames}`,
            loss: run.logLoss!,
            params,
          });
        }
results.sort((a, b) => a.loss - b.loss);
console.log(
  results
    .slice(0, 15)
    .map((r) => r.line)
    .join('\n'),
);
console.log('...');
console.log(
  results
    .slice(-3)
    .map((r) => r.line)
    .join('\n'),
);
