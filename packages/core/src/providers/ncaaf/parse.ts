/**
 * ESPN college football -> canonical game and game detail. Pure; no I/O.
 *
 *   scoreboard event  -> parseNcaafEvent    (schedules and finals for the current season)
 *   summary?event=    -> parseNcaafSummary  (detail for a logged game: SPEC 4.7)
 *
 * What the summary taught us (docs/verification.md, "College football", fixtures under
 * ingest/fixtures/ncaaf/):
 *   - `scoringPlays[]` is the authoritative scoreboard. The per-play scores inside `drives`
 *     drift in overtime (the 2024 eight-overtime Georgia Tech at Georgia game reads 42-50 on a
 *     play of a game that ended 44-42), so the running score here comes from `scoringPlays`,
 *     joined to the plays by id.
 *   - From about 2014 a touchdown and its try are ONE scoring play worth 6, 7 or 8, worded
 *     "Jeremiah Smith 45 Yd pass from Will Howard (Jayden Fielding Kick)". Before that the try
 *     is its own play ("Texas Extra point GOOD.") and the summary names nobody ("Texas rush for
 *     a touchdown."), so the scorer is read from the drive's own play text.
 *   - Plays carry a wall clock and ESPN's win probability from about 2014-2016 on, neither
 *     before. A game without wall clocks keeps `timestampsReliable` false, and a pledge on it
 *     stays valid (SPEC 6.5).
 *   - Overtime periods are numbered 5 and up; the count of periods played is the length of the
 *     header's linescores, which is right even where the plays skip a period.
 *   - There are no ties: overtime has decided every game since 1996. A final with level scores
 *     is a provider error and is refused.
 */
import type { CollegeEspnEvent } from '../../ingest/espnCollegeClient.js';
import type { BoxLine } from '../../goodGame.js';
import type {
  Appearance,
  CanonicalGame,
  CanonicalGameDetail,
  GameStatus,
  NcaafScoringKind,
  NflPlay,
  ScoringEvent,
  Side,
} from '../../types.js';
import { CFP_ROUNDS, parseNcaafPostseason, type NcaafRound } from './postseason.js';

export const NCAAF_PROVIDER = 'espn_ncaaf';

/** A college football game: the canonical game, its round typed, and the crowd when the board has it. */
export type NcaafGame = CanonicalGame & {
  postseasonRound?: NcaafRound | null;
  attendance?: number | null;
};

export class NcaafTieError extends Error {
  constructor(
    readonly providerGameId: string,
    readonly score: number,
  ) {
    super(
      `College football final ${providerGameId} is level at ${score}: there are no ties (overtime since 1996)`,
    );
  }
}

/** ESPN's status name and state -> ours. A forfeit has no game to remember: it is cancelled. */
export function ncaafStatus(
  name: string | undefined,
  state: string | undefined,
  completed: boolean | undefined,
): GameStatus {
  const n = name ?? '';
  if (/POSTPONED/.test(n)) return 'postponed';
  if (/CANCEL|FORFEIT|ABANDONED/.test(n)) return 'cancelled';
  if (/SUSPENDED/.test(n)) return 'suspended';
  if (/FINAL/.test(n) || (state === 'post' && completed)) return 'final';
  if (state === 'in') return 'live';
  if (state === 'pre' || /SCHEDULED|DELAYED/.test(n)) return 'scheduled';
  if (state === 'post') return 'cancelled';
  throw new Error(`Unknown college football status: ${n}/${state ?? ''}`);
}

const rank = (v: number | undefined | null, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : null;

function scoreOf(value: string | number | undefined | null): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** In a playoff ESPN's rank slot holds the seed (Ohio State was the 8 seed and ranked 6th). */
function ranksAndSeeds(
  round: NcaafRound | null,
  home: number | null | undefined,
  away: number | null | undefined,
): Pick<NcaafGame, 'homeRank' | 'awayRank' | 'homeSeed' | 'awaySeed'> {
  const playoff = round != null && (CFP_ROUNDS.includes(round) || round.startsWith('fcs_'));
  return playoff
    ? { homeRank: null, awayRank: null, homeSeed: rank(home, 24), awaySeed: rank(away, 24) }
    : { homeRank: rank(home, 25), awayRank: rank(away, 25), homeSeed: null, awaySeed: null };
}

/** One scoreboard event. Throws on a level final (NcaafTieError) and on a malformed event. */
export function parseNcaafEvent(e: CollegeEspnEvent): NcaafGame {
  const c = e.competitions[0];
  if (!c) throw new Error(`College football event ${e.id} has no competition`);
  const home = c.competitors.find((t) => t.homeAway === 'home');
  const away = c.competitors.find((t) => t.homeAway === 'away');
  if (!home || !away || home.team.id === away.team.id)
    throw new Error(`College football event ${e.id} has no two sides`);
  if (!e.season) throw new Error(`College football event ${e.id} has no season`);
  const season = e.season.year;
  const s = e.status?.type;
  const status = ncaafStatus(s?.name, s?.state, s?.completed);
  const hasScore = status === 'final' || status === 'live';
  const homeScore = hasScore ? scoreOf(home.score) : null;
  const awayScore = hasScore ? scoreOf(away.score) : null;
  if (status === 'final' && (homeScore == null || awayScore == null))
    throw new Error(`College football final ${e.id} has no score`);
  if (status === 'final' && homeScore === awayScore) throw new NcaafTieError(e.id, homeScore!);

  const headline = c.notes?.[0]?.headline ?? null;
  const post = parseNcaafPostseason(headline, season);
  const postseason = post != null || e.season.type === 3;
  return {
    provider: NCAAF_PROVIDER,
    providerGameId: e.id,
    sport: 'ncaaf',
    season,
    seasonLabel: String(season),
    gameType: postseason ? 'postseason' : 'regular',
    scheduledStart: new Date(e.date).toISOString(),
    providerVenueId: c.venue?.id ? `espn:${c.venue.id}` : null,
    venueName: c.venue?.fullName ?? null,
    homeProviderTeamId: home.team.id,
    awayProviderTeamId: away.team.id,
    status,
    homeScore,
    awayScore,
    isTie: false,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: c.neutralSite === true,
    finalAt: null,
    // A postseason game we cannot name keeps ESPN's words rather than nothing.
    postseasonNote: post?.note ?? (postseason ? (headline?.trim() ?? null) : null),
    postseasonRound: post?.round ?? null,
    ...ranksAndSeeds(post?.round ?? null, home.curatedRank?.current, away.curatedRank?.current),
    attendance: c.attendance && c.attendance > 0 ? c.attendance : null,
  };
}

// ---- the summary ------------------------------------------------------------------------------

export interface NcaafSummaryPlay {
  id: string;
  type?: { id?: string; text?: string };
  text?: string | null;
  awayScore?: number;
  homeScore?: number;
  period?: { number?: number };
  clock?: { displayValue?: string };
  scoringPlay?: boolean;
  wallclock?: string;
  scoringType?: { name?: string };
  start?: { team?: { id?: string } };
  teamParticipants?: Array<{ id?: string; type?: string }>;
  team?: { id?: string };
}

export interface NcaafSummary {
  header?: {
    gameNote?: string;
    season?: { year?: number; type?: number };
    competitions?: Array<{
      date?: string;
      neutralSite?: boolean;
      status?: { type?: { name?: string; state?: string; completed?: boolean } };
      competitors?: Array<{
        id?: string;
        homeAway?: string;
        score?: string;
        rank?: number;
        winner?: boolean;
        linescores?: Array<{ displayValue?: string }>;
      }>;
    }>;
  };
  drives?: { previous?: Array<{ plays?: NcaafSummaryPlay[] }> };
  scoringPlays?: NcaafSummaryPlay[];
  winprobability?: Array<{ homeWinPercentage?: number; playId?: string }>;
  gameInfo?: {
    attendance?: number;
    venue?: { id?: string; fullName?: string };
    weather?: { temperature?: number };
  };
  boxscore?: {
    teams?: Array<{
      team?: { location?: string; name?: string; abbreviation?: string; displayName?: string };
    }>;
    players?: Array<{
      team?: { id?: string };
      statistics?: Array<{
        name?: string;
        keys?: string[];
        athletes?: Array<{
          athlete?: { id?: string; displayName?: string };
          stats?: string[];
        }>;
      }>;
    }>;
  };
}

const MARKER = /^(Timeout|End Period|End of Half|End of Game|End of Regulation|Coin Toss)$/i;

function seconds(clock: string | undefined | null): number | null {
  const m = /^(\d+):(\d{2})$/.exec(clock ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * A play's wall clock, kept only when it falls inside the hours the game can occupy (an hour
 * before kickoff to eight after). ESPN stamps some plays a calendar day early (the go-ahead
 * touchdown of 2024 Miami at Cal reads 2024-10-05T06:25Z in a game that kicked off at
 * 2024-10-06T02:30Z): a stamp exactly one day early is moved back in, anything else is dropped.
 */
export function ncaafWallClock(wallclock: string | undefined, kickoffIso: string): string | null {
  if (!wallclock) return null;
  const t = Date.parse(wallclock);
  const kickoff = Date.parse(kickoffIso);
  if (!Number.isFinite(t) || !Number.isFinite(kickoff)) return null;
  // Midnight UTC to the second is ESPN's placeholder for "no time", not a time.
  if (t % 86_400_000 === 0) return null;
  const inside = (x: number) => x > kickoff - 3_600_000 && x < kickoff + 8 * 3_600_000;
  // Never the other way: a stamp a day late is a later correction, not the play.
  for (const shift of [0, 86_400_000])
    if (inside(t + shift)) return new Date(t + shift).toISOString();
  return null;
}

const norm = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[.,']/g, '')
    .replace(/\s+(jr|sr|ii|iii|iv)$/, '')
    .replace(/\s+/g, ' ')
    .trim();

/** "MILLER, Cam" -> "Cam Miller"; a team standing in for a name ("Texas", "TEAM") -> null. */
function cleanName(raw: string | undefined | null, teamWords: ReadonlySet<string>): string | null {
  let name = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const flipped = /^([^,]+),\s*(.+)$/.exec(name);
  if (flipped) name = `${flipped[2]} ${flipped[1]}`;
  // A surname in capitals ("MILLER"), never initials ("AJ", "T.J.").
  name = name.replace(/\b[A-Z]{3,}\b/g, (w) => w[0]! + w.slice(1).toLowerCase());
  if (teamWords.has(norm(name)) || /^team$/i.test(name)) return null;
  return name;
}

/**
 * Who scored, from the play's words. Modern summaries lead with the scorer and the yardage;
 * older play text is a sentence.
 */
export function ncaafScorerName(
  summaryText: string,
  playText: string,
  kind: NcaafScoringKind,
  teamWords: ReadonlySet<string> = new Set(),
): string | null {
  if (kind !== 'touchdown' && kind !== 'field_goal') return null;
  const modern = /^(.+?) (-?\d+) Yds? /i.exec(summaryText);
  if (modern) return cleanName(modern[1], teamWords);
  const sentence = playText || summaryText;
  if (kind === 'field_goal') {
    const fg = /^(.+?) (\d+) yards? field goal/i.exec(sentence);
    return fg ? cleanName(fg[1], teamWords) : null;
  }
  const patterns = [
    /return(?:ed)?\s+by (.+?) for /i,
    /intercepted by (.+?)(?: at | return| for |,)/i,
    /recovered by (.+?)(?: at | return| for |,| in )/i,
    /pass complete to (.+?) for /i,
    /^(.+?) (?:rush|run) for /i,
    /^(.+?) (?:kickoff|punt) return/i,
  ];
  for (const re of patterns) {
    const m = re.exec(sentence);
    if (m) return cleanName(m[1], teamWords);
  }
  return null;
}

function kindOf(
  sp: NcaafSummaryPlay,
  points: number,
  scoredByDefenseOnTry: boolean,
): NcaafScoringKind {
  const type = sp.type?.text ?? '';
  const name = sp.scoringType?.name ?? '';
  if (/two[- ]?point|2pt/i.test(type) || /two-point/i.test(name))
    return scoredByDefenseOnTry || /defensive/i.test(type) ? 'defensive_two_point' : 'two_point';
  if (name === 'touchdown' || /touchdown/i.test(type) || /for a touchdown/i.test(sp.text ?? ''))
    return 'touchdown';
  if (name === 'field-goal' || /^Field Goal Good$/i.test(type)) return 'field_goal';
  if (name === 'extra-point' || /extra point/i.test(type))
    return points === 2 ? 'two_point' : 'extra_point';
  if (name === 'safety' || /safety/i.test(type) || /safety/i.test(sp.text ?? '')) return 'safety';
  if (points >= 6) return 'touchdown';
  if (points === 3) return 'field_goal';
  if (points === 1) return 'extra_point';
  if (points === 2) return 'two_point';
  return 'other';
}

interface Athlete {
  id: string;
  name: string;
  teamId: string;
  line: BoxLine;
}

const TD_KEYS = new Set([
  'rushingTouchdowns',
  'receivingTouchdowns',
  'defensiveTouchdowns',
  'interceptionTouchdowns',
  'kickReturnTouchdowns',
  'puntReturnTouchdowns',
]);

/** Every player ESPN's box score lists, with the line the players-seen rule reads. */
export function ncaafAthletes(summary: NcaafSummary): Map<string, Athlete> {
  const out = new Map<string, Athlete>();
  for (const team of summary.boxscore?.players ?? []) {
    const teamId = team.team?.id;
    if (!teamId) continue;
    for (const cat of team.statistics ?? []) {
      const keys = cat.keys ?? [];
      for (const row of cat.athletes ?? []) {
        const id = row.athlete?.id;
        const name = row.athlete?.displayName;
        if (!id || !name) continue;
        const a = out.get(id) ?? { id, name, teamId, line: {} };
        keys.forEach((key, i) => {
          const v = Number(row.stats?.[i]);
          if (!Number.isFinite(v)) return;
          const add = (k: 'td' | 'rush_yds' | 'rec_yds' | 'pass_yds' | 'sacks' | 'int') => {
            a.line[k] = (a.line[k] ?? 0) + v;
          };
          if (TD_KEYS.has(key)) add('td');
          else if (key === 'rushingYards') add('rush_yds');
          else if (key === 'receivingYards') add('rec_yds');
          else if (key === 'passingYards') add('pass_yds');
          else if (key === 'sacks') add('sacks');
          // The passing table's `interceptions` are thrown; only the interceptions table's are caught.
          else if (key === 'interceptions' && cat.name === 'interceptions') add('int');
        });
        out.set(id, a);
      }
    }
  }
  return out;
}

function regulationScore(
  home: ReadonlyArray<{ displayValue?: string }> | undefined,
  away: ReadonlyArray<{ displayValue?: string }> | undefined,
): { home: number; away: number } | null {
  if (!home || !away || home.length < 4 || away.length < 4) return null;
  const sum = (ls: ReadonlyArray<{ displayValue?: string }>) =>
    ls.slice(0, 4).reduce((t, l) => t + (Number(l.displayValue) || 0), 0);
  return { home: sum(home), away: sum(away) };
}

interface Score {
  sp: NcaafSummaryPlay;
  home: number;
  away: number;
  dHome: number;
  dAway: number;
}

/** Points a scoring play is worth by its own words: the touchdown and its try, a kick, a safety. */
export function ncaafPlayPoints(sp: NcaafSummaryPlay): number | null {
  const type = sp.type?.text ?? '';
  const name = sp.scoringType?.name ?? '';
  const text = sp.text ?? '';
  if (/two[- ]?point|2pt/i.test(type)) return 2;
  if (name === 'touchdown' || /touchdown/i.test(type) || /for a touchdown/i.test(text)) {
    const attempt = /\(([^)]*)\)\s*$/.exec(text)?.[1];
    if (!attempt || /fail|miss|block|no good/i.test(attempt)) return 6;
    if (/two-point/i.test(attempt)) return 8;
    return /kick|pat/i.test(attempt) ? 7 : 6;
  }
  if (name === 'field-goal' || /^Field Goal Good$/i.test(type)) return 3;
  if (name === 'extra-point' || /extra point/i.test(type)) return /two-point/i.test(text) ? 2 : 1;
  if (name === 'safety' || /safety/i.test(type)) return 2;
  return null;
}

const LEGAL = new Set([1, 2, 3, 6, 7, 8]);

/**
 * The running score after each scoring play, or null when ESPN's list cannot be trusted.
 *
 * Two readings, and the final score is the judge:
 *   derived   each play adds its own points to its own team. Right whenever ESPN's list is
 *             complete, including the games where the scores it prints on the rows run ahead
 *             of the play (the 2024 Celebration Bowl prints 28-7 on the row that made it 21-7).
 *   reported  the scores ESPN prints on the rows. Right for the older games where a row
 *             silently includes the extra point.
 * A list where neither reading reaches the final (the 2024 eight-overtime Georgia Tech at
 * Georgia game) gives no timeline at all: no line is better than a wrong one.
 */
export function resolveNcaafScores(
  plays: readonly NcaafSummaryPlay[],
  sides: ReadonlyMap<string, Side>,
  final: { home: number | null; away: number | null },
  /** Each side's points through the fourth quarter, from the header's linescores, when known. */
  regulation: { home: number; away: number } | null = null,
): Score[] | null {
  const reaches = (rows: Score[] | null): rows is Score[] => {
    if (!rows) return false;
    if (final.home == null || final.away == null) return true;
    const last = rows[rows.length - 1];
    if ((last?.home ?? 0) !== final.home || (last?.away ?? 0) !== final.away) return false;
    if (!regulation) return true;
    // The final alone is not proof: a bogus touchdown and a missing one cancel out.
    const reg = [...rows].reverse().find((r) => (r.sp.period?.number ?? 1) <= 4);
    return (reg?.home ?? 0) === regulation.home && (reg?.away ?? 0) === regulation.away;
  };

  const derived = ((): Score[] | null => {
    const rows: Score[] = [];
    let h = 0;
    let a = 0;
    for (const sp of plays) {
      const side = sides.get(sp.team?.id ?? '');
      const points = ncaafPlayPoints(sp);
      if (!side || points == null) return null;
      if (side === 'home') h += points;
      else a += points;
      rows.push({
        sp,
        home: h,
        away: a,
        dHome: side === 'home' ? points : 0,
        dAway: side === 'away' ? points : 0,
      });
    }
    return rows;
  })();
  if (reaches(derived)) return derived;

  const reported = ((): Score[] | null => {
    const rows: Score[] = [];
    let h = 0;
    let a = 0;
    for (const sp of plays) {
      const nh = typeof sp.homeScore === 'number' ? sp.homeScore : h;
      const na = typeof sp.awayScore === 'number' ? sp.awayScore : a;
      const dHome = nh - h;
      const dAway = na - a;
      if (dHome === 0 && dAway === 0) continue;
      const one = (dHome === 0 && LEGAL.has(dAway)) || (dAway === 0 && LEGAL.has(dHome));
      // A touchdown, and the defense ran the try back.
      const both = (dHome === 6 && dAway === 2) || (dHome === 2 && dAway === 6);
      if (!one && !both) return null;
      rows.push({ sp, home: nh, away: na, dHome, dAway });
      h = nh;
      a = na;
    }
    return rows;
  })();
  return reaches(reported) ? reported : null;
}

/**
 * The detail of one game from ESPN's summary. `game` is the schedule row (from the scoreboard
 * event or the bulk file); the summary's own header wins for status and score when it has them.
 */
export function parseNcaafSummary(summary: NcaafSummary, game: NcaafGame): CanonicalGameDetail {
  const comp = summary.header?.competitions?.[0];
  const sides = new Map<string, Side>([
    [game.homeProviderTeamId, 'home'],
    [game.awayProviderTeamId, 'away'],
  ]);
  const hdrHome = comp?.competitors?.find((c) => c.homeAway === 'home');
  const hdrAway = comp?.competitors?.find((c) => c.homeAway === 'away');
  const st = comp?.status?.type;
  const status = st ? ncaafStatus(st.name, st.state, st.completed) : game.status;
  const played = status === 'final' || status === 'live';
  const homeScore = played ? (scoreOf(hdrHome?.score) ?? game.homeScore) : null;
  const awayScore = played ? (scoreOf(hdrAway?.score) ?? game.awayScore) : null;
  if (status === 'final' && homeScore != null && homeScore === awayScore)
    throw new NcaafTieError(game.providerGameId, homeScore);

  const iso = (w: string | undefined) => ncaafWallClock(w, game.scheduledStart);
  const athletes = ncaafAthletes(summary);
  const byName = new Map<string, Athlete[]>();
  for (const a of athletes.values()) {
    const k = norm(a.name);
    byName.set(k, [...(byName.get(k) ?? []), a]);
  }
  const teamOf = (side: Side) =>
    side === 'home' ? game.homeProviderTeamId : game.awayProviderTeamId;
  const findAthlete = (name: string | null, side: Side): Athlete | null => {
    if (!name) return null;
    const hits = byName.get(norm(name)) ?? [];
    const exact =
      hits.find((a) => a.teamId === teamOf(side)) ?? (hits.length === 1 ? hits[0]! : null);
    if (exact) return exact;
    // "Cameron Newton" in the play, "Cam Newton" in the box: same first letter and surname, one such teammate.
    const parts = norm(name).split(' ');
    const last = parts[parts.length - 1];
    const loose = [...athletes.values()].filter((a) => {
      const p = norm(a.name).split(' ');
      return a.teamId === teamOf(side) && p[p.length - 1] === last && p[0]?.[0] === parts[0]?.[0];
    });
    return loose.length === 1 ? loose[0]! : null;
  };

  // Plays, in ESPN's own order, once each.
  const raw: NcaafSummaryPlay[] = [];
  const seen = new Set<string>();
  for (const d of summary.drives?.previous ?? [])
    for (const p of d.plays ?? [])
      if (p.id && !seen.has(p.id)) {
        seen.add(p.id);
        raw.push(p);
      }
  const playById = new Map(raw.map((p) => [p.id, p]));

  // The scoreboard: every scoring play with the score after it (resolveNcaafScores says how).
  const scores: Score[] =
    resolveNcaafScores(
      summary.scoringPlays ?? [],
      sides,
      { home: homeScore, away: awayScore },
      regulationScore(hdrHome?.linescores, hdrAway?.linescores),
    ) ?? [];
  const scoreById = new Map(scores.map((s) => [s.sp.id, s]));
  // A scoring play the drives do not list still has to be a play, in its place by period and clock.
  for (const s of scores) if (!playById.has(s.sp.id)) raw.push(s.sp);

  // Team names never stand in for a scorer ("Texas rush for a touchdown.").
  const teamWords = new Set<string>(['team']);
  for (const t of summary.boxscore?.teams ?? [])
    for (const w of [t.team?.location, t.team?.name, t.team?.abbreviation, t.team?.displayName])
      if (w) teamWords.add(norm(w));
  const timeline: ScoringEvent[] = [];
  const scorerByPlay = new Map<string, { id: string | null; name: string | null }>();
  for (const s of scores) {
    const play = playById.get(s.sp.id);
    const text = (s.sp.text ?? '').trim();
    const playText = (play?.text ?? '').trim();
    const period = s.sp.period?.number ?? play?.period?.number ?? 1;
    const clock =
      period > 4 ? null : (s.sp.clock?.displayValue ?? play?.clock?.displayValue ?? null);
    const occurredAt = iso(play?.wallclock ?? s.sp.wallclock);
    const push = (side: Side, kind: NcaafScoringKind, home: number, away: number) => {
      const name = ncaafScorerName(text, playText, kind, teamWords);
      const athlete = findAthlete(name, side);
      const scorerName = athlete?.name ?? name;
      if (!scorerByPlay.has(s.sp.id))
        scorerByPlay.set(s.sp.id, { id: athlete?.id ?? null, name: scorerName });
      timeline.push({
        seq: timeline.length + 1,
        occurredAt,
        period,
        half: null,
        clock,
        homeScore: home,
        awayScore: away,
        scoringSide: side,
        // The summary names the scorer and the try from about 2014; before, the play does.
        description: /^(.+?) (-?\d+) Yds? /i.test(text) || !playText ? text : playText,
        kind,
        scorerProviderId: athlete?.id ?? null,
        scorerName,
      });
    };
    if (s.dHome > 0 && s.dAway > 0) {
      // A touchdown, and the defense ran the try back: two rows, the touchdown first.
      const tdSide: Side = s.dHome >= s.dAway ? 'home' : 'away';
      const first =
        tdSide === 'home'
          ? { home: s.home, away: s.away - s.dAway }
          : { home: s.home - s.dHome, away: s.away };
      push(tdSide, 'touchdown', first.home, first.away);
      push(tdSide === 'home' ? 'away' : 'home', 'defensive_two_point', s.home, s.away);
      continue;
    }
    const side: Side = s.dHome > 0 ? 'home' : 'away';
    const points = Math.max(s.dHome, s.dAway);
    const offense = sides.get(s.sp.team?.id ?? '') ?? null;
    push(
      side,
      kindOf(s.sp, points, offense != null && offense !== side && points === 2),
      s.home,
      s.away,
    );
  }

  // Plays with the scoreboard's running score.
  const items: NflPlay[] = [];
  let runHome = 0;
  let runAway = 0;
  raw.forEach((p, index) => {
    const s = scoreById.get(p.id);
    const before = { home: runHome, away: runAway };
    if (s) {
      runHome = s.home;
      runAway = s.away;
    }
    const type = p.type?.text ?? '';
    const text = (p.text ?? '').trim();
    const qtr = p.period?.number ?? items[items.length - 1]?.qtr ?? 1;
    const secs = seconds(p.clock?.displayValue);
    const offenseId =
      p.teamParticipants?.find((t) => t.type === 'offense')?.id ?? p.start?.team?.id;
    const posSide = sides.get(offenseId ?? '') ?? null;
    const dHome = runHome - before.home;
    const dAway = runAway - before.away;
    const kind = s
      ? timeline.find((t) => t.homeScore === s.home && t.awayScore === s.away)?.kind
      : undefined;
    const touchdown = s != null && (kind === 'touchdown' || Math.max(dHome, dAway) >= 6);
    const tdSide: Side | null = touchdown ? (dHome >= dAway ? 'home' : 'away') : null;
    const kickoff = /^Kickoff/i.test(type);
    const punt = /Punt/i.test(type);
    const fieldGoal = /Field Goal/i.test(type);
    const interception = /Intercept/i.test(type) || /intercepted/i.test(text);
    const fumble = /Fumble/i.test(type);
    const fg: NflPlay['fieldGoalResult'] = /Blocked Field Goal/i.test(type)
      ? 'blocked'
      : /Field Goal Good/i.test(type)
        ? 'made'
        : /Field Goal Missed|Missed Field Goal/i.test(type)
          ? 'missed'
          : null;
    const distance =
      /(\d+)\s*(?:yd|yard)s?\.? (?:field goal|fg)/i.exec(text) ??
      /(\d+)\s*(?:yd|yard)s?\.? (?:field goal|fg)/i.exec(s?.sp.text ?? '');
    const scorer = scorerByPlay.get(p.id);
    items.push({
      order: index,
      playId: p.id,
      qtr,
      clock: p.clock?.displayValue ?? null,
      quarterSecondsRemaining: qtr <= 4 ? secs : null,
      gameSecondsRemaining: qtr <= 4 && secs != null ? (4 - qtr) * 900 + secs : null,
      timeOfDay: iso(p.wallclock),
      description: text,
      isScoringPlay: s != null,
      playType: MARKER.test(type) ? 'no_play' : type || null,
      homeScore: runHome,
      awayScore: runAway,
      posSide,
      tdSide,
      scorerProviderId: scorer?.id ?? null,
      scorerName: scorer?.name ?? null,
      touchdown,
      // The side that did not have the ball reached the end zone, or it came on a kick.
      returnTouchdown:
        touchdown &&
        (kickoff ||
          punt ||
          fieldGoal ||
          /Return Touchdown|\(Opponent\) Touchdown/i.test(type) ||
          (interception && tdSide !== posSide) ||
          (posSide != null && tdSide !== posSide)),
      interception,
      fumble,
      safety: kind === 'safety',
      fieldGoalResult: fg,
      kickDistance: distance ? Number(distance[1]) : null,
      kickoffAttempt: kickoff,
      puntAttempt: punt,
      extraPointAttempt: /Extra Point/i.test(type),
      twoPointAttempt: /Two Point|2pt/i.test(type),
    });
  });

  const linescores = Math.max(hdrHome?.linescores?.length ?? 0, hdrAway?.linescores?.length ?? 0);
  const maxQtr = items.reduce((m, p) => Math.max(m, p.qtr), 0);
  const firstQuarter = items.filter((p) => p.qtr === 1 && p.playType !== 'no_play');
  // ESPN's play order is not always the clock's: take the earliest and the latest.
  const walls = items.map((p) => p.timeOfDay).filter((t): t is string => t != null);
  const sortedWalls = [...walls].sort();
  const firstWall = sortedWalls[0] ?? null;
  const lastWall = sortedWalls[sortedWalls.length - 1] ?? null;
  const attendance = summary.gameInfo?.attendance;
  const temperature = summary.gameInfo?.weather?.temperature;

  const appearances: Appearance[] = [...athletes.values()].map((p) => ({
    providerPlayerId: p.id,
    fullName: p.name,
    providerTeamId: p.teamId,
    line: p.line,
  }));

  const detail: CanonicalGameDetail & NcaafGame = {
    ...game,
    status,
    homeScore,
    awayScore,
    isTie: false,
    finalAt: status === 'final' ? (lastWall ?? game.finalAt) : null,
    temperatureF: typeof temperature === 'number' ? temperature : null,
    durationMinutes:
      status === 'final' && firstWall && lastWall
        ? Math.round((Date.parse(lastWall) - Date.parse(firstWall)) / 60_000)
        : null,
    attendance: attendance && attendance > 0 ? attendance : (game.attendance ?? null),
    inningsOrPeriods: status === 'final' ? linescores || maxQtr || null : maxQtr || null,
    appearances,
    timeline,
    timestampsReliable:
      firstQuarter.length > 0 &&
      firstQuarter.every((p) => p.timeOfDay != null) &&
      timeline.every((e) => e.occurredAt != null),
    plays: { sport: 'ncaaf', items },
  };
  return detail;
}

/** The scoreboard's last word must be the final score; a detail that disagrees is not written. */
export function ncaafDetailProblems(detail: CanonicalGameDetail): string[] {
  const problems: string[] = [];
  if (detail.status !== 'final') return problems;
  const last = detail.timeline[detail.timeline.length - 1];
  if (!last) {
    if ((detail.homeScore ?? 0) + (detail.awayScore ?? 0) > 0)
      problems.push("ESPN's scoring plays do not add up to the final score: no timeline");
    return problems;
  }
  if (last.homeScore !== detail.homeScore || last.awayScore !== detail.awayScore)
    problems.push(
      `scoring plays end ${last.awayScore}-${last.homeScore}, the final is ${detail.awayScore}-${detail.homeScore}`,
    );
  return problems;
}
