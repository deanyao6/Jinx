/** The pure decisions of the football backfill, apart from the I/O so they can be tested. */
import type { NcaafGame } from '@jinx/core';

import type { SdvFootballRow } from './schedule.js';

export interface NewTeam {
  id: string;
  name: string;
  abbreviation: string;
}

/** Teams in these games that have no `teams` row yet: opponents from below Division I, mostly. */
export function missingTeams(
  rows: readonly SdvFootballRow[],
  teamMap: ReadonlyMap<string, string>,
): NewTeam[] {
  const out = new Map<string, NewTeam>();
  const add = (id: string, name: string | null, abbreviation: string | null) => {
    if (teamMap.has(id) || out.has(id)) return;
    const n = (name ?? '').trim() || `Team ${id}`;
    out.set(id, {
      id,
      name: n,
      abbreviation:
        (abbreviation ?? '').trim() ||
        n
          .replace(/[^A-Za-z]/g, '')
          .slice(0, 4)
          .toUpperCase(),
    });
  };
  for (const r of rows) {
    add(r.game.homeProviderTeamId, r.homeName, r.homeAbbreviation);
    add(r.game.awayProviderTeamId, r.awayName, r.awayAbbreviation);
  }
  return [...out.values()];
}

/** A bulk row that needs its ESPN event: no venue, or a postseason game nobody named. */
export function needsEspn(g: NcaafGame): boolean {
  return !g.providerVenueId || (g.gameType === 'postseason' && !g.postseasonNote);
}

/**
 * Every day a season can have a game on, YYYYMMDD: 20 August to 31 January. Used only where
 * the bulk file cannot be (2002), so it costs one cached request per day and group, once.
 */
export function gameDays(season: number): string[] {
  const out: string[] = [];
  const end = Date.UTC(season + 1, 0, 31);
  for (let t = Date.UTC(season, 7, 20); t <= end; t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, ''));
  return out;
}

/** New teams with abbreviations nobody in the sport already has: a clash takes the ESPN id as a suffix. */
export function uniqueAbbreviations(
  teams: readonly NewTeam[],
  taken: ReadonlySet<string>,
): NewTeam[] {
  const used = new Set(taken);
  return teams.map((t) => {
    const abbreviation = used.has(t.abbreviation) ? `${t.abbreviation}-${t.id}` : t.abbreviation;
    used.add(abbreviation);
    return { ...t, abbreviation };
  });
}

/**
 * The `teams` row of an opponent from outside the foundation's seed (below Division I, mostly).
 * No school, so no favorite and no school community; and **inactive**, so nothing that lists
 * current teams offers it and `seed_official_communities()` never makes it an official fan
 * community (D7). Its games still show: a game reads its two teams by id, whatever `active` says,
 * as a relocated franchise's games do.
 */
export function outsideTeamRow(t: NewTeam): Record<string, unknown> {
  return {
    sport_id: 'ncaaf',
    name: t.name,
    // The school's own name ("Valdosta State"), never the abbreviation, which may carry an id.
    nickname: t.name,
    city: '',
    abbreviation: t.abbreviation,
    active: false,
    provider: 'espn_ncaaf',
    provider_team_id: t.id,
    franchise_id: `ncaaf-${t.id}`,
  };
}
