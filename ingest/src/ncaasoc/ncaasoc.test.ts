import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { COLLEGE_CUP_ROUNDS, type CollegeSoccerEvent, type CollegeSoccerSport } from '@jinx/core';
import { describe, expect, it } from 'vitest';

import { boardTtl, seasonDays } from './boards.js';
import { assignRounds, cupMap, roundSizes, type CupFile } from './cup.js';
import { stripBoard, stripSummary } from './espn.js';
import {
  isPlaceholder,
  missingTeams,
  outsideTeamRow,
  planGames,
  uniqueAbbreviations,
} from './plan.js';
import { REPO, divisionOneTeams } from './teams.js';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../fixtures/college/soccer/${name}`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

const cup2025 = fixture('college-cup-2025.json') as unknown as Record<
  CollegeSoccerSport,
  Record<string, CollegeSoccerEvent[]>
>;
const frame2025 = JSON.parse(
  readFileSync(path.join(REPO, 'seed/college_cup_2025.json'), 'utf8'),
) as CupFile;

function bracket(sport: CollegeSoccerSport) {
  const day = new Map<string, string>();
  const events: CollegeSoccerEvent[] = [];
  for (const [d, list] of Object.entries(cup2025[sport]))
    for (const e of list) {
      day.set(e.id, d);
      events.push(e);
    }
  const di = divisionOneTeams(sport);
  return { day, events, di };
}

describe('the College Cup from the bracket', () => {
  it('field sizes: 64 is 32/16/8/4/2/1, 48 is 16/16/8/4/2/1, the spring 2021 men 36 is 4/16/...', () => {
    expect(roundSizes(64)).toEqual([32, 16, 8, 4, 2, 1]);
    expect(roundSizes(48)).toEqual([16, 16, 8, 4, 2, 1]);
    expect(roundSizes(36)).toEqual([4, 16, 8, 4, 2, 1]);
  });

  for (const sport of ['ncaams', 'ncaaws'] as const) {
    it(`2025 ${sport}: every round full, the champion the frame's, ESPN's own types agree`, () => {
      const { day, events, di } = bracket(sport);
      const r = assignRounds(
        sport,
        frame2025[sport],
        events,
        (id) => day.get(id)!,
        (id) => di.has(id),
        (id) => di.get(id) ?? id,
      );
      expect(r.problems).toEqual([]);
      expect(Object.values(r.counts)).toEqual(roundSizes(frame2025[sport].teams));
      expect(r.champion).toBe(frame2025[sport].champion);
      // The checked-in seed is exactly what the boards give.
      expect(r.games).toEqual(frame2025[sport].games);
    });
  }

  it('a wrong champion in the frame is a problem, not a silent write', () => {
    const { day, events, di } = bracket('ncaaws');
    const r = assignRounds(
      'ncaaws',
      { ...frame2025.ncaaws, champion: 'Stanford' },
      events,
      (id) => day.get(id)!,
      (id) => di.has(id),
      (id) => di.get(id) ?? id,
    );
    expect(r.problems.join('\n')).toContain('champion');
  });

  it('a missing match breaks the bracket loudly', () => {
    const { day, events, di } = bracket('ncaams');
    const r = assignRounds(
      'ncaams',
      frame2025.ncaams,
      events.slice(1),
      (id) => day.get(id)!,
      (id) => di.has(id),
      (id) => di.get(id) ?? id,
    );
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('only the semifinals and the final are neutral, outside the spring of 2021', () => {
    const map = cupMap(frame2025.ncaams);
    const rounds = [...map.values()];
    expect(
      rounds
        .filter((g) => g.neutral)
        .map((g) => g.round)
        .sort(),
    ).toEqual(['college_cup_final', 'college_cup_semifinal', 'college_cup_semifinal']);
  });

  it('every seed file from 2016 adds up and names a champion (2026 is under way)', () => {
    const files = readdirSync(path.join(REPO, 'seed')).filter((f) =>
      /^college_cup_\d{4}\.json$/.test(f),
    );
    expect(files.length).toBeGreaterThanOrEqual(11);
    for (const f of files) {
      const file = JSON.parse(readFileSync(path.join(REPO, 'seed', f), 'utf8')) as CupFile;
      for (const sport of ['ncaams', 'ncaaws'] as const) {
        const frame = file[sport];
        const counts = new Map<string, number>();
        for (const r of Object.values(frame.games ?? {})) counts.set(r, (counts.get(r) ?? 0) + 1);
        if (file.season < 2026) {
          expect(
            COLLEGE_CUP_ROUNDS.map((r) => counts.get(r) ?? 0),
            `${f} ${sport}`,
          ).toEqual(roundSizes(frame.teams));
          expect(frame.champion, `${f} ${sport}`).toBeTruthy();
        }
      }
    }
  });
});

describe('the backfill plan', () => {
  const { day, events } = bracket('ncaaws');
  void day;

  it('a team the seed lacks becomes an inactive outside team, named by its school', () => {
    // St. Francis Brooklyn (5738) played Division I men's soccer in 2016 and has left it, so the
    // current seed lacks it (events.json, 468349: Dartmouth 1, St Francis BK 0, 2OT).
    const men = (fixture('events.json') as { ncaams: CollegeSoccerEvent[] }).ncaams;
    const add = missingTeams(
      men.filter((e) => e.id === '468349'),
      new Set(divisionOneTeams('ncaams').keys()),
    );
    expect(add.map((t) => t.id)).toEqual(['5738']);
    expect(outsideTeamRow('ncaams', add[0]!)).toMatchObject({
      sport_id: 'ncaams',
      active: false,
      provider: 'espn_ncaams',
      provider_team_id: '5738',
      franchise_id: 'ncaams-5738',
      nickname: 'St. Francis Brooklyn',
    });
  });

  it('an abbreviation already taken in the sport carries the ESPN id', () => {
    const out = uniqueAbbreviations(
      [
        { id: '1', name: 'A', abbreviation: 'TENN' },
        { id: '2', name: 'B', abbreviation: 'TENN' },
      ],
      new Set(['TENN']),
    );
    expect(out.map((t) => t.abbreviation)).toEqual(['TENN-1', 'TENN-2']);
  });

  it('a College Cup match from the seed is postseason, by round', () => {
    const e = events.find((x) => x.id === '760967')!; // Tennessee v North Carolina, first round
    const games = planGames('ncaaws', [e], cupMap(frame2025.ncaaws));
    expect(games[0]!.postseasonRound).toBe('first_round');
    expect(games[0]!.gameType).toBe('postseason');
    expect(games[0]!.isNeutralSite).toBe(false);
  });

  it("ESPN's placeholder pairings never become games", () => {
    const e = structuredClone(events[0]!);
    e.competitions[0]!.competitors[0]!.team.displayName = 'TBD Home';
    expect(isPlaceholder(e)).toBe(true);
    expect(planGames('ncaaws', [e], new Map())).toEqual([]);
  });
});

describe('boards and the cache', () => {
  it('a season is late July to December; 2020 runs on into June 2021', () => {
    expect(seasonDays(2025)[0]).toBe('20250725');
    expect(seasonDays(2025).at(-1)).toBe('20251231');
    expect(seasonDays(2020).at(-1)).toBe('20210615');
  });

  it('a day is cached for good once a week old, never before', () => {
    const now = Date.UTC(2026, 10, 30);
    expect(boardTtl('20261101', now)).toBe(Number.POSITIVE_INFINITY);
    expect(boardTtl('20261128', now)).toBe(0);
  });

  it('stripping keeps what the parser reads and drops logos', () => {
    const raw = {
      events: [
        {
          id: '1',
          date: 'd',
          season: { year: 2026 },
          status: { type: { name: 'S' } },
          competitions: [
            {
              venue: { id: '9', fullName: 'Field', images: ['x'] },
              odds: [{}],
              competitors: [
                {
                  homeAway: 'home',
                  score: '1',
                  team: { id: '5', displayName: 'A', logo: 'https://a.espncdn.com/x.png' },
                },
              ],
            },
          ],
        },
      ],
    };
    const s = JSON.stringify(stripBoard(raw));
    expect(s).not.toContain('espncdn');
    expect(s).not.toContain('odds');
    expect(s).toContain('"fullName":"Field"');
    const sum = stripSummary({
      gameInfo: { venue: { id: '9', fullName: 'Field' } },
      rosters: [{}],
    });
    expect(JSON.stringify(sum)).not.toContain('rosters');
  });
});

describe('palettes', () => {
  it("every soccer team takes its school's palette, never the men's feed's placeholder black", () => {
    const teams = JSON.parse(readFileSync(path.join(REPO, 'seed/college_teams.json'), 'utf8')) as {
      sport_id: string;
      school_key: string;
    }[];
    const palettes = new Map(
      (
        JSON.parse(readFileSync(path.join(REPO, 'seed/college_colors.json'), 'utf8')) as {
          schools: { school_key: string; fill_hex: string }[];
        }
      ).schools.map((p) => [p.school_key, p.fill_hex]),
    );
    const soccer = teams.filter((t) => t.sport_id === 'ncaams' || t.sport_id === 'ncaaws');
    expect(soccer.length).toBeGreaterThan(500);
    for (const t of soccer) expect(palettes.has(t.school_key), t.school_key).toBe(true);
    // A black fill is a school's own (Campbell is orange and black), shared with its other teams.
    const msocSchools = new Set(
      soccer.filter((t) => t.sport_id === 'ncaams').map((t) => t.school_key),
    );
    const black = [...msocSchools].filter((k) => /^#?000000$/i.test(palettes.get(k)!));
    for (const k of black)
      expect(
        teams.some((t) => t.school_key === k && t.sport_id !== 'ncaams'),
        k,
      ).toBe(true);
  });
});
