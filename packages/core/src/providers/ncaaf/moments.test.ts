import { describe, expect, it } from 'vitest';

import type { CanonicalGameDetail, GameEvent } from '../../types.js';
import { load } from './fixtures.test-helpers.js';
import { NCAAF_RARE_MOMENTS, detectNcaafMoments } from './moments.js';

const types = (events: GameEvent[]) => events.map((e) => e.type).sort();
const find = (events: GameEvent[], type: GameEvent['type']) => events.find((e) => e.type === type);

describe('college football moments, on real games', () => {
  it('2013 Iron Bowl: the Kick Six is a final-play return touchdown, and rare', () => {
    const events = detectNcaafMoments(load('kickSix').detail);
    const kick = find(events, 'final_play_return_td')!;
    expect(kick).toMatchObject({ side: 'home', playerName: 'Chris Davis' });
    expect(kick.providerPlayerId).not.toBeNull();
    expect(find(events, 'walk_off_score')).toMatchObject({ side: 'home' });
    expect(NCAAF_RARE_MOMENTS.has('final_play_return_td')).toBe(true);
    // Auburn was ranked fourth: a win over number one by a ranked team is not an upset here.
    expect(find(events, 'upset')).toBeUndefined();
  });

  it('2010 Iron Bowl: Auburn came back from 24 down', () => {
    const events = detectNcaafMoments(load('iron2010').detail);
    expect(find(events, 'comeback_21')).toMatchObject({ side: 'away', detail: { maxDeficit: 24 } });
    expect(find(events, 'comeback_14')).toBeUndefined();
  });

  it('2024 Miami at Cal: a 25-point comeback, a pick six, a go-ahead score with 0:26 left', () => {
    const events = detectNcaafMoments(load('miamiCal').detail);
    expect(find(events, 'comeback_21')).toMatchObject({ side: 'away', detail: { maxDeficit: 25 } });
    expect(find(events, 'pick_six')).toMatchObject({ side: 'home', playerName: 'Nohl Williams' });
    expect(find(events, 'late_go_ahead_score')).toMatchObject({ side: 'away' });
    // Miami was ranked and won: no upset.
    expect(find(events, 'upset')).toBeUndefined();
  });

  it('2024 Michigan at Ohio State: unranked over number two is a top-five upset', () => {
    const events = detectNcaafMoments(load('michOsu').detail);
    expect(find(events, 'upset')).toMatchObject({ side: 'away', detail: { loserRank: 2 } });
    expect(find(events, 'top5_upset')).toMatchObject({ side: 'away' });
    expect(find(events, 'long_field_goal')).toMatchObject({
      playerName: 'Dominic Zvada',
      detail: { yards: 54 },
    });
    expect(find(events, 'late_go_ahead_score')).toMatchObject({ side: 'away' });
    expect(find(events, 'overtime')).toBeUndefined();
  });

  it('2024 SMU at Duke: one overtime, not a multi-overtime game', () => {
    const events = detectNcaafMoments(load('smuDuke').detail);
    expect(find(events, 'overtime')).toBeDefined();
    expect(find(events, 'multi_overtime')).toBeUndefined();
  });

  it('2024 Georgia Tech at Georgia: eight overtimes, even with no usable scoring list', () => {
    const events = detectNcaafMoments(load('eightOt').detail);
    expect(find(events, 'multi_overtime')).toMatchObject({ detail: { overtimes: 8 } });
    expect(find(events, 'overtime')).toBeDefined();
  });

  it('2024 TCU at Baylor: a field goal as time expires is a walk-off', () => {
    const { detail } = load('tcuBaylor');
    const events = detectNcaafMoments(detail);
    expect(find(events, 'walk_off_score')).toMatchObject({
      side: 'home',
      detail: { clock: '0:00' },
    });
    expect(detail.timeline[detail.timeline.length - 1]).toMatchObject({
      kind: 'field_goal',
      scorerName: 'Isaiah Hankins',
      awayScore: 34,
      homeScore: 37,
    });
    expect(find(events, 'final_play_return_td')).toBeUndefined();
  });

  it('a quiet game has no moments', () => {
    expect(types(detectNcaafMoments(load('celebration').detail))).toEqual([]);
    expect(types(detectNcaafMoments(load('fcsSemi').detail))).toEqual([]);
  });
});

describe('college football moments, by rule', () => {
  const base = load('fcsSemi').detail;
  const withLine = (line: Record<string, number>): CanonicalGameDetail => ({
    ...base,
    appearances: [
      {
        providerPlayerId: 'p1',
        fullName: 'Test Back',
        providerTeamId: base.homeProviderTeamId,
        line,
      },
    ],
  });

  it('300 rushing yards and 500 passing yards', () => {
    expect(types(detectNcaafMoments(withLine({ rush_yds: 299 })))).toEqual([]);
    expect(find(detectNcaafMoments(withLine({ rush_yds: 300 })), 'rush_300')).toMatchObject({
      side: 'home',
      playerName: 'Test Back',
    });
    expect(types(detectNcaafMoments(withLine({ pass_yds: 499 })))).toEqual([]);
    expect(types(detectNcaafMoments(withLine({ pass_yds: 512 })))).toEqual(['pass_500']);
  });

  it('an upset needs an unranked winner and a top-10 loser; a seed is not a rank', () => {
    const ranked = (homeRank: number | null, awayRank: number | null) =>
      detectNcaafMoments({ ...base, homeRank, awayRank }); // the home side won 28-21
    expect(types(ranked(null, 10))).toEqual(['upset']);
    expect(types(ranked(null, 5))).toEqual(['top5_upset', 'upset']);
    expect(types(ranked(null, 11))).toEqual([]);
    expect(types(ranked(20, 3))).toEqual([]);
    expect(types(ranked(3, null))).toEqual([]);
    expect(types(detectNcaafMoments({ ...base, homeSeed: 12, awaySeed: 1 }))).toEqual([]);
  });

  it('three overtimes is multi-overtime, two is not', () => {
    expect(types(detectNcaafMoments({ ...base, inningsOrPeriods: 6 }))).toEqual(['overtime']);
    expect(types(detectNcaafMoments({ ...base, inningsOrPeriods: 7 }))).toEqual([
      'multi_overtime',
      'overtime',
    ]);
  });
});
