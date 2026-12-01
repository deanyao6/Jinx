/**
 * College basketball parsers, rules and moments against real ESPN summaries in
 * ingest/fixtures/college/basketball (fetched 2026-11-29; docs/verification.md).
 * Final scores are checked against the games as they happened, not against the fixture.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  type GoalDefinition,
  type GoalGame,
  evaluateGoal,
  validateGoalDefinition,
} from '../../goals.js';
import { isGoodGame } from '../../goodGame.js';
import { regulationPeriods } from '../../periods.js';
import { SCHEDULED_WINDOWS } from '../../reactions/window.js';
import { EVENT_BY_SPORT, scoringLines, scoringWhen } from '../../scoring.js';
import { highlightsSiteLabel, officialHighlightsUrl } from '../../highlights.js';
import { LOCK_RULES, estimatedLock, trueLock, validatePledge } from '../../pledge.js';
import type { CanonicalGame, CanonicalGameDetail, NbaPlay } from '../../types.js';
import { PeriodsContradiction, parseNcaabSummaryDetail } from './detail.js';
import {
  type NcaabScheduleRow,
  assertNoTie,
  ncaabEventToGame,
  ncaabScheduleRowToGame,
  ncaabSeasonKey,
  ncaabSeasonLabel,
  outsideTeamRow,
} from './games.js';
import { findNcaabEvent, ncaabScoreboardUrl, parseNcaabLiveState } from './live.js';
import { detectNcaabMoments, isRareNcaabMoment } from './moments.js';
import type { EspnNflEvent } from '../nfl/live.js';
import {
  type NcaabEspnSummary,
  ncaabAttendance,
  ncaabTimeline,
  parseNcaabBox,
  parseNcaabPlays,
  periodsPlayed,
  checkPeriods,
  gameRegulationPeriods,
  lineScorePeriods,
  wallclocksTrusted,
} from './parse.js';
import { NCAAB_ROUNDS, ncaabPostseason, unshout } from './postseason.js';
import {
  BASKETBALL_FORMATS,
  atOrPast,
  formatFor,
  ncaabPeriodLabel,
  ncaabScoringWhen,
} from './rules.js';

const FIX = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../ingest/fixtures/college/basketball',
);
const load = (name: string): NcaabEspnSummary =>
  JSON.parse(readFileSync(path.join(FIX, name), 'utf8')) as NcaabEspnSummary;

/** Home and away ids and the tip, from the summary's own header. */
function contextOf(s: NcaabEspnSummary) {
  const comp = s.header!.competitions![0]!;
  const home = comp.competitors!.find((c) => c.homeAway === 'home')!;
  const away = comp.competitors!.find((c) => c.homeAway === 'away')!;
  return {
    homeProviderTeamId: home.id!,
    awayProviderTeamId: away.id!,
    scheduledStart: comp.date!,
    defaultRegulationPeriods: 2,
  };
}

function parse(name: string) {
  const s = load(name);
  const ctx = contextOf(s);
  const box = parseNcaabBox(s, ctx);
  const plays = parseNcaabPlays(s, ctx, box.names);
  const format = BASKETBALL_FORMATS[gameRegulationPeriods(s, 2) as 2 | 4];
  const last = plays[plays.length - 1];
  return {
    s,
    ctx,
    box,
    plays,
    format,
    home: last?.homeScore ?? null,
    away: last?.awayScore ?? null,
  };
}

const V_UNC = 'mcbb-summary-400873651-final-buzzer.json';
const UMBC = 'mcbb-summary-401025813-umbc-16-over-1.json';
const BAMA = 'mcbb-summary-401708437-overtime.json';
const JMU = 'wcbb-summary-401757006-overtime.json';
const LOU14 = 'wcbb-summary-400511380-halves-2014.json';
const USC = 'wcbb-summary-401746004-tournament-quarters.json';
const NW05 = 'mcbb-summary-250150077-no-plays-2005.json';
const RUT21 = 'mcbb-summary-401263397-wallclock-plus5h.json';

describe('periods come from the game, not the gender', () => {
  it('reads halves and quarters from format.regulation.periods', () => {
    expect(gameRegulationPeriods(load(V_UNC), 4)).toBe(2);
    expect(gameRegulationPeriods(load(LOU14), 4)).toBe(2); // women, 2013-14: halves
    expect(gameRegulationPeriods(load(USC), 2)).toBe(4); // women, 2024-25: quarters
    expect(gameRegulationPeriods({}, 4)).toBe(4);
  });
  it('falls back to the sport row only when the game is silent', () => {
    expect(formatFor('ncaawb', null).regulationPeriods).toBe(4);
    expect(formatFor('ncaamb', null).regulationPeriods).toBe(2);
    expect(formatFor('ncaawb', 2).periodNoun).toBe('half');
  });
});

describe('plays and the scoring timeline', () => {
  it('Villanova 77, North Carolina 74 (2016 final): the timeline ends on the real score', () => {
    const { plays, home, away } = parse(V_UNC);
    expect([home, away]).toEqual([74, 77]); // UNC home
    const tl = ncaabTimeline(plays);
    const last = tl[tl.length - 1]!;
    expect(last).toMatchObject({ homeScore: 74, awayScore: 77, kind: 'three', clock: '0:01' });
    expect(last.scorerName).toBe('Kris Jenkins');
    // Every point is accounted for by a scoring row.
    expect(plays.filter((p) => p.isScoringPlay).reduce((n, p) => n + p.points, 0)).toBe(151);
  });

  it('a missed three is not a score, though ESPN gives it scoreValue 3', () => {
    const { plays } = parse(BAMA);
    const missed = plays.filter((p) => p.actionType === '3pt' && !p.isScoringPlay);
    expect(missed.length).toBeGreaterThan(10);
    expect(missed.every((p) => p.points === 0 && p.shotMade === false)).toBe(true);
  });

  it('counts free throw trips, since ESPN gives no "1 of 2"', () => {
    const { plays } = parse(V_UNC);
    const hart = plays.filter((p) => p.actionType === 'freethrow' && p.clock === '0:13');
    expect(hart.map((p) => p.freeThrowOf)).toEqual(['1 of 2', '2 of 2']);
  });

  it('kinds come from the value and text across eras (2016 "Three Point Jump Shot", 2025 "JumpShot")', () => {
    for (const name of [V_UNC, USC]) {
      const tl = ncaabTimeline(parse(name).plays);
      const kinds = new Set(tl.map((r) => r.kind));
      expect(kinds.has('three')).toBe(true);
      expect(kinds.has('free_throw')).toBe(true);
      expect(
        [...kinds].some((k) => k === 'layup' || k === 'jumper' || k === 'dunk' || k === 'two'),
      ).toBe(true);
      expect(kinds.has('other')).toBe(false);
    }
  });

  it('a 2005 game has a box score and no timeline', () => {
    const { plays, box } = parse(NW05);
    expect(plays).toEqual([]);
    expect(box.appearances.length).toBeGreaterThan(15);
    expect(ncaabAttendance(load(NW05))).toBe(8117);
  });

  it('scoring lines fold an and-one into its basket, as the NBA does', () => {
    const tl = ncaabTimeline(parse(USC).plays);
    const lines = scoringLines('nba', tl as never);
    expect(lines.length).toBeLessThanOrEqual(tl.length);
  });
});

describe('wall clocks', () => {
  it('drops every wall clock of a game whose clock is five hours out (401263397)', () => {
    const s = load(RUT21);
    expect(wallclocksTrusted(s.plays ?? [], contextOf(s).scheduledStart)).toBe(false);
    expect(parse(RUT21).plays.every((p) => p.timeActual == null)).toBe(true);
  });
  it('keeps a 2025 game whose first play is 24 seconds after the tip', () => {
    const { plays } = parse(USC);
    expect(plays.filter((p) => p.timeActual != null).length).toBeGreaterThan(400);
  });
});

describe('box lines', () => {
  it('appearances skip did-not-play rows and name both teams', () => {
    const { box, ctx } = parse(UMBC);
    const teams = new Set(box.appearances.map((a) => a.providerTeamId));
    expect(teams).toEqual(new Set([ctx.homeProviderTeamId, ctx.awayProviderTeamId]));
    // ESPN's own box is two points short for UMBC (72 in the lines against a 74 final), so
    // the score always comes from the game, never from adding up the box.
    const points = (side: 'home' | 'away') =>
      box.boxLines.filter((l) => l.side === side).reduce((n, l) => n + l.points, 0);
    expect([points('home'), points('away')]).toEqual([54, 72]);
    expect(box.appearances.some((a) => a.fullName === "De'Andre Hunter")).toBe(false); // DNP, injured
  });
});

describe('moments', () => {
  const momentsOf = (name: string, ranks = {}) => {
    const g = parse(name);
    return detectNcaabMoments({
      plays: g.plays,
      boxLines: g.box.boxLines,
      format: g.format,
      homeScore: g.home,
      awayScore: g.away,
      ...ranks,
    });
  };

  it("Kris Jenkins' winner is a buzzer-beater, and gold", () => {
    const m = momentsOf(V_UNC).filter((x) => x.type === 'buzzer_beater');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ side: 'away', playerName: 'Kris Jenkins' });
    expect(m[0]!.detail).toMatchObject({ winning: true, overtime: false });
    expect(isRareNcaabMoment(m[0]!)).toBe(true);
  });

  it('Alabama 93, Auburn 91 in overtime; JMU over Marquette in overtime (women, quarters)', () => {
    const bama = parse(BAMA);
    expect([bama.home, bama.away]).toEqual([91, 93]);
    expect(periodsPlayed(bama.plays, 2)).toBe(3);
    expect(momentsOf(BAMA).find((m) => m.type === 'overtime')?.detail).toMatchObject({
      overtimes: 1,
    });
    const jmu = parse(JMU);
    expect([jmu.home, jmu.away]).toEqual([80, 76]);
    expect(periodsPlayed(jmu.plays, 4)).toBe(5);
    expect(momentsOf(JMU).some((m) => m.type === 'overtime')).toBe(true);
  });

  it("no overtime for a 2014 women's game played in two halves", () => {
    expect(momentsOf(LOU14).some((m) => m.type === 'overtime')).toBe(false);
  });

  it('UMBC 74, Virginia 54: a 16 over a 1 is a seed upset; a seed is never an AP rank', () => {
    const m = momentsOf(UMBC, { homeSeed: 1, awaySeed: 16, homeRank: null, awayRank: null });
    const upset = m.find((x) => x.type === 'seed_upset');
    expect(upset).toMatchObject({
      side: 'away',
      detail: { winnerSeed: 16, loserSeed: 1, seedGap: 15 },
    });
    expect(m.some((x) => x.type === 'upset')).toBe(false);
  });

  it('an 11 over a 6 is not a seed upset', () => {
    const m = momentsOf(UMBC, { homeSeed: 6, awaySeed: 11 });
    expect(m.some((x) => x.type === 'seed_upset')).toBe(false);
  });

  it('a ranked winner is no upset: 9th-ranked Wisconsin won 60-54 at unranked Rutgers', () => {
    expect(momentsOf(RUT21, { homeRank: null, awayRank: 9 }).some((x) => x.type === 'upset')).toBe(
      false,
    );
  });

  it('unranked over a top 10 team is an upset (the same game, ranks swapped)', () => {
    const m = momentsOf(RUT21, { homeRank: 9, awayRank: null });
    expect(m.find((x) => x.type === 'upset')).toMatchObject({
      side: 'away',
      detail: { loserRank: 9 },
    });
    expect(momentsOf(RUT21, { homeRank: 11, awayRank: null }).some((x) => x.type === 'upset')).toBe(
      false,
    );
  });

  const synthetic = (rows: Array<[number, number, number, string]>): NbaPlay[] =>
    rows.map(([period, home, away, clock], i) => ({
      actionNumber: i + 1,
      period,
      clock,
      periodSecondsRemaining: Number(clock.split(':')[0]) * 60 + Number(clock.split(':')[1]),
      timeActual: null,
      actionType: '2pt',
      subType: null,
      description: '',
      homeScore: home,
      awayScore: away,
      isScoringPlay: true,
      side: i === 0 || home > (rows[i - 1]?.[1] ?? 0) ? 'home' : 'away',
      playerId: 'p',
      playerName: 'P',
      points: 2,
      isFieldGoal: true,
      shotMade: true,
      freeThrowOf: null,
    }));

  it("a 20-point comeback is the winner's, read at the deepest deficit", () => {
    const plays = synthetic([
      [1, 0, 22, '10:00'],
      [2, 60, 58, '0:30'],
    ]);
    const m = detectNcaabMoments({
      plays,
      boxLines: [],
      format: BASKETBALL_FORMATS[2],
      homeScore: 60,
      awayScore: 58,
    });
    expect(m.find((x) => x.type === 'comeback_20')).toMatchObject({
      side: 'home',
      detail: { deficit: 22 },
    });
  });

  it('forty points is a moment, fifty is gold', () => {
    const line = (points: number) => ({
      playerId: 'x',
      playerName: 'X',
      side: 'home' as const,
      minutes: 38,
      points,
      rebounds: 5,
      assists: 2,
      steals: 1,
      blocks: 0,
    });
    const at = (points: number) =>
      detectNcaabMoments({
        plays: [],
        boxLines: [line(points)],
        format: BASKETBALL_FORMATS[2],
        homeScore: 90,
        awayScore: 80,
      }).filter((m) => m.type === 'forty_points' || m.type === 'fifty_points');
    expect(at(39)).toHaveLength(0);
    expect(at(49).map((m) => m.type)).toEqual(['forty_points']);
    expect(isRareNcaabMoment(at(40)[0]!)).toBe(false);
    expect(at(50).map((m) => m.type)).toEqual(['fifty_points']);
    expect(isRareNcaabMoment(at(50)[0]!)).toBe(true);
  });
});

describe('labels and the clock rules', () => {
  const halves = BASKETBALL_FORMATS[2];
  const quarters = BASKETBALL_FORMATS[4];
  it('men\'s halves read "end of the first half", never "Q2"', () => {
    expect(ncaabPeriodLabel(1, halves)).toBe('1st half');
    expect(ncaabPeriodLabel(3, halves)).toBe('Overtime');
    expect(ncaabPeriodLabel(5, quarters)).toBe('Overtime');
    expect(ncaabPeriodLabel(7, quarters)).toBe('Overtime 3');
    expect(ncaabScoringWhen(1, '12:40', halves)).toBe('1st 12:40');
    expect(ncaabScoringWhen(2, '0:03', halves)).toBe('2nd 0:03');
    expect(ncaabScoringWhen(3, '1:10', halves)).toBe('OT 1:10');
    expect(ncaabScoringWhen(3, '4:12', quarters)).toBe('Q3 4:12');
    expect(ncaabScoringWhen(6, '0:40', quarters)).toBe('2OT 0:40');
  });
  it('the lock: 8:00 left in the first half, or the end of the first quarter', () => {
    expect(atOrPast({ period: 1, secondsRemaining: 8 * 60 + 1 }, halves.lockAt, halves)).toBe(
      false,
    );
    expect(atOrPast({ period: 1, secondsRemaining: 8 * 60 }, halves.lockAt, halves)).toBe(true);
    expect(atOrPast({ period: 1, secondsRemaining: 1 }, quarters.lockAt, quarters)).toBe(false);
    expect(atOrPast({ period: 2, secondsRemaining: 600 }, quarters.lockAt, quarters)).toBe(true);
    expect(atOrPast({ period: 3, secondsRemaining: 300 }, halves.lateFrom, halves)).toBe(true);
  });
});

const CONFERENCES = (
  JSON.parse(
    readFileSync(path.resolve(FIX, '../../../../seed/college_conferences.json'), 'utf8'),
  ) as Array<{ name: string; short_name: string; abbreviation: string }>
).flatMap((c) => [c.name, c.short_name, c.abbreviation]);

describe('postseason names', () => {
  it('names the national tournament by round, both genders, any case', () => {
    expect(
      ncaabPostseason({
        tournamentId: 22,
        headline: "MEN'S BASKETBALL CHAMPIONSHIP - NATIONAL CHAMPIONSHIP",
        seasonType: 3,
        month: 4,
      }),
    ).toEqual({
      postseasonRound: 'national_championship',
      postseasonNote: 'NCAA Tournament, National championship',
    });
    expect(
      ncaabPostseason({
        tournamentId: 22,
        headline: "MEN'S BASKETBALL CHAMPIONSHIP - SOUTH REGION - 1st ROUND",
        seasonType: 3,
        month: 3,
      }),
    ).toEqual({
      postseasonRound: 'first_round',
      postseasonNote: 'NCAA Tournament, First round, South Region',
    });
    expect(
      ncaabPostseason({
        tournamentId: 22,
        headline: "NCAA Women's Championship - Final Four",
        seasonType: 3,
        month: 4,
      }).postseasonRound,
    ).toBe('final_four');
    expect(
      ncaabPostseason({
        tournamentId: 22,
        headline: "Men's Basketball Championship - South Region - First Four",
        seasonType: 3,
        month: 3,
      }).postseasonRound,
    ).toBe('first_four');
  });
  it('NIT, WBIT, conference tournaments and November events', () => {
    expect(
      ncaabPostseason({ tournamentId: 21, headline: 'NIT - Semifinal', seasonType: 3, month: 4 }),
    ).toEqual({
      postseasonRound: 'nit',
      postseasonNote: 'NIT, Semifinal',
    });
    expect(
      ncaabPostseason({
        tournamentId: 62,
        headline: 'WBIT Championship Game',
        seasonType: 3,
        month: 4,
      }),
    ).toEqual({
      postseasonRound: 'wbit',
      postseasonNote: 'WBIT Championship Game',
    });
    expect(
      ncaabPostseason({
        tournamentId: 27,
        headline: 'SEC Tournament - Quarterfinal',
        typeAbbreviation: 'TRNMNT',
        seasonType: 2,
        month: 3,
      }),
    ).toEqual({
      postseasonRound: 'conference_tournament',
      postseasonNote: 'SEC Tournament, Quarterfinal',
    });
    expect(
      ncaabPostseason({
        tournamentId: 32,
        headline: 'Sun Belt Championship - Final',
        typeAbbreviation: 'TRNMNT',
        seasonType: 2,
        month: 3,
      }).postseasonRound,
    ).toBe('conference_championship');
    expect(
      ncaabPostseason({
        headline: 'Baha Mar Championship - Championship',
        typeAbbreviation: 'TRNMNT',
        seasonType: 2,
        month: 11,
      }).postseasonRound,
    ).toBe('early_season_event');
    expect(
      ncaabPostseason({
        headline: 'Brotherhood Run',
        typeAbbreviation: 'STD',
        seasonType: 2,
        month: 11,
      }).postseasonRound,
    ).toBeNull();
    expect(ncaabPostseason({ seasonType: 2, month: 1 })).toEqual({
      postseasonRound: null,
      postseasonNote: null,
    });
  });
  it('conference tournament against early-season event, at the edges', () => {
    const at = (headline: string, month: number, typeAbbreviation = 'TRNMNT') =>
      ncaabPostseason({
        headline,
        typeAbbreviation,
        seasonType: 2,
        month,
        conferenceNames: CONFERENCES,
      }).postseasonRound;
    // The earliest seen, men's 2025-03-02 (401743798).
    expect(at('ASUN Championship - 1st Round', 3)).toBe('conference_tournament');
    // A conference that starts in late February is still its tournament, by name.
    expect(at('Big South Championship - 1st Round', 2)).toBe('conference_tournament');
    expect(at('Phillips 66 Big 12 Championship - Final', 3)).toBe('conference_championship');
    // 2024-12-21: a December final is an event, not a conference title.
    expect(at('Don Haskins Basketball Invitational - Championship', 12)).toBe('early_season_event');
    expect(at('Baha Mar Championship - Championship', 11)).toBe('early_season_event');
    // 2024-12-21: names two conferences, and is a single regular-season game.
    expect(at('WAC/CUSA Challenge', 12, 'STD')).toBeNull();
  });
  it('the conference seed has names to match', () => {
    expect(CONFERENCES).toContain('Big South Conference');
    expect(CONFERENCES.length).toBeGreaterThan(50);
  });
  it('unshouts headlines and keeps initialisms', () => {
    expect(unshout("MEN'S BASKETBALL CHAMPIONSHIP - EAST REGION - 1st ROUND")).toBe(
      "Men's Basketball Championship - East Region - 1st Round",
    );
    expect(unshout('SEC Tournament - Quarterfinal')).toBe('SEC Tournament - Quarterfinal');
  });
  it('every round slug is snake case', () => {
    expect(NCAAB_ROUNDS.every((r) => /^[a-z0-9_]+$/.test(r))).toBe(true);
  });
});

describe('the periods table agrees with every game read', () => {
  // [fixture, sport, season (start year)]
  const cases: Array<[string, 'ncaamb' | 'ncaawb', number]> = [
    [V_UNC, 'ncaamb', 2015],
    [UMBC, 'ncaamb', 2017],
    [BAMA, 'ncaamb', 2024],
    [NW05, 'ncaamb', 2004],
    [RUT21, 'ncaamb', 2020],
    [LOU14, 'ncaawb', 2013],
    [USC, 'ncaawb', 2024],
    [JMU, 'ncaawb', 2024],
  ];
  it.each(cases)('%s', (name, sport, season) => {
    expect(gameRegulationPeriods(load(name), 0)).toBe(regulationPeriods(sport, season));
    expect(checkPeriods(load(name), regulationPeriods(sport, season)!)).not.toBe(
      'played_contradicts',
    );
  });
  it("UMBC at Virginia: ESPN's format says quarters, the plays say halves", () => {
    const s = load(UMBC);
    expect(s.format?.regulation?.periods).toBe(4);
    expect(checkPeriods(s, 2)).toBe('format_disagrees');
    expect(checkPeriods(s, 4)).toBe('played_contradicts');
  });
  it('a 2005 game with no plays is checked by its line score', () => {
    const s = load(NW05);
    expect(s.plays ?? []).toHaveLength(0);
    expect(lineScorePeriods(s)).toBe(2);
    expect(checkPeriods(s, 2)).toBe('agree');
    expect(checkPeriods(s, 4)).toBe('played_contradicts');
  });
  it('four line-score periods against halves is a double overtime, not a contradiction', () => {
    expect(checkPeriods({}, 2, 4)).toBe('agree');
    expect(checkPeriods({}, 4, 3)).toBe('played_contradicts');
    expect(checkPeriods({}, 4, null)).toBe('agree');
  });
  it('women changed format once, from 2015-16', () => {
    expect(regulationPeriods('ncaawb', 2014)).toBe(2);
    expect(regulationPeriods('ncaawb', 2015)).toBe(4);
    expect(regulationPeriods('ncaawb')).toBe(4);
    expect(regulationPeriods('mlb', 2020)).toBeNull();
  });
});

describe('scoringWhen for college', () => {
  it('reads the format from the table, or from the caller', () => {
    expect(scoringWhen('ncaamb', 1, null, '12:40')).toBe('1st 12:40');
    expect(scoringWhen('ncaamb', 3, null, '01:10')).toBe('OT 1:10');
    expect(scoringWhen('ncaamb', 4, null, null)).toBe('2OT');
    expect(scoringWhen('ncaawb', 3, null, '4:12')).toBe('Q3 4:12');
    expect(scoringWhen('ncaawb', 5, null, '1:10')).toBe('OT 1:10');
    expect(scoringWhen('ncaawb', 2, null, '0:03', regulationPeriods('ncaawb', 2013)!)).toBe(
      '2nd 0:03',
    );
    expect(scoringWhen('ncaawb', 3, null, '1:10', 2)).toBe('OT 1:10');
  });
  it('leaves the pros as they were', () => {
    expect(scoringWhen('nba', 4, null, '02:31')).toBe('Q4 2:31');
    expect(scoringWhen('nba', 6, null, '0:40')).toBe('2OT 0:40');
    expect(scoringWhen('nfl', 5, null, '04:12')).toBe('OT 4:12');
    expect(scoringWhen('mls', 2, null, null)).toBe('2');
  });
});

describe('detail on demand', () => {
  const gameFor = (
    name: string,
    sport: 'ncaamb' | 'ncaawb',
    season: number,
    extra: Partial<CanonicalGame> = {},
  ): CanonicalGame => {
    const s = load(name);
    const comp = s.header!.competitions![0]!;
    const side = (h: 'home' | 'away') => comp.competitors!.find((c) => c.homeAway === h)!;
    return {
      provider: `espn_${sport}`,
      providerGameId: name.split('-')[2]!,
      sport,
      season,
      gameType: 'postseason',
      scheduledStart: comp.date!,
      providerVenueId: null,
      venueName: null,
      homeProviderTeamId: side('home').id!,
      awayProviderTeamId: side('away').id!,
      status: 'final',
      homeScore: Number(side('home').score),
      awayScore: Number(side('away').score),
      isTie: false,
      doubleheaderNumber: null,
      rescheduledFromProviderGameId: null,
      rescheduledToProviderGameId: null,
      isNeutralSite: true,
      finalAt: null,
      ...extra,
    };
  };

  it('USC over UNC Greensboro (women, 2025 tournament): a full detail with reliable clocks', () => {
    const { detail, verdict } = parseNcaabSummaryDetail(load(USC), gameFor(USC, 'ncaawb', 2024));
    expect(verdict).toBe('agree');
    expect(detail.plays.sport).toBe('ncaawb');
    expect(detail.inningsOrPeriods).toBe(4);
    expect(detail.timestampsReliable).toBe(true);
    expect(detail.attendance).toBe(6865);
    expect(detail.durationMinutes).toBeGreaterThan(100);
    const last = detail.timeline[detail.timeline.length - 1]!;
    expect([last.homeScore, last.awayScore]).toEqual([71, 25]);
  });

  it('UMBC at Virginia: the format field alone disagrees, so a warning and a detail', () => {
    const { detail, verdict, moments } = parseNcaabSummaryDetail(
      load(UMBC),
      gameFor(UMBC, 'ncaamb', 2017, { homeSeed: 1, awaySeed: 16 }),
    );
    expect(verdict).toBe('format_disagrees');
    expect(detail.inningsOrPeriods).toBe(2);
    expect(moments.some((m) => m.type === 'seed_upset')).toBe(true);
  });

  it('fills seeds from the summary when history had none (men before 2025)', () => {
    const { detail, moments } = parseNcaabSummaryDetail(
      load(UMBC),
      gameFor(UMBC, 'ncaamb', 2017, {
        postseasonRound: 'first_round',
        homeSeed: null,
        awaySeed: null,
      }),
    );
    expect([detail.homeSeed, detail.awaySeed]).toEqual([1, 16]);
    expect(moments.find((m) => m.type === 'seed_upset')?.detail).toMatchObject({
      winnerSeed: 16,
      loserSeed: 1,
    });
    const final16 = parseNcaabSummaryDetail(
      load(V_UNC),
      gameFor(V_UNC, 'ncaamb', 2015, { postseasonRound: 'national_championship' }),
    ).detail;
    expect([final16.homeSeed, final16.awaySeed]).toEqual([1, 2]);
    // Outside the tournament the header's rank is the AP rank, never a seed, and is not written.
    const reg = parseNcaabSummaryDetail(
      load(RUT21),
      gameFor(RUT21, 'ncaamb', 2020, { gameType: 'regular' }),
    ).detail;
    expect('homeSeed' in reg).toBe(false);
  });

  it('fails loudly when the game was played in a format the season does not allow', () => {
    // Louisville 2014 was played in halves; claimed as a 2016 game, the table says quarters.
    expect(() => parseNcaabSummaryDetail(load(LOU14), gameFor(LOU14, 'ncaawb', 2016))).toThrow(
      PeriodsContradiction,
    );
    expect(() => parseNcaabSummaryDetail(load(LOU14), gameFor(LOU14, 'ncaawb', 2016))).toThrow(
      /400511380 \(ncaawb 2016\).*table 4 periods; plays name 1st Half, line score 2/,
    );
  });

  it('a 2005 game: box score, no timeline, periods from the line score', () => {
    const { detail } = parseNcaabSummaryDetail(load(NW05), gameFor(NW05, 'ncaamb', 2004));
    expect(detail.timeline).toEqual([]);
    expect(detail.inningsOrPeriods).toBe(2);
    expect(detail.timestampsReliable).toBe(false);
    expect(detail.appearances.length).toBeGreaterThan(15);
  });
});

describe('the pledge lock, replayed on a fake clock', () => {
  const live = (
    inning: number,
    clock: string,
    fetchedAt: string,
    inningState: 'live' | 'end' = 'live',
  ) => ({
    status: 'live' as const,
    inning,
    inningState,
    clock,
    homeScore: 10,
    awayScore: 8,
    fetchedAt,
  });
  const tip = '2026-12-05T01:00:00.000Z';

  it('men: open with 8:01 left in the first half, locked at 8:00', () => {
    expect(
      estimatedLock('ncaamb', tip, live(1, '8:01', '2026-12-05T01:11:00Z'), '2026-12-05T01:11:00Z'),
    ).toMatchObject({ locked: false });
    expect(
      estimatedLock('ncaamb', tip, live(1, '8:00', '2026-12-05T01:12:00Z'), '2026-12-05T01:12:00Z'),
    ).toMatchObject({
      locked: true,
      reason: 'eight_minutes_h1',
    });
    // Scoring never locks it: a first basket comes within seconds.
    expect(
      estimatedLock('ncaamb', tip, live(1, '19:30', '2026-12-05T01:01:00Z'), '2026-12-05T01:01:00Z')
        .locked,
    ).toBe(false);
  });
  it('women: open through the first quarter, locked at its end', () => {
    expect(
      estimatedLock('ncaawb', tip, live(1, '0:01', '2026-12-05T01:20:00Z'), '2026-12-05T01:20:00Z')
        .locked,
    ).toBe(false);
    expect(
      estimatedLock(
        'ncaawb',
        tip,
        live(1, '0:00', '2026-12-05T01:21:00Z', 'end'),
        '2026-12-05T01:21:00Z',
      ),
    ).toMatchObject({
      locked: true,
      reason: 'end_of_first',
    });
    expect(
      estimatedLock('ncaawb', tip, live(1, '8:00', '2026-12-05T01:06:00Z'), '2026-12-05T01:06:00Z')
        .locked,
    ).toBe(false);
  });
  it('without live data: tip plus 20 for the men, 25 for the women', () => {
    expect(estimatedLock('ncaamb', tip, null, tip).at).toBe('2026-12-05T01:20:00.000Z');
    expect(estimatedLock('ncaawb', tip, null, tip).at).toBe('2026-12-05T01:25:00.000Z');
  });

  const detailOf = (name: string, sport: 'ncaamb' | 'ncaawb', season: number) => {
    const g = parse(name);
    return { sport, season, plays: { sport, items: g.plays } } as unknown as CanonicalGameDetail;
  };

  it('true lock, women (USC, 2025): the end of the first quarter, by its wall clock', () => {
    const lock = trueLock(detailOf(USC, 'ncaawb', 2024));
    expect(lock).toEqual({
      at: '2025-03-22T19:21:53.000Z',
      reliable: true,
      reason: 'end_of_first',
    });
    expect(validatePledge('2025-03-22T19:15:00Z', lock).status).toBe('valid');
    expect(validatePledge('2025-03-22T19:22:40Z', lock)).toEqual({
      status: 'valid',
      reason: 'before_lock',
    }); // the 60 s grace
    expect(validatePledge('2025-03-22T19:23:00Z', lock)).toEqual({
      status: 'void',
      reason: 'after_lock',
    });
  });
  it('true lock, men (Houston and SIUE, 2025): the first play at 8:00 or less in the first half', () => {
    const s = load('mcbb-summary-401745972-houston-siue.json');
    const ctx = contextOf(s);
    const plays = parseNcaabPlays(s, ctx);
    const lock = trueLock({
      sport: 'ncaamb',
      season: 2024,
      plays: { sport: 'ncaamb', items: plays },
    } as unknown as CanonicalGameDetail);
    const atPlay = plays.find((p) => p.period === 1 && (p.periodSecondsRemaining ?? 99) <= 480)!;
    expect(lock).toEqual({ at: atPlay.timeActual, reliable: true, reason: 'eight_minutes_h1' });
    expect(Date.parse(lock.at!)).toBeGreaterThan(Date.parse(ctx.scheduledStart));
  });
  it('the +5 h game (401263397) has no reliable lock, so every pick stays valid', () => {
    const lock = trueLock(detailOf(RUT21, 'ncaamb', 2020));
    expect(lock.reliable).toBe(false);
    expect(validatePledge('2021-01-16T09:00:00Z', lock)).toEqual({
      status: 'valid',
      reason: 'unreliable_timestamps',
    });
  });
});

describe('the sport-keyed rows', () => {
  it('good game: 25 points, 15 rebounds, 10 assists or a triple-double', () => {
    for (const sport of ['ncaamb', 'ncaawb'] as const) {
      expect(isGoodGame(sport, { pts: 25, reb: 2, ast: 1 })).toBe(true);
      expect(isGoodGame(sport, { pts: 24, reb: 14, ast: 9 })).toBe(false);
      expect(isGoodGame(sport, { pts: 12, reb: 11, ast: 10 })).toBe(true);
      expect(isGoodGame(sport, { pts: 10, reb: 10, ast: 9, stl: 10 })).toBe(true);
    }
  });
  it("scoring copy is the NBA's words", () => {
    const input = { kind: 'three', scorerName: 'Kris Jenkins', description: '', runs: 3 };
    expect(EVENT_BY_SPORT['ncaamb']!({ ...input, sport: 'ncaamb' })).toBe(
      EVENT_BY_SPORT['nba']!({ ...input, sport: 'nba' }),
    );
    expect(EVENT_BY_SPORT['ncaawb']!({ ...input, sport: 'ncaawb' })).not.toBe('');
  });
  it('the reaction window opens where the format table says', () => {
    const snap = (period: number, clockSeconds: number) =>
      ({ period, clockSeconds, periodState: 'live' }) as never;
    for (const [sport, format] of [
      ['ncaamb', BASKETBALL_FORMATS[2]],
      ['ncaawb', BASKETBALL_FORMATS[4]],
    ] as const) {
      const w = SCHEDULED_WINDOWS[sport]!;
      const at = format.reactionsFrom;
      expect(w.open(snap(at.period, at.secondsRemaining))).toBe(true);
      // A second earlier: in the same period, or the end of the one before when it opens at the start.
      const before =
        at.secondsRemaining >= format.periodSeconds
          ? snap(at.period - 1, 1)
          : snap(at.period, at.secondsRemaining + 1);
      expect(w.open(before)).toBe(false);
      expect(w.open(snap(format.regulationPeriods + 1, 120))).toBe(true); // overtime
      expect(w.closed(snap(at.period, 10))).toBe(false);
    }
  });
});

describe('highlights', () => {
  it("opens ESPN's game page for a college basketball game", () => {
    expect(officialHighlightsUrl({ sport: 'ncaamb', providerGameId: '400873651' } as never)).toBe(
      'https://www.espn.com/mens-college-basketball/game/_/gameId/400873651',
    );
    expect(officialHighlightsUrl({ sport: 'ncaawb', providerGameId: '' } as never)).toBe(
      'https://www.espn.com/womens-college-basketball/',
    );
    expect(highlightsSiteLabel('ncaawb')).toBe('Opens on ESPN.com');
    expect(highlightsSiteLabel('nba')).toBe('Opens on NBA.com');
  });
});

describe('lockAt is absent for the pros, so their live lock is unchanged', () => {
  it('nfl, nba, mlb and mls rows carry no lockAt', () => {
    for (const sport of ['mlb', 'nfl', 'nba', 'mls'] as const)
      expect(LOCK_RULES[sport].lockAt).toBeUndefined();
  });
  it('the NBA still locks only at the end of the first, whatever the clock', () => {
    const at = (clock: string, inningState: 'live' | 'end') =>
      estimatedLock(
        'nba',
        '2026-12-05T01:00:00Z',
        {
          status: 'live',
          inning: 1,
          inningState,
          clock,
          homeScore: 9,
          awayScore: 7,
          fetchedAt: '2026-12-05T01:15:00Z',
        },
        '2026-12-05T01:15:00Z',
      );
    expect(at('8:00', 'live').locked).toBe(false);
    expect(at('0:00', 'end')).toMatchObject({ locked: true, reason: 'end_of_first' });
  });
});

describe('games from the scoreboard', () => {
  const event = (name: string) =>
    JSON.parse(readFileSync(path.join(FIX, name), 'utf8')) as Parameters<
      typeof ncaabEventToGame
    >[1];

  it('labels the season by its span and keys it as MLS does', () => {
    expect(ncaabSeasonLabel(2025)).toBe('2025-26');
    expect(ncaabSeasonLabel(2009)).toBe('2009-10');
    expect(ncaabSeasonLabel(1999)).toBe('1999-00');
    expect(ncaabSeasonKey('ncaawb', 2025)).toBe('ncaawb:2025');
  });

  it('Villanova at North Carolina, 2016: the season is the start year, a postseason final', () => {
    const g = ncaabEventToGame('ncaamb', event('mcbb-scoreboard-event-400873651.json'));
    expect(g).toMatchObject({
      provider: 'espn_ncaamb',
      season: 2015,
      seasonLabel: '2015-16',
      seasonKey: 'ncaamb:2015',
      gameType: 'postseason',
      status: 'final',
      homeScore: 74,
      awayScore: 77,
      isNeutralSite: true,
      postseasonRound: 'national_championship',
      postseasonNote: 'NCAA Tournament, National championship',
    });
  });

  it('UMBC at Virginia: a tournament game has seeds and no ranks', () => {
    const g = ncaabEventToGame('ncaamb', event('mcbb-scoreboard-event-401025813.json'));
    expect(g).toMatchObject({
      homeSeed: 1,
      awaySeed: 16,
      homeRank: null,
      awayRank: null,
      postseasonRound: 'first_round',
    });
  });

  it('Wisconsin at Rutgers, 2021: ranks and no seeds; 99 is unranked', () => {
    const g = ncaabEventToGame('ncaamb', event('mcbb-scoreboard-event-401263397.json'));
    expect(g).toMatchObject({
      homeRank: null,
      awayRank: 9,
      homeSeed: null,
      awaySeed: null,
      postseasonRound: null,
      postseasonNote: null,
      season: 2020,
    });
    // Every row sets all four, so a batch never mixes present and absent keys.
    // Every row sets all six, null when absent, so a batch never mixes present and absent keys.
    for (const k of [
      'homeRank',
      'awayRank',
      'homeSeed',
      'awaySeed',
      'postseasonRound',
      'postseasonNote',
    ] as const) {
      expect(k in g).toBe(true);
      expect(g[k]).not.toBeUndefined();
    }
  });

  it('women: USC over UNC Greensboro, 2025 tournament, quarters', () => {
    const g = ncaabEventToGame('ncaawb', event('wcbb-scoreboard-event-401746004.json'));
    expect(g).toMatchObject({
      season: 2024,
      seasonLabel: '2024-25',
      homeSeed: 1,
      awaySeed: 16,
      postseasonRound: 'first_round',
    });
  });

  it('refuses a final that ended level', () => {
    const g = ncaabEventToGame('ncaamb', event('mcbb-scoreboard-event-400873651.json'));
    expect(() => assertNoTie({ ...g, homeScore: 70, awayScore: 70 })).toThrow(/a final at 70-70/);
    expect(() => assertNoTie(g)).not.toThrow();
  });
});

describe('opponents outside Division I', () => {
  it('a free abbreviation is kept, a taken one gets the ESPN id; the nickname is the location', () => {
    const team = {
      id: '9001',
      location: 'Bob Jones',
      displayName: 'Bob Jones Bruins',
      abbreviation: 'BJU',
    };
    expect(outsideTeamRow('ncaamb', team, new Set(['DUKE']))).toEqual({
      sport_id: 'ncaamb',
      provider: 'espn_ncaamb',
      provider_team_id: '9001',
      school_key: null,
      name: 'Bob Jones Bruins',
      nickname: 'Bob Jones',
      abbreviation: 'BJU',
      city: '',
      franchise_id: 'ncaamb-9001',
      active: false,
    });
    const clash = outsideTeamRow(
      'ncaawb',
      { id: '9002', location: 'Alabama Christian', abbreviation: 'ALA' },
      new Set(['ALA']),
    );
    expect(clash.abbreviation).toBe('ALA-9002');
    expect(clash.nickname).toBe('Alabama Christian');
    // teams.city is `text not null` (20260915000100_reference_data.sql): never null, never undefined.
    expect(typeof clash.city).toBe('string');
    expect(
      outsideTeamRow(
        'ncaamb',
        { id: '9003', location: 'Erskine', venue: { address: { city: 'Due West' } } },
        new Set(),
      ).city,
    ).toBe('Due West');
  });

  it('an abbreviation made from a place name is letters only ("San Francisco State" is SANF)', () => {
    const row = outsideTeamRow('ncaamb', { id: '22', location: 'San Francisco State' }, new Set());
    expect(row.abbreviation).toBe('SANF');
  });
});

describe('bucket lists, as the migration writes them, through the real goals.ts', () => {
  const MIGRATION = readFileSync(
    path.resolve(
      FIX,
      '../../../../supabase/migrations/20261201020100_college_basketball_functions.sql',
    ),
    'utf8',
  );
  /** The JSON definition of a list the migration inserts as a literal, by slug. */
  const literal = (slug: string): GoalDefinition => {
    const m = new RegExp(`\\('${slug}',[^\\n]*\\n?\\s*'(\\{[^']*\\})'\\)`).exec(MIGRATION);
    if (!m) throw new Error(`no list ${slug} in the migration`);
    const def = JSON.parse(m[1]!) as GoalDefinition;
    expect(validateGoalDefinition(def)).toBe(true);
    return def;
  };
  const game = (over: Partial<GoalGame>): GoalGame => ({
    gameId: Math.random().toString(36),
    sport: 'ncaamb',
    scheduledStart: '2025-04-05T22:00:00Z',
    year: 2025,
    venueId: 'v1',
    homeTeamId: 'h',
    awayTeamId: 'a',
    homeFranchiseId: 'hf',
    awayFranchiseId: 'af',
    rootingTeamId: null,
    rootingFranchiseId: null,
    rootingBasis: null,
    result: null,
    events: [],
    companions: [],
    isNewVenue: false,
    isNewState: false,
    timezone: null,
    temperatureF: null,
    isDoubleheader: false,
    isOpeningDay: false,
    distanceFromHomeMiles: null,
    homeConference: null,
    postseasonRound: null,
    isNeutralSite: false,
    isFinal: true,
    ...over,
  });

  it("a men's Final Four game counts for the men's list and never the women's, nor football's title", () => {
    const men = literal('ncaamb-see-a-final-four');
    const women = literal('ncaawb-see-a-final-four');
    const semi = game({ postseasonRound: 'final_four', isNeutralSite: true });
    const cfpTitle = game({
      sport: 'ncaaf',
      postseasonRound: 'national_championship',
      isNeutralSite: true,
    });
    expect(evaluateGoal(men, [semi]).completed).toBe(true);
    expect(evaluateGoal(women, [semi]).completed).toBe(false);
    expect(evaluateGoal(men, [cfpTitle]).completed).toBe(false);
    expect(
      evaluateGoal(women, [game({ sport: 'ncaawb', postseasonRound: 'national_championship' })])
        .completed,
    ).toBe(true);
    expect(evaluateGoal(men, [game({ postseasonRound: 'elite_8' })]).completed).toBe(false);
  });

  it('a seed upset and a 40-point game count by their events', () => {
    expect(
      evaluateGoal(literal('see-a-seed-upset'), [game({ events: ['seed_upset'] })]).completed,
    ).toBe(true);
    expect(
      evaluateGoal(literal('see-a-40-point-game'), [game({ events: ['forty_points'] })]).completed,
    ).toBe(true);
    expect(
      evaluateGoal(literal('see-a-40-point-game'), [game({ events: ['fifty_points'] })]).completed,
    ).toBe(false);
  });

  it('a conference list counts the conference in the season of the visit, and never a neutral site', () => {
    // As the migration builds it: jsonb_build_object('sport', ..., 'home_conference', key, 'neutral_site', false).
    expect(MIGRATION).toContain(
      "jsonb_build_object('sport', t.sport_id, 'home_conference', c.key, 'neutral_site', false)",
    );
    const bigEast: GoalDefinition = {
      type: 'distinct_venues',
      target: 2,
      filter: { sport: 'ncaamb', home_conference: 'big-east', neutral_site: false },
    };
    expect(validateGoalDefinition(bigEast)).toBe(true);
    const games = [
      game({ venueId: 'cintas', homeConference: 'big-east' }),
      game({ venueId: 'cintas', homeConference: 'big-east' }), // the same arena twice is one
      game({ venueId: 'msg', homeConference: 'big-east', isNeutralSite: true }), // the conference tournament
      game({ venueId: 'xl', homeConference: 'big-12' }), // a school that was elsewhere that season
      game({ venueId: 'gampel', sport: 'ncaawb', homeConference: 'big-east' }), // the women's game
    ];
    expect(evaluateGoal(bigEast, games).current).toBe(1);
    expect(
      evaluateGoal(bigEast, [...games, game({ venueId: 'finneran', homeConference: 'big-east' })])
        .completed,
    ).toBe(true);
  });
});

describe('a game from sportsdataverse history matches the same game from the scoreboard', () => {
  /** The raw CSV row, read as F's cbbTag map reads it plus the fields asked of F. */
  const raw = JSON.parse(
    readFileSync(path.join(FIX, 'sdv-mbb_schedule_2018-row-401025813.json'), 'utf8'),
  ) as Record<string, string | null>;
  const n = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v));
  const b = (v: string | null | undefined) => (v == null || v === '' ? null : /^true$/i.test(v));
  const row: NcaabScheduleRow = {
    gameId: raw['game_id']!,
    season: 2017, // file mbb_schedule_2018 is the 2017-18 season (F: end-year file names)
    seasonType: n(raw['season_type']),
    date: raw['date'] ?? null,
    neutralSite: b(raw['neutral_site']),
    venueId: raw['venue_id'] ?? null,
    venueName: raw['venue_full_name'] ?? null,
    notesHeadline: raw['notes_headline'] ?? null,
    homeId: raw['home_id']!,
    awayId: raw['away_id']!,
    homeScore: n(raw['home_score']),
    awayScore: n(raw['away_score']),
    tournamentId: raw['tournament_id'] ?? null,
    typeAbbreviation: raw['type_abbreviation'] || null,
    homeCurrentRank: n(raw['home_current_rank']), // the 2018 men's file has no rank columns
    awayCurrentRank: n(raw['away_current_rank']),
    statusCompleted: b(raw['status_type_completed']),
    statusName: raw['status_type_name'] ?? null,
  };

  it('UMBC at Virginia, 2018: identical but for the seeds the file cannot carry', () => {
    const history = ncaabScheduleRowToGame('ncaamb', row)!;
    const board = ncaabEventToGame(
      'ncaamb',
      JSON.parse(readFileSync(path.join(FIX, 'mcbb-scoreboard-event-401025813.json'), 'utf8')),
    );
    const { homeSeed, awaySeed, ...rest } = board;
    expect([homeSeed, awaySeed]).toEqual([1, 16]);
    expect(history).toEqual({ ...rest, homeSeed: null, awaySeed: null });
    // "1ST ROUND" in the file, "1st ROUND" on the board: both unshout to the same note.
    expect(history.postseasonNote).toBe('NCAA Tournament, First round, South Region');
  });

  it('a row with no date is refused, a row with no status is final only with both scores', () => {
    expect(ncaabScheduleRowToGame('ncaamb', { ...row, date: null })).toBeNull();
    const bare = { ...row, statusCompleted: null, statusName: null };
    expect(ncaabScheduleRowToGame('ncaamb', bare)!.status).toBe('final');
    expect(ncaabScheduleRowToGame('ncaamb', { ...bare, homeScore: null })!.status).toBe(
      'scheduled',
    );
    expect(
      ncaabScheduleRowToGame('ncaamb', {
        ...row,
        statusName: 'STATUS_POSTPONED',
        statusCompleted: false,
      })!.status,
    ).toBe('postponed');
  });
});

describe('the live board the phone reads', () => {
  const board = (name: string) =>
    JSON.parse(readFileSync(path.join(FIX, name), 'utf8')) as EspnNflEvent;
  const at = '2026-01-10T20:00:00Z';

  it('asks for the Division I board of the Eastern date', () => {
    // 01:19Z on April 5 is the evening of April 4 in the East: the 2016 final.
    expect(ncaabScoreboardUrl('ncaamb', '2016-04-05T01:19Z')).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?groups=50&limit=500&dates=20160404',
    );
    expect(ncaabScoreboardUrl('ncaawb', '2025-04-06T19:00Z')).toContain(
      'womens-college-basketball/scoreboard?groups=50&limit=500&dates=20250406',
    );
  });

  it('matches the game by ESPN id and reads a final', () => {
    const e = board('mcbb-scoreboard-event-400873651.json');
    expect(findNcaabEvent({ events: [e] }, '400873651')).toBe(e);
    expect(findNcaabEvent({ events: [e] }, '1')).toBeNull();
    expect(parseNcaabLiveState(e, at)).toEqual({
      status: 'final',
      inning: 2,
      inningState: 'end',
      clock: null,
      homeScore: 74,
      awayScore: 77,
      fetchedAt: at,
    });
  });

  it('reads a half under way, and the pledge locks at 8:00 of the first half from it', () => {
    const e = board('mcbb-scoreboard-event-400873651.json');
    const live = (period: number, clock: string, name = 'STATUS_IN_PROGRESS') => {
      const c = e.competitions[0]!;
      return parseNcaabLiveState(
        {
          ...e,
          competitions: [
            {
              ...c,
              status: {
                period,
                displayClock: clock,
                type: { name, state: 'in', completed: false },
              },
            },
          ],
        },
        at,
      )!;
    };
    expect(live(1, '8:01')).toMatchObject({
      status: 'live',
      inning: 1,
      inningState: 'live',
      clock: '8:01',
    });
    expect(live(1, '0:00', 'STATUS_HALFTIME')).toMatchObject({
      inningState: 'halftime',
      clock: null,
    });
    const start = '2016-04-05T01:19:00Z';
    expect(estimatedLock('ncaamb', start, live(1, '8:01'), at).locked).toBe(false);
    expect(estimatedLock('ncaamb', start, live(1, '8:00'), at).locked).toBe(true);
    // A first poll at halftime has no clock: the half is over, so it is locked.
    expect(estimatedLock('ncaamb', start, live(1, '0:00', 'STATUS_HALFTIME'), at).locked).toBe(
      true,
    );
  });
});
