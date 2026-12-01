/**
 * College basketball Relive (SPEC 4.3b, 6.19): the win probability line and the story steps,
 * in the game's own format (two 20-minute halves or four 10-minute quarters).
 *
 * The line is ESPN's per-play `winprobability` where the summary carries one; otherwise the
 * NBA's state model (providers/nba/winprob.ts) over the scoring timeline, with the time left
 * rescaled to the model's 48 minutes, so "half the game left" means the same thing in both.
 * That model is the NBA's fit, not a college one: docs/elo-backtest.md says so. The steps use
 * the NBA's rule with a basketball shape: "late" is the last three minutes, overtime is
 * anything past the format's periods, and labels read "2nd half" or "3rd quarter".
 */
import type { EspnSummary } from '../../ingest/nbaClient.js';
import type { WpPoint } from '../mlb/winprob.js';
import { clockToSeconds } from '../nba/ids.js';
import {
  buildNbaStorySteps,
  espnPointFinder,
  modelHomeWp,
  modelPointFinder,
  parseEspnWinProbability,
  type NbaStoryStep,
  type StoryShape,
} from '../nba/winprob.js';
import type { ScoringEvent } from '../../types.js';
import { type BasketballFormat, ncaabPeriodLabel } from './rules.js';

/** The NBA model's game length, which the college clock is scaled onto. */
const NBA_GAME_SECONDS = 4 * 12 * 60;
/** ESPN's line is used only when it has enough points to be a line. */
export const MIN_ESPN_POINTS = 10;

export function ncaabStoryShape(format: BasketballFormat): StoryShape {
  return {
    regulationPeriods: format.regulationPeriods,
    secondsLeft: (period, left) => ncaabSecondsLeft(period, left, format),
    label: (period) => ncaabPeriodLabel(period, format),
  };
}

/** Seconds of game time left: regulation from the clock, or the overtime's own clock. */
export function ncaabSecondsLeft(
  period: number,
  periodSecondsRemaining: number | null,
  format: BasketballFormat,
): number {
  const left = periodSecondsRemaining ?? 0;
  if (period <= format.regulationPeriods)
    return (format.regulationPeriods - period) * format.periodSeconds + left;
  return left;
}

/** The state model's line: pregame, then one point per scoring row (the NBA's convention). */
export function ncaabModelPoints(
  rows: readonly ScoringEvent[],
  format: BasketballFormat,
  homePrior = 0.5,
): WpPoint[] {
  const game = format.regulationPeriods * format.periodSeconds;
  const scaled = (s: number) => (s * NBA_GAME_SECONDS) / game;
  const points: WpPoint[] = [
    {
      seq: 1,
      period: 1,
      half: 'top',
      homeWp: modelHomeWp(0, NBA_GAME_SECONDS, homePrior),
      occurredAt: null,
    },
  ];
  for (const r of rows) {
    const left = ncaabSecondsLeft(r.period, clockToSeconds(r.clock), format);
    // Overtime: what is left of the extra period, on the same scale as regulation.
    points.push({
      seq: points.length + 1,
      period: r.period,
      half: r.period <= format.regulationPeriods / 2 ? 'top' : 'bottom',
      homeWp: modelHomeWp(r.homeScore - r.awayScore, scaled(left), homePrior),
      occurredAt: r.occurredAt,
    });
  }
  // The final buzzer: the winner is certain (basketball cannot end level).
  const last = rows[rows.length - 1];
  if (last && last.homeScore !== last.awayScore)
    points.push({
      seq: points.length + 1,
      period: last.period,
      half: 'bottom',
      homeWp: last.homeScore > last.awayScore ? 1 : 0,
      occurredAt: last.occurredAt,
    });
  return points;
}

export interface NcaabRelive {
  points: WpPoint[];
  steps: NbaStoryStep[];
  source: 'espn' | 'model';
}

/** One game's line and story. `summary` is ESPN's, when there is one. */
export function buildNcaabRelive(
  rows: readonly ScoringEvent[],
  final: { awayScore: number; homeScore: number; awayName: string; homeName: string },
  format: BasketballFormat,
  summary: EspnSummary | null,
  homePrior = 0.5,
): NcaabRelive {
  const shape = ncaabStoryShape(format);
  const espn = summary ? parseEspnWinProbability(summary) : [];
  if (espn.length > MIN_ESPN_POINTS) {
    const points = espn.map(({ seq, period, half, homeWp, occurredAt }) => ({
      seq,
      period,
      half,
      homeWp,
      occurredAt,
    }));
    const find = espnPointFinder(espn);
    return {
      points,
      steps: buildNbaStorySteps(rows, points, final, (e) => find(e), shape),
      source: 'espn',
    };
  }
  const points = ncaabModelPoints(rows, format, homePrior);
  const steps = buildNbaStorySteps(rows, points, final, modelPointFinder(points), shape);
  return { points, steps, source: 'model' };
}
