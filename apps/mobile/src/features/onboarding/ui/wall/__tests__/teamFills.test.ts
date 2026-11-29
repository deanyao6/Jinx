import { TEAM_FILLS, teamFill } from '../teamFills';

/**
 * teamFills.ts is generated from the palette seeds (pro, and college by school) by scripts/design/build-team-fills.mjs.
 * This reads the seeds again and fails when the generated file is stale, so a palette change
 * cannot leave the welcome wall drawing last month's colour.
 */
declare const __dirname: string;
declare function require(id: string): unknown;

const { readFileSync } = require('node:fs') as { readFileSync: (p: string, enc: string) => string };
const { join } = require('node:path') as { join: (...parts: string[]) => string };

type SeedRow = { provider: string; provider_team_id: string; fill_hex: string };

const SEED = join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..', 'seed');

function seed(file: string): SeedRow[] {
  return (JSON.parse(readFileSync(join(SEED, file), 'utf8')) as { teams: SeedRow[] }).teams;
}

describe('teamFills', () => {
  it("matches the pro palette seeds and every college team's school palette exactly", () => {
    const rows = [...seed('team_colors.json'), ...seed('mls_colors.json')];
    const expected: Record<string, string> = {};
    for (const r of rows)
      expected[`${r.provider}:${r.provider_team_id}`] = r.fill_hex.toUpperCase();
    const read = (f: string) => JSON.parse(readFileSync(join(SEED, f), 'utf8')) as unknown;
    const schools = new Map(
      (
        read('college_colors.json') as { schools: { school_key: string; fill_hex: string }[] }
      ).schools.map((r) => [r.school_key, r.fill_hex.toUpperCase()]),
    );
    for (const t of read('college_teams.json') as {
      provider: string;
      provider_team_id: string;
      school_key: string;
    }[]) {
      const fill = schools.get(t.school_key);
      if (fill) expected[`${t.provider}:${t.provider_team_id}`] = fill;
    }
    expect(TEAM_FILLS).toEqual(expected);
    expect(Object.keys(TEAM_FILLS).length).toBeGreaterThanOrEqual(125);
  });

  it('answers null, not a guess, for a team it does not know', () => {
    expect(teamFill('mlb:143')).toBe('#E81828');
    expect(teamFill('nhl:1')).toBeNull();
    // Ohio State football and women's basketball wear one palette.
    expect(teamFill('espn_ncaaf:194')).toBe(teamFill('espn_ncaawb:194'));
    expect(teamFill('espn_ncaaf:194')).not.toBeNull();
  });
});
