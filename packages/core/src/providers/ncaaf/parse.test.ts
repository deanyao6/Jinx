import { describe, expect, it } from 'vitest';

import { trueLock, validatePledge } from '../../pledge.js';
import { isGoodGame } from '../../goodGame.js';
import { FIXTURES, eventOf, load, readJson, type FixtureName } from './fixtures.test-helpers.js';
import {
  NcaafTieError,
  ncaafDetailProblems,
  ncaafPlayPoints,
  ncaafScorerName,
  ncaafStatus,
  parseNcaafEvent,
  type NcaafSummary,
} from './parse.js';

const names = Object.keys(FIXTURES) as FixtureName[];

describe('parseNcaafEvent', () => {
  it('reads the 2024 Michigan at Ohio State board row', () => {
    const { game } = load('michOsu');
    expect(game).toMatchObject({
      provider: 'espn_ncaaf',
      providerGameId: '401628566',
      sport: 'ncaaf',
      season: 2024,
      seasonLabel: '2024',
      gameType: 'regular',
      status: 'final',
      homeProviderTeamId: '194',
      awayProviderTeamId: '130',
      homeScore: 10,
      awayScore: 13,
      isTie: false,
      isNeutralSite: false,
      providerVenueId: 'espn:3861',
      homeRank: 2,
      awayRank: null,
      homeSeed: null,
      awaySeed: null,
      postseasonNote: null,
      postseasonRound: null,
    });
  });

  it('a January bowl belongs to the season that started in the autumn', () => {
    const { game } = load('rose2005');
    expect(game.scheduledStart).toBe('2006-01-05T01:00:00.000Z');
    expect(game.season).toBe(2005);
    expect(game).toMatchObject({
      gameType: 'postseason',
      postseasonRound: 'bowl',
      postseasonNote: 'Rose Bowl',
    });
  });

  it('names an FCS semifinal and a neutral-site bowl', () => {
    expect(load('fcsSemi').game).toMatchObject({
      gameType: 'postseason',
      postseasonRound: 'fcs_semifinal',
      postseasonNote: 'FCS Semifinal',
    });
    expect(load('celebration').game).toMatchObject({
      postseasonRound: 'bowl',
      postseasonNote: 'Celebration Bowl',
      isNeutralSite: true,
    });
  });

  it('reads a playoff rank slot as the seed, and every row carries all four keys', () => {
    const summary = readJson<NcaafSummary>('../college/espn/cfb-summary-401677183-cfp-rose.json');
    const game = parseNcaafEvent(eventOf(summary));
    // Ohio State was the 8 seed and ranked sixth: the slot is the seed.
    expect(game).toMatchObject({
      postseasonRound: 'cfp_quarterfinal',
      postseasonNote: 'CFP Quarterfinal, Rose Bowl',
      homeSeed: 1,
      awaySeed: 8,
      homeRank: null,
      awayRank: null,
    });
    // rows.ts drops undefined and a batch upserts the union of keys: never leave one out.
    for (const name of names) {
      const g = load(name).game;
      for (const key of [
        'postseasonNote',
        'postseasonRound',
        'homeRank',
        'awayRank',
        'homeSeed',
        'awaySeed',
      ] as const)
        expect(g[key], `${name}.${key}`).not.toBeUndefined();
    }
  });

  it('refuses a level final: there are no ties', () => {
    const event = eventOf(load('michOsu').summary);
    event.competitions[0]!.competitors.forEach((c) => (c.score = '0'));
    expect(() => parseNcaafEvent(event)).toThrow(NcaafTieError);
  });

  it('maps statuses, and a forfeit is a cancelled game', () => {
    expect(ncaafStatus('STATUS_FINAL', 'post', true)).toBe('final');
    expect(ncaafStatus('STATUS_SCHEDULED', 'pre', false)).toBe('scheduled');
    expect(ncaafStatus('STATUS_IN_PROGRESS', 'in', false)).toBe('live');
    expect(ncaafStatus('STATUS_HALFTIME', 'in', false)).toBe('live');
    expect(ncaafStatus('STATUS_END_PERIOD', 'in', false)).toBe('live');
    expect(ncaafStatus('STATUS_POSTPONED', 'post', false)).toBe('postponed');
    expect(ncaafStatus('STATUS_CANCELED', 'post', false)).toBe('cancelled');
    expect(ncaafStatus('STATUS_FORFEIT', 'post', true)).toBe('cancelled');
    expect(ncaafStatus('STATUS_DELAYED', 'pre', false)).toBe('scheduled');
  });
});

describe('parseNcaafSummary', () => {
  it('never emits a tie, and every scoring step is a legal one', () => {
    for (const name of names) {
      const { detail } = load(name);
      expect(detail.isTie, name).toBe(false);
      expect(detail.homeScore, name).not.toBe(detail.awayScore);
      let home = 0;
      let away = 0;
      for (const e of detail.timeline) {
        const dh = e.homeScore - home;
        const da = e.awayScore - away;
        expect([dh, da].filter((d) => d > 0).length, `${name} seq ${e.seq}`).toBe(1);
        expect([1, 2, 3, 6, 7, 8], `${name} seq ${e.seq}`).toContain(Math.max(dh, da));
        expect(e.scoringSide).toBe(dh > 0 ? 'home' : 'away');
        home = e.homeScore;
        away = e.awayScore;
      }
    }
  });

  it('the timeline ends on the final score, or there is no timeline and it says why', () => {
    for (const name of names) {
      const { detail } = load(name);
      const problems = ncaafDetailProblems(detail);
      if (name === 'eightOt') {
        // ESPN's list for this game has a touchdown that never happened and lacks one that did.
        expect(detail.timeline).toEqual([]);
        expect(problems).toHaveLength(1);
        continue;
      }
      expect(problems, name).toEqual([]);
      const last = detail.timeline[detail.timeline.length - 1]!;
      expect([last.awayScore, last.homeScore], name).toEqual([detail.awayScore, detail.homeScore]);
    }
  });

  it('counts periods from the linescores: 4, 5 with one overtime, 12 with eight', () => {
    expect(load('michOsu').detail.inningsOrPeriods).toBe(4);
    expect(load('smuDuke').detail.inningsOrPeriods).toBe(5);
    expect(load('eightOt').detail.inningsOrPeriods).toBe(12);
  });

  it('reads Miami 39, Cal 38 as ESPN lists it, try folded into the touchdown', () => {
    const { detail } = load('miamiCal');
    expect(detail.timeline.map((e) => `${e.awayScore}-${e.homeScore}`)).toEqual([
      '7-0',
      '7-7',
      '7-14',
      '10-14',
      '10-21',
      '10-28',
      '10-35',
      '18-35',
      '18-38',
      '25-38',
      '32-38',
      '39-38',
    ]);
    expect(detail.timeline[7]).toMatchObject({
      kind: 'touchdown',
      scorerName: 'Damien Martinez',
      scorerProviderId: '4808830',
      period: 3,
      clock: '3:02',
    });
    expect(detail.timeline[3]).toMatchObject({ kind: 'field_goal', scoringSide: 'away' });
    expect(detail.timeline[11]!.occurredAt).toMatch(/^2024-10-06T0[5-6]:/);
    expect(detail.attendance).toBe(52428);
  });

  it('trusts each play over the score ESPN prints on its row (Celebration Bowl)', () => {
    // The row that made it 21-7 prints 28-7, and the row that made it 28-7 prints no change.
    const { detail } = load('celebration');
    expect(detail.timeline.map((e) => `${e.awayScore}-${e.homeScore}`)).toEqual([
      '7-0',
      '14-0',
      '21-0',
      '21-7',
      '28-7',
    ]);
    expect(detail.timeline.every((e) => e.kind === 'touchdown')).toBe(true);
  });

  it('reads an older game, where the try is its own play and the summary names nobody', () => {
    const { detail } = load('rose2005');
    const last = detail.timeline.slice(-2);
    expect(last[0]).toMatchObject({
      kind: 'touchdown',
      scorerName: 'Vince Young',
      awayScore: 38,
      homeScore: 39,
      clock: '0:19',
    });
    expect(last[1]).toMatchObject({ kind: 'two_point', scorerName: null, homeScore: 41 });
    expect(detail.timeline.filter((e) => e.kind === 'extra_point').length).toBe(7);
    expect(detail.timeline.find((e) => e.kind === 'field_goal')).toMatchObject({
      scorerName: 'David Pino',
      description: 'David Pino 46 yard field goal GOOD.',
    });
    // No wall clocks before about 2014: nothing here can void a pledge.
    expect(detail.timestampsReliable).toBe(false);
    expect(trueLock(detail)).toMatchObject({ at: null, reliable: false });
  });

  it('matches "Cameron Newton" in a play to "Cam Newton" in the box score', () => {
    const { detail } = load('iron2010');
    const td = detail.timeline.find((e) => /Newton rush/.test(e.description))!;
    expect(td.scorerProviderId).not.toBeNull();
    expect(td.scorerName).toMatch(/Newton/);
  });

  it('names the returner of the Kick Six and flags the return', () => {
    const { detail } = load('kickSix');
    const last = detail.timeline[detail.timeline.length - 1]!;
    expect(last).toMatchObject({ kind: 'touchdown', scorerName: 'Chris Davis', clock: '0:00' });
    const items = detail.plays.sport === 'ncaaf' ? detail.plays.items : [];
    const scoring = items.filter((p) => p.isScoringPlay);
    expect(scoring[scoring.length - 1]).toMatchObject({
      returnTouchdown: true,
      fieldGoalResult: 'missed',
      kickDistance: 57,
      tdSide: 'home',
    });
  });

  it('box lines feed the good-game rule', () => {
    const { detail } = load('miamiCal');
    const ward = detail.appearances.find((a) => a.fullName === 'Cam Ward')!;
    expect(ward.line).toMatchObject({ pass_yds: 437, td: 1 });
    expect(isGoodGame('ncaaf', ward.line)).toBe(true);
    const kicker = detail.appearances.find((a) => a.fullName === 'Ryan Coe');
    expect(isGoodGame('ncaaf', kicker?.line)).toBe(false);
  });

  it('finds the end of the game and its length from the wall clocks', () => {
    const { detail } = load('michOsu');
    expect(detail.durationMinutes).toBeGreaterThan(170);
    expect(detail.durationMinutes).toBeLessThan(240);
    expect(detail.finalAt).toMatch(/^2024-11-30T2[0-1]:/);
  });
});

describe('the pledge lock (first score or the end of the first quarter)', () => {
  // Michigan at Ohio State 2024: Ohio State's field goal at 6:14 of the first is the first score.
  const { detail } = load('michOsu');
  const lock = trueLock(detail);
  const at = Date.parse(lock.at!);

  it('locks on the first score when it comes before the quarter ends', () => {
    expect(lock).toMatchObject({ reliable: true, reason: 'first_score' });
    expect(lock.at).toBe(detail.timeline[0]!.occurredAt);
  });
  it('a pick before the lock is valid', () => {
    expect(validatePledge(new Date(at - 120_000).toISOString(), lock).status).toBe('valid');
  });
  it('a pick inside the 60 second grace is valid', () => {
    expect(validatePledge(new Date(at + 59_000).toISOString(), lock).status).toBe('valid');
  });
  it('a pick after the grace is void', () => {
    expect(validatePledge(new Date(at + 61_000).toISOString(), lock)).toEqual({
      status: 'void',
      reason: 'after_lock',
    });
  });
  it('locks at the end of the first quarter when nobody has scored', () => {
    // Celebration Bowl: 0-0 after one, first touchdown at 11:26 of the second.
    const bowl = load('celebration').detail;
    const l = trueLock(bowl);
    expect(l).toMatchObject({ reliable: true, reason: 'end_of_first' });
    expect(Date.parse(l.at!)).toBeLessThan(Date.parse(bowl.timeline[0]!.occurredAt!));
  });
  it('missing timestamps stay valid', () => {
    const old = trueLock(load('kickSix').detail);
    expect(old.reliable).toBe(false);
    expect(validatePledge('2013-12-01T02:00:00Z', old)).toEqual({
      status: 'valid',
      reason: 'unreliable_timestamps',
    });
  });
});

describe('scoring words', () => {
  it('points come from the play itself', () => {
    const p = (text: string, type: string, name?: string) =>
      ncaafPlayPoints({
        id: 'x',
        text,
        type: { text: type },
        ...(name ? { scoringType: { name } } : {}),
      });
    expect(p('A 2 Yd Run (B Kick)', 'Rushing Touchdown', 'touchdown')).toBe(7);
    expect(
      p('A 2 Yd Run (Two-Point Pass Conversion Failed)', 'Rushing Touchdown', 'touchdown'),
    ).toBe(6);
    expect(
      p('A 1 Yd Run (C Pass to D for Two-Point Conversion)', 'Rushing Touchdown', 'touchdown'),
    ).toBe(8);
    expect(p('A 2 Yd Run (Kick Blocked)', 'Rushing Touchdown', 'touchdown')).toBe(6);
    expect(p('A 31 Yd Field Goal', 'Field Goal Good', 'field-goal')).toBe(3);
    expect(p('A Run For Two-Point Conversion', 'Two Point Rush')).toBe(2);
    expect(p('Texas Extra point GOOD.', 'Extra Point Good', 'extra-point')).toBe(1);
    expect(p('Team Safety', 'Safety', 'safety')).toBe(2);
    expect(p('Timeout', 'Timeout')).toBeNull();
  });

  it('the scorer is the receiver, the runner, the returner or the kicker', () => {
    const teams = new Set(['texas']);
    expect(
      ncaafScorerName(
        'Jeremiah Smith 45 Yd pass from Will Howard (Jayden Fielding Kick)',
        '',
        'touchdown',
      ),
    ).toBe('Jeremiah Smith');
    expect(
      ncaafScorerName('Nohl Williams 40 Yd Interception Return (Ryan Coe Kick)', '', 'touchdown'),
    ).toBe('Nohl Williams');
    expect(
      ncaafScorerName(
        'Texas rush for a touchdown.',
        'Vince Young rush for 8 yards for a TOUCHDOWN.',
        'touchdown',
        teams,
      ),
    ).toBe('Vince Young');
    expect(ncaafScorerName('Texas rush for a touchdown.', '', 'touchdown', teams)).toBeNull();
    expect(ncaafScorerName('', 'MILLER, Cam rush for 2 yards for a TOUCHDOWN', 'touchdown')).toBe(
      'Cam Miller',
    );
    expect(ncaafScorerName('X Run For Two-Point Conversion', '', 'two_point')).toBeNull();
  });
});

describe('scoring copy', () => {
  it('says how the points came, then who', async () => {
    const { scoringLines, scoringWhen } = await import('../../scoring.js');
    const rows = (name: FixtureName) =>
      load(name).detail.timeline.map((e) => ({
        seq: e.seq,
        period: e.period,
        half: e.half,
        clock: e.clock,
        homeScore: e.homeScore,
        awayScore: e.awayScore,
        scoringSide: e.scoringSide,
        description: e.description,
        kind: e.kind ?? null,
        scorerPlayerId: e.scorerProviderId ?? null,
        scorerName: e.scorerName ?? null,
      }));
    const miami = scoringLines('ncaaf', rows('miamiCal'));
    expect(miami.map((l) => l.note)).toEqual([
      '3-yard touchdown run, Mark Fletcher Jr.',
      '57-yard touchdown catch, Jack Endries',
      '5-yard touchdown run, Jaydn Ott',
      '46-yard field goal, Andy Borregales', // the box score's name wins over the play's
      '66-yard touchdown catch, Jaydn Ott',
      '40-yard interception return, Nohl Williams',
      '9-yard touchdown run, Chandler Rogers',
      '1-yard touchdown run, Damien Martinez',
      '37-yard field goal, Ryan Coe',
      '18-yard touchdown catch, Isaiah Horton',
      '24-yard touchdown run, Cam Ward',
      '5-yard touchdown catch, Elijah Arroyo',
    ]);
    expect(miami[0]!.suffix).toBe('PAT good');
    expect(miami[7]!.suffix).toBe('Two-point conversion good');

    // The older shape: the try is its own row and folds into the touchdown.
    const rose = scoringLines('ncaaf', rows('rose2005'));
    const last = rose[rose.length - 1]!;
    expect(last.note).toBe('8-yard touchdown run, Vince Young');
    expect(last.suffix).toBe('Two-point conversion good');
    expect([last.awayScore, last.homeScore]).toEqual([38, 41]);
    expect(rose.some((l) => /Extra point/.test(l.note))).toBe(false);

    const duke = scoringLines('ncaaf', rows('smuDuke'));
    expect(duke[duke.length - 1]!.suffix).toBe('Two-point conversion failed');
    expect(scoringWhen('ncaaf', 4, null, '0:03')).toBe('Q4 0:03');
    expect(scoringWhen('ncaaf', 5, null, null)).toBe('OT');
    expect(scoringWhen('ncaaf', 6, null, null)).toBe('2OT');
  });
});

describe('rosters', () => {
  it('flattens the units into one entry per athlete', async () => {
    const { parseNcaafRoster } = await import('./roster.js');
    const entries = parseNcaafRoster(readJson('roster-194-sample.json'));
    expect(entries).toHaveLength(12); // four from each of offense, defense, special teams
    expect(entries[0]).toEqual({
      providerPlayerId: '5081820',
      fullName: 'David Adolph',
      position: 'WR',
      jersey: '82',
      status: 'A',
    });
    expect(new Set(entries.map((e) => e.providerPlayerId)).size).toBe(12);
    expect(
      parseNcaafRoster({
        athletes: [{ position: 'suspended', items: [{ id: 1, fullName: 'X Y' }] }],
      })[0],
    ).toMatchObject({ status: 'SUS', jersey: null, position: null });
  });
});
