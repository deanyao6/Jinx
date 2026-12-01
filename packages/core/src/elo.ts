/**
 * Elo v1 win probabilities (SPEC.md 6.6). One system per sport, processed chronologically.
 *
 * Parameters (documented here per the spec; tune with `ingest` backtest script and record results in
 * docs/elo-backtest.md):
 *   MLB: K = 4,  home_adv = 24, regress 1/3 toward 1500 at each new season.
 *   NFL: K = 20, home_adv = 48, regress 1/3 toward 1505 at each new season, margin-of-victory multiplier.
 *   NBA: K = 8, home_adv = 50, regress 1/3 toward 1500 at each new season, margin-of-victory
 *        multiplier. The brief's starting point (K = 20, home_adv = 100, 1/4, no multiplier)
 *        scored 0.638 over 2016-2025; a 150-point grid found this at 0.624 (docs/elo-backtest.md).
 *   College football: K = 35, home_adv = 55, regress 1/3 toward the conference's mean, margin
 *        multiplier, FCS teams start 400 below FBS (docs/elo-backtest.md).
 *   College basketball: men's K = 20, home_adv = 80; women's K = 30, home_adv = 60; both regress
 *        1/3 toward the conference's mean, margin multiplier, an outside team starts 400 below.
 *   Neutral-site games use home_adv = 0.
 */
import type { Sport } from './types.js';

export interface EloParams {
  k: number;
  homeAdv: number;
  /** Fraction of the distance to `base` a rating moves at the start of each new season. */
  seasonRegression: number;
  base: number;
  movMultiplier: boolean;
}

/** Sports with draws take the three-outcome model (THREE_WAY_PARAMS); the binary one never fits a draw. */
export type ThreeWaySport = 'mls' | 'ncaams' | 'ncaaws';
export type BinaryEloSport = Exclude<Sport, ThreeWaySport>;

export const ELO_PARAMS: Record<BinaryEloSport, EloParams> = {
  mlb: { k: 4, homeAdv: 24, seasonRegression: 1 / 3, base: 1500, movMultiplier: false },
  nfl: { k: 20, homeAdv: 48, seasonRegression: 1 / 3, base: 1505, movMultiplier: true },
  nba: { k: 8, homeAdv: 50, seasonRegression: 1 / 3, base: 1500, movMultiplier: true },
  // College football, fitted 2026-11-29 on 2003-2025 (docs/elo-backtest.md): log loss 0.5197 over
  // 14,555 games between Division I sides from 2016, against 0.5321 for the brief's start and
  // 0.6730 for the home side's base rate. It also needs where a team starts and what it
  // regresses toward (`groupOf`, `startRating`; ingest/src/ncaaf/elo.ts holds the shape).
  ncaaf: { k: 35, homeAdv: 55, seasonRegression: 1 / 3, base: 1500, movMultiplier: true },
  // College basketball, fitted 2026-12-01 on 2005-2026 (docs/elo-backtest.md), scored over the
  // final games between two Division I sides from 2016: men's 0.5383 over 55,661 games against
  // 0.5577 for the brief's start, women's 0.4829 over 53,388 against 0.5086. Both also start an
  // outside team 400 below and regress toward the conference's mean (ingest/src/ncaab/elo.ts).
  ncaamb: { k: 20, homeAdv: 80, seasonRegression: 1 / 3, base: 1500, movMultiplier: true },
  ncaawb: { k: 30, homeAdv: 60, seasonRegression: 1 / 3, base: 1500, movMultiplier: true },
};

export interface EloGameInput {
  id: string;
  season: number;
  /** Sort key; ISO timestamp. */
  scheduledStart: string;
  homeTeamId: string;
  awayTeamId: string;
  /** Null scores mean the game is not final and only a pregame probability is produced. */
  homeScore: number | null;
  awayScore: number | null;
  isNeutralSite: boolean;
}

export interface EloGameResult {
  id: string;
  homeWinProb: number;
  homeEloPre: number;
  awayEloPre: number;
}

export interface EloRun {
  ratings: Map<string, number>;
  results: EloGameResult[];
  /** Mean log loss over final, non-tie games where both teams had at least `minPriorGames` prior games. */
  logLoss: number | null;
  scoredGames: number;
}

/** Pregame home win probability from ratings. */
export function homeWinProbability(eloHome: number, eloAway: number, homeAdv: number): number {
  return 1 / (1 + Math.pow(10, -(eloHome + homeAdv - eloAway) / 400));
}

/** FiveThirtyEight-style margin-of-victory multiplier. */
export function movMultiplier(margin: number, eloDiffWinner: number): number {
  return (Math.log(Math.abs(margin) + 1) * 2.2) / (eloDiffWinner * 0.001 + 2.2);
}

export function regressForNewSeason(rating: number, params: EloParams): number {
  return rating + (params.base - rating) * params.seasonRegression;
}

function actualScore(home: number, away: number): number {
  if (home > away) return 1;
  if (home < away) return 0;
  return 0.5;
}

export interface RunEloOptions {
  minPriorGames?: number;
  /** Seed ratings (e.g. carried over from the database) keyed by team id. */
  initialRatings?: Map<string, number>;
  /** Season of the seed ratings, so the first season boundary regresses correctly. */
  initialSeason?: number;
  /**
   * College: the group a team regresses toward between seasons (its conference that season)
   * instead of the sport's base, so the SEC does not drift back to the Sun Belt every winter.
   * Null leaves the team regressing toward its own starting rating.
   */
  groupOf?: (teamId: string, season: number) => string | null;
  /** College: where a team starts the first time it is seen (FCS below FBS, lower divisions below that). */
  startRating?: (teamId: string, season: number) => number;
}

/**
 * The season boundary. Without `groupOf` every rating moves toward the base, as it always has.
 * With it, each team moves toward the mean of the teams sharing its group in the new season.
 */
function regressAll(
  ratings: Map<string, number>,
  params: EloParams,
  season: number,
  opts: RunEloOptions,
): void {
  if (!opts.groupOf) {
    for (const [team, r] of ratings) ratings.set(team, regressForNewSeason(r, params));
    return;
  }
  const sums = new Map<string, { total: number; n: number }>();
  const groups = new Map<string, string | null>();
  for (const [team, r] of ratings) {
    const g = opts.groupOf(team, season);
    groups.set(team, g);
    if (g == null) continue;
    const s = sums.get(g) ?? { total: 0, n: 0 };
    s.total += r;
    s.n += 1;
    sums.set(g, s);
  }
  for (const [team, r] of ratings) {
    const g = groups.get(team);
    const s = g != null ? sums.get(g) : undefined;
    const target = s ? s.total / s.n : (opts.startRating?.(team, season) ?? params.base);
    ratings.set(team, r + (target - r) * params.seasonRegression);
  }
}

/**
 * Runs Elo chronologically over `games`, returning final ratings and the frozen pregame probability
 * for every game (including non-final ones, whose ratings are simply not updated).
 */
export function runElo(games: EloGameInput[], params: EloParams, opts: RunEloOptions = {}): EloRun {
  const minPrior = opts.minPriorGames ?? 20;
  const ratings = new Map<string, number>(opts.initialRatings ?? []);
  const gamesPlayed = new Map<string, number>();
  const results: EloGameResult[] = [];
  let currentSeason: number | null = opts.initialSeason ?? null;
  let lossSum = 0;
  let scored = 0;

  const sorted = [...games].sort(
    (a, b) => a.scheduledStart.localeCompare(b.scheduledStart) || a.id.localeCompare(b.id),
  );

  for (const g of sorted) {
    if (currentSeason !== null && g.season !== currentSeason)
      regressAll(ratings, params, g.season, opts);
    currentSeason = g.season;

    const home =
      ratings.get(g.homeTeamId) ?? opts.startRating?.(g.homeTeamId, g.season) ?? params.base;
    const away =
      ratings.get(g.awayTeamId) ?? opts.startRating?.(g.awayTeamId, g.season) ?? params.base;
    const adv = g.isNeutralSite ? 0 : params.homeAdv;
    const p = homeWinProbability(home, away, adv);
    results.push({ id: g.id, homeWinProb: p, homeEloPre: home, awayEloPre: away });

    if (g.homeScore === null || g.awayScore === null) continue;

    const s = actualScore(g.homeScore, g.awayScore);
    const homePrior = gamesPlayed.get(g.homeTeamId) ?? 0;
    const awayPrior = gamesPlayed.get(g.awayTeamId) ?? 0;
    if (s !== 0.5 && homePrior >= minPrior && awayPrior >= minPrior) {
      const clamped = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
      lossSum -= s === 1 ? Math.log(clamped) : Math.log(1 - clamped);
      scored += 1;
    }

    let k = params.k;
    if (params.movMultiplier && s !== 0.5) {
      const margin = g.homeScore - g.awayScore;
      const eloDiffWinner = s === 1 ? home + adv - away : away - (home + adv);
      k *= movMultiplier(margin, eloDiffWinner);
    }
    const delta = k * (s - p);
    ratings.set(g.homeTeamId, home + delta);
    ratings.set(g.awayTeamId, away - delta);
    gamesPlayed.set(g.homeTeamId, homePrior + 1);
    gamesPlayed.set(g.awayTeamId, awayPrior + 1);
  }

  return { ratings, results, logLoss: scored > 0 ? lossSum / scored : null, scoredGames: scored };
}

// ---------------------------------------------------------------------------
// Three outcomes: Elo with a draw term, for MLS (next-wave E.1, 2026-09-22).
//
// Ratings move as in the binary model, with a draw scoring 0.5 and the margin multiplier on the
// goal difference. The pregame probabilities come from a Davidson term: with
// d = elo_home + home_adv - elo_away and r = 10^(d/400),
//   P(home) = r / (r + 1 + v * sqrt(r)),  P(away) = 1 / (...),  P(draw) = v * sqrt(r) / (...),
// so the draw is likeliest between equals (sqrt(r) = 1) and thins out as the sides diverge.
// `draw` (v) is fitted by grid with the rest (ingest/src/elo/sweep.ts --sport mls), scored by
// three-way log loss; docs/elo-backtest.md has the grid.
// ---------------------------------------------------------------------------

export interface ThreeWayParams extends EloParams {
  /** The Davidson draw parameter: 0 is the binary model, 1 makes a draw as likely as either side's win between equals. */
  draw: number;
}

export function isThreeWaySport(sport: string): sport is ThreeWaySport {
  return Object.prototype.hasOwnProperty.call(THREE_WAY_PARAMS, sport);
}

export const THREE_WAY_PARAMS: Record<ThreeWaySport, ThreeWayParams> = {
  // Fitted 2026-09-22 on 2016-2025 (docs/elo-backtest.md): three-way log loss 1.0358 over 3,911
  // matches from 2018 against 1.0518 for the base rates; the grid's floor was flat around it.
  mls: { k: 30, homeAdv: 100, seasonRegression: 1 / 3, base: 1500, movMultiplier: true, draw: 0.8 },
  // College soccer (session C), fitted 2026-11-30 on ESPN's boards (docs/elo-backtest.md): the
  // thin 2016-2024 seasons (about a quarter of the matches, every College Cup) and 2025 warm up,
  // and 2026 is scored. Three-way log loss 0.9720 over 1,853 men's matches against 1.0370 for
  // the base rates, 0.9040 over 3,252 women's against 1.0406. One scored season and no
  // regression at the grid's edge (0): read both as provisional until 2027 can be scored.
  ncaams: { k: 50, homeAdv: 60, seasonRegression: 0, base: 1500, movMultiplier: true, draw: 0.6 },
  ncaaws: { k: 90, homeAdv: 60, seasonRegression: 0, base: 1500, movMultiplier: true, draw: 0.6 },
};

export interface ThreeWayProbabilities {
  home: number;
  draw: number;
  away: number;
}

export function threeWayProbabilities(
  eloHome: number,
  eloAway: number,
  homeAdv: number,
  draw: number,
): ThreeWayProbabilities {
  const r = Math.pow(10, (eloHome + homeAdv - eloAway) / 400);
  const d = draw * Math.sqrt(r);
  const z = r + 1 + d;
  return { home: r / z, draw: d / z, away: 1 / z };
}

export interface ThreeWayGameResult extends EloGameResult {
  drawProb: number;
  awayWinProb: number;
}

export interface ThreeWayRun {
  ratings: Map<string, number>;
  results: ThreeWayGameResult[];
  /** Mean three-way log loss over final games where both teams had `minPriorGames` prior games. */
  logLoss: number | null;
  scoredGames: number;
}

/** Runs the draw-aware Elo chronologically; the same contract as runElo with a draw probability. */
export function runEloThreeWay(
  games: EloGameInput[],
  params: ThreeWayParams,
  opts: RunEloOptions & { scoreFromSeason?: number } = {},
): ThreeWayRun {
  const minPrior = opts.minPriorGames ?? 20;
  const ratings = new Map<string, number>(opts.initialRatings ?? []);
  const gamesPlayed = new Map<string, number>();
  const results: ThreeWayGameResult[] = [];
  let currentSeason: number | null = opts.initialSeason ?? null;
  let lossSum = 0;
  let scored = 0;

  const sorted = [...games].sort(
    (a, b) => a.scheduledStart.localeCompare(b.scheduledStart) || a.id.localeCompare(b.id),
  );
  for (const g of sorted) {
    if (currentSeason !== null && g.season !== currentSeason) {
      for (const [team, r] of ratings) ratings.set(team, regressForNewSeason(r, params));
    }
    currentSeason = g.season;
    const home = ratings.get(g.homeTeamId) ?? params.base;
    const away = ratings.get(g.awayTeamId) ?? params.base;
    const adv = g.isNeutralSite ? 0 : params.homeAdv;
    const p = threeWayProbabilities(home, away, adv, params.draw);
    results.push({
      id: g.id,
      homeWinProb: p.home,
      drawProb: p.draw,
      awayWinProb: p.away,
      homeEloPre: home,
      awayEloPre: away,
    });
    if (g.homeScore === null || g.awayScore === null) continue;

    const s = actualScore(g.homeScore, g.awayScore);
    const homePrior = gamesPlayed.get(g.homeTeamId) ?? 0;
    const awayPrior = gamesPlayed.get(g.awayTeamId) ?? 0;
    if (
      homePrior >= minPrior &&
      awayPrior >= minPrior &&
      (opts.scoreFromSeason === undefined || g.season >= opts.scoreFromSeason)
    ) {
      const q = s === 1 ? p.home : s === 0 ? p.away : p.draw;
      lossSum -= Math.log(Math.min(Math.max(q, 1e-6), 1));
      scored += 1;
    }
    // The binary expectation of the same ratings drives the update, as in the other sports.
    const expected = homeWinProbability(home, away, adv);
    let k = params.k;
    if (params.movMultiplier && s !== 0.5) {
      const margin = g.homeScore - g.awayScore;
      const eloDiffWinner = s === 1 ? home + adv - away : away - (home + adv);
      k *= movMultiplier(margin, eloDiffWinner);
    }
    const delta = k * (s - expected);
    ratings.set(g.homeTeamId, home + delta);
    ratings.set(g.awayTeamId, away - delta);
    gamesPlayed.set(g.homeTeamId, homePrior + 1);
    gamesPlayed.set(g.awayTeamId, awayPrior + 1);
  }
  return { ratings, results, logLoss: scored > 0 ? lossSum / scored : null, scoredGames: scored };
}
