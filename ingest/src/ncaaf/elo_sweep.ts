/**
 * College football Elo grid (docs/elo-backtest.md). Database-free: every game with a Division I
 * side from sportsdataverse's cfb_schedules, 2003 on (the first season with FCS games), scored
 * by log loss over 2016 to 2025 where both sides are Division I and each has 20 prior games.
 *
 *   npx tsx ingest/src/ncaaf/elo_sweep.ts [--from 2003 --to 2025 --score-from 2016] [--top 15]
 */
import { runElo, type EloGameInput, type EloParams } from '@jinx/core';

import { collegeEloOptions, eloInputs, teamSeasonsFromSdv, type CollegeEloShape } from './elo.js';
import { readSdvFootball, type SdvFootballRow } from './schedule.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}
const from = Number(arg('from', '2003'));
const to = Number(arg('to', '2025'));
const scoreFrom = Number(arg('score-from', '2016'));
const top = Number(arg('top', '15'));

const rows: SdvFootballRow[] = [];
for (let y = from; y <= to; y++) rows.push(...(await readSdvFootball(y)));
const seasons = teamSeasonsFromSdv(rows);
const games: EloGameInput[] = eloInputs(rows);
const d1 = new Set(
  rows
    .filter(
      (r) =>
        ['fbs', 'fcs'].includes(r.homeDivision ?? '') &&
        ['fbs', 'fcs'].includes(r.awayDivision ?? ''),
    )
    .map((r) => r.game.providerGameId),
);
const fbsOnly = new Set(
  rows
    .filter((r) => r.homeDivision === 'fbs' && r.awayDivision === 'fbs')
    .map((r) => r.game.providerGameId),
);
console.log(`${games.length} games ${from}-${to}; ${d1.size} between two Division I sides`);

function score(params: EloParams, shape: CollegeEloShape) {
  const run = runElo(games, params, {
    minPriorGames: 0,
    ...collegeEloOptions(seasons, params.base, shape),
  });
  const prob = new Map(run.results.map((r) => [r.id, r.homeWinProb]));
  const prior = new Map<string, number>();
  let sum = 0,
    n = 0,
    fbsSum = 0,
    fbsN = 0,
    right = 0;
  const sorted = [...games].sort(
    (a, b) => a.scheduledStart.localeCompare(b.scheduledStart) || a.id.localeCompare(b.id),
  );
  for (const g of sorted) {
    if (g.homeScore == null || g.awayScore == null) continue;
    const hp = prior.get(g.homeTeamId) ?? 0;
    const ap = prior.get(g.awayTeamId) ?? 0;
    prior.set(g.homeTeamId, hp + 1);
    prior.set(g.awayTeamId, ap + 1);
    if (g.season < scoreFrom || !d1.has(g.id) || hp < 20 || ap < 20) continue;
    const p = Math.min(Math.max(prob.get(g.id)!, 1e-6), 1 - 1e-6);
    const l = g.homeScore > g.awayScore ? -Math.log(p) : -Math.log(1 - p);
    sum += l;
    n++;
    if (p >= 0.5 === g.homeScore > g.awayScore) right++;
    if (fbsOnly.has(g.id)) {
      fbsSum += l;
      fbsN++;
    }
  }
  return { logLoss: sum / n, n, fbs: fbsSum / fbsN, fbsN, accuracy: right / n };
}

// Reference points: a coin, and the home side at its base rate.
{
  let home = 0,
    n = 0;
  for (const g of games)
    if (g.season >= scoreFrom && d1.has(g.id) && g.homeScore != null && g.awayScore != null) {
      n++;
      if (g.homeScore > g.awayScore) home++;
    }
  const r = home / n;
  console.log(
    `base rates: home wins ${(r * 100).toFixed(1)}% of ${n}; constant model log loss ${(-(r * Math.log(r) + (1 - r) * Math.log(1 - r))).toFixed(4)}; coin 0.6931`,
  );
}

const start: [EloParams, CollegeEloShape] = [
  { k: 25, homeAdv: 55, seasonRegression: 1 / 3, base: 1500, movMultiplier: true },
  { fcsOffset: 0, lowerOffset: 0, conferenceMean: true },
];
const s0 = score(...start);
console.log(
  `the brief's start (K=25 home=55 reg=1/3 MOV conf-mean, no FCS offset): ${s0.logLoss.toFixed(4)} over ${s0.n}; FBS-only ${s0.fbs.toFixed(4)} over ${s0.fbsN}; picks ${(s0.accuracy * 100).toFixed(1)}%`,
);

const out: { line: string; loss: number }[] = [];
for (const k of [20, 25, 30, 35, 40, 50])
  for (const homeAdv of [40, 55, 65, 75])
    for (const seasonRegression of [0.2, 1 / 3, 0.45])
      for (const movMultiplier of [true, false])
        for (const fcsOffset of [0, 200, 300, 400])
          for (const conferenceMean of [true, false]) {
            const params: EloParams = { k, homeAdv, seasonRegression, base: 1500, movMultiplier };
            const shape: CollegeEloShape = { fcsOffset, lowerOffset: 200, conferenceMean };
            const r = score(params, shape);
            out.push({
              loss: r.logLoss,
              line: `${r.logLoss.toFixed(4)}  fbs ${r.fbs.toFixed(4)}  picks ${(r.accuracy * 100).toFixed(1)}%  K=${k} home=${homeAdv} reg=${seasonRegression.toFixed(2)} mov=${movMultiplier ? 'y' : 'n'} fcs=-${fcsOffset} ${conferenceMean ? 'conf-mean' : 'division-start'}`,
            });
          }
out.sort((a, b) => a.loss - b.loss);
console.log(`${out.length} combinations; best ${top}:`);
for (const r of out.slice(0, top)) console.log(r.line);
console.log('worst:', out[out.length - 1]!.line);
