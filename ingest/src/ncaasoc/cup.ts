/**
 * The College Cup by round, from ESPN's boards and a hand-kept frame (session C). ESPN does not
 * mark the tournament before 2024 and marks it unreliably since (three 2026 third-round matches
 * carry the regular-season type), and `neutralSite` is always null, so the round comes from the
 * bracket itself:
 *
 *   - the frame, kept by hand in `seed/college_cup_{year}.json`: the first round's days, the
 *     final's day, the field size and the champion;
 *   - every match with a Division I side from the first round's first day to the final's
 *     day is a tournament match (the season is over for everyone else by then), unless the frame
 *     lists it under `exclude` with why;
 *   - a match in the first round's days is the first round; a side whose first tournament match
 *     comes later had a bye (the top 16 seeds of a 48-team field), so it entered in the second;
 *     after that a match's round is one more than the wins its sides have in the tournament.
 *     Both sides must agree, or the frame is wrong and nothing is written.
 *
 * The counts must then be the field's (a 64-team field is 32, 16, 8, 4, 2, 1; a 48-team field
 * 16, 16, 8, 4, 2, 1), the final's winner must be the frame's champion, and from 2024 every
 * round ESPN does type must agree with ours.
 */
import {
  COLLEGE_CUP_ROUNDS,
  espnCupRound,
  parseCollegeSoccerEvent,
  type CollegeCupGame,
  type CollegeCupRound,
  type CollegeSoccerEvent,
  type CollegeSoccerSport,
} from '@jinx/core';

export interface CupFrame {
  /** Teams in the field: 64, 48, or 36 and 48 for the spring 2021 tournaments. */
  teams: number;
  /** The first round's board days, YYYYMMDD, inclusive. */
  first_round: [string, string];
  /** The final's board day, YYYYMMDD. */
  final: string;
  /** The champion's short name (seed/college_teams.json `nickname`), checked against the final. */
  champion: string | null;
  /** Rounds played at one neutral site: the College Cup semifinals and final, or every round. */
  neutral_rounds: CollegeCupRound[];
  /** ESPN event ids in the window that are not tournament matches, each with why. */
  exclude?: Record<string, string>;
  /**
   * Who went through where ESPN's board names no winner, by ESPN event id, each from the NCAA's
   * bracket: a shootout ESPN kept as a level 2OT final, or a match the board never finished.
   * The match's own row is untouched; only the bracket reads this.
   */
  advanced?: Record<string, { team: string; why: string }>;
  /** Generated: ESPN event id -> the match's round. */
  games?: Record<string, CollegeCupRound>;
}

export interface CupFile {
  _comment: string[];
  season: number;
  ncaams: CupFrame;
  ncaaws: CupFrame;
}

/** Matches per round for a field size, in round order. */
export function roundSizes(teams: number): number[] {
  // A field of n plays n - 1 matches; the rounds after the first halve from 16.
  const later = [16, 8, 4, 2, 1];
  const firstRound = teams - 1 - later.reduce((a, b) => a + b, 0);
  if (firstRound <= 0) throw new Error(`Unsupported field of ${teams}`);
  return [firstRound, ...later];
}

/** The board day (YYYYMMDD) a match was read from: kept by the caller per event. */
export type DayOf = (eventId: string) => string;

export interface CupResult {
  games: Record<string, CollegeCupRound>;
  counts: Record<CollegeCupRound, number>;
  champion: string | null;
  problems: string[];
}

export function assignRounds(
  sport: CollegeSoccerSport,
  frame: CupFrame,
  events: readonly CollegeSoccerEvent[],
  dayOf: DayOf,
  isDivisionOne: (id: string) => boolean,
  nameOf: (id: string) => string,
): CupResult {
  const problems: string[] = [];
  const [r1From, r1To] = frame.first_round;
  const inWindow = events
    .filter((e) => {
      const d = dayOf(e.id);
      return d >= r1From && d <= frame.final;
    })
    // A side the foundation's seed lacks still plays (Tennessee's women are not in it): one
    // Division I side is enough, and ESPN's "TBD" placeholders for unset pairings are not sides.
    .filter((e) => e.competitions[0]!.competitors.some((c) => isDivisionOne(c.team.id)))
    .filter(
      (e) => !e.competitions[0]!.competitors.some((c) => /^TBD\b/.test(c.team.displayName ?? '')),
    )
    .filter((e) => !frame.exclude?.[e.id])
    .map((e) => ({ e, g: parseCollegeSoccerEvent(sport, e) }))
    // A cancelled or postponed entry is not a match; the replayed one is on its own day.
    .filter(({ g }) => g.status === 'final' || g.status === 'scheduled' || g.status === 'live')
    .sort(
      (a, b) =>
        a.g.scheduledStart.localeCompare(b.g.scheduledStart) || a.e.id.localeCompare(b.e.id),
    );

  const wins = new Map<string, number>();
  const entered = new Map<string, number>(); // team -> the round it entered in
  const out: Record<string, CollegeCupRound> = {};
  const counts = Object.fromEntries(COLLEGE_CUP_ROUNDS.map((r) => [r, 0])) as Record<
    CollegeCupRound,
    number
  >;
  let champion: string | null = null;
  for (const { e, g } of inWindow) {
    const day = dayOf(e.id);
    const sides = [g.homeProviderTeamId, g.awayProviderTeamId];
    const firstRound = day <= r1To;
    const roundOf = (team: string): number => {
      if (!entered.has(team)) entered.set(team, firstRound ? 1 : 2);
      return entered.get(team)! + (wins.get(team) ?? 0);
    };
    const [rh, ra] = sides.map(roundOf) as [number, number];
    if (rh !== ra) {
      problems.push(
        `${e.id} ${day} ${nameOf(sides[0]!)} (round ${rh}) v ${nameOf(sides[1]!)} (round ${ra}): the sides disagree`,
      );
      continue;
    }
    const round = COLLEGE_CUP_ROUNDS[rh - 1];
    if (!round) {
      problems.push(`${e.id} ${day}: round ${rh} is past the final`);
      continue;
    }
    out[e.id] = round;
    counts[round]++;
    const espn = espnCupRound(e.season.slug);
    if (espn && espn !== round)
      problems.push(`${e.id} ${day}: ESPN says ${espn}, the bracket ${round}`);
    const override = frame.advanced?.[e.id];
    const through = override
      ? sides.find((t) => nameOf(t) === override.team)
      : g.status === 'final'
        ? g.winnerProviderTeamId
        : null;
    if (override && !through) problems.push(`${e.id} ${day}: ${override.team} is not in it`);
    if (g.status === 'final' && !through) {
      problems.push(`${e.id} ${day}: a tournament match without a winner`);
      continue;
    }
    if (through) {
      wins.set(through, (wins.get(through) ?? 0) + 1);
      if (round === 'college_cup_final') champion = nameOf(through);
    }
  }
  const sizes = roundSizes(frame.teams);
  COLLEGE_CUP_ROUNDS.forEach((r, i) => {
    if (counts[r] !== sizes[i])
      problems.push(`${r}: ${counts[r]} matches, a field of ${frame.teams} plays ${sizes[i]}`);
  });
  if (frame.champion && champion && champion !== frame.champion)
    problems.push(`champion: the final's winner is ${champion}, the frame says ${frame.champion}`);
  return { games: out, counts, champion, problems };
}

/** The seed as the parser takes it: event id -> round and neutral flag. */
export function cupMap(frame: CupFrame | undefined): Map<string, CollegeCupGame> {
  const out = new Map<string, CollegeCupGame>();
  for (const [id, round] of Object.entries(frame?.games ?? {}))
    out.set(id, { round, neutral: frame!.neutral_rounds.includes(round) });
  return out;
}
