/** The Cathedrals list file and the row it writes. */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  CATHEDRALS_FILE,
  bucketListRow,
  validateCathedrals,
  type CathedralsFile,
} from './cathedrals.js';

const seed = JSON.parse(readFileSync(CATHEDRALS_FILE, 'utf8')) as CathedralsFile;
const venues = JSON.parse(
  readFileSync(CATHEDRALS_FILE.replace('ncaab_cathedrals.json', 'college_venues.json'), 'utf8'),
) as { key: string }[] | { venues: { key: string }[] };

describe('Cathedrals', () => {
  it('the seed file is clean, and every key is a venue in the college venues seed', () => {
    expect(validateCathedrals(seed)).toEqual([]);
    const keys = new Set((Array.isArray(venues) ? venues : venues.venues).map((v) => v.key));
    expect(seed.venues.filter((v) => !keys.has(v.key))).toEqual([]);
  });

  it('writes one curated list over exactly its arenas', () => {
    expect(bucketListRow(seed, ['a', 'b'])).toMatchObject({
      slug: 'ncaab-cathedrals',
      is_curated: true,
      definition: { type: 'distinct_venues', target: 2, filter: { venue_ids: ['a', 'b'] } },
    });
  });

  it('refuses a repeated arena and an em dash', () => {
    const bad = { ...seed, title: 'Cathedrals — all', venues: [seed.venues[0]!, seed.venues[0]!] };
    expect(validateCathedrals(bad)).toHaveLength(2);
  });
});
