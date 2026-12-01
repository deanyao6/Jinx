/**
 * How many regulation periods a game of a clocked sport has, by sport and season. A table,
 * because the format changed once for every team at the same time: women's college
 * basketball played two halves through 2014-15 and four quarters from 2015-16 (verified
 * against ESPN's `format.regulation.periods`, events 400595032 and 400845177). The college
 * basketball backfill checks every game it reads against this table and refuses to store a
 * disagreement.
 */
import type { Sport } from './types.js';

export interface PeriodEra {
  /** First season (start year, `games.season`) this format applies to. */
  fromSeason: number;
  periods: number;
}

export const REGULATION_PERIODS: Readonly<Partial<Record<Sport, readonly PeriodEra[]>>> = {
  nfl: [{ fromSeason: 0, periods: 4 }],
  nba: [{ fromSeason: 0, periods: 4 }],
  ncaaf: [{ fromSeason: 0, periods: 4 }],
  ncaamb: [{ fromSeason: 0, periods: 2 }],
  ncaawb: [
    { fromSeason: 0, periods: 2 },
    { fromSeason: 2015, periods: 4 },
  ],
};

/**
 * Regulation periods for a sport in a season; the current format when the season is not
 * given. Null for a sport that is not played on a clock in periods (baseball, soccer).
 */
export function regulationPeriods(sport: string, season?: number | null): number | null {
  const eras = REGULATION_PERIODS[sport as Sport];
  if (!eras || eras.length === 0) return null;
  if (season == null) return eras[eras.length - 1]!.periods;
  let periods = eras[0]!.periods;
  for (const era of eras) if (season >= era.fromSeason) periods = era.periods;
  return periods;
}

const HALF = ['', '1st', '2nd'];

/**
 * A clocked game's "when": quarters give "Q3 4:12"; halves give "1st 12:40", "2nd 0:03";
 * overtime is "OT 1:10", then "2OT", "3OT". Overtime is the period after regulation, so
 * period 3 in halves and period 5 in quarters.
 */
export function clockedWhen(period: number, clock: string | null, regulation: number): string {
  const ot = period - regulation;
  const p =
    ot >= 1
      ? ot === 1
        ? 'OT'
        : `${ot}OT`
      : regulation === 2
        ? (HALF[period] ?? String(period))
        : `Q${period}`;
  const time = clock ? clock.replace(/^0(\d:)/, '$1') : null;
  return time ? `${p} ${time}` : p;
}
