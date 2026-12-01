import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { seasonOf } from './backfill.js';
import { gameDays, missingTeams, needsEspn, outsideTeamRow, uniqueAbbreviations } from './plan.js';
import { parseSdvFootball } from './schedule.js';

const csv = readFileSync(
  new URL('../../fixtures/ncaaf/cfb_schedules_2024.sample.csv', import.meta.url),
  'utf8',
);

describe('the football backfill plan', () => {
  it('makes a team row for an opponent the seed does not hold, once', async () => {
    const rows = await parseSdvFootball(csv);
    const known = new Map<string, string>();
    for (const r of rows) {
      if (r.homeDivision === 'fbs' || r.homeDivision === 'fcs')
        known.set(r.game.homeProviderTeamId, 'x');
      if (r.awayDivision === 'fbs' || r.awayDivision === 'fcs')
        known.set(r.game.awayProviderTeamId, 'x');
    }
    const missing = missingTeams([...rows, ...rows], known);
    expect(missing.length).toBeGreaterThan(0);
    expect(new Set(missing.map((t) => t.id)).size).toBe(missing.length);
    for (const t of missing) {
      expect(t.name).not.toBe('');
      expect(t.abbreviation).not.toBe('');
      expect(known.has(t.id)).toBe(false);
    }
    expect(
      missingTeams(rows, new Map([...known, ...missing.map((t) => [t.id, 'y'] as const)])),
    ).toEqual([]);
  });

  it('a new opponent never takes an abbreviation a school already has', () => {
    const out = uniqueAbbreviations(
      [
        { id: '9001', name: 'Alabama A&T', abbreviation: 'ALA' },
        { id: '9002', name: 'Quincy', abbreviation: 'QUI' },
        { id: '9003', name: 'Quinnipiac Club', abbreviation: 'QUI' },
      ],
      new Set(['ALA', 'OSU']),
    );
    expect(out.map((t) => t.abbreviation)).toEqual(['ALA-9001', 'QUI', 'QUI-9003']);
  });

  it('an outside opponent is inactive, has no school, and is named by its name', () => {
    const row = outsideTeamRow({ id: '2674', name: 'Valdosta State', abbreviation: 'VAL-2674' });
    expect(row).toEqual({
      sport_id: 'ncaaf',
      name: 'Valdosta State',
      nickname: 'Valdosta State',
      city: '',
      abbreviation: 'VAL-2674',
      active: false,
      provider: 'espn_ncaaf',
      provider_team_id: '2674',
      franchise_id: 'ncaaf-2674',
    });
    // No school_id key at all: the column stays null, so no favorite and no school community.
    expect(Object.keys(row)).not.toContain('school_id');
  });

  it('asks ESPN only for what the file lacks', async () => {
    const [game] = (await parseSdvFootball(csv)).map((r) => r.game);
    expect(needsEspn(game!)).toBe(false);
    expect(needsEspn({ ...game!, providerVenueId: null })).toBe(true);
    expect(needsEspn({ ...game!, gameType: 'postseason', postseasonNote: null })).toBe(true);
    expect(needsEspn({ ...game!, gameType: 'postseason', postseasonNote: 'Rose Bowl' })).toBe(
      false,
    );
  });

  it('a season runs from late August to the end of January', () => {
    const days = gameDays(2002);
    expect(days[0]).toBe('20020820');
    expect(days[days.length - 1]).toBe('20030131');
    expect(days).toHaveLength(165);
  });

  it('January belongs to the season before', () => {
    expect(seasonOf(new Date('2026-11-29T00:00:00Z'))).toBe(2026);
    expect(seasonOf(new Date('2027-01-10T00:00:00Z'))).toBe(2026);
    expect(seasonOf(new Date('2027-08-30T00:00:00Z'))).toBe(2027);
  });
});
