/**
 * College football moment detectors (docs/prompts/college/01_football.md section 2). Pure
 * functions over CanonicalGameDetail; the NFL's detectors run first, since a pick six is a
 * pick six, and the college rules are added on top.
 *
 * What differs from the NFL:
 *   - comeback_21 replaces comeback_14: college scoring is higher, and a 14-point comeback
 *     is an ordinary Saturday.
 *   - multi_overtime: three or more overtimes (from 2021 the third overtime on is a
 *     two-point shootout). Rare.
 *   - final_play_return_td: a return touchdown on the game's last play that wins it (the
 *     Kick Six). Rare.
 *   - upset: an unranked team beats a top-10 team; top5_upset when the loser was top 5. Rare.
 *     Rank is the AP rank at kickoff on the game row; a playoff game carries a seed instead
 *     and never counts.
 *   - rush_300 and pass_500, from the box score line.
 *   - walk_off_score is the NFL's rule, which already covers the brief's "game-winning score
 *     in the last 0:10 or on an untimed down": being the final play is what proves it.
 */
import { detectNflMoments } from '../nfl/moments.js';
import type { CanonicalGameDetail, GameEvent, MomentType, Side } from '../../types.js';

export const NCAAF_COMEBACK_DEFICIT = 21;
export const NCAAF_MULTI_OVERTIME_PERIODS = 7; // four quarters and three overtimes
export const NCAAF_UPSET_RANK = 10;
export const NCAAF_TOP5 = 5;
export const NCAAF_RUSH_YARDS = 300;
export const NCAAF_PASS_YARDS = 500;

/** Moments that earn the gold stamp. */
export const NCAAF_RARE_MOMENTS: ReadonlySet<string> = new Set([
  'multi_overtime',
  'final_play_return_td',
  'top5_upset',
]);

function winner(detail: CanonicalGameDetail): Side | null {
  if (detail.homeScore == null || detail.awayScore == null) return null;
  if (detail.homeScore === detail.awayScore) return null;
  return detail.homeScore > detail.awayScore ? 'home' : 'away';
}

export function detectNcaafMoments(detail: CanonicalGameDetail): GameEvent[] {
  if (detail.plays.sport !== 'ncaaf') return [];
  const items = detail.plays.items;
  // The shared football rules read NFL plays, which is what these are.
  const events = detectNflMoments({ ...detail, plays: { sport: 'nfl', items } }).filter(
    (e) => e.type !== 'comeback_14',
  );
  const win = winner(detail);
  const game = (
    type: MomentType,
    side: Side | null,
    extra: Record<string, unknown>,
  ): GameEvent => ({
    type,
    side,
    providerPlayerId: null,
    playerName: null,
    occurredAt: null,
    detail: { homeScore: detail.homeScore, awayScore: detail.awayScore, ...extra },
  });

  const periods = detail.inningsOrPeriods ?? 0;
  if (periods >= NCAAF_MULTI_OVERTIME_PERIODS)
    events.push(game('multi_overtime', null, { overtimes: periods - 4 }));

  if (win) {
    let maxDeficit = 0;
    let at: (typeof items)[number] | null = null;
    for (const p of items) {
      const deficit = win === 'home' ? p.awayScore - p.homeScore : p.homeScore - p.awayScore;
      if (deficit > maxDeficit) {
        maxDeficit = deficit;
        at = p;
      }
    }
    if (maxDeficit >= NCAAF_COMEBACK_DEFICIT && at)
      events.push({
        type: 'comeback_21',
        side: win,
        providerPlayerId: null,
        playerName: null,
        occurredAt: at.timeOfDay,
        detail: {
          playId: at.playId,
          period: at.qtr,
          clock: at.clock,
          homeScore: at.homeScore,
          awayScore: at.awayScore,
          maxDeficit,
          finalHomeScore: detail.homeScore,
          finalAwayScore: detail.awayScore,
        },
      });

    const last = [...items].reverse().find((p) => p.playType !== 'no_play');
    if (last && last.returnTouchdown && last.tdSide === win && last.qtr >= 4) {
      const prev = items[items.indexOf(last) - 1];
      const before =
        win === 'home'
          ? (prev?.homeScore ?? 0) - (prev?.awayScore ?? 0)
          : (prev?.awayScore ?? 0) - (prev?.homeScore ?? 0);
      if (before <= 0)
        events.push({
          type: 'final_play_return_td',
          side: win,
          providerPlayerId: last.scorerProviderId,
          playerName: last.scorerName,
          occurredAt: last.timeOfDay,
          detail: {
            playId: last.playId,
            period: last.qtr,
            clock: last.clock,
            description: last.description,
            homeScore: last.homeScore,
            awayScore: last.awayScore,
          },
        });
    }

    const winRank = win === 'home' ? detail.homeRank : detail.awayRank;
    const loseRank = win === 'home' ? detail.awayRank : detail.homeRank;
    if (winRank == null && loseRank != null && loseRank <= NCAAF_UPSET_RANK) {
      const extra = { loserRank: loseRank };
      events.push(game('upset', win, extra));
      if (loseRank <= NCAAF_TOP5) events.push(game('top5_upset', win, extra));
    }
  }

  for (const a of detail.appearances) {
    const side: Side | null =
      a.providerTeamId === detail.homeProviderTeamId
        ? 'home'
        : a.providerTeamId === detail.awayProviderTeamId
          ? 'away'
          : null;
    const big = (type: MomentType, yards: number | undefined, floor: number) => {
      if ((yards ?? 0) >= floor)
        events.push({
          type,
          side,
          providerPlayerId: a.providerPlayerId,
          playerName: a.fullName,
          occurredAt: null,
          detail: { yards },
        });
    };
    big('rush_300', a.line?.rush_yds, NCAAF_RUSH_YARDS);
    big('pass_500', a.line?.pass_yds, NCAAF_PASS_YARDS);
  }
  return events;
}
