/**
 * What college basketball's Elo needs beyond its parameters (02_basketball.md): a team from
 * outside Division I starts below a Division I newcomer, and ratings regress between seasons
 * toward the conference's mean that season, not toward 1500. Both through core's college hooks
 * (`startRating`, `groupOf`, session A's).
 *
 * Shared by the sweep (elo_sweep.ts) and the nightly run (ingest/src/elo/run.ts), which both
 * read `team_seasons`.
 */
import type { RunEloOptions } from '@jinx/core';

import { selectAll, type Db } from '../db.js';

export interface BasketballEloShape {
  /** Rating points below a Division I newcomer that an outside team starts. */
  outsideOffset: number;
  /** Regress toward the conference's mean; false regresses toward the start rating. */
  conferenceMean: boolean;
}

/**
 * The fitted shape (docs/elo-backtest.md, 2026-12-01): the conference mean beat regressing toward
 * the start at every grid point; the outside offset is flat from 300 to 500 in both sports.
 */
export const NCAAB_ELO_SHAPE: BasketballEloShape = { outsideOffset: 400, conferenceMean: true };

/** team id -> season -> conference id (Division I seasons only). */
export type DivisionOneSeasons = Map<string, Map<number, string | null>>;

export async function loadDivisionOneSeasons(db: Db, sport: string): Promise<DivisionOneSeasons> {
  const rows = await selectAll<{
    team_id: string;
    season: number;
    conference_id: string | null;
  }>(db, 'team_seasons', 'team_id, season, conference_id, teams!inner(sport_id)', {
    // Paged by the unique pair (team_seasons has no id): without a total order a page can repeat
    // or skip rows (it did: 33,696 of 55,661 men's pairs were found before the order was added).
    filter: (q) => q.eq('teams.sport_id', sport).eq('division_level', 'd1'),
    order: ['team_id', 'season'],
  });
  const out: DivisionOneSeasons = new Map();
  for (const r of rows) {
    const m = out.get(r.team_id) ?? new Map<number, string | null>();
    m.set(r.season, r.conference_id);
    out.set(r.team_id, m);
  }
  return out;
}

export function basketballEloOptions(
  seasons: DivisionOneSeasons,
  base: number,
  shape: BasketballEloShape,
): Pick<RunEloOptions, 'groupOf' | 'startRating'> {
  /** The team's Division I season, or its last one within three years (a team that left keeps it). */
  const at = (team: string, season: number): { conference: string | null } | undefined => {
    const m = seasons.get(team);
    if (!m) return undefined;
    for (let y = season; y >= season - 3; y--)
      if (m.has(y)) return { conference: m.get(y) ?? null };
    return undefined;
  };
  return {
    startRating: (team, season) => (at(team, season) ? base : base - shape.outsideOffset),
    groupOf: (team, season) => {
      if (!shape.conferenceMean) return null;
      const ts = at(team, season);
      if (!ts) return null;
      // Independents regress toward each other's mean, as one group.
      return ts.conference ?? 'independent';
    },
  };
}
