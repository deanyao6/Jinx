/**
 * Men's and women's Division I college soccer from ESPN's site API (session C,
 * docs/prompts/college/03_soccer.md). Scores first, as MLS was in its first wave: schedules,
 * results, draws, extra time and shootouts. ESPN's soccer summary carries no goal events, no
 * commentary and no box score, so there is no Relive, no moments and no players seen.
 *
 * Facts this parser depends on (docs/verification.md, "College soccer", 2026-11-30):
 *   - one board per day (`dates=YYYYMMDD`; a range answers 400), no `groups`;
 *   - ESPN's `season.year` is the calendar year the season starts in (the 2020 season was
 *     played in the spring of 2021 and is `2020-21-ncaa-division-i-*` with year 2020);
 *   - finals are STATUS_FULL_TIME, STATUS_FINAL_OT, STATUS_FINAL_2OT and STATUS_FINAL_PEN;
 *   - the College Cup is typed by round only from 2024, and not reliably (three 2026 third-round
 *     matches carry the regular-season type), and `neutralSite` is null everywhere: the round,
 *     the seed and the neutral flag come from our own `seed/college_cup_{year}.json`.
 */
import type { CanonicalGame, CollegeSport, LiveState } from '../../types.js';
import { mlsScoreboardFinalAt, mlsStatus, parseMlsLiveState } from '../mls/parse.js';

export type CollegeSoccerSport = Extract<CollegeSport, 'ncaams' | 'ncaaws'>;

export const COLLEGE_SOCCER_SPORTS: readonly CollegeSoccerSport[] = ['ncaams', 'ncaaws'];

export function isCollegeSoccer(sport: string): sport is CollegeSoccerSport {
  return sport === 'ncaams' || sport === 'ncaaws';
}

/** The `teams.provider` and `games.provider` of each sport (seed/college_teams.json). */
export const COLLEGE_SOCCER_PROVIDER: Readonly<Record<CollegeSoccerSport, string>> = {
  ncaams: 'espn_ncaams',
  ncaaws: 'espn_ncaaws',
};

/** The College Cup's rounds, as stable keys (`games.postseason_round`) and display names. */
export const COLLEGE_CUP_ROUNDS = [
  'first_round',
  'second_round',
  'third_round',
  'quarterfinal',
  'college_cup_semifinal',
  'college_cup_final',
] as const;
export type CollegeCupRound = (typeof COLLEGE_CUP_ROUNDS)[number];

export const COLLEGE_CUP_ROUND_NOTE: Readonly<Record<CollegeCupRound, string>> = {
  first_round: 'College Cup, first round',
  second_round: 'College Cup, second round',
  third_round: 'College Cup, third round',
  quarterfinal: 'College Cup, quarterfinal',
  college_cup_semifinal: 'College Cup, semifinal',
  college_cup_final: 'College Cup final',
};

/** ESPN's postseason type slugs (from 2024) and the round each names. */
const ESPN_ROUND_SLUG: Readonly<Record<string, CollegeCupRound>> = {
  'first-round': 'first_round',
  'second-round': 'second_round',
  'third-round': 'third_round',
  quarterfinals: 'quarterfinal',
  semifinals: 'college_cup_semifinal',
  'college-cup---semifinal': 'college_cup_semifinal',
  'college-cup': 'college_cup_final',
  'college-cup---championship': 'college_cup_final',
};

/** The regular-season type slug: `2025-ncaa-division-i-men`, `2020-21-ncaa-division-i-women`. */
const REGULAR_SLUG = /^\d{4}(-\d{2})?-ncaa-division-i-(men|women)$/;

/** The round ESPN's type slug names, null for the regular season; unknown slugs throw. */
export function espnCupRound(slug: string | undefined): CollegeCupRound | null {
  if (!slug || REGULAR_SLUG.test(slug)) return null;
  const round = ESPN_ROUND_SLUG[slug];
  if (!round) throw new Error(`Unknown college soccer season type: ${slug}`);
  return round;
}

/** One College Cup match as `seed/college_cup_{year}.json` records it. */
export interface CollegeCupGame {
  round: CollegeCupRound;
  /** The College Cup semifinals and final are at one neutral stadium; earlier rounds are on campus. */
  neutral: boolean;
  homeSeed?: number | null;
  awaySeed?: number | null;
}

export interface CollegeSoccerTeam {
  id: string;
  location?: string;
  name?: string;
  abbreviation?: string;
  displayName?: string;
  shortDisplayName?: string;
}

export interface CollegeSoccerStatus {
  type: { name: string; state: string; completed: boolean; detail?: string };
  displayClock?: string;
  period?: number;
}

export interface CollegeSoccerEvent {
  id: string;
  date: string;
  season: { year: number; type?: number; slug?: string };
  status?: CollegeSoccerStatus;
  competitions: {
    date?: string;
    neutralSite?: boolean | null;
    status?: CollegeSoccerStatus;
    venue?: { id?: string; fullName?: string; address?: { city?: string; country?: string } };
    competitors: {
      homeAway: string;
      team: CollegeSoccerTeam;
      score?: string | number;
      shootoutScore?: number | string;
      winner?: boolean;
      curatedRank?: { current?: number };
    }[];
  }[];
}

export interface CollegeSoccerScoreboard {
  events: CollegeSoccerEvent[];
}

function goals(value: string | number | undefined | null, id: string): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`Invalid college soccer score ${value}: ${id}`);
  return n;
}

/** A poll rank 1 to 25 (ESPN sends 99 for unranked); anything else is null. */
function rank(r: { current?: number } | undefined): number | null {
  const n = r?.current;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 25 ? n : null;
}

export interface ParseOptions {
  /** The College Cup seed for this season and sport, by ESPN event id. */
  cup?: ReadonlyMap<string, CollegeCupGame>;
}

/** How a final was decided, from ESPN's status name. */
export function decisionFromStatus(name: string): 'regulation' | 'extra_time' | 'shootout' {
  if (/PEN/.test(name)) return 'shootout';
  if (/FINAL_(\d)?OT|AET|EXTRA/.test(name)) return 'extra_time';
  return 'regulation';
}

/**
 * One ESPN event as a canonical game. A draw is a draw (`isTie`, no winner). A shootout keeps
 * the goals level and names the side that won the kicks, the MLS single-match rule: the match
 * counts as that side's win in records, while a pledge on it is void as a draw (the match was
 * level; SQL `validate_pledges_for_game`).
 */
export function parseCollegeSoccerEvent(
  sport: CollegeSoccerSport,
  e: CollegeSoccerEvent,
  opts: ParseOptions = {},
): CanonicalGame {
  const c = e.competitions[0];
  if (!c || e.competitions.length !== 1) throw new Error(`Invalid college soccer event: ${e.id}`);
  const home = c.competitors.find((t) => t.homeAway === 'home');
  const away = c.competitors.find((t) => t.homeAway === 'away');
  if (!home || !away || home.team.id === away.team.id)
    throw new Error(`Invalid college soccer teams: ${e.id}`);
  const st = c.status ?? e.status;
  if (!st) throw new Error(`College soccer event without a status: ${e.id}`);
  const status = mlsStatus(st.type.name, st.type.state, st.type.completed);
  const hasScore = status === 'live' || status === 'final';
  const homeScore = hasScore ? goals(home.score, e.id) : null;
  const awayScore = hasScore ? goals(away.score, e.id) : null;
  if (status === 'final' && (homeScore === null || awayScore === null))
    throw new Error(`Missing college soccer final score: ${e.id}`);

  let decision: CanonicalGame['decisionMethod'] =
    status === 'final' ? decisionFromStatus(st.type.name) : null;
  // ESPN marks a handful of level matches "after penalties" with no kicks and no winner (2 of
  // 393 from 2016 to 2026: 657006 in 2022 and 738316 in 2025, both regular season, when there
  // are no shootouts). They are draws; how the match ended is not known, so it is left unsaid.
  if (
    decision === 'shootout' &&
    home.shootoutScore == null &&
    away.shootoutScore == null &&
    homeScore === awayScore &&
    !home.winner &&
    !away.winner
  )
    decision = null;
  const shootout = decision === 'shootout';
  const hp = shootout ? goals(home.shootoutScore, e.id) : null;
  const ap = shootout ? goals(away.shootoutScore, e.id) : null;
  if (shootout && (hp === null || ap === null || hp === ap || homeScore !== awayScore))
    throw new Error(`Invalid college soccer shootout: ${e.id}`);
  const winner =
    status !== 'final'
      ? null
      : shootout
        ? hp! > ap!
          ? home.team.id
          : away.team.id
        : homeScore === awayScore
          ? null
          : homeScore! > awayScore!
            ? home.team.id
            : away.team.id;

  const cup = opts.cup?.get(e.id) ?? null;
  const espnRound = espnCupRound(e.season.slug);
  const round = cup?.round ?? espnRound;
  const start = c.date || e.date;
  if (!Number.isFinite(Date.parse(start)))
    throw new Error(`Invalid college soccer kickoff: ${e.id}`);
  const year = e.season.year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    throw new Error(`Invalid college soccer season: ${e.id}`);
  return {
    provider: COLLEGE_SOCCER_PROVIDER[sport],
    providerGameId: e.id,
    sport,
    season: year,
    seasonKey: `${sport}:${year}`,
    seasonLabel: String(year),
    gameType: round ? 'postseason' : 'regular',
    scheduledStart: new Date(start).toISOString(),
    providerVenueId: c.venue?.id ? `espn:${c.venue.id}` : null,
    venueName: c.venue?.fullName ?? null,
    homeProviderTeamId: home.team.id,
    awayProviderTeamId: away.team.id,
    status,
    homeScore,
    awayScore,
    isTie: status === 'final' && winner === null,
    winnerProviderTeamId: winner,
    decisionMethod: decision,
    homeShootoutScore: hp,
    awayShootoutScore: ap,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: cup?.neutral ?? c.neutralSite ?? false,
    finalAt: status === 'final' ? mlsScoreboardFinalAt(start, st) : null,
    postseasonNote: round ? COLLEGE_CUP_ROUND_NOTE[round] : null,
    postseasonRound: round,
    // In a College Cup match ESPN's curatedRank is not the poll; the seed comes from our file.
    homeRank: round ? null : rank(home.curatedRank),
    awayRank: round ? null : rank(away.curatedRank),
    homeSeed: cup?.homeSeed ?? null,
    awaySeed: cup?.awaySeed ?? null,
  };
}

/**
 * The live state of one match, from ESPN's `summary?event=` header: the same shape and the same
 * status names as MLS (verified on the 2026-11-29 snapshots: STATUS_FIRST_HALF, STATUS_HALFTIME,
 * STATUS_SECOND_HALF, STATUS_FULL_TIME). Periods 3 and 4 are the two overtime periods, 5 the
 * shootout. Scores are goals; shootout kicks are not in them.
 */
export function parseCollegeSoccerLiveState(
  doc: Parameters<typeof parseMlsLiveState>[0],
  fetchedAt: string,
): LiveState | null {
  return parseMlsLiveState(doc, fetchedAt);
}

/** The summary URL the phone polls for a match (decision D6: ESPN's college feeds, keyless). */
export const COLLEGE_SOCCER_SUMMARY_URL: Readonly<Record<CollegeSoccerSport, string>> = {
  ncaams: 'https://site.api.espn.com/apis/site/v2/sports/soccer/usa.ncaa.m.1/summary',
  ncaaws: 'https://site.api.espn.com/apis/site/v2/sports/soccer/usa.ncaa.w.1/summary',
};

/**
 * What the game page says where play-by-play would be, for a sport whose feed has none
 * (03_soccer.md: Relive, moments and players seen are not available for college soccer). A sport
 * not listed has play-by-play, or will once its detail is fetched.
 */
export const NO_PLAY_BY_PLAY_COPY: Readonly<Partial<Record<string, string>>> = {
  ncaams: "Play-by-play isn't available for college soccer",
  ncaaws: "Play-by-play isn't available for college soccer",
};
