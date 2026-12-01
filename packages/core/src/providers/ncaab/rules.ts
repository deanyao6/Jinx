/**
 * College basketball rules as rows. Two tables, because two things vary:
 *
 * - The FORMAT is a fact of each game (`format.regulation.periods`): two 20-minute halves, or
 *   four 10-minute quarters. Men's games are halves; women's were halves through 2014-15 and
 *   quarters from 2015-16 (verified 2026-11-29, events 400595032 and 400845177). Labels, the
 *   pledge lock, the reaction window and the late game hang off the format, so a 2014 women's
 *   game in halves reads "2nd half" without anyone asking which gender it was.
 * - The SPORT row only says which format a game has when the feed does not, and anything
 *   that truly is per sport (the win probability model fit, the shot clock history).
 */
import { clockedWhen } from '../../periods.js';
import type { CollegeSport } from '../../types.js';

export type NcaabSport = Extract<CollegeSport, 'ncaamb' | 'ncaawb'>;
export const NCAAB_SPORTS: readonly NcaabSport[] = ['ncaamb', 'ncaawb'];

/** A point in the game: a period, and the clock remaining in it (seconds). */
export interface GamePoint {
  period: number;
  secondsRemaining: number;
}

export interface BasketballFormat {
  regulationPeriods: 2 | 4;
  periodSeconds: number;
  overtimeSeconds: number;
  /** "half" or "quarter", for "End of the 1st half". */
  periodNoun: 'half' | 'quarter';
  /** The pick locks here (SPEC 6.4 for college): 8:00 left in the first half, or the end of Q1. */
  lockAt: GamePoint;
  /** No live data: the lock is estimated as this long after the scheduled tip. */
  lockEstimateMinutes: number;
  /** The reaction window opens here. */
  reactionsFrom: GamePoint;
  /** "Late" for the live eggs. */
  lateFrom: GamePoint;
  /** The signature break for the eggs: the end of this period is halftime. */
  halftimeAfterPeriod: number;
}

export const BASKETBALL_FORMATS: Readonly<Record<2 | 4, BasketballFormat>> = {
  2: {
    regulationPeriods: 2,
    periodSeconds: 20 * 60,
    overtimeSeconds: 5 * 60,
    periodNoun: 'half',
    lockAt: { period: 1, secondsRemaining: 8 * 60 },
    lockEstimateMinutes: 20,
    reactionsFrom: { period: 2, secondsRemaining: 8 * 60 },
    lateFrom: { period: 2, secondsRemaining: 5 * 60 },
    halftimeAfterPeriod: 1,
  },
  4: {
    regulationPeriods: 4,
    periodSeconds: 10 * 60,
    overtimeSeconds: 5 * 60,
    periodNoun: 'quarter',
    lockAt: { period: 1, secondsRemaining: 0 },
    lockEstimateMinutes: 25,
    reactionsFrom: { period: 4, secondsRemaining: 10 * 60 },
    lateFrom: { period: 4, secondsRemaining: 10 * 60 },
    halftimeAfterPeriod: 2,
  },
};

export interface NcaabSportRules {
  /** The format when a game does not report one. */
  defaultRegulationPeriods: 2 | 4;
  /** The UI label (README D3). */
  label: string;
}

export const NCAAB_SPORT_RULES: Readonly<Record<NcaabSport, NcaabSportRules>> = {
  ncaamb: { defaultRegulationPeriods: 2, label: "Men's college basketball" },
  ncaawb: { defaultRegulationPeriods: 4, label: "Women's college basketball" },
};

export function formatFor(sport: NcaabSport, regulationPeriods?: number | null): BasketballFormat {
  const n = regulationPeriods === 2 || regulationPeriods === 4 ? regulationPeriods : null;
  return BASKETBALL_FORMATS[n ?? NCAAB_SPORT_RULES[sport].defaultRegulationPeriods];
}

const ORD = ['', '1st', '2nd', '3rd', '4th'];

/** "1st half", "3rd quarter", "Overtime", "Overtime 2". */
export function ncaabPeriodLabel(period: number, format: BasketballFormat): string {
  if (period <= format.regulationPeriods) return `${ORD[period]} ${format.periodNoun}`;
  const ot = period - format.regulationPeriods;
  return ot === 1 ? 'Overtime' : `Overtime ${ot}`;
}

/** The scoring list's "when" in this format: "1st 12:40", "Q3 4:12", "OT 1:10" (periods.ts). */
export function ncaabScoringWhen(
  period: number,
  clock: string | null,
  format: BasketballFormat,
): string {
  return clockedWhen(period, clock, format.regulationPeriods);
}

/** Game seconds elapsed at a point, overtime included. */
export function elapsedSeconds(point: GamePoint, format: BasketballFormat): number {
  const reg = Math.min(point.period, format.regulationPeriods);
  const ot = Math.max(0, point.period - format.regulationPeriods);
  const length =
    point.period > format.regulationPeriods ? format.overtimeSeconds : format.periodSeconds;
  return (
    (reg - (ot > 0 ? 0 : 1)) * format.periodSeconds +
    Math.max(0, ot - 1) * format.overtimeSeconds +
    (length - point.secondsRemaining)
  );
}

/** True when `point` is at or past `mark` in the game. */
export function atOrPast(point: GamePoint, mark: GamePoint, format: BasketballFormat): boolean {
  return elapsedSeconds(point, format) >= elapsedSeconds(mark, format);
}
