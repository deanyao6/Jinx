/**
 * College football schedules and finals, FBS and FCS (docs/prompts/college/01_football.md).
 *
 *   npx tsx ingest/src/ncaaf/backfill.ts --from 2002 --to 2026 [--force]   # bulk history, resumable
 *   npx tsx ingest/src/ncaaf/backfill.ts --recent 3 --ahead 14            # the daily job: ESPN only
 *
 * Bulk history is sportsdataverse's cfb_schedules, one file a season. ESPN's scoreboard fills
 * what that file lacks, one cached request per game day and group:
 *   - 2001 and 2002 hold no game between two FCS teams, so those seasons are read from ESPN whole;
 *   - a game without a venue id (56 to 286 a season before 2014) or a postseason game without
 *     a note takes them from its ESPN event;
 *   - the current season's last days and coming weeks, because the file updates once a day.
 * Schedules never fetch detail (SPEC 4.7) and never overwrite a detailed `final_at`.
 *
 * An opponent from below Division I is kept (the fan was there): it gets a `teams` row with no
 * school, so no favorite and no community. A venue ESPN names that the seed does not hold is
 * left null and counted, for the venue pass (seed/scripts/college_venues.py).
 */
import {
  NCAAF_PROVIDER,
  NcaafTieError,
  parseNcaafEvent,
  type CollegeEspnEvent,
  type NcaafGame,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import {
  createDb,
  getProgress,
  loadTeamMap,
  loadVenueMaps,
  setProgress,
  upsertRows,
  type Db,
} from '../db.js';
import { upsertGames } from '../games.js';
import { gameDays, missingTeams, needsEspn, uniqueAbbreviations, type NewTeam } from './plan.js';
import { readSdvFootball, type SdvFootballRow } from './schedule.js';

const FIRST_SEASON = 2002;
/** Seasons the bulk file cannot be trusted to hold whole (no FCS games). */
const ESPN_ONLY_THROUGH = 2002;
const FOREVER = Number.POSITIVE_INFINITY;

function num(name: string): number | null {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = Number(process.argv[i + 1]);
  if (!Number.isInteger(v)) throw new Error(`--${name} needs a whole number`);
  return v;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

/** The season a date belongs to: January belongs to the season that started the autumn before. */
export function seasonOf(date: Date): number {
  return date.getUTCMonth() < 6 ? date.getUTCFullYear() - 1 : date.getUTCFullYear();
}

class Writer {
  teamMap = new Map<string, string>();
  venueMaps!: Awaited<ReturnType<typeof loadVenueMaps>>;
  unmappedVenues = new Map<string, { name: string | null; games: number }>();
  newTeams = 0;
  constructor(readonly db: Db) {}

  async load(): Promise<void> {
    this.teamMap = await loadTeamMap(this.db, NCAAF_PROVIDER);
    this.venueMaps = await loadVenueMaps(this.db);
  }

  async ensureTeams(teams: NewTeam[]): Promise<void> {
    if (teams.length === 0) return;
    // Famous games and tickets find a team by its abbreviation within the sport, so a new
    // opponent never takes one a school already has: it carries its ESPN id instead.
    const { data, error } = await this.db
      .from('teams')
      .select('abbreviation')
      .eq('sport_id', 'ncaaf')
      .limit(5000);
    if (error) throw new Error(`teams: ${error.message}`);
    const taken = new Set(((data ?? []) as { abbreviation: string }[]).map((t) => t.abbreviation));
    teams = uniqueAbbreviations(teams, taken);
    await upsertRows(
      this.db,
      'teams',
      teams.map((t) => ({
        sport_id: 'ncaaf',
        name: t.name,
        nickname: t.name,
        city: '',
        abbreviation: t.abbreviation,
        active: true,
        provider: NCAAF_PROVIDER,
        provider_team_id: t.id,
        franchise_id: `ncaaf-${t.id}`,
      })),
      'provider,provider_team_id',
    );
    this.newTeams += teams.length;
    this.teamMap = await loadTeamMap(this.db, NCAAF_PROVIDER);
  }

  /** One source per call: a batch never mixes bulk rows and scoreboard rows (rows.ts). */
  async write(games: NcaafGame[]): Promise<void> {
    for (const g of games) {
      const id = g.providerVenueId?.startsWith('espn:') ? g.providerVenueId.slice(5) : null;
      if (id && !this.venueMaps.byEspnFootballVenueId.has(id)) {
        const seen = this.unmappedVenues.get(id) ?? { name: g.venueName, games: 0 };
        seen.games += 1;
        this.unmappedVenues.set(id, seen);
      }
    }
    for (let i = 0; i < games.length; i += 500)
      await upsertGames(this.db, games.slice(i, i + 500), {
        teamMap: this.teamMap,
        venueMaps: this.venueMaps,
        venueLookup: 'ncaaf',
      });
  }

  /** Recent finals refresh records and flip Going entries; history has nobody waiting on it. */
  async settle(games: NcaafGame[], sinceMs: number): Promise<number> {
    const recent = games.filter(
      (g) => g.status === 'final' && Date.parse(g.scheduledStart) >= sinceMs,
    );
    for (const g of recent) {
      const { data, error } = await this.db
        .from('games')
        .select('id')
        .eq('provider', NCAAF_PROVIDER)
        .eq('provider_game_id', g.providerGameId)
        .single();
      if (error || !data) throw new Error(error?.message ?? `missing ${g.providerGameId}`);
      const { error: rpc } = await this.db.rpc('process_game_final', {
        p_game_id: (data as { id: string }).id,
      });
      if (rpc && !rpc.message.includes('does not exist')) throw new Error(rpc.message);
    }
    return recent.length;
  }
}

/** ESPN's events for a set of days, by event id. Past days are cached for good. */
async function espnDays(
  days: string[],
  ttl: (day: string) => number,
): Promise<Map<string, CollegeEspnEvent>> {
  const client = espnCollege();
  const out = new Map<string, CollegeEspnEvent>();
  for (const day of days)
    for (const e of (await client.scoreboard('ncaaf', day, ttl(day))).events) out.set(e.id, e);
  return out;
}

function parseEvents(events: Iterable<CollegeEspnEvent>, season: number | null) {
  const games: NcaafGame[] = [];
  const cancelledTies: string[] = [];
  for (const e of events) {
    if (season != null && e.season?.year !== season) continue;
    try {
      games.push(parseNcaafEvent(e));
    } catch (err) {
      // A "final" level at 0-0 is a cancelled game on ESPN's board too; anything else stops the run.
      if (err instanceof NcaafTieError && err.score === 0) cancelledTies.push(e.id);
      else throw err;
    }
  }
  return { games, cancelledTies };
}

async function season(w: Writer, year: number, today: Date): Promise<Record<string, unknown>> {
  const current = year >= seasonOf(today);
  const sdv: SdvFootballRow[] = year > ESPN_ONLY_THROUGH ? await readSdvFootball(year) : [];
  await w.ensureTeams(missingTeams(sdv, w.teamMap));

  // What the file lacks comes from the game's own ESPN event.
  const want = sdv.filter((r) => needsEspn(r.game));
  const days =
    year <= ESPN_ONLY_THROUGH
      ? gameDays(year)
      : [...new Set(want.flatMap((r) => aroundUtc(r.game.scheduledStart)))];
  const todayYmd = ymd(today);
  const events = await espnDays(days, (d) => (d < todayYmd ? FOREVER : 0));
  let filledVenues = 0;
  let filledNotes = 0;
  for (const r of want) {
    const e = events.get(r.game.providerGameId);
    if (!e) continue;
    const fromEspn = safeParse(e);
    if (!fromEspn) continue;
    if (!r.game.providerVenueId && fromEspn.providerVenueId) {
      r.game.providerVenueId = fromEspn.providerVenueId;
      r.game.venueName = fromEspn.venueName;
      filledVenues += 1;
    }
    if (r.game.gameType === 'postseason' && !r.game.postseasonNote && fromEspn.postseasonNote) {
      r.game.postseasonNote = fromEspn.postseasonNote ?? null;
      r.game.postseasonRound = fromEspn.postseasonRound ?? null;
      filledNotes += 1;
    }
  }
  const bulk = sdv.map((r) => r.game);
  await w.write(bulk);

  // Whole seasons the file does not hold, as ESPN lists them.
  let espnGames: NcaafGame[] = [];
  let cancelledTies: string[] = [];
  if (year <= ESPN_ONLY_THROUGH) {
    const parsed = parseEvents(events.values(), year);
    espnGames = parsed.games;
    cancelledTies = parsed.cancelledTies;
    await w.ensureTeams(missingTeams(espnTeams(events.values(), year), w.teamMap));
    await w.write(espnGames);
  }
  const all = [...bulk, ...espnGames];
  const settled = current ? await w.settle(all, today.getTime() - 14 * 86_400_000) : 0;
  return {
    games: all.length,
    finals: all.filter((g) => g.status === 'final').length,
    cancelled: all.filter((g) => g.status === 'cancelled').length + cancelledTies.length,
    scheduled: all.filter((g) => g.status === 'scheduled').length,
    postseason: all.filter((g) => g.gameType === 'postseason').length,
    neutral: all.filter((g) => g.isNeutralSite).length,
    ranked: all.filter((g) => g.homeRank != null || g.awayRank != null).length,
    no_venue: all.filter((g) => !g.providerVenueId).length,
    venues_from_espn: filledVenues,
    notes_from_espn: filledNotes,
    unnamed_postseason: all.filter((g) => g.gameType === 'postseason' && !g.postseasonNote).length,
    source: year <= ESPN_ONLY_THROUGH ? 'espn' : 'sportsdataverse',
    settled,
  };
}

function safeParse(e: CollegeEspnEvent): NcaafGame | null {
  try {
    return parseNcaafEvent(e);
  } catch (err) {
    if (err instanceof NcaafTieError) return null;
    throw err;
  }
}

/** The UTC day of a kickoff and the day before: a late game is on the board under its local date. */
function aroundUtc(iso: string): string[] {
  const t = Date.parse(iso);
  return [ymd(new Date(t)), ymd(new Date(t - 86_400_000))];
}

/** Sides of ESPN events, shaped like bulk rows, so `missingTeams` reads them the same way. */
function espnTeams(events: Iterable<CollegeEspnEvent>, year: number): SdvFootballRow[] {
  const out: SdvFootballRow[] = [];
  for (const e of events) {
    if (e.season?.year !== year) continue;
    const game = safeParse(e);
    if (!game) continue;
    const side = (ha: 'home' | 'away') =>
      e.competitions[0]!.competitors.find((c) => c.homeAway === ha)!.team;
    out.push({
      game,
      homeDivision: null,
      awayDivision: null,
      homeConference: null,
      awayConference: null,
      homeName: side('home').location ?? side('home').displayName ?? null,
      awayName: side('away').location ?? side('away').displayName ?? null,
      homeAbbreviation: side('home').abbreviation ?? null,
      awayAbbreviation: side('away').abbreviation ?? null,
    });
  }
  return out;
}

/** The daily job: ESPN's board for the last few days and the coming weeks. No bulk file. */
async function recent(w: Writer, back: number, ahead: number, today: Date): Promise<void> {
  const days: string[] = [];
  for (let d = -back; d <= ahead; d++) days.push(ymd(new Date(today.getTime() + d * 86_400_000)));
  const events = await espnDays(days, () => 0);
  await w.ensureTeams(missingTeams(espnTeams(events.values(), seasonOf(today)), w.teamMap));
  const { games, cancelledTies } = parseEvents(events.values(), null);
  await w.write(games);
  const settled = await w.settle(games, today.getTime() - (back + 1) * 86_400_000);
  console.log(
    `recent: ${JSON.stringify({ days: days.length, games: games.length, finals: games.filter((g) => g.status === 'final').length, cancelled_ties: cancelledTies.length, settled })}`,
  );
}

async function main(): Promise<void> {
  const db = createDb();
  const w = new Writer(db);
  await w.load();
  if (w.teamMap.size === 0)
    throw new Error('no college football teams: load the foundation reference data first');
  const today = new Date();
  const back = num('recent');
  if (back != null) {
    await recent(w, back, num('ahead') ?? 14, today);
  } else {
    const to = num('to') ?? seasonOf(today);
    const from = num('from') ?? to;
    if (from < FIRST_SEASON || from > to)
      throw new Error(`--from must be ${FIRST_SEASON} or later and not after --to`);
    const force = process.argv.includes('--force');
    for (let year = from; year <= to; year++) {
      const key = String(year);
      // A finished season is done once; the current one always refreshes.
      if (
        !force &&
        year < seasonOf(today) &&
        (await getProgress(db, 'ncaaf_schedule', key)) === 'done'
      ) {
        console.log(`${key}: done already`);
        continue;
      }
      await setProgress(db, 'ncaaf_schedule', key, 'running');
      try {
        const report = await season(w, year, today);
        await setProgress(db, 'ncaaf_schedule', key, 'done', report);
        console.log(`${key}: ${JSON.stringify(report)}`);
      } catch (e) {
        await setProgress(db, 'ncaaf_schedule', key, 'failed', { error: String(e) });
        throw e;
      }
    }
  }
  const venues = [...w.unmappedVenues.entries()].sort((a, b) => b[1].games - a[1].games);
  console.log(
    `new teams without a school: ${w.newTeams}; ESPN venues not in the seed: ${venues.length} (${venues.reduce((t, [, v]) => t + v.games, 0)} games)`,
  );
  for (const [id, v] of venues.slice(0, 40))
    console.log(`  venue ${id} ${v.name ?? ''}: ${v.games}`);
}

const isEntrypoint = process.argv[1] != null && /[\\/]backfill\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
