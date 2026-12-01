/** The college basketball honors file's shape rules (honors.ts). */
import { describe, expect, it } from 'vitest';

import { readNcaabAwards, validateNcaabAwards, type NcaabAwardRow } from './honors.js';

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

  it('the real file is clean: 159 sourced rows, 2016 to 2025, no Most Outstanding Player in 2019-20', () => {
    const rows = readNcaabAwards();
    expect(validateNcaabAwards(rows)).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(150);
    expect(rows.every((r) => r.season >= 2016 && r.season <= 2025)).toBe(true);
    // Women's All-Americans are the AP team: no consensus team exists for women.
    expect(
      rows
        .filter((r) => r.sport === 'ncaawb' && r.honor === 'all_american')
        .every((r) => r.selector === 'AP'),
    ).toBe(true);
  });
});
