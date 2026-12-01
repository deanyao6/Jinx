/** The college basketball honors file's shape rules (honors.ts). */
import { describe, expect, it } from 'vitest';

import { validateNcaabAwards, type NcaabAwardRow } from './honors.js';

const row = (over: Partial<NcaabAwardRow>): NcaabAwardRow => ({
  sport: 'ncaamb',
  season: 2016,
  honor: 'wooden',
  espn_id: '100',
  name: 'A Player',
  school: 'A School',
  source: 'https://example.org/',
  ...over,
});

describe('college basketball honors file', () => {
  it('a clean file has no problems', () => {
    expect(
      validateNcaabAwards([
        row({}),
        row({ honor: 'all_american' }),
        row({ sport: 'ncaawb', espn_id: '200' }),
      ]),
    ).toEqual([]);
  });

  it('refuses a second winner, a missing source, a bad id, and a 2020 Most Outstanding Player', () => {
    const problems = validateNcaabAwards([
      row({}),
      row({ espn_id: '101', name: 'Someone Else' }),
      row({ honor: 'naismith', source: '' }),
      row({ honor: 'all_american', espn_id: 'abc' }),
      row({ honor: 'most_outstanding_player', season: 2019 }),
    ]);
    expect(problems.join('\n')).toMatch(/already holds it/);
    expect(problems.join('\n')).toMatch(/needs its source/);
    expect(problems.join('\n')).toMatch(/digits only/);
    expect(problems.join('\n')).toMatch(/no 2020 tournament/);
  });

  it('the same player may hold several honors in a season, but each once', () => {
    expect(validateNcaabAwards([row({}), row({ honor: 'naismith' })])).toEqual([]);
    expect(
      validateNcaabAwards([row({ honor: 'all_american' }), row({ honor: 'all_american' })]),
    ).toHaveLength(1);
  });
});
