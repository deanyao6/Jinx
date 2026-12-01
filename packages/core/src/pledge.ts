/**
 * Pledge lock rules (SPEC.md 6.3, 6.4, 6.5).
 *  - Estimated lock: what the app counts down to before the game.
 *  - True lock: computed from play-by-play after the game, used to validate pledges.
 */
import { mlsTrueLock } from './providers/mls/detail.js';
import { clockToSeconds } from './providers/nba/ids.js';
import { ncaabTrueLock } from './providers/ncaab/lock.js';
import { BASKETBALL_FORMATS } from './providers/ncaab/rules.js';
import type { CanonicalGameDetail, LiveState, MlbPlay, NbaPlay, NflPlay, Sport } from './types.js';

export const PLEDGE_GRACE_MS = 60_000;

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Check-in window: 3 hours before start until 1 hour after final (or 6 hours after start when unknown). */
export function checkInWindow(
  scheduledStart: string,
  finalAt: string | null,
): { opensAt: string; closesAt: string } {
  const start = Date.parse(scheduledStart);
  const closes = finalAt ? Date.parse(finalAt) + HOUR : start + 6 * HOUR;
  return {
    opensAt: new Date(start - 3 * HOUR).toISOString(),
    closesAt: new Date(closes).toISOString(),
  };
}

export function isWithinCheckInWindow(
  now: string,
  scheduledStart: string,
  finalAt: string | null,
): boolean {
  const w = checkInWindow(scheduledStart, finalAt);
  const t = Date.parse(now);
  return t >= Date.parse(w.opensAt) && t <= Date.parse(w.closesAt);
}

/** Geofence test: within venue radius plus reported accuracy (accuracy capped at +200 m). */
export function isInsideGeofence(distanceM: number, accuracyM: number, geofenceM: number): boolean {
  return distanceM <= geofenceM + Math.min(Math.max(accuracyM, 0), 200);
}

/** Great-circle distance in meters. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(a));
}

export interface EstimatedLock {
  /** ISO time the countdown targets. */
  at: string;
  /** True when the lock has already happened according to live data. */
  locked: boolean;
  /** Copy for the UI. */
  reason:
    | 'first_score'
    | 'end_of_first'
    | 'ten_minutes_q1'
    | 'eight_minutes_h1'
    | 'estimate'
    | 'live_fallback';
}

/**
 * The lock rule per sport, as a table (SPEC 6.4; the NBA row decided 2026-09-17).
 *
 *   MLB  the first run or the end of the 1st inning; estimate start + 30 minutes.
 *   NFL  the first score or 10:00 left in Q1; estimate start + 12 minutes, no live data.
 *   NBA  the end of the 1st quarter and nothing sooner: a first basket comes within seconds
 *        and would make picking impossible. Estimate start + 30 minutes.
 */
export const LOCK_RULES: Record<
  Sport,
  {
    estimateMinutes: number;
    firstScoreLocks: boolean;
    live: boolean;
    /**
     * A lock inside the first period: this period, at this many seconds left (college
     * basketball in halves locks with 8:00 left in the first half). Absent: the end of the first.
     */
    lockAt?: { period: number; secondsRemaining: number };
  }
> = {
  mlb: { estimateMinutes: 30, firstScoreLocks: true, live: true },
  nfl: { estimateMinutes: 12, firstScoreLocks: true, live: false },
  nba: { estimateMinutes: 30, firstScoreLocks: false, live: true },
  // The first goal or halftime locks; kick-offs run about 13 minutes late, so the estimate is a
  // quarter of an hour. Live state comes from the phone (features/live/feeds.ts).
  mls: { estimateMinutes: 15, firstScoreLocks: true, live: true },
  // College football: the first score or the end of the first quarter, whichever comes first
  // (01_football.md section 2). Live state comes from the phone (ESPN's college scoreboard, D6).
  ncaaf: { estimateMinutes: 12, firstScoreLocks: true, live: true },
  // Pending: each owning session writes the real rule and its pledge.test.ts cases.
  // College basketball (session B): the format's lock point (providers/ncaab/rules.ts).
  // Men, halves: 8:00 left in the first half, estimate tip + 20. Women, quarters: the end of
  // the first quarter, as the NBA, estimate tip + 25. Live from the phone (feeds.ts, D6).
  ncaamb: {
    estimateMinutes: BASKETBALL_FORMATS[2].lockEstimateMinutes,
    firstScoreLocks: false,
    live: true,
    lockAt: BASKETBALL_FORMATS[2].lockAt,
  },
  ncaawb: {
    estimateMinutes: BASKETBALL_FORMATS[4].lockEstimateMinutes,
    firstScoreLocks: false,
    live: true,
  },
  // College soccer (session C): the MLS rule, the first goal or halftime. The phone reads the
  // match from ESPN's summary (features/live/feeds.ts); without it, nothing reports the first
  // goal, so the estimate is halftime: kickoff plus 45 minutes (03_soccer.md section 2).
  ncaams: { estimateMinutes: 45, firstScoreLocks: true, live: true },
  ncaaws: { estimateMinutes: 45, firstScoreLocks: true, live: true },
};

/**
 * Estimated lock for the countdown. MLB and the NBA use live state when available (MLB locks
 * on a run or at the end of the first; the NBA at the end of the first period); otherwise
 * scheduled start plus the sport's estimate. NFL is scheduled start + 12 minutes.
 */
export function estimatedLock(
  sport: Sport,
  scheduledStart: string,
  live: LiveState | null,
  now: string,
): EstimatedLock {
  const start = Date.parse(scheduledStart);
  const rule = LOCK_RULES[sport] ?? LOCK_RULES.mlb;
  if (!rule.live) {
    const at = new Date(start + rule.estimateMinutes * MIN).toISOString();
    return {
      at,
      locked: Date.parse(now) >= start + rule.estimateMinutes * MIN,
      reason: 'estimate',
    };
  }
  if (live) {
    if (rule.firstScoreLocks && (live.homeScore > 0 || live.awayScore > 0))
      return { at: live.fetchedAt, locked: true, reason: 'first_score' };
    const inLockPeriod = rule.lockAt != null && (live.inning ?? 0) === rule.lockAt.period;
    const clockLeft = clockToSeconds(live.clock ?? null);
    const pastFirst =
      (live.inning ?? 0) > 1 ||
      ((live.inning ?? 0) === 1 && live.inningState === 'end') ||
      // A lock inside the period: the clock reaches it, or the period is over (halftime ends the
      // 1st half, and the clock is gone by then).
      (inLockPeriod &&
        (live.inningState === 'halftime' ||
          (clockLeft != null && clockLeft <= rule.lockAt!.secondsRemaining))) ||
      live.status === 'final';
    if (pastFirst)
      return {
        at: live.fetchedAt,
        locked: true,
        reason: rule.lockAt != null ? 'eight_minutes_h1' : 'end_of_first',
      };
    // Still in the first: keep the fallback timer as the visible target.
    const at = new Date(
      Math.max(start + rule.estimateMinutes * MIN, Date.parse(live.fetchedAt) + MIN),
    ).toISOString();
    return { at, locked: false, reason: 'live_fallback' };
  }
  const at = new Date(start + rule.estimateMinutes * MIN).toISOString();
  return { at, locked: Date.parse(now) >= start + rule.estimateMinutes * MIN, reason: 'estimate' };
}

export interface TrueLock {
  /** Null when the timeline lacks usable timestamps. */
  at: string | null;
  reliable: boolean;
  reason: 'first_score' | 'end_of_first' | 'ten_minutes_q1' | 'eight_minutes_h1' | 'unknown';
}

function mlbTrueLock(plays: MlbPlay[]): TrueLock {
  let firstRun: string | null = null;
  let firstRunMissing = false;
  let endOfFirst: string | null = null;
  let endOfFirstMissing = false;
  for (const p of plays) {
    if (firstRun === null && (p.homeScore > 0 || p.awayScore > 0)) {
      if (p.endTime) firstRun = p.endTime;
      else firstRunMissing = true;
      break;
    }
  }
  const bottomFirst = plays.filter((p) => p.inning === 1 && p.half === 'bottom');
  const last = bottomFirst[bottomFirst.length - 1];
  if (last) {
    if (last.endTime) endOfFirst = last.endTime;
    else endOfFirstMissing = true;
  }
  const candidates: { at: string; reason: TrueLock['reason'] }[] = [];
  if (firstRun) candidates.push({ at: firstRun, reason: 'first_score' });
  if (endOfFirst) candidates.push({ at: endOfFirst, reason: 'end_of_first' });
  if (candidates.length === 0) return { at: null, reliable: false, reason: 'unknown' };
  candidates.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const best = candidates[0]!;
  // Unreliable if the event that might have come first had no timestamp.
  const reliable = !firstRunMissing && !endOfFirstMissing;
  return { at: best.at, reliable, reason: best.reason };
}

function nflTrueLock(plays: NflPlay[]): TrueLock {
  let firstScore: string | null = null;
  let firstScoreMissing = false;
  let tenMin: string | null = null;
  let tenMinMissing = false;
  for (const p of plays) {
    if (firstScore === null && (p.homeScore > 0 || p.awayScore > 0)) {
      if (p.timeOfDay) firstScore = p.timeOfDay;
      else firstScoreMissing = true;
      break;
    }
  }
  for (const p of plays) {
    if (p.qtr === 1 && p.quarterSecondsRemaining !== null && p.quarterSecondsRemaining <= 600) {
      if (p.timeOfDay) tenMin = p.timeOfDay;
      else tenMinMissing = true;
      break;
    }
    if (p.qtr > 1) break;
  }
  const candidates: { at: string; reason: TrueLock['reason'] }[] = [];
  if (firstScore) candidates.push({ at: firstScore, reason: 'first_score' });
  if (tenMin) candidates.push({ at: tenMin, reason: 'ten_minutes_q1' });
  if (candidates.length === 0) return { at: null, reliable: false, reason: 'unknown' };
  candidates.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const best = candidates[0]!;
  return { at: best.at, reliable: !firstScoreMissing && !tenMinMissing, reason: best.reason };
}

/**
 * NBA: the wall-clock time of the last play of the first period, which only the CDN feed
 * carries. The stats.nba.com feed has no wall clock at all, so a game from it stays valid.
 */
function nbaTrueLock(plays: NbaPlay[]): TrueLock {
  const first = plays.filter((p) => p.period === 1);
  const last = first[first.length - 1];
  if (!last) return { at: null, reliable: false, reason: 'unknown' };
  if (!last.timeActual) return { at: null, reliable: false, reason: 'end_of_first' };
  return { at: last.timeActual, reliable: true, reason: 'end_of_first' };
}

/**
 * College football: the first score, or the end of the first quarter, whichever came first. ESPN's plays carry a wall clock from about 2014; an older game has none and stays valid.
 */
function ncaafTrueLock(plays: NflPlay[]): TrueLock {
  let firstScore: string | null = null;
  let firstScoreMissing = false;
  for (const p of plays) {
    if (p.homeScore > 0 || p.awayScore > 0) {
      if (p.timeOfDay) firstScore = p.timeOfDay;
      else firstScoreMissing = true;
      break;
    }
  }
  // ESPN stamps the quarter's closing marker with a stale time (the 2024 Michigan at Ohio State
  // marker carries the kickoff's), so the quarter ends when the second quarter's first play is
  // stamped: the earliest wall clock in the second quarter. That is late by a commercial
  // break, which only ever favours the fan.
  const second = plays.filter((p) => p.qtr === 2);
  const stamps = second.map((p) => p.timeOfDay).filter((t): t is string => t != null);
  const endOfFirst = stamps.length > 0 ? [...stamps].sort()[0]! : null;
  const endOfFirstMissing = second.length > 0 && stamps.length === 0;
  const candidates: { at: string; reason: TrueLock['reason'] }[] = [];
  if (firstScore) candidates.push({ at: firstScore, reason: 'first_score' });
  if (endOfFirst) candidates.push({ at: endOfFirst, reason: 'end_of_first' });
  if (candidates.length === 0) return { at: null, reliable: false, reason: 'unknown' };
  candidates.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const best = candidates[0]!;
  return { at: best.at, reliable: !firstScoreMissing && !endOfFirstMissing, reason: best.reason };
}

/** Authoritative lock time from play-by-play (SPEC 6.5.1). */
export function trueLock(detail: CanonicalGameDetail): TrueLock {
  switch (detail.plays.sport) {
    case 'mlb':
      return mlbTrueLock(detail.plays.items);
    case 'nfl':
      return nflTrueLock(detail.plays.items);
    case 'nba':
      return nbaTrueLock(detail.plays.items);
    case 'mls':
      return mlsTrueLock(detail.plays.items);
    case 'ncaaf':
      return ncaafTrueLock(detail.plays.items);
    case 'ncaamb':
    case 'ncaawb':
      return ncaabTrueLock(detail.plays.sport, detail.season, detail.plays.items);
  }
}

export type PledgeValidation =
  | { status: 'valid'; reason: 'before_lock' | 'unreliable_timestamps' }
  | { status: 'void'; reason: 'after_lock' };

/** SPEC 6.5.2-3: valid if pledged at or before the lock (+60 s grace); missing data never voids. */
export function validatePledge(
  pledgedAt: string,
  lock: TrueLock,
  graceMs = PLEDGE_GRACE_MS,
): PledgeValidation {
  if (lock.at === null || !lock.reliable)
    return { status: 'valid', reason: 'unreliable_timestamps' };
  return Date.parse(pledgedAt) <= Date.parse(lock.at) + graceMs
    ? { status: 'valid', reason: 'before_lock' }
    : { status: 'void', reason: 'after_lock' };
}

/** Result of a pledge from the final score. */
export function pledgeResult(
  pledgedSide: 'home' | 'away',
  homeScore: number,
  awayScore: number,
): 'win' | 'loss' | 'tie' {
  if (homeScore === awayScore) return 'tie';
  const homeWon = homeScore > awayScore;
  return (pledgedSide === 'home') === homeWon ? 'win' : 'loss';
}
