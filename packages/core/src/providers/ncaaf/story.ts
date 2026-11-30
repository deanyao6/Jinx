/**
 * College football's Relive (SPEC 4.3b, 6.19): the win probability line and the story of the
 * scoring plays on it.
 *
 * ESPN's summary carries its own per-play `winprobability` from about 2016, joined to the
 * plays by id. A game without it (older, or FCS games ESPN did not model) gets the state
 * model instead, one point per score, so the line exists and says what it is (`method`).
 * Step text is the provider's own words, never model-written.
 */
import { modelHomeWp } from '../nba/winprob.js';
import { quarterLabel, type PbpStoryStep } from '../nfl/winprob.js';
import type { WpPoint } from '../mlb/winprob.js';
import type { CanonicalGameDetail, NflPlay, ScoringEvent } from '../../types.js';
import type { NcaafSummary } from './parse.js';

/**
 * The shared state model at college football's scale: a touchdown lead is about 72% in the
 * first quarter and about 99% with two minutes left. Looser than the NFL's coarse live value
 * (0.18, reactions/events.ts) because college games score more and leads move more.
 */
export const NCAAF_WP_MODEL = { marginScale: 0.13, priorWeight: 1.0 } as const;

const QUARTER_SECONDS = 900;
/** The state model counts a 48-minute game; a football game is 60. */
const TO_MODEL_CLOCK = 2880 / 3600;

function secondsLeft(period: number, clock: string | null): number {
  if (period > 4) return 0;
  const m = /^(\d+):(\d{2})$/.exec(clock ?? '');
  const inPeriod = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  return (4 - period) * QUARTER_SECONDS + inPeriod;
}

export function ncaafModelHomeWp(
  margin: number,
  period: number,
  clock: string | null,
  homePrior = 0.5,
): number {
  // In overtime the game is level until a possession pair ends: a lead is not yet a win.
  if (period > 4) return modelHomeWp(margin, 60, homePrior, NCAAF_WP_MODEL);
  return modelHomeWp(
    margin,
    Math.max(1, secondsLeft(period, clock) * TO_MODEL_CLOCK),
    homePrior,
    NCAAF_WP_MODEL,
  );
}

export interface NcaafStory {
  points: WpPoint[];
  steps: PbpStoryStep[];
  /** `espn` when the line is ESPN's own, `model` when it is ours. */
  method: 'espn' | 'model';
}

function playOf(items: readonly NflPlay[], e: ScoringEvent): NflPlay | undefined {
  return items.find(
    (p) => p.isScoringPlay && p.homeScore === e.homeScore && p.awayScore === e.awayScore,
  );
}

/**
 * The story of a final. `homePrior` is the pregame Elo probability when there is one. Returns
 * null when there is nothing to tell: no usable scoring list (`ncaafDetailProblems`).
 */
export function buildNcaafStory(
  detail: CanonicalGameDetail,
  summary: NcaafSummary,
  names: { homeName: string; awayName: string },
  homePrior: number | null = null,
): NcaafStory | null {
  if (detail.plays.sport !== 'ncaaf') return null;
  if (detail.homeScore == null || detail.awayScore == null) return null;
  if (detail.timeline.length === 0 && detail.homeScore + detail.awayScore > 0) return null;
  const items = detail.plays.items;
  const byId = new Map(items.map((p) => [p.playId, p]));

  const points: WpPoint[] = [];
  const seqByPlay = new Map<string, number>();
  for (const w of summary.winprobability ?? []) {
    const play = w.playId ? byId.get(w.playId) : undefined;
    const wp = w.homeWinPercentage;
    if (!play || typeof wp !== 'number' || !Number.isFinite(wp)) continue;
    points.push({
      seq: points.length + 1,
      period: play.qtr,
      half: play.qtr <= 2 ? 'top' : 'bottom',
      homeWp: Math.min(1, Math.max(0, wp)),
      occurredAt: play.timeOfDay,
    });
    seqByPlay.set(play.playId, points.length);
  }
  // ESPN's line counts when it covers the game, not when it is a handful of stray points.
  const method: NcaafStory['method'] = points.length >= 20 ? 'espn' : 'model';
  const stepSeq = new Map<number, number>();

  if (method === 'espn') {
    for (const e of detail.timeline) {
      const play = playOf(items, e);
      let seq = play ? seqByPlay.get(play.playId) : undefined;
      if (seq == null && play) {
        // The scoring play itself has no point: sit on the last point before it.
        const index = items.indexOf(play);
        for (let i = index; i >= 0 && seq == null; i--) seq = seqByPlay.get(items[i]!.playId);
      }
      stepSeq.set(e.seq, seq ?? 1);
    }
    // The line ends decided, whatever the last modelled play said.
    const last = points[points.length - 1]!;
    points.push({
      seq: points.length + 1,
      period: last.period,
      half: 'bottom',
      homeWp: detail.homeScore > detail.awayScore ? 1 : 0,
      occurredAt: detail.finalAt ?? last.occurredAt,
    });
  } else {
    points.length = 0;
    const prior = homePrior ?? 0.5;
    points.push({ seq: 1, period: 1, half: 'top', homeWp: prior, occurredAt: null });
    for (const e of detail.timeline) {
      points.push({
        seq: points.length + 1,
        period: e.period,
        half: e.period <= 2 ? 'top' : 'bottom',
        homeWp: ncaafModelHomeWp(e.homeScore - e.awayScore, e.period, e.clock, prior),
        occurredAt: e.occurredAt,
      });
      stepSeq.set(e.seq, points.length);
    }
    const last = detail.timeline[detail.timeline.length - 1];
    points.push({
      seq: points.length + 1,
      period: last?.period ?? 4,
      half: 'bottom',
      homeWp: detail.homeScore > detail.awayScore ? 1 : 0,
      occurredAt: detail.finalAt ?? last?.occurredAt ?? null,
    });
  }

  const first = points[0]!;
  const steps: PbpStoryStep[] = [
    {
      seq: 1,
      wpSeq: first.seq,
      awayScore: 0,
      homeScore: 0,
      label: 'Pregame',
      text:
        method === 'espn' || homePrior != null
          ? `${names.homeName} had a ${Math.round(first.homeWp * 100)}% chance to win at kickoff.`
          : `${names.awayName} at ${names.homeName}.`,
      kind: null,
      scorerProviderId: null,
      scorerName: null,
    },
  ];
  for (const e of detail.timeline) {
    const text = e.description.trim();
    if (!text) continue;
    steps.push({
      seq: steps.length + 1,
      wpSeq: stepSeq.get(e.seq) ?? first.seq,
      awayScore: e.awayScore,
      homeScore: e.homeScore,
      label: quarterLabel(e.period),
      text,
      kind: e.kind ?? null,
      scorerProviderId: e.scorerProviderId ?? null,
      scorerName: e.scorerName ?? null,
    });
  }
  const homeWon = detail.homeScore > detail.awayScore;
  const hi = Math.max(detail.homeScore, detail.awayScore);
  const lo = Math.min(detail.homeScore, detail.awayScore);
  const overtimes = (detail.inningsOrPeriods ?? 4) - 4;
  const inOvertime =
    overtimes <= 0 ? '' : overtimes === 1 ? ' in overtime' : ` in ${overtimes} overtimes`;
  steps.push({
    seq: steps.length + 1,
    wpSeq: points[points.length - 1]!.seq,
    awayScore: detail.awayScore,
    homeScore: detail.homeScore,
    label: 'Final',
    // A school is singular: "Ohio State wins", where the pros' nicknames "win".
    text: `${homeWon ? names.homeName : names.awayName} wins ${hi}–${lo}${inOvertime}.`,
    kind: null,
    scorerProviderId: null,
    scorerName: null,
  });
  return { points, steps, method };
}
