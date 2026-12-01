/**
 * Compute Elo ratings and frozen pregame win probabilities (SPEC.md 6.6).
 *
 *   npx tsx ingest/src/elo/run.ts --sport mlb [--backtest-only]
 *
 * - Runs chronologically over every game of the sport from the database.
 * - Writes team_elo (rating as of today) and game_win_prob for games that have not started
 *   (existing rows for games already started are never overwritten: probabilities are frozen).
 * - Prints backtest log loss over final games, which is the number to record in docs/elo-backtest.md.
 */
import {
  ELO_PARAMS,
  isThreeWaySport,
  type BinaryEloSport,
  THREE_WAY_PARAMS,
  runElo,
  runEloThreeWay,
  type RunEloOptions,
  type EloGameInput,
  type Sport,
} from '@jinx/core';

import { createDb, selectAll, upsertRows, type Db } from '../db.js';
import { NCAAF_ELO_SHAPE, collegeEloOptions, type TeamSeasons } from '../ncaaf/elo.js';
import { NCAAB_ELO_SHAPE, basketballEloOptions, loadDivisionOneSeasons } from '../ncaab/elo.js';

interface GameRow {
  id: string;
  season: number;
  scheduled_start: string;
  home_team_id: string;
  away_team_id: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  is_neutral_site: boolean;
  game_type: string;
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : null;
}

/** team_seasons as the college Elo reads it: where each team sat, season by season. */
async function loadTeamSeasons(db: Db, sport: Sport): Promise<TeamSeasons> {
  const rows = await selectAll<{
    team_id: string;
    season: number;
    conference_id: string | null;
    division_level: string | null;
    teams: { sport_id: string };
  }>(
    db,
    'team_seasons',
    'team_id, season, conference_id, division_level, teams!inner(sport_id)',
    // Paged by the unique pair: team_seasons has no id, and an unordered read repeats and skips.
    { filter: (q) => q.eq('teams.sport_id', sport), order: ['team_id', 'season'] },
  );
  const out: TeamSeasons = new Map();
  for (const r of rows) {
    const m = out.get(r.team_id) ?? new Map();
    m.set(r.season, { level: r.division_level, conference: r.conference_id });
    out.set(r.team_id, m);
  }
  return out;
}

/**
 * What a sport's Elo needs beyond its parameters, keyed by sport. College football starts FCS
 * teams below FBS (ingest/src/ncaaf/elo.ts); college basketball starts a team from outside
 * Division I below a Division I one (ingest/src/ncaab/elo.ts). Both regress toward the
 * conference's mean.
 */
const ELO_OPTIONS: Partial<Record<Sport, (db: Db, base: number) => Promise<RunEloOptions>>> = {
  ncaaf: async (db, base) =>
    collegeEloOptions(await loadTeamSeasons(db, 'ncaaf'), base, NCAAF_ELO_SHAPE),
  ncaamb: async (db, base) =>
    basketballEloOptions(await loadDivisionOneSeasons(db, 'ncaamb'), base, NCAAB_ELO_SHAPE),
  ncaawb: async (db, base) =>
    basketballEloOptions(await loadDivisionOneSeasons(db, 'ncaawb'), base, NCAAB_ELO_SHAPE),
};

export async function computeElo(sport: Sport, opts: { write: boolean }): Promise<void> {
  const db = createDb();
  const rows = await selectAll<GameRow>(
    db,
    'games',
    'id, season, scheduled_start, home_team_id, away_team_id, status, home_score, away_score, is_neutral_site, game_type',
    // Paged by range, so ordered: unordered pages repeated a game on 124,699 men's games.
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
  // Sports with draws (THREE_WAY_PARAMS keys): the three-outcome model, scored three ways; the others: the binary one.
  const threeWay = isThreeWaySport(sport) ? THREE_WAY_PARAMS[sport] : null;
  const params = threeWay ?? ELO_PARAMS[sport as BinaryEloSport];
  const run = threeWay
    ? runEloThreeWay(games, threeWay, sport === 'mls' ? { scoreFromSeason: 2018 } : {})
    : runElo(games, params, (await ELO_OPTIONS[sport]?.(db, params.base)) ?? {});
  const drawNote = threeWay ? `, draw=${threeWay.draw}` : '';
  console.log(
    `${sport}: ${games.length} games, ${run.scoredGames} scored; log loss ${run.logLoss?.toFixed(4) ?? 'n/a'} (K=${params.k}, home_adv=${params.homeAdv}, regression=${params.seasonRegression.toFixed(3)}${drawNote})`,
  );
  if (!opts.write) return;

  const today = new Date().toISOString().slice(0, 10);
  await upsertRows(
    db,
    'team_elo',
    [...run.ratings].map(([team_id, rating]) => ({
      team_id,
      as_of: today,
      rating: Number(rating.toFixed(3)),
    })),
    'team_id,as_of',
  );

  const now = Date.now();
  const notStarted = new Set(
    rows.filter((r) => Date.parse(r.scheduled_start) > now).map((r) => r.id),
  );
  const probRows = run.results.map((r) => ({
    game_id: r.id,
    home_win_prob: Number(r.homeWinProb.toFixed(5)),
    // MLS carries the draw too; the away probability is what is left.
    draw_prob:
      'drawProb' in r && typeof r.drawProb === 'number' ? Number(r.drawProb.toFixed(5)) : null,
    method: isThreeWaySport(sport) ? 'elo_draw_v1' : 'elo_v1',
    computed_at: new Date().toISOString(),
  }));
  // Games not yet started: refresh. Games already started: insert only if missing (frozen).
  await upsertRows(
    db,
    'game_win_prob',
    probRows.filter((p) => notStarted.has(p.game_id)),
    'game_id',
  );
  await upsertRows(
    db,
    'game_win_prob',
    probRows.filter((p) => !notStarted.has(p.game_id)),
    'game_id',
    { ignoreDuplicates: true },
  );
  console.log(
    `${sport}: wrote ${run.ratings.size} ratings and ${probRows.length} win probabilities`,
  );
}

if (process.argv[1] && process.argv[1].endsWith('run.ts')) {
  const sport = (arg('sport') ?? 'mlb') as Sport;
  computeElo(sport, { write: !process.argv.includes('--backtest-only') }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
