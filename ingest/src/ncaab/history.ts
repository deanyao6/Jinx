/**
 * College basketball history from sportsdataverse (ingest/src/college/sdv.ts): a schedule row
 * to a canonical game through the same builder as ESPN's scoreboard (core `ncaabScheduleRowToGame`),
 * and the per-game check of the season's format (core `checkPeriods`, periods.ts).
 */
import {
  type CanonicalGame,
  type NcaabScheduleRow,
  type NcaabSport,
  type PeriodsVerdict,
  checkPeriods,
  ncaabScheduleRowToGame,
  regulationPeriods,
} from '@jinx/core';

import type { SdvCbbGame } from '../college/sdv.js';

/** The compiler's proof that F's row type is the shape core reads. */
const asScheduleRow = (row: SdvCbbGame): NcaabScheduleRow => row;

export function historyGame(
  sport: NcaabSport,
  row: SdvCbbGame,
  conferenceNames?: readonly string[],
): CanonicalGame | null {
  return ncaabScheduleRowToGame(
    sport,
    asScheduleRow(row),
    conferenceNames ? { conferenceNames } : {},
  );
}

/**
 * The season table against what the row says. History has no plays, so the evidence is the
 * line score (from the 2025 files on) and the format field (a hint: 31 rows of 6,003 in the
 * 2017-18 men's file are wrong). `played_contradicts` stops the backfill.
 */
export function historyPeriodsVerdict(sport: NcaabSport, row: SdvCbbGame): PeriodsVerdict {
  const table = regulationPeriods(sport, row.season)!;
  const format = row.formatRegulationPeriods;
  return checkPeriods(
    format != null ? { format: { regulation: { periods: format } } } : {},
    table,
    row.homeLinescoreCount ?? null,
  );
}
