/**
 * College basketball moments, both sports (02_basketball.md section 2). Pure, fixture-tested.
 *
 * - overtime: the game went past regulation (two halves or four quarters, from the game).
 * - buzzer_beater: a made field goal that tied it or put the shooter's side ahead, with the
 *   clock showing 0:01 or less, in the last regulation period or an overtime, and no score
 *   after it in that period. ESPN's clock is whole seconds (Kris Jenkins' 2016 winner reads
 *   "0:01"), so "1.0 s or less" is the closest the feed allows.
 * - comeback_20: the winner trailed by 20 or more. The team's.
 * - forty_points (40 to 49), fifty_points (50 or more, gold, and the NBA's type so the
 *   "See a 50-point game" list counts it), triple_double, quadruple_double: box lines.
 * - upset: an unranked team beat an AP top 10 team. AP ranks only; a seed is never a rank.
 * - seed_upset: in the national tournament, a 12 seed or lower beat a 5 seed or higher (the
 *   brief's "a 12 over a 5 or worse"). Detail carries both seeds and the gap.
 *   RARE_SEED_GAP is the brief's "4 seed-lines or more", which every 12-over-5 already
 *   clears (a 7-line gap); asked of session I on 2026-11-29, kept literal until answered.
 */
import type { GameEvent, NbaBoxLine, NbaPlay, Side } from '../../types.js';
import { doubleDigitCategories } from '../nba/moments.js';
import type { BasketballFormat } from './rules.js';

/** College basketball moments are ordinary GameEvents; `forty_points` and `seed_upset` are its types. */
export type NcaabMomentType = GameEvent['type'];
export type NcaabMoment = GameEvent;

export interface NcaabMomentInput {
  plays: readonly NbaPlay[];
  boxLines: readonly NbaBoxLine[];
  format: BasketballFormat;
  homeScore: number | null;
  awayScore: number | null;
  /** AP rank 1-25, null when unranked or in a tournament game. */
  homeRank?: number | null;
  awayRank?: number | null;
  /** National tournament seed 1-16, null outside it. */
  homeSeed?: number | null;
  awaySeed?: number | null;
}

const BUZZER_SECONDS = 1;
const COMEBACK_DEFICIT = 20;
const FORTY = 40;
const FIFTY = 50;
const UPSET_TOP = 10;
const SEED_UPSET_WINNER_AT_LEAST = 12;
const SEED_UPSET_LOSER_AT_MOST = 5;
export const RARE_SEED_GAP = 4;

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');
const lead = (p: { homeScore: number; awayScore: number }, s: Side): number =>
  s === 'home' ? p.homeScore - p.awayScore : p.awayScore - p.homeScore;

function winner(input: NcaabMomentInput): Side | null {
  const { homeScore: h, awayScore: a } = input;
  if (h == null || a == null || h === a) return null;
  return h > a ? 'home' : 'away';
}

const game = (type: NcaabMomentType, side: Side | null, detail: Record<string, unknown>) => ({
  type,
  side,
  providerPlayerId: null,
  playerName: null,
  occurredAt: null,
  detail,
});

function lineMoment(type: NcaabMomentType, line: NbaBoxLine, extra = {}): NcaabMoment {
  return {
    type,
    side: line.side,
    providerPlayerId: line.playerId,
    playerName: line.playerName,
    occurredAt: null,
    detail: {
      points: line.points,
      rebounds: line.rebounds,
      assists: line.assists,
      steals: line.steals,
      blocks: line.blocks,
      ...extra,
    },
  };
}

export function detectNcaabMoments(input: NcaabMomentInput): NcaabMoment[] {
  const { plays, format } = input;
  const events: NcaabMoment[] = [];
  const win = winner(input);
  const reg = format.regulationPeriods;

  const periods = plays.reduce((m, p) => Math.max(m, p.period), 0);
  if (periods > reg) {
    const firstOt = plays.find((p) => p.period > reg);
    events.push({
      ...game('overtime', null, {
        periods,
        overtimes: periods - reg,
        homeScore: input.homeScore,
        awayScore: input.awayScore,
      }),
      occurredAt: firstOt?.timeActual ?? null,
    });
  }

  // Buzzer-beater: the period's last made field goal, at 0:01 or less, that tied or won it.
  const scoring = plays.filter((p) => p.isScoringPlay);
  scoring.forEach((p, i) => {
    if (!p.isFieldGoal || p.side == null || p.period < reg) return;
    if (p.periodSecondsRemaining == null || p.periodSecondsRemaining > BUZZER_SECONDS) return;
    const next = scoring[i + 1];
    if (next && next.period === p.period) return;
    const prev = scoring[i - 1];
    const before = prev ?? { homeScore: 0, awayScore: 0 };
    const leadBefore = lead(before, p.side);
    const leadAfter = lead(p, p.side);
    if (leadBefore > 0 || leadAfter < 0) return;
    events.push({
      type: 'buzzer_beater',
      side: p.side,
      providerPlayerId: p.playerId,
      playerName: p.playerName,
      occurredAt: p.timeActual,
      detail: {
        period: p.period,
        clock: p.clock,
        description: p.description,
        homeScore: p.homeScore,
        awayScore: p.awayScore,
        points: p.points,
        winning: leadAfter > 0,
        tying: leadAfter === 0,
        overtime: p.period > reg,
      },
    });
  });

  for (const line of input.boxLines) {
    // Fifty is the NBA's `fifty_points`, so "See a 50-point game" counts college too.
    if (line.points >= FIFTY) events.push(lineMoment('fifty_points', line));
    else if (line.points >= FORTY) events.push(lineMoment('forty_points', line));
    const categories = doubleDigitCategories(line);
    if (categories >= 4) events.push(lineMoment('quadruple_double', line, { categories }));
    else if (categories === 3) events.push(lineMoment('triple_double', line, { categories }));
  }

  if (win != null) {
    let deficit = 0;
    let at: NbaPlay | null = null;
    for (const p of plays) {
      const d = -lead(p, win);
      if (d > deficit) {
        deficit = d;
        at = p;
      }
    }
    if (deficit >= COMEBACK_DEFICIT && at) {
      events.push({
        ...game('comeback_20', win, {
          maxDeficit: deficit,
          deficit,
          period: at.period,
          clock: at.clock,
          homeScore: at.homeScore,
          awayScore: at.awayScore,
          finalHomeScore: input.homeScore,
          finalAwayScore: input.awayScore,
          trailing: other(win),
        }),
        occurredAt: at.timeActual,
      });
    }

    const rank = (s: Side) => (s === 'home' ? input.homeRank : input.awayRank) ?? null;
    const seed = (s: Side) => (s === 'home' ? input.homeSeed : input.awaySeed) ?? null;
    const loser = other(win);
    const loserRank = rank(loser);
    if (rank(win) == null && loserRank != null && loserRank <= UPSET_TOP) {
      events.push(game('upset', win, { loserRank }));
    }
    const ws = seed(win);
    const ls = seed(loser);
    if (
      ws != null &&
      ls != null &&
      ws >= SEED_UPSET_WINNER_AT_LEAST &&
      ls <= SEED_UPSET_LOSER_AT_MOST
    ) {
      events.push(game('seed_upset', win, { winnerSeed: ws, loserSeed: ls, seedGap: ws - ls }));
    }
  }
  return events;
}

/** Gold stamps: a buzzer-beater, a 50-point scorer, a seed upset of 4 lines or more. */
export function isRareNcaabMoment(m: NcaabMoment): boolean {
  if (m.type === 'buzzer_beater') return true;
  if (m.type === 'fifty_points') return true;
  if (m.type === 'seed_upset') return Number(m.detail['seedGap']) >= RARE_SEED_GAP;
  return false;
}
