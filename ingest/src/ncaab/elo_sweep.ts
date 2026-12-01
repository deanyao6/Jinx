/**
 * College basketball's Elo grid (docs/elo-backtest.md), men's and women's apart:
 *
 *   node --import tsx ingest/src/ncaab/elo_sweep.ts --sport ncaamb
 *
 * Reads the loaded games and `team_seasons`, runs every grid point over the whole history, and
 * scores log loss over final games from 2016 on between two Division I sides (the games a fan
 * will log, and the years hosted carries), against the brief's start and the home base rate.
 */
import { runElo, type EloGameInput, type EloParams } from '@jinx/core';

import { createDb, selectAll } from '../db.js';
import { basketballEloOptions, loadDivisionOneSeasons, type BasketballEloShape } from './elo.js';

const SCORE_FROM = 2016;

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<void> {
  const sport = arg('sport');
  if (sport !== 'ncaamb' && sport !== 'ncaawb') throw new Error('--sport ncaamb or ncaawb');
  const db = createDb();
  const rows = await selectAll<{
    id: string;
    season: number;
    scheduled_start: string;
    home_team_id: string;
    away_team_id: string;
    status: string;
    home_score: number | null;
    away_score: number | null;
    is_neutral_site: boolean;
  }>(
    db,
    'games',
    'id, season, scheduled_start, home_team_id, away_team_id, status, home_score, away_score, is_neutral_site',
    (q) => q.eq('sport_id', sport).neq('game_type', 'preseason').order('id'),
  );
  const games: EloGameInput[] = rows.map((r) => ({
    id: r.id,
    season: r.season,
    scheduledStart: r.scheduled_start,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    homeScore: r.status === 'final' ? r.home_score : null,
    awayScore: r.status === 'final' ? r.away_score : null,
    isNeutralSite: r.is_neutral_site,
  }));
  const seasons = await loadDivisionOneSeasons(db, sport);
  const d1 = (team: string, season: number) => seasons.get(team)?.has(season) ?? false;
  const scored = new Map(
    games
      .filter(
        (g) =>
          g.season >= SCORE_FROM &&
          g.homeScore != null &&
          g.awayScore != null &&
          g.homeScore !== g.awayScore &&
          d1(g.homeTeamId, g.season) &&
          d1(g.awayTeamId, g.season),
      )
      .map((g) => [g.id, g.homeScore! > g.awayScore! ? 1 : 0]),
  );

  const logLoss = (params: EloParams, shape: BasketballEloShape | null): number => {
    const run = runElo(
      games,
      params,
      shape ? basketballEloOptions(seasons, params.base, shape) : {},
    );
    let sum = 0;
    for (const r of run.results) {
      const s = scored.get(r.id);
      if (s == null) continue;
      const p = Math.min(Math.max(r.homeWinProb, 1e-6), 1 - 1e-6);
      sum -= s === 1 ? Math.log(p) : Math.log(1 - p);
    }
    return sum / scored.size;
  };

  const neutral = new Map(games.map((g) => [g.id, g.isNeutralSite]));
  const atHome = [...scored].filter(([id]) => !neutral.get(id));
  const homeRate = atHome.filter(([, s]) => s === 1).length / atHome.length;
  console.log(
    `${sport}: ${games.length} games, ${scored.size} scored (Division I pairs, ${SCORE_FROM} on); non-neutral home win rate ${homeRate.toFixed(4)}`,
  );
  // The brief's starting point, which the pending rows carried before the fit.
  const brief: EloParams = {
    k: 20,
    homeAdv: 50,
    seasonRegression: 1 / 3,
    base: 1500,
    movMultiplier: true,
  };
  console.log(
    `brief start (K=${brief.k}, home=${brief.homeAdv}, 1/3, MOV, no shape): ${logLoss(brief, null).toFixed(4)}`,
  );

  const results: Array<{ loss: number; label: string }> = [];
  for (const k of [15, 20, 25, 30, 40])
    for (const homeAdv of [60, 80, 100, 120])
      for (const seasonRegression of [1 / 4, 1 / 3, 1 / 2])
        for (const outsideOffset of [200, 300, 400, 500])
          for (const conferenceMean of [true, false]) {
            const params: EloParams = {
              k,
              homeAdv,
              seasonRegression,
              base: 1500,
              movMultiplier: true,
            };
            const loss = logLoss(params, { outsideOffset, conferenceMean });
            results.push({
              loss,
              label: `K=${k} home=${homeAdv} regress=${seasonRegression.toFixed(3)} outside=-${outsideOffset} ${conferenceMean ? 'conference mean' : 'own start'}`,
            });
          }
  results.sort((a, b) => a.loss - b.loss);
  console.log(`grid: ${results.length} points; best ten:`);
  for (const r of results.slice(0, 10)) console.log(`  ${r.loss.toFixed(4)}  ${r.label}`);
  console.log(`worst: ${results.at(-1)!.loss.toFixed(4)}  ${results.at(-1)!.label}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
