import { describe, expect, it } from 'vitest';

import { planVenueIds, type DbVenueIds, type SeedVenueIds } from './venueIds.js';

const seed: SeedVenueIds[] = [
  // Northwestern: football moved from the arena to the stadium on a geocoder rerun.
  {
    key: 'college-welsh-ryan-arena',
    merge_into: null,
    provider_ids: { espn_venue_ids: ['1813'] },
  },
  {
    key: 'college-ryan-field',
    merge_into: null,
    provider_ids: { espn_football_venue_ids: ['3911', '11823'] },
  },
  // A row that became a pro venue's ids.
  {
    key: 'college-levi-s-stadium',
    merge_into: 'levis-stadium',
    provider_ids: { espn_football_venue_ids: ['4738'] },
  },
];

describe('planVenueIds', () => {
  it('takes stale ids off the old row and moves its games of that sport to the new owner', () => {
    const db: DbVenueIds[] = [
      {
        id: 'v-arena',
        key: 'college-welsh-ryan-arena',
        provider_ids: { espn_venue_ids: ['1813'], espn_football_venue_ids: ['3911', '11823'] },
      },
      { id: 'v-field', key: 'college-ryan-field', provider_ids: {} },
    ];
    const plan = planVenueIds(seed, db);
    expect(plan.providerIds.get('college-welsh-ryan-arena')).toEqual({ espn_venue_ids: ['1813'] });
    expect(plan.providerIds.get('college-ryan-field')).toEqual({
      espn_football_venue_ids: ['11823', '3911'],
    });
    expect(plan.moves).toEqual([
      {
        fromId: 'v-arena',
        fromKey: 'college-welsh-ryan-arena',
        toKey: 'college-ryan-field',
        sports: ['ncaaf'],
        field: 'espn_football_venue_ids',
      },
    ]);
    expect(plan.ambiguous).toEqual([]);
  });

  it("moves a row that left the seed into the pro venue, and leaves the pro venue's own ids", () => {
    const db: DbVenueIds[] = [
      {
        id: 'v-old',
        key: 'college-levi-s-stadium',
        provider_ids: { espn_football_venue_ids: ['4738'] },
      },
      { id: 'v-pro', key: 'levis-stadium', provider_ids: { nflverse_stadium_ids: ['SFO01'] } },
      { id: 'v-nba', key: 'chase-center', provider_ids: { espn_venue_ids: ['6270'] } },
    ];
    const plan = planVenueIds(seed, db);
    expect(plan.providerIds.get('college-levi-s-stadium')).toEqual({});
    expect(plan.providerIds.get('levis-stadium')).toEqual({
      nflverse_stadium_ids: ['SFO01'],
      espn_football_venue_ids: ['4738'],
    });
    expect(plan.providerIds.has('chase-center')).toBe(false);
    expect(plan.moves.map((m) => [m.fromKey, m.toKey, m.sports])).toEqual([
      ['college-levi-s-stadium', 'levis-stadium', ['ncaaf']],
    ]);
  });

  it('drops an id the seed no longer mentions from a college row, without moving games', () => {
    const db: DbVenueIds[] = [
      {
        id: 'v-arena',
        key: 'college-welsh-ryan-arena',
        provider_ids: { espn_venue_ids: ['1813', '999'] },
      },
    ];
    const plan = planVenueIds(seed, db);
    expect(plan.providerIds.get('college-welsh-ryan-arena')).toEqual({ espn_venue_ids: ['1813'] });
    expect(plan.moves).toEqual([]);
  });

  it('reports a row whose ids of one sport went two ways instead of guessing', () => {
    const two: SeedVenueIds[] = [
      { key: 'college-a', merge_into: null, provider_ids: { espn_venue_ids: ['1'] } },
      { key: 'college-b', merge_into: null, provider_ids: { espn_venue_ids: ['2'] } },
      { key: 'college-old', merge_into: null, provider_ids: {} },
    ];
    const db: DbVenueIds[] = [
      { id: 'v', key: 'college-old', provider_ids: { espn_venue_ids: ['1', '2'] } },
    ];
    const plan = planVenueIds(two, db);
    expect(plan.moves).toEqual([]);
    expect(plan.ambiguous).toHaveLength(1);
    expect(plan.providerIds.get('college-old')).toEqual({});
  });

  it('is a no-op on a database that already matches the seed', () => {
    const db: DbVenueIds[] = [
      { id: 'a', key: 'college-welsh-ryan-arena', provider_ids: { espn_venue_ids: ['1813'] } },
      {
        id: 'b',
        key: 'college-ryan-field',
        provider_ids: { espn_football_venue_ids: ['11823', '3911'] },
      },
      { id: 'c', key: 'levis-stadium', provider_ids: { espn_football_venue_ids: ['4738'] } },
    ];
    const plan = planVenueIds(seed, db);
    expect(plan.moves).toEqual([]);
    expect(plan.providerIds.get('college-ryan-field')).toEqual(db[1]!.provider_ids);
  });
});
