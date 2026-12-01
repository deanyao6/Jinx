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
    // A game that did not finish (suspended in the 2nd quarter, 401700685) proves nothing
    // about the format by how few periods it played.
    row.statusCompleted === false ? null : (row.homeLinescoreCount ?? null),
  );
}

/**
 * A season's file holds every division. A game is kept when either side was Division I that
 * season (`team_seasons`), so a Division II opponent's visit is kept and a game between two
 * Division II schools is not.
 */
export function divisionOneRows<T extends { homeId: string; awayId: string }>(
  rows: readonly T[],
  divisionOne: ReadonlySet<string>,
): T[] {
  return rows.filter((r) => divisionOne.has(r.homeId) || divisionOne.has(r.awayId));
}

/** The sides no `teams` row holds yet, each once, with the place name the file gives. */
export function outsideSides(
  rows: readonly SdvCbbGame[],
  known: ReadonlyMap<string, string>,
): Array<{ id: string; location?: string }> {
  const out = new Map<string, { id: string; location?: string }>();
  for (const r of rows)
    for (const [id, location] of [
      [r.homeId, r.homeLocation],
      [r.awayId, r.awayLocation],
    ] as const)
      if (!known.has(id) && !out.has(id)) out.set(id, location ? { id, location } : { id });
  return [...out.values()];
}

/** Our season for a date: November to April belongs to the season that started in the autumn. */
export function ncaabSeasonOf(date: Date): number {
  return date.getUTCMonth() < 6 ? date.getUTCFullYear() - 1 : date.getUTCFullYear();
}
