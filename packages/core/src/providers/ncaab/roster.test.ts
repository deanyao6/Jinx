/** College basketball rosters, from Duke's real men's and women's rosters (2026-12-01). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseNcaabRoster, type NcaabRoster } from './roster.js';

const FIX = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../ingest/fixtures/college/basketball',
);
const load = (name: string) =>
  JSON.parse(readFileSync(path.join(FIX, name), 'utf8')) as NcaabRoster;

describe('college basketball rosters', () => {
  it.each([
    ['mcbb-roster-150-duke-2026.json', 15],
    ['wcbb-roster-150-duke-2026.json', 14],
  ])('%s: every athlete once, by ESPN id, with a jersey and a position', (file, n) => {
    const roster = parseNcaabRoster(load(file));
    expect(roster).toHaveLength(n);
    expect(new Set(roster.map((r) => r.providerPlayerId)).size).toBe(n);
    for (const r of roster) {
      expect(r.providerPlayerId).toMatch(/^\d+$/);
      expect(r.fullName.length).toBeGreaterThan(0);
      expect(['A', 'OUT']).toContain(r.status);
    }
    expect(roster.some((r) => r.jersey != null && r.position != null)).toBe(true);
  });

  it('a player not active is kept, marked out', () => {
    const roster = parseNcaabRoster({
      athletes: [
        { id: 1, displayName: 'On', status: { type: 'active' } },
        { id: 2, displayName: 'Hurt', status: { type: 'injured' } },
        { id: 2, displayName: 'Hurt', status: { type: 'injured' } },
      ],
    });
    expect(roster.map((r) => [r.providerPlayerId, r.status])).toEqual([
      ['1', 'A'],
      ['2', 'OUT'],
    ]);
  });
});
