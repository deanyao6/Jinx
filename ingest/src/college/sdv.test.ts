import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { SDV_TAGS, linescoreCount, parseSdv } from './sdv.js';

const csv = (name: string) =>
  readFileSync(new URL(`../../fixtures/college/sdv/${name}`, import.meta.url), 'utf8');

describe('sportsdataverse cfb_schedules', () => {
  it('reads games with ESPN ids, per-season conference and division, and bowl names', async () => {
    const rows = await parseSdv('cfb_schedules', 2024, csv('cfb_schedules_2024.head.csv'));
    expect(rows.length).toBeGreaterThan(5);
    const bama = rows.find((r) => r.gameId === '401628319')!;
    expect(bama).toMatchObject({
      season: 2024,
      homeId: '333',
      homeTeam: 'Alabama',
      homeDivision: 'fbs',
      homeConference: 'SEC',
      homePoints: 63,
      awayId: '98',
      awayPoints: 0,
      neutralSite: false,
      venueId: '3657',
    });
    const rose = rows.find((r) => r.bowlName && /Rose/.test(r.bowlName));
    expect(rose?.neutralSite).toBe(true);
  });

  it('names the file by season', () => {
    expect(SDV_TAGS.cfb_schedules.asset(2016).file).toBe('cfb_schedules_2016.csv.gz');
  });
});

describe('sportsdataverse basketball schedules', () => {
  it('maps our start-year season to the end-year file', () => {
    expect(SDV_TAGS.mbb_schedules.asset(2023).file).toBe('mbb_schedule_2024.csv');
    expect(SDV_TAGS.wbb_schedules.asset(2024).file).toBe('wbb_schedule_2025.csv');
  });

  it("reads men's games with ESPN conference group ids and venue addresses", async () => {
    const rows = await parseSdv('mbb_schedules', 2023, csv('mbb_schedule_2024.head.csv'));
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) {
      expect(r.season).toBe(2023);
      expect(r.gameId).toMatch(/^\d+$/);
      expect(r.homeId).toMatch(/^\d+$/);
    }
    expect(rows.some((r) => r.neutralSite === true)).toBe(true);
    expect(rows.some((r) => r.homeConferenceId)).toBe(true);
  });

  it("reads women's tournament games with their round in the notes", async () => {
    const rows = await parseSdv('wbb_schedules', 2024, csv('wbb_schedule_2025.head.csv'));
    expect(rows.some((r) => /Championship/.test(r.notesHeadline ?? ''))).toBe(true);
  });
});

describe('the optional basketball fields', () => {
  it('reads ranks (99 is unranked), completion, regulation periods and attendance', async () => {
    const rows = await parseSdv('mbb_schedules', 2023, csv('mbb_schedule_2024.head.csv'));
    for (const r of rows) {
      expect(
        r.homeCurrentRank === null || (r.homeCurrentRank! >= 1 && r.homeCurrentRank! <= 25),
      ).toBe(true);
      expect(r.formatRegulationPeriods === null || r.formatRegulationPeriods === 2).toBe(true);
      expect(r.attendance === null || r.attendance! > 0).toBe(true);
    }
    expect(rows.some((r) => r.statusCompleted === true)).toBe(true);
  });

  it('counts a linescore in either shape', () => {
    expect(linescoreCount("[{'value': 30.0}, {'value': 41.0}]")).toBe(2);
    expect(linescoreCount('[30, 41, 5]')).toBe(3);
    expect(linescoreCount('[]')).toBe(0);
    expect(linescoreCount(null)).toBeNull();
    expect(linescoreCount('n/a')).toBeNull();
  });
});
