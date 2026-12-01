/** History rows from F's real sportsdataverse fixtures, through basketball's builder. */
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseSdv } from '../college/sdv.js';
import type { SdvCbbGame } from '../college/sdv.js';
import {
  divisionOneRows,
  historyGame,
  historyPeriodsVerdict,
  ncaabSeasonOf,
  outsideSides,
} from './history.js';

const SDV = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/college/sdv',
);

describe('sportsdataverse history to games', () => {
  it.each([
    ['mbb_schedules', 'mbb_schedule_2024.head.csv', 2023, 'ncaamb'],
    ['wbb_schedules', 'wbb_schedule_2025.head.csv', 2024, 'ncaawb'],
  ] as const)(
    '%s: every row becomes a game in the start-year season',
    async (tag, file, season, sport) => {
      const rows = await parseSdv(tag, season, createReadStream(path.join(SDV, file)));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const g = historyGame(sport, row);
        expect(g).not.toBeNull();
        expect(g!).toMatchObject({
          sport,
          season,
          provider: `espn_${sport}`,
          seasonLabel: `${season}-${String((season + 1) % 100).padStart(2, '0')}`,
        });
        // The batch rule: all six present on every history row, null when absent.
        for (const k of [
          'homeRank',
          'awayRank',
          'homeSeed',
          'awaySeed',
          'postseasonRound',
          'postseasonNote',
        ] as const)
          expect(g![k]).not.toBeUndefined();
        expect(historyPeriodsVerdict(sport, row)).not.toBe('played_contradicts');
      }
    },
  );

  it('a row whose line score is shorter than the season format stops the backfill', async () => {
    const [row] = await parseSdv(
      'wbb_schedules',
      2024,
      createReadStream(path.join(SDV, 'wbb_schedule_2025.head.csv')),
    );
    expect(historyPeriodsVerdict('ncaawb', { ...row!, homeLinescoreCount: 2 })).toBe(
      'played_contradicts',
    );
    expect(
      historyPeriodsVerdict('ncaawb', {
        ...row!,
        homeLinescoreCount: null,
        formatRegulationPeriods: 2,
      }),
    ).toBe('format_disagrees');
    expect(
      historyPeriodsVerdict('ncaamb', {
        ...row!,
        season: 2017,
        homeLinescoreCount: null,
        formatRegulationPeriods: 4,
      }),
    ).toBe('format_disagrees');
  });
});

describe('what the backfill keeps', () => {
  const row = (homeId: string, awayId: string, homeLocation: string | null = null) =>
    ({ homeId, awayId, homeLocation, awayLocation: `Loc ${awayId}` }) as SdvCbbGame;

  it('keeps a game with one Division I side and drops two Division II schools', () => {
    const kept = divisionOneRows(
      [row('1', '900'), row('900', '901'), row('902', '2')],
      new Set(['1', '2']),
    );
    expect(kept.map((r) => r.homeId)).toEqual(['1', '902']);
  });

  it('names each outside side once, by the place the file gives', () => {
    const sides = outsideSides(
      [row('1', '900'), row('900', '1', 'Bob Jones'), row('1', '901')],
      new Map([['1', 'uuid']]),
    );
    expect(sides).toEqual([
      { id: '900', location: 'Loc 900' },
      { id: '901', location: 'Loc 901' },
    ]);
  });

  it('a December game and a March game share the season that started in the autumn', () => {
    expect(ncaabSeasonOf(new Date('2026-12-01T00:00:00Z'))).toBe(2026);
    expect(ncaabSeasonOf(new Date('2027-03-20T00:00:00Z'))).toBe(2026);
  });
});

describe('the format check on history rows', () => {
  const base = {
    season: 2024,
    formatRegulationPeriods: 4,
    homeLinescoreCount: 2,
  } as SdvCbbGame;

  it('a final with two periods in a season of quarters stops the backfill', () => {
    expect(historyPeriodsVerdict('ncaawb', { ...base, statusCompleted: true })).toBe(
      'played_contradicts',
    );
  });

  it('a game suspended in the 2nd quarter proves nothing (Nicholls and Grambling, 401700685)', () => {
    expect(
      historyPeriodsVerdict('ncaawb', {
        ...base,
        statusCompleted: false,
        statusName: 'STATUS_SUSPENDED',
      }),
    ).toBe('agree');
  });
});
