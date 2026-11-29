/**
 * Pure rules for turning ESPN's college team lists into schools (session F, step 4). No I/O, so
 * they are tested on fixtures (schools.test.ts).
 */
import type { CollegeSport, CollegeEspnTeam } from '@jinx/core';

/**
 * ESPN's `location` is the school ("Ohio State", "Miami (OH)", "UConn"), and our
 * `teams.nickname` is what a title shows, so the school's short name is its location, except
 * where ESPN's location is not what a fan reads. ESPN's own `nickname` is a clipped location
 * ("Abilene Chrstn") and its `name` the mascot: neither is used for the short name.
 */
export const SHORT_NAME_OVERRIDES: Readonly<Record<string, string>> = {
  // espn_school_id: short name
  '219': 'Penn', // ESPN "Pennsylvania"; "Penn" is what everyone says, and never "Penn State"
  '2244': 'George Mason', // football's list says "George Mason University"
};

/**
 * Football and basketball number a school the same, with exceptions found by the crawl: a
 * team id that is not its school's id maps here to the school's (basketball) id. Every entry is
 * one school ESPN numbers twice; the build refuses two ids with one name otherwise.
 */
export const SCHOOL_ID_ALIASES: Readonly<Record<string, string>> = {
  '110242': '2697', // West Florida: football's id since its FCS move; basketball and the rest use 2697
};

export const schoolIdOf = (teamId: string): string => SCHOOL_ID_ALIASES[teamId] ?? teamId;

/** ESPN groups that are not conferences: exhibition all-star bowls sit under FBS in 2014 and 2015. */
export const isNotAConference = (name: string): boolean => /all-?star/i.test(name);

export function shortNameFor(id: string, location: string): string {
  return SHORT_NAME_OVERRIDES[id] ?? location.trim();
}

/** A URL-safe key from a name: "Miami (OH)" -> "miami-oh", "Texas A&M" -> "texas-am". */
export function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** "#ba0c2f" from ESPN's "ba0c2f", or null for a missing or malformed one. */
export function hex(c: string | undefined | null): string | null {
  const v = (c ?? '').trim().replace(/^#/, '').toLowerCase();
  return /^[0-9a-f]{6}$/.test(v) ? `#${v}` : null;
}

export interface SchoolDraft {
  key: string;
  espn_school_id: string;
  short_name: string;
  name: string;
  espn_location: string;
  mascot: string | null;
  color_hex: string | null;
  alternate_color_hex: string | null;
  sports: CollegeSport[];
}

/**
 * One school per ESPN school id, named from the first list that has it in the order given
 * (men's basketball first: it is the widest Division I list, and football's carries the odd
 * "George Mason University"). Keys are slugs of the short name, made unique by state later if two
 * collide; a collision without a way to tell them apart throws rather than guessing.
 */
export function buildSchools(
  bySport: ReadonlyArray<{
    sport: CollegeSport;
    teams: readonly CollegeEspnTeam[];
    ids: ReadonlySet<string>;
  }>,
): SchoolDraft[] {
  const schools = new Map<string, SchoolDraft>();
  for (const { sport, teams, ids } of bySport) {
    const byId = new Map(teams.map((t) => [t.id, t]));
    for (const id of ids) {
      const t = byId.get(id);
      if (!t?.location) throw new Error(`${sport}: no ESPN team ${id} in the list`);
      const sid = schoolIdOf(id);
      const known = schools.get(sid);
      if (known) {
        if (!known.sports.includes(sport)) known.sports.push(sport);
        continue;
      }
      const short = shortNameFor(sid, t.location);
      schools.set(sid, {
        key: slugify(short),
        espn_school_id: sid,
        short_name: short,
        name: t.displayName?.trim() || short,
        espn_location: t.location.trim(),
        mascot: t.name?.trim() || null,
        color_hex: hex(t.color),
        alternate_color_hex: hex(t.alternateColor),
        sports: [sport],
      });
    }
  }
  const out = [...schools.values()].sort(
    (a, b) => a.key.localeCompare(b.key) || a.espn_school_id.localeCompare(b.espn_school_id),
  );
  const seen = new Map<string, SchoolDraft>();
  for (const s of out) {
    const other = seen.get(s.key);
    if (other)
      throw new Error(
        `Two schools share the key "${s.key}": ${other.espn_school_id} and ${s.espn_school_id}`,
      );
    seen.set(s.key, s);
  }
  return out;
}

/**
 * A conference's cross-sport key, from its full name: ESPN's short names differ by sport ("A 10"
 * and "A10", "Southern" and "SoCon") and its group ids always do (the ACC is 1 in football, 2 in
 * basketball), but the full names agree once "Conference" or "League" is dropped ("Great West
 * Conference" in football is "Great West" in basketball).
 */
export function conferenceKey(name: string): string {
  return slugify(name.replace(/\s+(Conference|League)$/i, ''));
}

/**
 * Names ESPN gets wrong, by sport and group id: basketball's group 13 is the Metro Atlantic
 * Athletic Conference (Iona, Siena, Marist), which ESPN labels "Metro Conference".
 */
export const CONFERENCE_NAME_FIXES: Readonly<Record<string, { name: string; shortName: string }>> =
  {
    'ncaamb:13': { name: 'Metro Atlantic Athletic Conference', shortName: 'MAAC' },
    'ncaawb:13': { name: 'Metro Atlantic Athletic Conference', shortName: 'MAAC' },
  };
