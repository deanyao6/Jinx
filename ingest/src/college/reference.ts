/**
 * College reference data (session F, step 4): conferences, schools, teams and conference
 * membership per season, from ESPN's site and core APIs (docs/verification.md, "College data
 * sources").
 *
 *   npx tsx ingest/src/college/reference.ts --write   # crawl (cached) and write seed/college_*.json
 *   npx tsx ingest/src/college/reference.ts --check   # crawl and diff against the files, write nothing
 *
 * Division I is defined by membership: a team is in when the core API lists it under FBS (80),
 * FCS (81) or Division I basketball (50) in any season we keep (football 2002 on, basketball
 * 2004-05 on). Soccer teams join their school through the school id in their logo URL. Loading
 * into a database is `load.ts`; this file never touches one.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COLLEGE_LEAGUES,
  ESPN_CORE,
  schoolIdFromLogo,
  type CollegeSport,
  type ConferenceSeason,
  type CollegeEspnTeam,
} from '@jinx/core';

import { espnCollege } from './espn.js';
import { buildSchools, conferenceKey, hex, type SchoolDraft } from './schools.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const SEED = {
  conferences: path.join(REPO, 'seed/college_conferences.json'),
  schools: path.join(REPO, 'seed/college_schools.json'),
  teams: path.join(REPO, 'seed/college_teams.json'),
  teamSeasons: path.join(REPO, 'seed/college_team_seasons.json'),
};

/** Our seasons (start years) kept per sport. The current season is the last. */
export const SEASONS: Readonly<
  Record<'ncaaf' | 'ncaamb' | 'ncaawb', { from: number; to: number }>
> = {
  ncaaf: { from: 2002, to: 2026 },
  ncaamb: { from: 2004, to: 2026 },
  ncaawb: { from: 2004, to: 2026 },
};
const MEMBERSHIP_SPORTS = ['ncaamb', 'ncaawb', 'ncaaf'] as const;
const SOCCER = ['ncaams', 'ncaaws'] as const;

export interface ConferenceRow {
  key: string;
  name: string;
  short_name: string;
  abbreviation: string | null;
  provider_ids: Partial<Record<CollegeSport, string[]>>;
}
export interface SchoolRow extends SchoolDraft {
  home_city: string | null;
  state: string | null;
}
export interface TeamRow {
  sport_id: CollegeSport;
  provider: string;
  provider_team_id: string;
  school_key: string;
  name: string;
  nickname: string;
  abbreviation: string;
  city: string;
  franchise_id: string;
}
/** sport -> season -> rows of [espn team id, conference key or null, level, football division or null] */
export type TeamSeasonsFile = Record<
  string,
  Record<string, Array<[string, string | null, string, string | null]>>
>;

export const providerFor = (sport: CollegeSport) => `espn_${sport}`;

interface CoreTeam extends CollegeEspnTeam {
  venue?: { $ref: string };
}
interface CoreVenue {
  address?: { city?: string; state?: string };
}

export async function crawl(log: (s: string) => void = console.log) {
  const espn = espnCollege();
  const lists = {} as Record<CollegeSport, CollegeEspnTeam[]>;
  for (const sport of [...MEMBERSHIP_SPORTS, ...SOCCER]) lists[sport] = await espn.teams(sport);

  // Membership per season, from the core API.
  const membership = {} as Record<
    (typeof MEMBERSHIP_SPORTS)[number],
    Map<number, ConferenceSeason[]>
  >;
  const latestSeason = new Map<string, number>(); // `${sport}:${id}` -> last season seen
  for (const sport of MEMBERSHIP_SPORTS) {
    membership[sport] = new Map();
    const { from, to } = SEASONS[sport];
    for (let season = from; season <= to; season++) {
      const confs = await espn.conferences(sport, season, season === to);
      if (!confs.length) throw new Error(`${sport} ${season}: no conferences`);
      membership[sport].set(season, confs);
      for (const c of confs) for (const id of c.teamIds) latestSeason.set(`${sport}:${id}`, season);
      log(
        `${sport} ${season}: ${confs.length} conferences, ${confs.reduce((n, c) => n + c.teamIds.length, 0)} teams (${espn.requests} requests)`,
      );
    }
  }

  // Teams ESPN's current lists no longer carry (a program that left Division I) come from the
  // core API's record for the last season they played.
  for (const sport of MEMBERSHIP_SPORTS) {
    const have = new Set(lists[sport].map((t) => t.id));
    for (const [k, season] of latestSeason) {
      const [s, id] = k.split(':') as [string, string];
      if (s !== sport || have.has(id)) continue;
      const year = COLLEGE_LEAGUES[sport].espnSeasonYear === 'end' ? season + 1 : season;
      const t = await espn.getJson<CoreTeam>(
        `${ESPN_CORE}${COLLEGE_LEAGUES[sport].core}/seasons/${year}/teams/${id}`,
        Infinity,
      );
      lists[sport].push(t);
      have.add(id);
      log(`${sport}: ${id} ${t.displayName} from core ${year} (not in today's list)`);
    }
  }

  const ids = (sport: (typeof MEMBERSHIP_SPORTS)[number]) =>
    new Set(
      [...latestSeason.keys()]
        .filter((k) => k.startsWith(`${sport}:`))
        .map((k) => k.split(':')[1]!),
    );
  const drafts = buildSchools(
    MEMBERSHIP_SPORTS.map((sport) => ({ sport, teams: lists[sport], ids: ids(sport) })),
  );

  // Where each school is: its football venue's address, else its basketball one.
  const schools: SchoolRow[] = [];
  for (const d of drafts) {
    let home_city: string | null = null;
    let state: string | null = null;
    for (const sport of ['ncaaf', 'ncaamb', 'ncaawb'] as const) {
      if (!d.sports.includes(sport)) continue;
      const season = latestSeason.get(`${sport}:${d.espn_school_id}`)!;
      const year = COLLEGE_LEAGUES[sport].espnSeasonYear === 'end' ? season + 1 : season;
      try {
        const t = await espn.getJson<CoreTeam>(
          `${ESPN_CORE}${COLLEGE_LEAGUES[sport].core}/seasons/${year}/teams/${d.espn_school_id}`,
          Infinity,
        );
        if (!t.venue?.$ref) continue;
        const v = await espn.getJson<CoreVenue>(t.venue.$ref, Infinity);
        home_city = v.address?.city?.trim() || null;
        state = v.address?.state?.trim() || null;
        if (home_city) break;
      } catch (e) {
        log(`${d.short_name}: no ${sport} venue (${(e as Error).message})`);
      }
    }
    schools.push({ ...d, home_city, state });
  }
  const bySchoolId = new Map(schools.map((s) => [s.espn_school_id, s]));

  // Conferences, across sports by key.
  const conferences = new Map<string, ConferenceRow>();
  const teamSeasons: TeamSeasonsFile = {};
  for (const sport of MEMBERSHIP_SPORTS) {
    teamSeasons[sport] = {};
    for (const [season, confs] of membership[sport]) {
      const rows: Array<[string, string | null, string, string | null]> = [];
      const placed = new Set<string>();
      for (const c of confs) {
        const independent = /independent/i.test(c.name);
        const key = independent ? null : conferenceKey(c.name, c.shortName);
        if (key) {
          const row = conferences.get(key) ?? {
            key,
            name: c.name,
            short_name: c.shortName,
            abbreviation: c.abbreviation,
            provider_ids: {},
          };
          const list = (row.provider_ids[sport] ??= []);
          if (!list.includes(c.groupId)) list.push(c.groupId);
          conferences.set(key, row);
        }
        for (const id of c.teamIds) {
          if (placed.has(id))
            throw new Error(`${sport} ${season}: team ${id} is in two conferences`);
          placed.add(id);
          rows.push([id, key, c.level, c.divisions[id] ?? null]);
        }
      }
      teamSeasons[sport]![String(season)] = rows.sort((a, b) => Number(a[0]) - Number(b[0]));
    }
  }

  // Teams: one per school per sport.
  const teams: TeamRow[] = [];
  for (const sport of MEMBERSHIP_SPORTS) {
    const byId = new Map(lists[sport].map((t) => [t.id, t]));
    for (const id of ids(sport)) {
      const t = byId.get(id)!;
      const s = bySchoolId.get(id)!;
      teams.push({
        sport_id: sport,
        provider: providerFor(sport),
        provider_team_id: id,
        school_key: s.key,
        name: t.displayName?.trim() || s.name,
        nickname: s.short_name,
        abbreviation: (t.abbreviation || s.short_name.slice(0, 4)).toUpperCase(),
        city: s.home_city ?? s.state ?? '',
        franchise_id: `${sport}-${id}`,
      });
    }
  }
  // Soccer: a team joins the school whose id its logo carries. Soccer membership by season is
  // session C's (ESPN's soccer has no groups); a soccer team whose school is not Division I in
  // football or basketball is left out here.
  const soccerMisses: Record<string, string[]> = {};
  for (const sport of SOCCER) {
    soccerMisses[sport] = [];
    for (const t of lists[sport]) {
      const schoolId = schoolIdFromLogo(t.logos);
      const s = schoolId ? bySchoolId.get(schoolId) : undefined;
      if (!s) {
        soccerMisses[sport]!.push(t.displayName ?? t.id);
        continue;
      }
      if (!s.sports.includes(sport)) s.sports.push(sport);
      teams.push({
        sport_id: sport,
        provider: providerFor(sport),
        provider_team_id: t.id,
        school_key: s.key,
        name: t.displayName?.trim() || s.name,
        nickname: s.short_name,
        abbreviation: (t.abbreviation || s.short_name.slice(0, 4)).toUpperCase(),
        city: s.home_city ?? s.state ?? '',
        franchise_id: `${sport}-${t.id}`,
      });
    }
  }
  // A school with no colour in basketball or football takes its women's soccer one (real
  // colours; men's soccer carries placeholders).
  for (const s of schools) {
    if (s.color_hex) continue;
    const w = lists.ncaaws.find((t) => schoolIdFromLogo(t.logos) === s.espn_school_id);
    s.color_hex = hex(w?.color);
    s.alternate_color_hex ??= hex(w?.alternateColor);
  }
  for (const s of schools) s.sports.sort();
  teams.sort(
    (a, b) => a.sport_id.localeCompare(b.sport_id) || a.school_key.localeCompare(b.school_key),
  );
  const confRows = [...conferences.values()].sort((a, b) => a.key.localeCompare(b.key));
  log(
    `${schools.length} schools, ${teams.length} teams, ${confRows.length} conferences; soccer teams without a D-I school: men ${soccerMisses.ncaams!.length}, women ${soccerMisses.ncaaws!.length} (${espn.requests} requests)`,
  );
  return { schools, teams, conferences: confRows, teamSeasons, soccerMisses };
}

const json = (v: unknown) => JSON.stringify(v, null, 1) + '\n';

async function main() {
  const write = process.argv.includes('--write');
  const check = process.argv.includes('--check');
  if (write === check) throw new Error('Pass --write or --check');
  const out = await crawl();
  const files: Array<[string, unknown]> = [
    [SEED.conferences, out.conferences],
    [SEED.schools, out.schools],
    [SEED.teams, out.teams],
    [SEED.teamSeasons, out.teamSeasons],
  ];
  if (write) {
    for (const [file, value] of files) await writeFile(file, json(value));
    console.log('wrote', files.map(([f]) => path.relative(REPO, f)).join(', '));
    return;
  }
  let drift = 0;
  for (const [file, value] of files) {
    const have = await readFile(file, 'utf8').catch(() => '');
    if (have !== json(value)) {
      drift++;
      console.log(`DRIFT ${path.relative(REPO, file)}`);
    }
  }
  if (drift) process.exit(1);
  console.log('seed files match ESPN');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
