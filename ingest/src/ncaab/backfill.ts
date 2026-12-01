/**
 * College basketball schedules and finals, men's and women's Division I
 * (docs/prompts/college/02_basketball.md).
 *
 *   node --import tsx ingest/src/ncaab/backfill.ts --sport ncaamb --from 2005 --to 2026 [--force]
 *   node --import tsx ingest/src/ncaab/backfill.ts --sport ncaawb --recent 3 --ahead 14   # ESPN only
 *   node scripts/ncaab-local.mjs --from 2005 --max-mb 400                               # local, guarded
 *
 * History is sportsdataverse's season file (every division), kept to games with a Division I
 * side that season (`team_seasons`). The daily job reads ESPN's Division I board. The two
 * sources never share a write batch. Schedules never fetch detail (SPEC 4.7).
 *
 * - A non-Division I opponent is kept with an inactive `teams` row and no school (outsideTeamRow).
 * - Venues resolve through ESPN's basketball venue ids (`venueLookup` is the sport); an id the
 *   venues seed does not hold is left null and counted.
 * - The season's format is checked per game (historyPeriodsVerdict): `played_contradicts`
 *   stops the season before anything is written; `format_disagrees` is counted.
 * - A final level on points is a feed error: refused, counted, not stored.
 */
import {
  NCAAB_SPORTS,
  assertNoTie,
  ncaabEventToGame,
  outsideTeamRow,
  type CanonicalGame,
  type CollegeEspnEvent,
  type NcaabSport,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { readSdv, type SdvCbbGame } from '../college/sdv.js';
import {
  createDb,
  getProgress,
  loadTeamMap,
  loadVenueMaps,
  selectAll,
  setProgress,
  upsertRows,
  type Db,
  type VenueMaps,
} from '../db.js';
import { upsertGames } from '../games.js';
import {
  divisionOneRows,
  historyGame,
  historyPeriodsVerdict,
  ncaabSeasonOf,
  outsideSides,
} from './history.js';

const FIRST_SEASON = 2005;
const TAG = { ncaamb: 'mbb_schedules', ncaawb: 'wbb_schedules' } as const;

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}
function num(name: string): number | null {
  const v = arg(name);
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error(`--${name} needs a whole number`);
  return n;
}
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

class Writer {
  teamMap = new Map<string, string>();
  /** teams.id -> ESPN id, for reading team_seasons. */
  providerId = new Map<string, string>();
  taken = new Set<string>();
  venueMaps!: VenueMaps;
  conferenceNames: string[] = [];
  unmappedVenues = new Map<string, { name: string | null; games: number }>();
  newTeams = 0;
  constructor(
    readonly db: Db,
    readonly sport: NcaabSport,
  ) {}

  get provider() {
    return `espn_${this.sport}`;
  }

  async load(): Promise<void> {
    const teams = await selectAll<{ id: string; provider_team_id: string; abbreviation: string }>(
      this.db,
      'teams',
      'id, provider_team_id, abbreviation',
      (q) => q.eq('sport_id', this.sport).order('id'),
    );
    this.teamMap = await loadTeamMap(this.db, this.provider);
    this.providerId = new Map(teams.map((t) => [t.id, t.provider_team_id]));
    this.taken = new Set(teams.map((t) => t.abbreviation));
    this.venueMaps = await loadVenueMaps(this.db);
    const conferences = await selectAll<{ name: string; short_name: string | null }>(
      this.db,
      'conferences',
      'name, short_name',
    );
    this.conferenceNames = conferences.flatMap((c) => [c.name, c.short_name ?? ''].filter(Boolean));
  }

  /** ESPN ids of the sport's Division I teams that season. */
  async divisionOne(season: number): Promise<Set<string>> {
    // team_seasons has no id: (team_id, season) is its key, and team_id alone within one season.
    const rows = await selectAll<{ team_id: string }>(this.db, 'team_seasons', 'team_id', {
      filter: (q) => q.eq('season', season).eq('division_level', 'd1'),
      order: 'team_id',
    });
    const out = new Set<string>();
    for (const r of rows) {
      const id = this.providerId.get(r.team_id);
      if (id) out.add(id);
    }
    return out;
  }

  async ensureTeams(
    sides: Array<{
      id: string;
      location?: string;
      displayName?: string;
      abbreviation?: string;
      venue?: { address?: { city?: string } };
    }>,
  ): Promise<void> {
    if (sides.length === 0) return;
    const rows = sides.map((s) => {
      const row = outsideTeamRow(this.sport, s, this.taken);
      this.taken.add(row.abbreviation);
      // `school_key` is the seed's spelling; an outside team simply has no school.
      const { school_key: _none, ...teamRow } = row;
      return teamRow;
    });
    await upsertRows(this.db, 'teams', rows, 'provider,provider_team_id');
    this.newTeams += rows.length;
    this.teamMap = await loadTeamMap(this.db, this.provider);
  }

  async write(games: CanonicalGame[]): Promise<void> {
    for (const g of games) {
      const id = g.providerVenueId;
      if (id && !this.venueMaps.byEspnVenueId.has(id)) {
        const seen = this.unmappedVenues.get(id) ?? { name: g.venueName, games: 0 };
        seen.games += 1;
        this.unmappedVenues.set(id, seen);
      }
    }
    for (let i = 0; i < games.length; i += 500)
      await upsertGames(this.db, games.slice(i, i + 500), {
        teamMap: this.teamMap,
        venueMaps: this.venueMaps,
        venueLookup: this.sport,
      });
  }

  /** Recent finals refresh records and flip Going entries. */
  async settle(games: CanonicalGame[], sinceMs: number): Promise<number> {
    const recent = games.filter(
      (g) => g.status === 'final' && Date.parse(g.scheduledStart) >= sinceMs,
    );
    for (const g of recent) {
      const { data, error } = await this.db
        .from('games')
        .select('id')
        .eq('provider', this.provider)
        .eq('provider_game_id', g.providerGameId)
        .single();
      if (error || !data) throw new Error(error?.message ?? `missing ${g.providerGameId}`);
      const { error: rpc } = await this.db.rpc('process_game_final', {
        p_game_id: (data as { id: string }).id,
      });
      if (rpc) throw new Error(rpc.message);
    }
    return recent.length;
  }
}

/** Games that are not refused: a final level on points never reaches the table. */
function refuseTies(games: CanonicalGame[]): { games: CanonicalGame[]; ties: string[] } {
  const ties: string[] = [];
  const kept = games.filter((g) => {
    try {
      assertNoTie(g);
      return true;
    } catch {
      ties.push(g.providerGameId);
      return false;
    }
  });
  return { games: kept, ties };
}

/** ESPN's board keys a day by the Eastern date. */
const easternYmd = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
    .format(new Date(iso))
    .replace(/-/g, '');

async function fromEspnBoard(
  w: Writer,
  ids: readonly string[],
  built: readonly CanonicalGame[],
): Promise<CanonicalGame[]> {
  if (ids.length === 0) return [];
  const want = built.filter((g) => ids.includes(g.providerGameId));
  const client = espnCollege();
  const out: CanonicalGame[] = [];
  for (const day of new Set(want.map((g) => easternYmd(g.scheduledStart)))) {
    // A past day is cached for good.
    const board = await client.scoreboard(w.sport, day, Number.POSITIVE_INFINITY);
    for (const e of board.events) {
      if (!ids.includes(e.id)) continue;
      const g = ncaabEventToGame(w.sport, e, { conferenceNames: w.conferenceNames });
      if (refuseTies([g]).games.length === 1) out.push(g);
    }
  }
  return out;
}

async function season(w: Writer, year: number): Promise<Record<string, unknown>> {
  const divisionOne = await w.divisionOne(year);
  if (divisionOne.size === 0) throw new Error(`${w.sport} ${year}: no Division I team seasons`);
  const all: SdvCbbGame[] = await readSdv(TAG[w.sport], year);
  const rows = divisionOneRows(all, divisionOne);

  const verdicts = { agree: 0, format_disagrees: 0, played_contradicts: 0 };
  const contradicted: string[] = [];
  for (const r of rows) {
    const v = historyPeriodsVerdict(w.sport, r);
    verdicts[v] += 1;
    if (v === 'played_contradicts') contradicted.push(r.gameId);
  }
  if (contradicted.length > 0)
    throw new Error(
      `${w.sport} ${year}: ${contradicted.length} games played a different format than the season table (${contradicted.slice(0, 10).join(', ')})`,
    );

  await w.ensureTeams(outsideSides(rows, w.teamMap));
  const built = rows
    .map((r) => historyGame(w.sport, r, w.conferenceNames))
    .filter((g): g is CanonicalGame => g != null);
  const refused = refuseTies(built);
  // A file "final" level on points is a gap in the file (18 women's games on 2017-01-07 read
  // 0-0): the game's own ESPN event, from that day's board, replaces it when it is not level.
  const fromBoard = await fromEspnBoard(w, refused.ties, built);
  const games = [...refused.games, ...fromBoard];
  const ties = refused.ties.filter((id) => !fromBoard.some((g) => g.providerGameId === id));
  await w.write(games);
  return {
    file_rows: all.length,
    games: games.length,
    no_date: rows.length - built.length,
    tie_refused: ties.length,
    tie_from_espn: fromBoard.length,
    finals: games.filter((g) => g.status === 'final').length,
    scheduled: games.filter((g) => g.status === 'scheduled').length,
    cancelled: games.filter((g) => g.status === 'cancelled' || g.status === 'postponed').length,
    postseason: games.filter((g) => g.gameType === 'postseason').length,
    national_tournament: games.filter((g) => g.homeSeed != null).length,
    neutral: games.filter((g) => g.isNeutralSite).length,
    ranked: games.filter((g) => g.homeRank != null || g.awayRank != null).length,
    no_venue: games.filter((g) => !g.providerVenueId).length,
    format_disagrees: verdicts.format_disagrees,
    source: 'sportsdataverse',
  };
}

/** The daily job: ESPN's Division I board for the last few days and the coming weeks. */
async function recent(w: Writer, back: number, ahead: number, today: Date): Promise<void> {
  const client = espnCollege();
  const events = new Map<string, CollegeEspnEvent>();
  let days = 0;
  for (let d = -back; d <= ahead; d++, days++)
    for (const e of (
      await client.scoreboard(w.sport, ymd(new Date(today.getTime() + d * 86_400_000)), 0)
    ).events)
      events.set(e.id, e);
  const sides = new Map<
    string,
    CollegeEspnEvent['competitions'][number]['competitors'][number]['team']
  >();
  for (const e of events.values())
    for (const c of e.competitions[0]?.competitors ?? [])
      if (!w.teamMap.has(c.team.id)) sides.set(c.team.id, c.team);
  await w.ensureTeams([...sides.values()]);
  const { games, ties } = refuseTies(
    [...events.values()].map((e) =>
      ncaabEventToGame(w.sport, e, { conferenceNames: w.conferenceNames }),
    ),
  );
  await w.write(games);
  const settled = await w.settle(games, today.getTime() - (back + 1) * 86_400_000);
  console.log(
    `${w.sport} recent: ${JSON.stringify({ days, games: games.length, finals: games.filter((g) => g.status === 'final').length, tie_refused: ties.length, settled })}`,
  );
}

async function run(db: Db, sport: NcaabSport, today: Date): Promise<void> {
  const w = new Writer(db, sport);
  await w.load();
  if (w.teamMap.size === 0)
    throw new Error(`no ${sport} teams: load the college reference data first`);
  const back = num('recent');
  if (back != null) {
    await recent(w, back, num('ahead') ?? 14, today);
  } else {
    const to = num('to') ?? ncaabSeasonOf(today);
    const from = num('from') ?? to;
    if (from < FIRST_SEASON || from > to)
      throw new Error(`--from must be ${FIRST_SEASON} or later and not after --to`);
    const force = process.argv.includes('--force');
    const job = `${sport}_schedule`;
    for (let year = from; year <= to; year++) {
      const key = String(year);
      // A finished season is done once; the current one always refreshes.
      if (!force && year < ncaabSeasonOf(today) && (await getProgress(db, job, key)) === 'done') {
        console.log(`${sport} ${key}: done already`);
        continue;
      }
      await setProgress(db, job, key, 'running');
      try {
        const report = await season(w, year);
        await setProgress(db, job, key, 'done', report);
        console.log(`${sport} ${key}: ${JSON.stringify(report)}`);
      } catch (e) {
        await setProgress(db, job, key, 'failed', { error: String(e) });
        throw e;
      }
    }
  }
  const venues = [...w.unmappedVenues.entries()].sort((a, b) => b[1].games - a[1].games);
  console.log(
    `${sport}: new teams without a school: ${w.newTeams}; ESPN venues not in the seed: ${venues.length} (${venues.reduce((t, [, v]) => t + v.games, 0)} games)`,
  );
  for (const [id, v] of venues.slice(0, 20))
    console.log(`  venue ${id} ${v.name ?? ''}: ${v.games}`);
}

async function main(): Promise<void> {
  const only = arg('sport');
  if (only != null && !(NCAAB_SPORTS as readonly string[]).includes(only))
    throw new Error(`--sport is ncaamb or ncaawb, not ${only}`);
  const db = createDb();
  const today = new Date();
  for (const sport of only ? [only as NcaabSport] : NCAAB_SPORTS) await run(db, sport, today);
}

const isEntrypoint =
  process.argv[1] != null && /[\\/]ncaab[\\/]backfill\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
