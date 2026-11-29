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
