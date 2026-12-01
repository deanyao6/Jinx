/**
 * College basketball (`ncaamb`, `ncaawb`) from ESPN's site API summary: one parser for both
 * sports. Every difference between the men's and women's game is a row in `rules.ts` or a fact
 * the game itself reports (`format.regulation.periods`), never a branch on the sport.
 *
 * Facts this relies on, checked against live responses on 2026-11-29 (docs/verification.md,
 * "College basketball"):
 * - Plays exist from about 2010; a 2005 game has a box score and no plays.
 * - Made and missed shots share a type; only `scoringPlay` says it went in, and a missed
 *   three still has `scoreValue` 3. Type names change by era ("Three Point Jump Shot" in
 *   2016, "JumpShot" in 2025), so kinds come from the value and the text.
 * - Free throws are "MadeFreeThrow" whether made or missed, with no "1 of 2", so a trip is
 *   counted: consecutive attempts by the same shooter at the same clock.
 * - The clock shows whole seconds ("0:01").
 * - Wall clocks can be wrong (2021: five hours late, then missing); see `wallclocksTrusted`.
 */
import type { Appearance, NbaBoxLine, NbaPlay, ScoringEvent, Side } from '../../types.js';
import { clockLabel, clockToSeconds } from '../nba/ids.js';
import { timelineFromPlays } from '../nba/parse.js';

export interface NcaabEspnPlay {
  id: string;
  sequenceNumber?: string;
  type?: { id?: string; text?: string };
  text?: string;
  awayScore?: number;
  homeScore?: number;
  period?: { number?: number; displayValue?: string };
  clock?: { displayValue?: string };
  scoringPlay?: boolean;
  scoreValue?: number;
  pointsAttempted?: number;
  shootingPlay?: boolean;
  team?: { id?: string };
  participants?: Array<{ athlete?: { id?: string } }>;
  wallclock?: string;
}

export interface NcaabEspnAthleteRow {
  athlete?: { id?: string; displayName?: string };
  starter?: boolean;
  didNotPlay?: boolean;
  stats?: string[];
}

export interface NcaabEspnSummary {
  header?: {
    competitions?: Array<{
      date?: string;
      neutralSite?: boolean;
      competitors?: Array<{
        id?: string;
        homeAway?: Side;
        score?: string;
        linescores?: Array<{ displayValue?: string }>;
        /** In a national tournament game, the seed (2016 final: North Carolina 1, Villanova 2). */
        rank?: number;
      }>;
      status?: { type?: { name?: string; completed?: boolean } };
    }>;
  };
  format?: { regulation?: { periods?: number } };
  boxscore?: {
    players?: Array<{
      team?: { id?: string };
      statistics?: Array<{ keys?: string[]; names?: string[]; athletes?: NcaabEspnAthleteRow[] }>;
    }>;
  };
  plays?: NcaabEspnPlay[];
  winprobability?: Array<{ homeWinPercentage?: number; tiePercentage?: number; playId?: string }>;
  gameInfo?: { attendance?: number; venue?: { id?: string; fullName?: string } };
}

export interface NcaabParseContext {
  homeProviderTeamId: string;
  awayProviderTeamId: string;
  /** Scheduled tip-off, ISO UTC; wall clocks far from it are dropped. */
  scheduledStart: string;
  /** The sport's regulation periods, used only when the game does not say (`rules.ts`). */
  defaultRegulationPeriods: number;
}

/**
 * Wall clocks are trusted per game: when the first one is more than 90 minutes from the
 * scheduled tip, the feed's clock is wrong for the whole game (2021-01-15, event 401263397:
 * tip 02:00Z, first play 07:02Z) and every wall clock is dropped. A single wall clock more
 * than four hours after the tip, or before it, is dropped as well.
 */
const FIRST_CLOCK_TOLERANCE_MS = 90 * 60 * 1000;
const GAME_WINDOW_AFTER_MS = 4 * 60 * 60 * 1000;
const GAME_WINDOW_BEFORE_MS = 30 * 60 * 1000;

export function wallclocksTrusted(
  plays: readonly NcaabEspnPlay[],
  scheduledStart: string,
): boolean {
  const s = Date.parse(scheduledStart);
  const first = plays.find((p) => p.wallclock && Number.isFinite(Date.parse(p.wallclock)));
  if (!first || !Number.isFinite(s)) return false;
  return Math.abs(Date.parse(first.wallclock!) - s) <= FIRST_CLOCK_TOLERANCE_MS;
}

/**
 * Regulation periods as the game itself played them: the plays' period names ("1st Half",
 * "1st Quarter") when there are plays, else ESPN's `format.regulation.periods`, else the
 * fallback. The format field alone is a hint, not a fact: 31 of 6,003 men's games in
 * 2017-18 say 4 (UMBC at Virginia, 401025813, played in halves), and sportsdataverse copies it.
 */
export function gameRegulationPeriods(summary: NcaabEspnSummary, fallback: number): number {
  const played = playedRegulationPeriods(summary);
  if (played != null) return played;
  const n = summary.format?.regulation?.periods;
  return typeof n === 'number' && n > 0 ? n : fallback;
}

/** 2 when the plays name halves, 4 when they name quarters, null with no plays to read. */
export function playedRegulationPeriods(summary: NcaabEspnSummary): number | null {
  for (const p of summary.plays ?? []) {
    const name = p.period?.displayValue ?? '';
    if (/half/i.test(name)) return 2;
    if (/quarter/i.test(name)) return 4;
  }
  return null;
}

/** Periods in the line score (overtime included), the longer side's; null when there is none. */
export function lineScorePeriods(summary: NcaabEspnSummary): number | null {
  const comps = summary.header?.competitions?.[0]?.competitors ?? [];
  const n = Math.max(0, ...comps.map((c) => c.linescores?.length ?? 0));
  return n > 0 ? n : null;
}

export type PeriodsVerdict = 'agree' | 'format_disagrees' | 'played_contradicts';

/**
 * The backfill's check of one game against the season table (periods.ts). What the game
 * played stops the backfill when it contradicts the table: the plays' period names, or the
 * line score (from before plays exist). A line score counts overtimes, so it can only prove
 * a game was not in quarters (two or three periods against a table of four); four periods
 * against a table of two may be a double overtime in halves. ESPN's format field disagreeing
 * on its own is counted and reported, never fatal (401025813). Neither present: the table.
 */
export function checkPeriods(
  summary: NcaabEspnSummary,
  tablePeriods: number,
  lineScoreCount: number | null = lineScorePeriods(summary),
): PeriodsVerdict {
  const played = playedRegulationPeriods(summary);
  if (played != null && played !== tablePeriods) return 'played_contradicts';
  if (lineScoreCount != null && lineScoreCount < tablePeriods) return 'played_contradicts';
  const n = summary.format?.regulation?.periods;
  if (typeof n === 'number' && n !== tablePeriods) return 'format_disagrees';
  return 'agree';
}

function trustedWallclock(raw: string | undefined, scheduledStart: string): string | null {
  if (!raw) return null;
  const t = Date.parse(raw);
  const s = Date.parse(scheduledStart);
  if (!Number.isFinite(t) || !Number.isFinite(s)) return null;
  if (t < s - GAME_WINDOW_BEFORE_MS || t > s + GAME_WINDOW_AFTER_MS) return null;
  return new Date(t).toISOString();
}

const isFreeThrow = (p: NcaabEspnPlay): boolean =>
  /free ?throw/i.test(p.type?.text ?? '') || /free throw/i.test(p.text ?? '');

/** The NBA vocabulary nbaScorer reads: '3pt', '2pt', 'freethrow', or the feed's own word. */
function actionTypeOf(p: NcaabEspnPlay): string {
  if (isFreeThrow(p)) return 'freethrow';
  if (p.shootingPlay) {
    const value = p.scoreValue ?? p.pointsAttempted ?? 0;
    if (value === 3 || /three point/i.test(p.text ?? '')) return '3pt';
    return '2pt';
  }
  const t = (p.type?.text ?? '').toLowerCase();
  if (t === 'end period' || t === 'end game') return 'period';
  return t.replace(/\s+/g, '_') || 'other';
}

/** 'dunk', 'layup', 'jump shot' or 'tip', what nbaTwoKind reads; from the text, not the type. */
function subTypeOf(p: NcaabEspnPlay): string | null {
  const text = `${p.type?.text ?? ''} ${p.text ?? ''}`.toLowerCase();
  if (/dunk/.test(text)) return 'dunk';
  if (/lay ?up/.test(text)) return 'layup';
  if (/tip/.test(text)) return 'tip';
  if (/jump/.test(text)) return 'jump shot';
  return null;
}

/** The shooter's name: ESPN's text begins with it ("Kris Jenkins made Three Point Jumper."). */
function shooterName(text: string | undefined): string | null {
  const m = /^(.+?) (made|missed) /.exec(text ?? '');
  return m ? m[1]!.trim() : null;
}

/**
 * Plays in order with the running score, in the NBA's play shape so the scoring kinds, the
 * timeline and the moment detectors are shared. ESPN's score is the score after the play.
 */
export function parseNcaabPlays(
  summary: NcaabEspnSummary,
  ctx: Pick<NcaabParseContext, 'homeProviderTeamId' | 'scheduledStart'>,
  names: ReadonlyMap<string, string> = new Map(),
): NbaPlay[] {
  const raw = summary.plays ?? [];
  const clocksOk = wallclocksTrusted(raw, ctx.scheduledStart);
  const out: NbaPlay[] = [];
  let home = 0;
  let away = 0;
  raw.forEach((p, index) => {
    const h = Number(p.homeScore ?? home);
    const a = Number(p.awayScore ?? away);
    const ok = Number.isFinite(h) && Number.isFinite(a) && h + a >= home + away;
    const before = home + away;
    if (ok) {
      home = h;
      away = a;
    }
    const scored = Boolean(p.scoringPlay) && ok && home + away > before;
    const teamId = p.team?.id ?? null;
    const side: Side | null =
      teamId == null ? null : teamId === ctx.homeProviderTeamId ? 'home' : 'away';
    const actionType = actionTypeOf(p);
    const isFt = actionType === 'freethrow';
    const isFieldGoal = actionType === '2pt' || actionType === '3pt';
    const playerId = p.participants?.[0]?.athlete?.id ?? null;
    const clock = p.clock?.displayValue ?? null;
    out.push({
      actionNumber: index + 1,
      period: p.period?.number ?? 0,
      clock: clockLabel(clock),
      periodSecondsRemaining: clockToSeconds(clock),
      timeActual: clocksOk ? trustedWallclock(p.wallclock, ctx.scheduledStart) : null,
      actionType,
      subType: isFieldGoal && actionType === '2pt' ? subTypeOf(p) : null,
      description: p.text ?? '',
      homeScore: home,
      awayScore: away,
      isScoringPlay: scored,
      side,
      playerId,
      playerName: playerId ? (names.get(playerId) ?? shooterName(p.text)) : null,
      points: scored ? home + away - before : 0,
      isFieldGoal,
      shotMade: isFieldGoal || isFt ? Boolean(p.scoringPlay) : null,
      freeThrowOf: null,
    });
  });
  // Free throw trips: consecutive attempts by one shooter in one period at one clock.
  for (let i = 0; i < out.length; i++) {
    const p = out[i]!;
    if (p.actionType !== 'freethrow' || p.freeThrowOf != null) continue;
    const trip = [i];
    for (let j = i + 1; j < out.length; j++) {
      const q = out[j]!;
      if (q.period !== p.period || q.clock !== p.clock) break;
      if (q.actionType !== 'freethrow') continue; // a rebound or substitution between attempts
      if (q.playerId !== p.playerId) break;
      trip.push(j);
    }
    trip.forEach((k, n) => {
      out[k]!.freeThrowOf = `${n + 1} of ${trip.length}`;
    });
  }
  return out;
}

/** The scoring timeline: one row per score change, kinds and scorer as the NBA's. */
export function ncaabTimeline(plays: readonly NbaPlay[]): ScoringEvent[] {
  return timelineFromPlays(plays);
}

const num = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

export interface NcaabBox {
  boxLines: NbaBoxLine[];
  appearances: Appearance[];
  names: Map<string, string>;
}

/**
 * Box score lines. "Appeared" is any minutes or any stat line; a did-not-play row is not an
 * appearance. Old box scores have no minutes (blank), so a line with points or rebounds
 * still counts.
 */
export function parseNcaabBox(
  summary: NcaabEspnSummary,
  ctx: Pick<NcaabParseContext, 'homeProviderTeamId' | 'awayProviderTeamId'>,
): NcaabBox {
  const boxLines: NbaBoxLine[] = [];
  const appearances: Appearance[] = [];
  const names = new Map<string, string>();
  for (const team of summary.boxscore?.players ?? []) {
    const teamId = team.team?.id ?? '';
    const side: Side = teamId === ctx.homeProviderTeamId ? 'home' : 'away';
    for (const group of team.statistics ?? []) {
      const keys = group.keys ?? [];
      const at = (k: string): number => keys.indexOf(k);
      for (const row of group.athletes ?? []) {
        const id = row.athlete?.id;
        const name = row.athlete?.displayName;
        if (!id || !name) continue;
        names.set(id, name);
        if (row.didNotPlay) continue;
        const stats = row.stats ?? [];
        const stat = (k: string): number => (at(k) >= 0 ? num(stats[at(k)]) : 0);
        const minutes = stat('minutes');
        const line = {
          points: stat('points'),
          rebounds: stat('rebounds'),
          assists: stat('assists'),
          steals: stat('steals'),
          blocks: stat('blocks'),
        };
        const anything = stats.some((s) => s !== '' && s !== '0' && s !== '0-0' && s !== '--');
        if (minutes <= 0 && !anything) continue;
        boxLines.push({ playerId: id, playerName: name, side, minutes, ...line });
        appearances.push({
          providerPlayerId: id,
          fullName: name,
          providerTeamId: side === 'home' ? ctx.homeProviderTeamId : ctx.awayProviderTeamId,
          line: {
            pts: line.points,
            reb: line.rebounds,
            ast: line.assists,
            stl: line.steals,
            blk: line.blocks,
          },
        });
      }
    }
  }
  return { boxLines, appearances, names };
}

/** Attendance, or null where ESPN prints 0 (it means "not reported"). */
export function ncaabAttendance(summary: NcaabEspnSummary): number | null {
  const n = summary.gameInfo?.attendance;
  return typeof n === 'number' && n > 0 ? n : null;
}

/** Periods played including overtime: the highest period any play reached, else regulation. */
export function periodsPlayed(plays: readonly NbaPlay[], regulation: number): number {
  return plays.reduce((m, p) => Math.max(m, p.period), 0) || regulation;
}
