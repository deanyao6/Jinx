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
import { readSdv } from './sdv.js';
import {
  CONFERENCE_NAME_FIXES,
  buildSchools,
  conferenceKey,
  hex,
  isNotAConference,
  schoolIdOf,
  slugify,
  type SchoolDraft,
} from './schools.js';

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

/**
 * Schools that are Division I in soccer only, so no FBS, FCS or basketball group lists them, by
 * ESPN school id: where they play. The rest of the row comes from the soccer team. Colorado
 * College women's soccer is in the Mountain West (ESPN team 20507); the school is Division III
 * otherwise. Saint Francis (PA) and Mississippi Valley State women stay out: their schools are
 * Division I already under other ids, or not on ESPN's list at all.
 */
export const SOCCER_ONLY_SCHOOLS: Readonly<Record<string, { home_city: string; state: string }>> = {
  '2144': { home_city: 'Colorado Springs', state: 'CO' },
};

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
      const confs = (await espn.conferences(sport, season, season === to)).filter(
        (c) => !isNotAConference(c.name),
      );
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

  // Where each school is: its basketball arena's address first (on campus almost everywhere),
  // then football's. A football stadium is often off campus (UCLA at the Rose Bowl, UConn in
  // East Hartford), and a sport the school stopped playing more than three seasons ago is
  // skipped: Saint Mary's football ended in 2003, and ESPN's venue for it is in Kansas (session
  // I's finding, 2026-11-29). Schools whose two cities differ are printed for a look.
  const schools: SchoolRow[] = [];
  const differ: string[] = [];
  const CURRENT = Math.max(...Object.values(SEASONS).map((x) => x.to));
  for (const d of drafts) {
    const found: Partial<Record<string, { city: string | null; state: string | null }>> = {};
    for (const sport of ['ncaamb', 'ncaawb', 'ncaaf'] as const) {
      if (!d.sports.includes(sport)) continue;
      // The team's own id: a school ESPN numbers twice (SCHOOL_ID_ALIASES) has another in one sport.
      const teamIdHere =
        [...ids(sport)].find((id) => schoolIdOf(id) === d.espn_school_id) ?? d.espn_school_id;
      const season = latestSeason.get(`${sport}:${teamIdHere}`)!;
      const year = COLLEGE_LEAGUES[sport].espnSeasonYear === 'end' ? season + 1 : season;
      try {
        const t = await espn.getJson<CoreTeam>(
          `${ESPN_CORE}${COLLEGE_LEAGUES[sport].core}/seasons/${year}/teams/${teamIdHere}`,
          Infinity,
        );
        if (!t.venue?.$ref) continue;
        const v = await espn.getJson<CoreVenue>(t.venue.$ref, Infinity);
        const city = v.address?.city?.trim() || null;
        if (city) found[sport] = { city, state: v.address?.state?.trim() || null };
        if (city && CURRENT - season > 3) found[sport] = { ...found[sport]!, stale: true } as never;
      } catch (e) {
        log(`${d.short_name}: no ${sport} venue (${(e as Error).message})`);
      }
    }
    const fresh = (k: string) => found[k] && !(found[k] as { stale?: boolean }).stale;
    const pick =
      ['ncaamb', 'ncaawb', 'ncaaf'].map((k) => (fresh(k) ? found[k] : undefined)).find(Boolean) ??
      ['ncaamb', 'ncaawb', 'ncaaf'].map((k) => found[k]).find(Boolean);
    const bb = found['ncaamb'] ?? found['ncaawb'];
    const fb = found['ncaaf'];
    if (bb && fb && (bb.city !== fb.city || bb.state !== fb.state))
      differ.push(
        `${d.short_name}: basketball ${bb.city}, ${bb.state}; football ${fb.city}, ${fb.state}`,
      );
    schools.push({ ...d, home_city: pick?.city ?? null, state: pick?.state ?? null });
  }
  log(
    `schools whose basketball and football cities differ (${differ.length}; home is basketball's):`,
  );
  for (const line of differ) log(`  ${line}`);
  const bySchoolId = new Map(schools.map((s) => [s.espn_school_id, s]));

  // Conferences, across sports by key.
  const conferences = new Map<string, ConferenceRow>();
  const teamSeasons: TeamSeasonsFile = {};
  for (const sport of MEMBERSHIP_SPORTS) {
    teamSeasons[sport] = {};
    for (const [season, confs] of membership[sport]) {
      const rows: Array<[string, string | null, string, string | null]> = [];
      const placed = new Set<string>();
      for (const raw of confs) {
        const c = { ...raw, ...CONFERENCE_NAME_FIXES[`${sport}:${raw.groupId}`] };
        const independent = /independent/i.test(c.name);
        const key = independent ? null : conferenceKey(c.name);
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

  // Football's division per season comes from sportsdataverse's cfb_schedules (CFBD) where it
  // has one: ESPN's core API files the WAC, an FBS conference through 2012, under FCS for
  // 2002 to 2012 (crosscheck.ts found it; docs/verification.md).
  let divisionFixes = 0;
  for (const [season, rows] of Object.entries(teamSeasons['ncaaf']!)) {
    let games;
    try {
      games = await readSdv('cfb_schedules', Number(season));
    } catch {
      continue;
    }
    const div = new Map<string, Map<string, number>>();
    for (const g of games)
      for (const [id, d] of [
        [g.homeId, g.homeDivision],
        [g.awayId, g.awayDivision],
      ] as const) {
        if (d !== 'fbs' && d !== 'fcs') continue;
        const m = div.get(id) ?? new Map<string, number>();
        m.set(d, (m.get(d) ?? 0) + 1);
        div.set(id, m);
      }
    for (const row of rows) {
      const votes = div.get(row[0]);
      if (!votes) continue;
      const best = [...votes].sort((a, b) => b[1] - a[1])[0]![0];
      if (best !== row[2]) {
        row[2] = best;
        divisionFixes++;
      }
    }
  }
  log(
    `football divisions taken from sportsdataverse where ESPN's core API disagreed: ${divisionFixes}`,
  );

  // Teams: one per school per sport.
  const teams: TeamRow[] = [];
  for (const sport of MEMBERSHIP_SPORTS) {
    const byId = new Map(lists[sport].map((t) => [t.id, t]));
    for (const id of ids(sport)) {
      const t = byId.get(id)!;
      const s = bySchoolId.get(schoolIdOf(id))!;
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
      let s = schoolId ? bySchoolId.get(schoolId) : undefined;
      const soccerOnly = schoolId ? SOCCER_ONLY_SCHOOLS[schoolId] : undefined;
      if (!s && schoolId && soccerOnly && t.location) {
        const place = t.location.trim();
        const display = t.displayName?.trim() || place;
        // ESPN's soccer `name` repeats the place ("Colorado College"); the mascot is the rest
        // of the display name ("Colorado College Tigers").
        const mascot = display.startsWith(`${place} `) ? display.slice(place.length + 1) : null;
        s = {
          key: slugify(place),
          espn_school_id: schoolId,
          short_name: place,
          name: display,
          espn_location: place,
          mascot,
          color_hex: hex(t.color),
          alternate_color_hex: hex(t.alternateColor),
          sports: [],
          ...soccerOnly,
        };
        schools.push(s);
        bySchoolId.set(schoolId, s);
      }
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
  schools.sort(
    (a, b) => a.key.localeCompare(b.key) || a.espn_school_id.localeCompare(b.espn_school_id),
  );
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
/** One row per line: about a fifth of the pretty-printed size, and a diff shows the row that moved. */
const seasonsJson = (v: TeamSeasonsFile) =>
  '{\n' +
  Object.entries(v)
    .map(
      ([sport, bySeason]) =>
        ` ${JSON.stringify(sport)}: {\n` +
        Object.entries(bySeason)
          .map(
            ([season, rows]) =>
              `  ${JSON.stringify(season)}: [\n${rows.map((r) => '   ' + JSON.stringify(r)).join(',\n')}\n  ]`,
          )
          .join(',\n') +
        '\n }',
    )
    .join(',\n') +
  '\n}\n';

async function main() {
  const write = process.argv.includes('--write');
  const check = process.argv.includes('--check');
  if (write === check) throw new Error('Pass --write or --check');
  const out = await crawl();
  const files: Array<[string, string]> = [
    [SEED.conferences, json(out.conferences)],
    [SEED.schools, json(out.schools)],
    [SEED.teams, json(out.teams)],
    [SEED.teamSeasons, seasonsJson(out.teamSeasons)],
  ];
  if (write) {
    for (const [file, text] of files) await writeFile(file, text);
    console.log('wrote', files.map(([f]) => path.relative(REPO, f)).join(', '));
    return;
  }
  let drift = 0;
  for (const [file, text] of files) {
    const have = await readFile(file, 'utf8').catch(() => '');
    if (have !== text) {
      drift++;
      console.log(`DRIFT ${path.relative(REPO, file)}`);
    }
  }
  if (drift) process.exit(1);
  console.log('seed files match ESPN');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
