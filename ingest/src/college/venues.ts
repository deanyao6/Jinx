/**
 * College venues, step one of two (session F, step 5): collect every venue a college game since
 * 2016 used, with ESPN's name and address and what played there. Step two,
 * `seed/scripts/college_venues.py`, geocodes them and writes seed/college_venues.json.
 *
 *   npx tsx ingest/src/college/venues.ts [--from 2016] [--to 2026]
 *
 * Sources: sportsdataverse cfb_schedules (football: ids and names; the address comes from ESPN's
 * core venue resource) and the basketball schedules (ids, names and addresses), and ESPN's
 * soccer boards one day at a time (no sportsdataverse tag carries soccer). A game counts when a
 * Division I team (seed/college_teams.json) is on either side.
 *
 * ESPN numbers venues per sport (docs/verification.md, "ESPN venue ids are per sport"), so ids
 * are kept per namespace: football, basketball (the NBA's `espn_venue_ids`) and soccer (MLS's
 * `espn_soccer_venue_ids`).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESPN_CORE, type CollegeSport } from '@jinx/core';

import { espnCollege } from './espn.js';
import { readSdv } from './sdv.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
export const COLLECTED = path.resolve(HERE, '../../.cache/college-venues/collected.json');

export type VenueNamespace = 'football' | 'basketball' | 'soccer';
export const NAMESPACE: Readonly<Record<CollegeSport, VenueNamespace>> = {
  ncaaf: 'football',
  ncaamb: 'basketball',
  ncaawb: 'basketball',
  ncaams: 'soccer',
  ncaaws: 'soccer',
};

export interface CollectedVenue {
  namespace: VenueNamespace;
  espn_venue_id: string;
  name: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  country: string | null;
  sports: CollegeSport[];
  games: number;
  /** Games where this venue was a team's home (not neutral): the teams' ESPN ids, by sport. */
  home_of: Record<string, string[]>;
  first_season: number;
  last_season: number;
}

type Acc = Map<string, CollectedVenue>;

export function addGame(
  acc: Acc,
  g: {
    sport: CollegeSport;
    season: number;
    venueId: string | null;
    name: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
    country?: string | null;
    neutral: boolean | null;
    homeId: string;
  },
): void {
  if (!g.venueId || !g.name) return;
  const namespace = NAMESPACE[g.sport];
  const key = `${namespace}:${g.venueId}`;
  const v =
    acc.get(key) ??
    ({
      namespace,
      espn_venue_id: g.venueId,
      name: g.name.trim(),
      city: g.city ?? null,
      state: g.state ?? null,
      zip: g.zip ?? null,
      country: g.country ?? null,
      sports: [],
      games: 0,
      home_of: {},
      first_season: g.season,
      last_season: g.season,
    } satisfies CollectedVenue);
  v.games++;
  if (!v.sports.includes(g.sport)) v.sports.push(g.sport);
  v.first_season = Math.min(v.first_season, g.season);
  // The latest name and address win: venues are renamed for sponsors.
  if (g.season >= v.last_season) {
    v.name = g.name.trim();
    v.city = g.city ?? v.city;
    v.state = g.state ?? v.state;
    v.zip = g.zip ?? v.zip;
    v.country = g.country ?? v.country;
  }
  v.last_season = Math.max(v.last_season, g.season);
  if (!g.neutral) {
    const list = (v.home_of[g.sport] ??= []);
    if (!list.includes(g.homeId)) list.push(g.homeId);
  }
  acc.set(key, v);
}

interface CoreVenue {
  fullName?: string;
  address?: { city?: string; state?: string; zipCode?: string; country?: string };
}
interface TeamRow {
  sport_id: CollegeSport;
  provider_team_id: string;
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}

/** Soccer seasons run from August to the College Cup in December. */
function* soccerDays(season: number, today: Date): Generator<string> {
  for (
    let d = new Date(Date.UTC(season, 7, 1));
    d <= new Date(Date.UTC(season, 11, 20)) && d <= today;
    d.setUTCDate(d.getUTCDate() + 1)
  )
    yield d.toISOString().slice(0, 10).replace(/-/g, '');
}

async function main() {
  const from = arg('from', 2016);
  const to = arg('to', 2026);
  const teams = JSON.parse(
    await readFile(path.join(REPO, 'seed/college_teams.json'), 'utf8'),
  ) as TeamRow[];
  const d1 = new Set(teams.map((t) => `${t.sport_id}:${t.provider_team_id}`));
  const isD1 = (sport: CollegeSport, a: string, b: string) =>
    d1.has(`${sport}:${a}`) || d1.has(`${sport}:${b}`);
  const espn = espnCollege();
  const acc: Acc = new Map();
  const log = (s: string) => console.log(s);

  for (let season = from; season <= to; season++) {
    const fb = await readSdv('cfb_schedules', season, { log });
    let n = 0;
    for (const g of fb) {
      if (!isD1('ncaaf', g.homeId, g.awayId)) continue;
      n++;
      addGame(acc, {
        sport: 'ncaaf',
        season,
        venueId: g.venueId,
        name: g.venue,
        neutral: g.neutralSite,
        homeId: g.homeId,
      });
    }
    log(`ncaaf ${season}: ${n} games with a D-I side`);
    for (const [sport, tag] of [
      ['ncaamb', 'mbb_schedules'],
      ['ncaawb', 'wbb_schedules'],
    ] as const) {
      let rows;
      try {
        rows = await readSdv(tag, season, { log });
      } catch (e) {
        log(`${sport} ${season}: ${(e as Error).message}`);
        continue;
      }
      let m = 0;
      for (const g of rows) {
        if (!isD1(sport, g.homeId, g.awayId)) continue;
        m++;
        addGame(acc, {
          sport,
          season,
          venueId: g.venueId,
          name: g.venueName,
          city: g.venueCity,
          state: g.venueState,
          neutral: g.neutralSite,
          homeId: g.homeId,
        });
      }
      log(`${sport} ${season}: ${m} games with a D-I side`);
    }
    for (const sport of ['ncaams', 'ncaaws'] as const) {
      let m = 0;
      for (const day of soccerDays(season, new Date())) {
        const board = await espn.scoreboard(sport, day, season < to ? Infinity : 0);
        for (const e of board.events) {
          const c = e.competitions[0];
          if (!c) continue;
          const home = c.competitors.find((x) => x.homeAway === 'home');
          const away = c.competitors.find((x) => x.homeAway === 'away');
          if (!home || !away || !isD1(sport, home.id, away.id)) continue;
          m++;
          addGame(acc, {
            sport,
            season,
            venueId: c.venue?.id ?? null,
            name: c.venue?.fullName ?? null,
            city: c.venue?.address?.city ?? null,
            state: c.venue?.address?.state ?? null,
            zip: c.venue?.address?.zipCode ?? null,
            country: c.venue?.address?.country ?? null,
            neutral: c.neutralSite ?? null,
            homeId: home.id,
          });
        }
      }
      log(`${sport} ${season}: ${m} games with a D-I side (${espn.requests} ESPN requests)`);
    }
  }

  // Football rows carry no address: ESPN's core venue resource has it.
  for (const v of acc.values()) {
    if (v.namespace !== 'football' || v.city) continue;
    try {
      const core = await espn.getJson<CoreVenue>(
        `${ESPN_CORE}football/leagues/college-football/venues/${v.espn_venue_id}`,
        Infinity,
      );
      v.city = core.address?.city ?? null;
      v.state = core.address?.state ?? null;
      v.zip = core.address?.zipCode ?? null;
      v.country = core.address?.country ?? null;
    } catch (e) {
      log(`football venue ${v.espn_venue_id} ${v.name}: ${(e as Error).message}`);
    }
  }

  const out = [...acc.values()].sort(
    (a, b) =>
      a.namespace.localeCompare(b.namespace) || Number(a.espn_venue_id) - Number(b.espn_venue_id),
  );
  await mkdir(path.dirname(COLLECTED), { recursive: true });
  await writeFile(COLLECTED, JSON.stringify(out, null, 1));
  const by = (ns: string) => out.filter((v) => v.namespace === ns).length;
  log(
    `${out.length} venues: football ${by('football')}, basketball ${by('basketball')}, soccer ${by('soccer')}; no address: ${out.filter((v) => !v.city).length}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
