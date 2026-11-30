/**
 * The pure half of the college soccer backfill (session C): which events become games, which
 * opponents need a team row, and where a venue comes from. backfill.ts does the I/O.
 */
import {
  parseCollegeSoccerEvent,
  type CanonicalGame,
  type CollegeCupGame,
  type CollegeSoccerEvent,
  type CollegeSoccerSport,
} from '@jinx/core';

/** ESPN's placeholder sides for a pairing not yet known ("TBD Home", "TBD Away"). */
export function isPlaceholder(e: CollegeSoccerEvent): boolean {
  return e.competitions[0]!.competitors.some((c) => /^TBD\b/.test(c.team.displayName ?? ''));
}

export interface NewTeam {
  id: string;
  name: string;
  abbreviation: string;
}

/** Opponents with no `teams` row yet (below Division I, or a program the seed lacks). */
export function missingTeams(
  events: readonly CollegeSoccerEvent[],
  known: ReadonlySet<string>,
): NewTeam[] {
  const out = new Map<string, NewTeam>();
  for (const e of events)
    for (const c of e.competitions[0]!.competitors) {
      const t = c.team;
      if (known.has(t.id) || out.has(t.id)) continue;
      const name = (t.location || t.shortDisplayName || t.displayName || '').trim();
      if (!name) throw new Error(`Team ${t.id} in ${e.id} has no name`);
      out.set(t.id, {
        id: t.id,
        name,
        abbreviation: (t.abbreviation || name.slice(0, 4).toUpperCase()).trim(),
      });
    }
  return [...out.values()];
}

/** A new team's abbreviation takes its ESPN id when a team of the sport already has it. */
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
 * The `teams` row of an opponent outside the seed: no school, so no favorite, no palette and no
 * school community, and inactive, so no list of current teams offers it (session A's rule for
 * football). Its games still show and still log.
 */
export function outsideTeamRow(sport: CollegeSoccerSport, t: NewTeam): Record<string, unknown> {
  return {
    sport_id: sport,
    name: t.name,
    nickname: t.name,
    city: '',
    abbreviation: t.abbreviation,
    active: false,
    provider: `espn_${sport}`,
    provider_team_id: t.id,
    franchise_id: `${sport}-${t.id}`,
  };
}

/** Parse events into games. ESPN's placeholder pairings ("TBD Home") never become games. */
export function planGames(
  sport: CollegeSoccerSport,
  events: readonly CollegeSoccerEvent[],
  cup: ReadonlyMap<string, CollegeCupGame>,
): CanonicalGame[] {
  return events
    .filter((e) => !isPlaceholder(e))
    .map((e) => parseCollegeSoccerEvent(sport, e, { cup }));
}
