import { describe, expect, it } from 'vitest';

import { validateNcaafAwards, type NcaafAwardRow } from './honors.js';

const row = (p: Partial<NcaafAwardRow>): NcaafAwardRow => ({
  season: 2023,
  honor: 'heisman',
  espn_id: '4426348',
  name: 'Jayden Daniels',
  school: 'LSU',
  source: 'https://example.org/heisman-2023',
  ...p,
});

describe('seed/ncaaf_awards.json checks', () => {
  it('accepts a winner, the other finalists and an All-American', () => {
    expect(
      validateNcaafAwards([
        row({}),
        row({ honor: 'heisman_finalist', espn_id: '4431611', name: 'Michael Penix Jr.' }),
        row({ honor: 'all_american', espn_id: '4432708', name: 'Marvin Harrison Jr.' }),
        row({ honor: 'all_american' }),
      ]),
    ).toEqual([]);
  });

  it('refuses an unknown honor, a missing id, a missing source and a duplicate', () => {
    const problems = validateNcaafAwards([
      row({ honor: 'mvp' }),
      row({ espn_id: '' }),
      row({ espn_id: '00-0034796' }),
      row({ source: 'wikipedia' }),
      row({ season: 2022, espn_id: '1' }),
      row({ season: 2022, espn_id: '1' }),
    ]);
    expect(problems.join('\n')).toMatch(/honor must be one of/);
    expect(problems.filter((p) => /digits only/.test(p))).toHaveLength(2);
    expect(problems.join('\n')).toMatch(/every row needs its source/);
    expect(problems.join('\n')).toMatch(/listed twice/);
  });

  it('one winner a season, and the winner is not a finalist too', () => {
    const two = validateNcaafAwards([row({}), row({ espn_id: '2', name: 'Someone Else' })]);
    expect(two.join('\n')).toMatch(/already won the 2023 Heisman/);
    const both = validateNcaafAwards([row({}), row({ honor: 'heisman_finalist' })]);
    expect(both.join('\n')).toMatch(/not listed as a finalist too/);
  });
});
