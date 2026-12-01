/**
 * A college basketball game from ESPN's scoreboard event, both sports.
 *
 * - `season` is the start year (README section 4; ESPN's basketball year is the end year).
 *   `seasonLabel` is "2025-26" and `seasonKey` "ncaamb:2025", MLS's convention, so anything
 *   that names a season (the Wrapped title) reads the label from the data, not from the sport.
 * - Rank and seed (session I's batch rule): a scoreboard row always sets all four. ESPN's
 *   `curatedRank.current` is the AP rank, 99 meaning unranked; in a national tournament game
 *   it is the seed (verified 2026-11-29: Houston 1, SIUE 16). So a tournament game has seeds
 *   and no ranks, and every other game ranks (1-25) and no seeds.
 * - The postseason note and round come from `postseason.ts`.
 */
import type { CollegeEspnEvent } from '../../ingest/espnCollegeClient.js';
import { seasonFromEspn } from '../../ingest/espnCollegeClient.js';
import type { CanonicalGame, GameStatus, GameType, Side } from '../../types.js';
import { ncaabPostseason } from './postseason.js';
import type { NcaabSport } from './rules.js';

const NATIONAL_TOURNAMENT_ID = '22';
const UNRANKED = 99;

/** "2025-26" for the season that starts in 2025. */
export function ncaabSeasonLabel(season: number): string {
  return `${season}-${String((season + 1) % 100).padStart(2, '0')}`;
}

export function ncaabSeasonKey(sport: NcaabSport, season: number): string {
  return `${sport}:${season}`;
}

export function ncaabStatus(name: string, state: string, completed: boolean): GameStatus {
  if (/POSTPONED|DELAYED/.test(name)) return 'postponed';
  if (/CANCELED|CANCELLED|FORFEIT/.test(name)) return 'cancelled';
  if (/SUSPENDED/.test(name)) return 'suspended';
  if (completed && /FINAL/.test(name)) return 'final';
  if (state === 'in') return 'live';
  if (state === 'pre') return 'scheduled';
  if (state === 'post' && completed) return 'final';
  throw new Error(`Unknown college basketball status: ${name}/${state}`);
}

function gameTypeOf(seasonType: number | undefined): GameType {
  if (seasonType === 3) return 'postseason';
  if (seasonType === 1) return 'preseason';
  return 'regular';
}

/** Month in Eastern time, 1-12, which tells a conference tournament from a November event. */
export function easternMonth(iso: string): number {
  const m = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric' })
    .formatToParts(new Date(iso))
    .find((p) => p.type === 'month');
  return Number(m?.value);
}

function score(value: string | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid score: ${value}`);
  return n;
}

export interface NcaabEventOptions {
  /** Conference names, short names and abbreviations, for naming conference tournaments. */
  conferenceNames?: readonly string[];
}

type EventWithTournament = CollegeEspnEvent & {
  competitions: Array<
    CollegeEspnEvent['competitions'][number] & { tournamentId?: number | string }
  >;
};

/** What one game is, from either source: ESPN's scoreboard event or a sportsdataverse row. */
export interface NcaabGameFacts {
  providerGameId: string;
  season: number;
  seasonType: number | null;
  scheduledStart: string;
  status: GameStatus;
  homeId: string;
  awayId: string;
  homeScore: number | null;
  awayScore: number | null;
  neutralSite: boolean | null;
  venueId: string | null;
  venueName: string | null;
  tournamentId: string | null;
  headline: string | null;
  typeAbbreviation: string | null;
  /** ESPN's curatedRank / current_rank: AP rank, or the seed in a national tournament game. */
  homeCurated: number | null;
  awayCurated: number | null;
}

/** One builder for both sources, so a game reads the same from history and from the board. */
export function buildNcaabGame(
  sport: NcaabSport,
  f: NcaabGameFacts,
  opts: NcaabEventOptions = {},
): CanonicalGame {
  const national = f.tournamentId === NATIONAL_TOURNAMENT_ID;
  const curated = (n: number | null) =>
    typeof n === 'number' && Number.isFinite(n) && n !== UNRANKED && n >= 1 ? n : null;
  const rank = (n: number | null) => {
    const c = curated(n);
    return !national && c != null && c <= 25 ? c : null;
  };
  const seed = (n: number | null) => {
    const c = curated(n);
    return national && c != null && c <= 16 ? c : null;
  };
  const { postseasonRound, postseasonNote } = ncaabPostseason({
    tournamentId: f.tournamentId,
    headline: f.headline,
    typeAbbreviation: f.typeAbbreviation,
    seasonType: f.seasonType,
    month: easternMonth(f.scheduledStart),
    ...(opts.conferenceNames ? { conferenceNames: opts.conferenceNames } : {}),
  });
  const scored = f.status !== 'scheduled';
  return {
    provider: `espn_${sport}`,
    providerGameId: f.providerGameId,
    sport,
    season: f.season,
    seasonKey: ncaabSeasonKey(sport, f.season),
    seasonLabel: ncaabSeasonLabel(f.season),
    gameType: gameTypeOf(f.seasonType ?? undefined),
    scheduledStart: new Date(f.scheduledStart).toISOString(),
    providerVenueId: f.venueId,
    venueName: f.venueName,
    homeProviderTeamId: f.homeId,
    awayProviderTeamId: f.awayId,
    status: f.status,
    homeScore: scored ? f.homeScore : null,
    awayScore: scored ? f.awayScore : null,
    // College basketball cannot end level; a final tie is refused (assertNoTie), not stored.
    isTie: false,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: f.neutralSite === true,
    finalAt: null,
    postseasonNote,
    postseasonRound,
    homeRank: rank(f.homeCurated),
    awayRank: rank(f.awayCurated),
    homeSeed: seed(f.homeCurated),
    awaySeed: seed(f.awayCurated),
  };
}

export function ncaabEventToGame(
  sport: NcaabSport,
  event: EventWithTournament,
  opts: NcaabEventOptions = {},
): CanonicalGame {
  const comp = event.competitions[0];
  if (!comp) throw new Error(`ESPN ${event.id}: no competition`);
  const side = (s: Side) => {
    const c = comp.competitors.find((x) => x.homeAway === s);
    if (!c) throw new Error(`ESPN ${event.id}: no ${s} team`);
    return c;
  };
  const home = side('home');
  const away = side('away');
  const espnYear = event.season?.year;
  if (espnYear == null) throw new Error(`ESPN ${event.id}: no season`);
  const status = ncaabStatus(
    event.status?.type?.name ?? '',
    event.status?.type?.state ?? '',
    event.status?.type?.completed ?? false,
  );
  return buildNcaabGame(
    sport,
    {
      providerGameId: event.id,
      season: seasonFromEspn(sport, espnYear),
      seasonType: event.season?.type ?? null,
      scheduledStart: event.date,
      status,
      homeId: home.team.id,
      awayId: away.team.id,
      homeScore: score(home.score),
      awayScore: score(away.score),
      neutralSite: comp.neutralSite ?? null,
      venueId: comp.venue?.id ?? null,
      venueName: comp.venue?.fullName ?? null,
      tournamentId: comp.tournamentId == null ? null : String(comp.tournamentId),
      headline: comp.notes?.[0]?.headline ?? null,
      typeAbbreviation: comp.type?.abbreviation ?? null,
      homeCurated: home.curatedRank?.current ?? null,
      awayCurated: away.curatedRank?.current ?? null,
    },
    opts,
  );
}

/**
 * A sportsdataverse schedule row (ingest/src/college/sdv.ts SdvCbbGame, with the fields asked
 * of session F on 2026-11-29), structurally typed so core needs nothing from ingest.
 */
export interface NcaabScheduleRow {
  gameId: string;
  season: number;
  seasonType: number | null;
  date: string | null;
  neutralSite: boolean | null;
  venueId: string | null;
  venueName: string | null;
  notesHeadline: string | null;
  homeId: string;
  awayId: string;
  homeScore: number | null;
  awayScore: number | null;
  tournamentId?: string | null;
  typeAbbreviation?: string | null;
  homeCurrentRank?: number | null;
  awayCurrentRank?: number | null;
  statusCompleted?: boolean | null;
  statusName?: string | null;
}

/** A game from a history row; null for a row with no date (never seen, refused quietly). */
export function ncaabScheduleRowToGame(
  sport: NcaabSport,
  row: NcaabScheduleRow,
  opts: NcaabEventOptions = {},
): CanonicalGame | null {
  if (!row.date) return null;
  const name = row.statusName ?? '';
  const completed = row.statusCompleted ?? (row.homeScore != null && row.awayScore != null);
  const status: GameStatus = /POSTPONED/.test(name)
    ? 'postponed'
    : /CANCEL|FORFEIT/.test(name)
      ? 'cancelled'
      : completed
        ? 'final'
        : 'scheduled';
  const headline = row.notesHeadline && row.notesHeadline !== 'N/A' ? row.notesHeadline : null;
  const type = row.typeAbbreviation && row.typeAbbreviation !== 'N/A' ? row.typeAbbreviation : null;
  return buildNcaabGame(
    sport,
    {
      providerGameId: row.gameId,
      season: row.season,
      seasonType: row.seasonType,
      scheduledStart: row.date,
      status,
      homeId: row.homeId,
      awayId: row.awayId,
      homeScore: row.homeScore,
      awayScore: row.awayScore,
      neutralSite: row.neutralSite,
      venueId: row.venueId,
      venueName: row.venueName,
      tournamentId: row.tournamentId ?? null,
      headline,
      typeAbbreviation: type,
      homeCurated: row.homeCurrentRank ?? null,
      awayCurated: row.awayCurrentRank ?? null,
    },
    opts,
  );
}

/** A final that ended level is a feed error: basketball always plays to a winner. */
export function assertNoTie(game: CanonicalGame): void {
  if (game.status === 'final' && game.homeScore != null && game.homeScore === game.awayScore) {
    throw new Error(`ESPN ${game.providerGameId}: a final at ${game.homeScore}-${game.awayScore}`);
  }
}

/** A `teams` row for an opponent outside Division I (no school), as seed/college_teams.json spells rows. */
export interface OutsideTeamRow {
  sport_id: NcaabSport;
  provider: string;
  provider_team_id: string;
  school_key: null;
  name: string;
  nickname: string;
  abbreviation: string;
  /** `teams.city` is `text not null`: the team's venue city when ESPN gives one, else ''. */
  city: string;
  franchise_id: string;
  /**
   * Always false. seed_official_communities makes a team community for every active team with
   * no school, so an active outside opponent would get an official "Bob Jones Fans" (D7 says
   * no college team communities). Inactive means not a team to pick or follow; its games show.
   */
  active: false;
}

/**
 * A non-Division I opponent (02_basketball.md: kept, with `school_id` null). Famous games
 * resolve a team by (sport, abbreviation), so an abbreviation another team in the sport already
 * holds gets the ESPN id as a suffix ("ALA-9001", session A's rule). The nickname is ESPN's
 * `location` ("Bob Jones", never the mascot), so a title never shows the suffixed form.
 */
export function outsideTeamRow(
  sport: NcaabSport,
  team: {
    id: string;
    location?: string;
    displayName?: string;
    abbreviation?: string;
    shortDisplayName?: string;
    venue?: { address?: { city?: string } };
  },
  takenAbbreviations: ReadonlySet<string>,
): OutsideTeamRow {
  const nickname = team.location || team.shortDisplayName || team.displayName || team.id;
  const base = (
    team.abbreviation?.trim() ||
    nickname.replace(/[^A-Za-z]/g, '').slice(0, 4) ||
    team.id
  ).toUpperCase();
  return {
    sport_id: sport,
    provider: `espn_${sport}`,
    provider_team_id: team.id,
    school_key: null,
    name: team.displayName || nickname,
    nickname,
    abbreviation: takenAbbreviations.has(base) ? `${base}-${team.id}` : base,
    city: team.venue?.address?.city?.trim() || '',
    franchise_id: `${sport}-${team.id}`,
    active: false,
  };
}
