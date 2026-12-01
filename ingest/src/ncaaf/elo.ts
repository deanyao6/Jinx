/**
 * What college football's Elo needs that the pros' does not (01_football.md section 2):
 * where a team starts (FCS below FBS, anything lower below that) and what it regresses toward
 * between seasons (its conference's mean that season, not 1500).
 *
 * Shared by the sweep, which reads the bulk files and needs no database, and the nightly run,
 * which reads `team_seasons`.
 */
import type { EloGameInput, RunEloOptions } from '@jinx/core';

import type { SdvFootballRow } from './schedule.js';

/** Rating points below an FBS newcomer that an FCS team starts, and a lower-division team below that. */
export interface CollegeEloShape {
  fcsOffset: number;
  lowerOffset: number;
  /** Regress toward the conference mean; false regresses toward the division's starting rating. */
  conferenceMean: boolean;
}

export interface TeamSeasonLevel {
  /** `fbs`, `fcs`, or anything else for a lower division. */
  level: string | null;
  conference: string | null;
}

/**
 * The fitted shape (docs/elo-backtest.md, 2026-11-29): an FCS team starts 400 below an FBS
 * one, a lower-division opponent 200 below that, and ratings regress toward the conference's
 * mean. 400 was the edge of the grid; the floor was flat from 300.
 */
export const NCAAF_ELO_SHAPE: CollegeEloShape = {
  fcsOffset: 400,
  lowerOffset: 200,
  conferenceMean: true,
};

/** teamId -> season -> level and conference. */
export type TeamSeasons = Map<string, Map<number, TeamSeasonLevel>>;

export function teamSeasonsFromSdv(rows: readonly SdvFootballRow[]): TeamSeasons {
  const out: TeamSeasons = new Map();
  const put = (id: string, season: number, level: string | null, conference: string | null) => {
    const m = out.get(id) ?? new Map<number, TeamSeasonLevel>();
    if (!m.has(season)) m.set(season, { level, conference });
    out.set(id, m);
  };
  for (const r of rows) {
    put(r.game.homeProviderTeamId, r.game.season, r.homeDivision, r.homeConference);
    put(r.game.awayProviderTeamId, r.game.season, r.awayDivision, r.awayConference);
  }
  return out;
}

export function collegeEloOptions(
  seasons: TeamSeasons,
  base: number,
  shape: CollegeEloShape,
): Pick<RunEloOptions, 'groupOf' | 'startRating'> {
  const at = (team: string, season: number): TeamSeasonLevel | undefined => {
    const m = seasons.get(team);
    if (!m) return undefined;
    // A team with no row this season (it played nobody in Division I) keeps its last known level.
    for (let y = season; y >= season - 3; y--) if (m.has(y)) return m.get(y);
    return undefined;
  };
  const start = (team: string, season: number): number => {
    const level = at(team, season)?.level;
    if (level === 'fbs') return base;
    if (level === 'fcs') return base - shape.fcsOffset;
    return base - shape.fcsOffset - shape.lowerOffset;
  };
  return {
    startRating: start,
    groupOf: (team, season) => {
      const ts = at(team, season);
      if (!ts || (ts.level !== 'fbs' && ts.level !== 'fcs')) return null;
      if (!shape.conferenceMean) return null;
      // Independents regress toward their division's mean rather than toward each other's.
      return `${ts.level}:${ts.conference ?? 'independent'}`;
    },
  };
}

export function eloInputs(rows: readonly SdvFootballRow[]): EloGameInput[] {
  return rows
    .filter((r) => r.game.status === 'final' || r.game.status === 'scheduled')
    .map((r) => ({
      id: r.game.providerGameId,
      season: r.game.season,
      scheduledStart: r.game.scheduledStart,
      homeTeamId: r.game.homeProviderTeamId,
      awayTeamId: r.game.awayProviderTeamId,
      homeScore: r.game.status === 'final' ? r.game.homeScore : null,
      awayScore: r.game.status === 'final' ? r.game.awayScore : null,
      isNeutralSite: r.game.isNeutralSite,
    }));
}
