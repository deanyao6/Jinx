import { readFileSync } from 'node:fs';

import type { CollegeEspnTeam } from '@jinx/core';
import { describe, expect, it } from 'vitest';

import { buildSchools, conferenceKey, hex, shortNameFor, slugify } from './schools.js';

const teams = (name: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../../fixtures/college/espn/${name}.json`, import.meta.url), 'utf8'),
    ) as {
      sports: Array<{ leagues: Array<{ teams: Array<{ team: CollegeEspnTeam }> }> }>;
    }
  ).sports[0]!.leagues[0]!.teams.map((t) => t.team);

const mbb = teams('mcbb-teams');
const cfb = teams('cfb-teams');

describe('schools from ESPN', () => {
  const ids = new Set(['194', '145', '41', '2390', '193', '219', '213', '30', '2579', '2244']);
  const schools = buildSchools([
    { sport: 'ncaamb', teams: mbb, ids },
    { sport: 'ncaaf', teams: cfb, ids: new Set(['194', '2390', '193', '213', '2244']) },
  ]);
  const byId = new Map(schools.map((s) => [s.espn_school_id, s]));

  it("short names are what a title shows, never the mascot or ESPN's clipped nickname", () => {
    expect(byId.get('194')!.short_name).toBe('Ohio State');
    expect(byId.get('145')!.short_name).toBe('Ole Miss');
    expect(byId.get('41')!.short_name).toBe('UConn');
    expect(byId.get('2390')!.short_name).toBe('Miami');
    expect(byId.get('193')!.short_name).toBe('Miami (OH)');
    expect(byId.get('219')!.short_name).toBe('Penn');
    expect(byId.get('213')!.short_name).toBe('Penn State');
    expect(byId.get('30')!.short_name).toBe('USC');
    expect(byId.get('2579')!.short_name).toBe('South Carolina');
    expect(byId.get('2244')!.short_name).toBe('George Mason');
    expect(byId.get('194')!.mascot).toBe('Buckeyes');
  });

  it('one school per ESPN id, carrying every sport it plays', () => {
    expect(schools).toHaveLength(10);
    expect(byId.get('194')!.sports).toEqual(['ncaamb', 'ncaaf']);
    expect(byId.get('219')!.sports).toEqual(['ncaamb']);
  });

  it('keys are slugs, distinct for the two Miamis and the two Penns', () => {
    expect(byId.get('2390')!.key).toBe('miami');
    expect(byId.get('193')!.key).toBe('miami-oh');
    expect(byId.get('219')!.key).toBe('penn');
    expect(byId.get('213')!.key).toBe('penn-state');
  });

  it("colours are ESPN's, as hex", () => {
    expect(byId.get('194')!.color_hex).toBe('#ba0c2f');
    expect(hex('000')).toBeNull();
  });

  it('refuses two schools that would share a key', () => {
    const fake: CollegeEspnTeam[] = [
      { id: '1', location: 'Twin' },
      { id: '2', location: 'Twin' },
    ];
    expect(() =>
      buildSchools([{ sport: 'ncaamb', teams: fake, ids: new Set(['1', '2']) }]),
    ).toThrow(/share the key/);
  });

  it('refuses an id the list does not have', () => {
    expect(() => buildSchools([{ sport: 'ncaamb', teams: mbb, ids: new Set(['999999']) }])).toThrow(
      /no ESPN team/,
    );
  });
});

describe('names to keys', () => {
  it('slugifies', () => {
    expect(slugify('Texas A&M')).toBe('texas-am');
    expect(slugify("Saint Mary's")).toBe('saint-marys');
    expect(slugify('San José State')).toBe('san-jose-state');
  });
  it('keys a conference the same across sports from its full name', () => {
    expect(conferenceKey('Big Ten Conference')).toBe('big-ten');
    expect(conferenceKey('Great West Conference')).toBe(conferenceKey('Great West'));
    expect(conferenceKey('Southern Conference')).toBe('southern');
    expect(conferenceKey('Missouri Valley Football Conference')).not.toBe(
      conferenceKey('Missouri Valley Conference'),
    );
  });
  it('keeps the overrides to the ones ESPN gets wrong', () => {
    expect(shortNameFor('219', 'Pennsylvania')).toBe('Penn');
    expect(shortNameFor('194', ' Ohio State ')).toBe('Ohio State');
  });
});
