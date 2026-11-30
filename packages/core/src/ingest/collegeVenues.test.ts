import { describe, expect, it } from 'vitest';

import type { VenueMaps } from './db.js';
import { resolveVenue } from './writer.js';

const maps = (): VenueMaps => ({
  byMlbVenueId: new Map(),
  byNflverseStadiumId: new Map(),
  // ESPN numbers venues per sport: the same id is a different building in each namespace.
  byEspnVenueId: new Map([['10660', 'accor-arena']]),
  byEspnSoccerVenueId: new Map([['10660', 'gillette-stadium']]),
  byEspnFootballVenueId: new Map([
    ['10660', 'some-football-stadium'],
    ['3861', 'ohio-stadium'],
  ]),
  byAlias: new Map(),
  byKey: new Map(),
});

describe('college venues resolve through their own ESPN namespace', () => {
  const resolve = (sport: 'ncaaf' | 'ncaamb' | 'ncaawb' | 'ncaams' | 'ncaaws', id: string) =>
    resolveVenue({ teamMap: new Map(), venueMaps: maps(), venueLookup: sport })(id, 2026);

  it("football reads football ids, basketball the NBA's, soccer MLS's", () => {
    expect(resolve('ncaaf', 'espn:10660')).toBe('some-football-stadium');
    expect(resolve('ncaamb', 'espn:10660')).toBe('accor-arena');
    expect(resolve('ncaawb', 'espn:10660')).toBe('accor-arena');
    expect(resolve('ncaams', 'espn:10660')).toBe('gillette-stadium');
    expect(resolve('ncaaws', 'espn:10660')).toBe('gillette-stadium');
  });

  it('a bare id, a venue row id, and an unknown id', () => {
    expect(resolve('ncaaf', '3861')).toBe('ohio-stadium');
    expect(resolve('ncaaf', 'venue:abc')).toBe('abc');
    expect(resolve('ncaaf', 'espn:999')).toBeNull();
  });
});

describe('the college game columns in the row writer', () => {
  const base = {
    provider: 'espn_ncaaf',
    providerGameId: '401677183',
    season: 2024,
    gameType: 'postseason' as const,
    scheduledStart: '2025-01-01T21:00:00Z',
    providerVenueId: null,
    venueName: null,
    homeProviderTeamId: 'H',
    awayProviderTeamId: 'A',
    status: 'scheduled' as const,
    homeScore: null,
    awayScore: null,
    isTie: false,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: true,
    finalAt: null,
  };
  const ctx = {
    teamMap: new Map([
      ['H', 'h'],
      ['A', 'a'],
    ]),
    resolveVenue: () => null,
  };

  it('writes the six columns when a provider sets them', async () => {
    const { gameRow } = await import('../rows.js');
    const row = gameRow(
      {
        ...base,
        sport: 'ncaaf',
        postseasonNote: 'Rose Bowl',
        postseasonRound: 'cfp_quarterfinal',
        homeRank: 1,
        awayRank: 8,
        homeSeed: 1,
        awaySeed: 8,
        seasonLabel: '2024',
      },
      ctx,
    );
    expect(row).toMatchObject({
      postseason_note: 'Rose Bowl',
      postseason_round: 'cfp_quarterfinal',
      home_rank: 1,
      away_rank: 8,
      home_seed: 1,
      away_seed: 8,
      season_label: '2024',
    });
  });

  it('leaves them out entirely for a pro game, so its ingest never nulls them', async () => {
    const { gameRow } = await import('../rows.js');
    const row = gameRow({ ...base, sport: 'nfl', provider: 'nflverse' }, ctx);
    for (const k of [
      'postseason_note',
      'postseason_round',
      'home_rank',
      'away_rank',
      'home_seed',
      'away_seed',
      'season_label',
    ])
      expect(row).not.toHaveProperty(k);
  });
});
