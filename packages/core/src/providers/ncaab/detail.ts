/**
 * A logged college basketball game's detail from ESPN's summary (detail on demand, SPEC 4.7):
 * appearances with box lines, the scoring timeline, every play, attendance and the moments'
 * inputs. Before anything is built, the game's format is checked against the season table
 * (periods.ts). When what the game played contradicts the table, the detail fails loudly with
 * `PeriodsContradiction`, which the queue records as the row's error, rather than store labels
 * from the wrong format. A format field that alone disagrees is returned as a warning.
 */
import { regulationPeriods } from '../../periods.js';
import type { CanonicalGame, CanonicalGameDetail, GameEvent, NbaPlay } from '../../types.js';
import { detectNcaabMoments, type NcaabMoment } from './moments.js';
import {
  type NcaabEspnSummary,
  type PeriodsVerdict,
  checkPeriods,
  lineScorePeriods,
  ncaabAttendance,
  ncaabTimeline,
  parseNcaabBox,
  parseNcaabPlays,
  periodsPlayed,
} from './parse.js';
import { NATIONAL_TOURNAMENT_ROUNDS } from './postseason.js';
import { NCAAB_SPORTS, type NcaabSport, formatFor } from './rules.js';

export class PeriodsContradiction extends Error {
  constructor(
    readonly providerGameId: string,
    readonly sport: NcaabSport,
    readonly season: number,
    readonly tablePeriods: number,
    readonly evidence: { plays: string | null; lineScore: number | null },
  ) {
    super(
      `ESPN ${providerGameId} (${sport} ${season}): the game was played in a format the ` +
        `season table does not allow (table ${tablePeriods} periods; plays name ` +
        `${evidence.plays ?? 'none'}, line score ${evidence.lineScore ?? 'none'})`,
    );
    this.name = 'PeriodsContradiction';
  }
}

export interface NcaabDetail {
  detail: CanonicalGameDetail;
  moments: NcaabMoment[];
  verdict: Exclude<PeriodsVerdict, 'played_contradicts'>;
}

function isNcaab(sport: string): sport is NcaabSport {
  return (NCAAB_SPORTS as readonly string[]).includes(sport);
}

export function parseNcaabSummaryDetail(
  summary: NcaabEspnSummary,
  game: CanonicalGame,
): NcaabDetail {
  if (!isNcaab(game.sport)) throw new Error(`not college basketball: ${game.sport}`);
  const sport = game.sport;
  const table = regulationPeriods(sport, game.season)!;
  const verdict = checkPeriods(summary, table);
  if (verdict === 'played_contradicts') {
    const firstPeriod = summary.plays?.find((p) => p.period?.displayValue)?.period?.displayValue;
    throw new PeriodsContradiction(game.providerGameId, sport, game.season, table, {
      plays: firstPeriod ?? null,
      lineScore: lineScorePeriods(summary),
    });
  }
  const format = formatFor(sport, table);
  // Seeds: sportsdataverse's men's files before 2025 carry no rank columns, so a history row
  // has none. The summary's header does (`rank`, the seed in a national tournament game), and
  // moments are only computed here, for logged games, so detail fills what history lacks.
  const tournament =
    game.postseasonRound != null &&
    (NATIONAL_TOURNAMENT_ROUNDS as readonly string[]).includes(game.postseasonRound);
  const headerSeed = (s: 'home' | 'away'): number | null => {
    const r = summary.header?.competitions?.[0]?.competitors?.find((c) => c.homeAway === s)?.rank;
    return tournament && typeof r === 'number' && r >= 1 && r <= 16 ? r : null;
  };
  const homeSeed = game.homeSeed ?? headerSeed('home');
  const awaySeed = game.awaySeed ?? headerSeed('away');
  const ctx = {
    homeProviderTeamId: game.homeProviderTeamId,
    awayProviderTeamId: game.awayProviderTeamId,
    scheduledStart: game.scheduledStart,
  };
  const box = parseNcaabBox(summary, ctx);
  const plays = parseNcaabPlays(summary, ctx, box.names);
  const timeline = ncaabTimeline(plays);

  const stamped = (p: NbaPlay) => p.timeActual != null;
  const firstPeriod = plays.filter((p) => p.period === 1);
  const timestampsReliable =
    timeline.length > 0 &&
    timeline.every((t) => t.occurredAt != null) &&
    firstPeriod.every(stamped);
  const first = plays.find(stamped)?.timeActual ?? null;
  const last = [...plays].reverse().find(stamped)?.timeActual ?? null;

  const detail: CanonicalGameDetail = {
    ...game,
    temperatureF: null,
    durationMinutes:
      first && last ? Math.round((Date.parse(last) - Date.parse(first)) / 60_000) : null,
    attendance: ncaabAttendance(summary),
    inningsOrPeriods: plays.length
      ? periodsPlayed(plays, table)
      : (lineScorePeriods(summary) ?? table),
    appearances: box.appearances,
    timeline,
    timestampsReliable,
    plays: { sport, items: plays },
    boxLines: box.boxLines,
    // Written only for a tournament game, and then both, so the detail row never carries one.
    ...(tournament ? { homeSeed, awaySeed } : {}),
  };
  const moments = detectNcaabMoments({
    plays,
    boxLines: box.boxLines,
    format,
    homeScore: game.homeScore,
    awayScore: game.awayScore,
    homeRank: game.homeRank ?? null,
    awayRank: game.awayRank ?? null,
    homeSeed,
    awaySeed,
  });
  return { detail, moments, verdict };
}

/**
 * The writer's detector for a detail already built (MOMENT_DETECTORS): the moments from the
 * detail's own plays and box lines, in the format its season played.
 */
export function ncaabMomentsFromDetail(d: CanonicalGameDetail): GameEvent[] {
  if (d.plays.sport !== 'ncaamb' && d.plays.sport !== 'ncaawb') return [];
  return detectNcaabMoments({
    plays: d.plays.items,
    boxLines: d.boxLines ?? [],
    format: formatFor(d.plays.sport, regulationPeriods(d.plays.sport, d.season)),
    homeScore: d.homeScore,
    awayScore: d.awayScore,
    homeRank: d.homeRank ?? null,
    awayRank: d.awayRank ?? null,
    homeSeed: d.homeSeed ?? null,
    awaySeed: d.awaySeed ?? null,
  });
}
