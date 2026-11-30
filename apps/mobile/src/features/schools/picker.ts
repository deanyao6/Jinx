/**
 * The school picker's rules (docs/prompts/college/00_foundation.md step 8), pure so they are
 * tested without rendering. A fan picks a school once; that picks the school's teams in the
 * college sports the fan follows. Favorites stay a list of teams (`user_teams`), so the pros'
 * picker and this one edit the same selection.
 */
import { COLLEGE_SPORTS, type CollegeSport } from '@jinx/core';

import type { Team } from '@/features/teams/queries';

export type School = {
  school_id: string;
  key: string;
  short_name: string;
  name: string;
  home_city: string | null;
  state: string | null;
  conference_key: string | null;
  conference_name: string | null;
  /** The school's sports in this conference (a directory row is one school in one conference). */
  conference_sports?: string[] | null;
  /** Every conference the school's teams are in, basketball's first (search results). */
  conferences?: { key: string; name: string; sports: string[] }[] | null;
  sports: string[];
  team_ids: string[];
  theme_team_id: string | null;
  /** ESPN's abbreviation for the badge ("FIU"); null for an old row. */
  abbreviation?: string | null;
};

/** What a new fan follows until they say otherwise: the two big ones. */
export const DEFAULT_COLLEGE_SPORTS: readonly CollegeSport[] = ['ncaaf', 'ncaamb'];

/** The order the sport chips are drawn in. */
export const PICKER_SPORTS = COLLEGE_SPORTS;

export function isCollegeTeam(t: Pick<Team, 'sport_id'>): boolean {
  return (COLLEGE_SPORTS as readonly string[]).includes(t.sport_id);
}

/** The sports a fan's current college favorites imply, or the default when there are none. */
export function followedSports(selected: readonly Team[]): CollegeSport[] {
  const have = new Set(selected.filter(isCollegeTeam).map((t) => t.sport_id));
  const list = PICKER_SPORTS.filter((s) => have.has(s));
  return list.length ? list : [...DEFAULT_COLLEGE_SPORTS];
}

/** A school is picked when any of its teams is a favorite. */
export function isPicked(school: Pick<School, 'team_ids'>, selected: readonly Team[]): boolean {
  const ids = new Set(selected.map((t) => t.id));
  return school.team_ids.some((id) => ids.has(id));
}

/**
 * Toggle a school: picking adds its teams in the followed sports (a school with none of them
 * adds every team it has, so a soccer-only pick still lands somewhere); unpicking removes all of
 * its teams. Every other favorite, pro or college, is left alone.
 */
export function toggleSchool(
  selected: readonly Team[],
  school: Pick<School, 'team_ids'>,
  schoolTeams: readonly Team[],
  sports: readonly string[],
): Team[] {
  const mine = new Set(school.team_ids);
  if (isPicked(school, selected)) return selected.filter((t) => !mine.has(t.id));
  const own = schoolTeams.filter((t) => mine.has(t.id));
  const chosen = own.filter((t) => sports.includes(t.sport_id));
  const add = chosen.length ? chosen : own;
  const have = new Set(selected.map((t) => t.id));
  return [...selected, ...add.filter((t) => !have.has(t.id))];
}

export type ConferenceSection = { key: string; title: string; schools: School[] };

/** The browse view: one section per conference, alphabetical, independents and others last. */
export function groupByConference(schools: readonly School[]): ConferenceSection[] {
  const map = new Map<string, ConferenceSection>();
  for (const s of schools) {
    const key = s.conference_key ?? 'none';
    const title = s.conference_name ?? 'Independents and others';
    const section = map.get(key) ?? { key, title, schools: [] };
    section.schools.push(s);
    map.set(key, section);
  }
  return [...map.values()]
    .map((sec) => ({
      ...sec,
      schools: [...sec.schools].sort((a, b) => a.short_name.localeCompare(b.short_name)),
    }))
    .sort((a, b) =>
      a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.title.localeCompare(b.title),
    );
}

/**
 * When a query names more than one school by its start ("miami" is Miami and Miami (OH),
 * "penn" is Penn and Penn State), the screen asks which rather than letting one win silently.
 * Exact and prefix matches (tiers 0 and 1) count; a looser match never forces the question.
 */
export function whichQuestion(
  query: string,
  results: readonly (Pick<School, 'short_name'> & { tier: number })[],
): string | null {
  const q = query.trim();
  const close = results.filter((r) => r.tier <= 1);
  if (!q || close.length < 2) return null;
  return `${close.length} schools match "${q}". Which one?`;
}

/** "Big East · Pioneer" for a search result; the one conference for a directory row. */
export function conferenceLine(s: Pick<School, 'conference_name' | 'conferences'>): string | null {
  const names = (s.conferences ?? []).map((c) => c.name);
  return names.length ? names.join(' · ') : s.conference_name;
}

/** "Columbus, OH" or "OH" or null, for the row's meta line. */
export function placeLine(s: Pick<School, 'home_city' | 'state'>): string | null {
  if (s.home_city && s.state) return `${s.home_city}, ${s.state}`;
  return s.home_city ?? s.state ?? null;
}
