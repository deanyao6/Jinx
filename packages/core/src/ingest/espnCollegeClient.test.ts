import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  COLLEGE_LEAGUES,
  EspnCollegeClient,
  EspnHttpError,
  espnSeasonYear,
  refId,
  schoolIdFromLogo,
  seasonFromEspn,
} from './espnCollegeClient.js';
import type { ResponseCache } from './nbaClient.js';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../ingest/fixtures/college/espn/${name}.json`, import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;

/** A fetch that answers from fixtures by URL and records every URL asked for. */
function fakeFetch(routes: Array<[RegExp, unknown | ((n: number) => Response)]>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const route = routes.find(([re]) => re.test(url));
    if (!route) return new Response('not found', { status: 404 });
    const body = route[1];
    if (typeof body === 'function') return (body as (n: number) => Response)(calls.length);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const quick = { intervalMs: 0, backoffMs: 0, sleep: async () => undefined };

describe('the ESPN college client', () => {
  it('always passes groups and limit, and dedupes an FBS-FCS game that is under both', async () => {
    const fbs = fixture('cfb-scoreboard-fbs-20261128') as { events: Array<{ id: string }> };
    const fcs = fixture('cfb-scoreboard-fcs-20261128') as { events: Array<{ id: string }> };
    const { fetchImpl, calls } = fakeFetch([
      [/groups=80/, fbs],
      [/groups=81/, fcs],
    ]);
    const board = await new EspnCollegeClient({ fetchImpl, ...quick }).scoreboard(
      'ncaaf',
      '20261128',
    );
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c).toMatch(/dates=20261128&groups=8[01]&limit=500$/);
    const ids = new Set([...fbs.events, ...fcs.events].map((e) => e.id));
    expect(board.events).toHaveLength(ids.size);
  });

  it('asks basketball for Division I (groups=50): the bare board is a featured subset', async () => {
    const d1 = fixture('mcbb-scoreboard-d1-20261121');
    const bare = fixture('mcbb-scoreboard-nogroups-20261121') as { events: unknown[] };
    const { fetchImpl, calls } = fakeFetch([
      [/groups=50/, d1],
      [/scoreboard/, bare],
    ]);
    const board = await new EspnCollegeClient({ fetchImpl, ...quick }).scoreboard(
      'ncaamb',
      '20261121',
    );
    expect(calls[0]).toContain('groups=50&limit=500');
    expect(board.events).toHaveLength(57);
    expect(bare.events.length).toBeLessThan(10);
  });

  it('asks soccer for no groups, and refuses a date range', async () => {
    const { fetchImpl, calls } = fakeFetch([[/scoreboard/, { events: [] }]]);
    const client = new EspnCollegeClient({ fetchImpl, ...quick });
    await client.scoreboard('ncaaws', '20261130');
    expect(calls[0]).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/soccer/usa.ncaa.w.1/scoreboard?dates=20261130&limit=500',
    );
    await expect(client.scoreboard('ncaaws', '20261001-20261031')).rejects.toThrow(/One day/);
  });

  it('refuses a board that hit the limit rather than silently dropping games', async () => {
    const events = Array.from({ length: 500 }, (_, i) => ({ id: String(i) }));
    const { fetchImpl } = fakeFetch([[/scoreboard/, { events }]]);
    await expect(
      new EspnCollegeClient({ fetchImpl, ...quick }).scoreboard('ncaams', '20261031'),
    ).rejects.toThrow(/500 limit/);
  });

  it('retries a 503 with backoff and then succeeds; a 404 is not retried', async () => {
    let n = 0;
    const { fetchImpl, calls } = fakeFetch([
      [
        /summary/,
        () => (++n < 3 ? new Response('busy', { status: 503 }) : new Response('{"ok":1}')),
      ],
      [/teams\?/, () => new Response('gone', { status: 404 })],
    ]);
    const slept: number[] = [];
    const client = new EspnCollegeClient({
      fetchImpl,
      intervalMs: 0,
      backoffMs: 100,
      sleep: async (ms) => void slept.push(ms),
    });
    expect(await client.summary('ncaaf', '401677183')).toEqual({ ok: 1 });
    expect(slept).toEqual([100, 200]);
    await expect(client.teams('ncaaf')).rejects.toBeInstanceOf(EspnHttpError);
    expect(calls.filter((c) => c.includes('teams?'))).toHaveLength(1);
  });

  it('serves a cached response inside its time to live', async () => {
    const store = new Map<string, string>();
    const cache: ResponseCache = {
      get: async (k) => store.get(k) ?? null,
      set: async (k, v) => void store.set(k, v),
    };
    const { fetchImpl, calls } = fakeFetch([[/teams\?/, fixture('cfb-teams')]]);
    let t = 0;
    const client = new EspnCollegeClient({ fetchImpl, cache, now: () => t, ...quick });
    const first = await client.teams('ncaaf');
    t += 3_600_000;
    const second = await client.teams('ncaaf');
    expect(calls).toHaveLength(1);
    expect(second).toHaveLength(first.length);
    expect(first.length).toBeGreaterThan(700); // ESPN's list includes Division II and III
    expect([...store.keys()][0]).toBe('football/college-football/teams?limit=1000');
  });

  it('reads one season of conference membership from the core API, divisions included', async () => {
    const children = fixture('core-cfb-2024-fbs-children') as { items: Array<{ $ref: string }> };
    const big10 = fixture('core-cfb-2024-group-5');
    const big10Teams = fixture('core-cfb-2024-group-5-teams');
    const { fetchImpl } = fakeFetch([
      [
        /groups\/80\/children/,
        {
          ...children,
          items: children.items.filter((i) => /groups\/5\?/.test(i.$ref)),
          pageCount: 1,
        },
      ],
      [/groups\/81\/children/, { count: 0, pageIndex: 1, pageCount: 1, items: [] }],
      [/groups\/5\/teams/, { ...big10Teams, pageCount: 1 }],
      [/groups\/5\?/, { ...big10, children: undefined }],
    ]);
    const confs = await new EspnCollegeClient({ fetchImpl, ...quick }).conferences('ncaaf', 2024);
    expect(confs).toHaveLength(1);
    expect(confs[0]).toMatchObject({ groupId: '5', shortName: 'Big Ten', level: 'fbs' });
    expect(confs[0]!.teamIds).toContain('194'); // Ohio State
    expect(confs[0]!.teamIds).toHaveLength(18);
  });
});

describe('college season years', () => {
  it('basketball names a season by its end year, football and soccer by the start', () => {
    expect(seasonFromEspn('ncaamb', 2026)).toBe(2025);
    expect(espnSeasonYear('ncaawb', 2025)).toBe(2026);
    expect(seasonFromEspn('ncaaf', 2024)).toBe(2024);
    expect(seasonFromEspn('ncaams', 2026)).toBe(2026);
  });

  it('agrees with the fixtures: a January CFP game is the 2024 season, the 2025 Final Four is 2024-25', () => {
    const cfp = fixture('cfb-scoreboard-fbs-20250101-cfp') as {
      events: Array<{ season: { year: number } }>;
    };
    expect(seasonFromEspn('ncaaf', cfp.events[0]!.season.year)).toBe(2024);
    const ff = fixture('wcbb-scoreboard-d1-20250406-final') as {
      events: Array<{ season: { year: number } }>;
    };
    expect(seasonFromEspn('ncaawb', ff.events[0]!.season.year)).toBe(2024);
  });

  it('every college sport has a league row', () => {
    expect(Object.keys(COLLEGE_LEAGUES).sort()).toEqual([
      'ncaaf',
      'ncaamb',
      'ncaams',
      'ncaawb',
      'ncaaws',
    ]);
  });
});

describe('ids out of ESPN URLs', () => {
  it('reads a core ref id', () => {
    expect(
      refId(
        'http://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/2024/teams/194?lang=en',
      ),
    ).toBe('194');
    expect(refId(undefined)).toBeNull();
  });

  it("reads a soccer team's school from its logo URL", () => {
    expect(schoolIdFromLogo([{ href: 'https://a.espncdn.com/i/teamlogos/ncaa/500/194.png' }])).toBe(
      '194',
    );
    expect(
      schoolIdFromLogo([{ href: 'https://a.espncdn.com/i/teamlogos/ncaa/500/2633_ncw.png' }]),
    ).toBe('2633');
    expect(
      schoolIdFromLogo([{ href: 'https://a.espncdn.com/guid/x/logos/primary.png' }]),
    ).toBeNull();
  });
});
