import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  isMlsLeagueEvent,
  mlsScoreboardFinalAt,
  mlsSummaryFinalAt,
  parseMlsLiveState,
  parseMlsRoster,
  parseMlsEvent,
  mlsStatus,
  stoppageMinutes,
  type MlsEvent,
  type MlsSummary,
} from './parse.js';
import { gameRow } from '../../rows.js';
import { gameResult } from '../../records.js';
import { MlsProvider } from '../../ingest/mlsProvider.js';

const fixtures = JSON.parse(
  readFileSync(
    new URL('../../../../../ingest/fixtures/mls/schedules.json', import.meta.url),
    'utf8',
  ),
) as MlsEvent[];
const cup = fixtures.find((e) => e.id === '655997')!;
const clone = () => structuredClone(cup);
const historical = JSON.parse(
  readFileSync(
    new URL('../../../../../ingest/fixtures/mls/historical.json', import.meta.url),
    'utf8',
  ),
) as MlsEvent[];

describe('MLS schedules and outcomes', () => {
  it('parses every captured supported historical format and excludes tournament rounds', () => {
    const included = historical.filter(isMlsLeagueEvent);
    expect(included.map(parseMlsEvent)).toHaveLength(12);
    expect(
      historical
        .filter((e) => !isMlsLeagueEvent(e))
        .map((e) => e.season.slug)
        .sort(),
    ).toEqual(['all-star-game', 'mls-is-back---quarterfinals', 'mls-is-back---round-of-16']);
  });
  it('parses captured historical regular season and MLS Cup formats', () => {
    expect(
      historical
        .slice(0, 4)
        .map(parseMlsEvent)
        .map((g) => g.gameType),
    ).toEqual(['regular', 'postseason', 'postseason', 'postseason']);
    expect(parseMlsEvent(historical.find((e) => e.id === '468711')!)).toMatchObject({
      homeScore: 0,
      awayScore: 0,
      decisionMethod: 'shootout',
      winnerProviderTeamId: '9726',
    });
  });
  it('preserves the captured 2016 match result separately from series advancement', () => {
    expect(parseMlsEvent(historical.find((e) => e.id === '468040')!)).toMatchObject({
      homeScore: 1,
      awayScore: 0,
      homeShootoutScore: 3,
      awayShootoutScore: 1,
      decisionMethod: 'aggregate_shootout',
      winnerProviderTeamId: '184',
      isTie: false,
    });
    // Seattle advanced, but Dallas won the second leg.
    expect(parseMlsEvent(historical.find((e) => e.id === '468038')!)).toMatchObject({
      homeScore: 2,
      awayScore: 1,
      winnerProviderTeamId: '185',
      isTie: false,
    });
  });
  it('excludes the All-Star exhibition even when ESPN labels it regular-season', () => {
    const e = clone();
    e.season.slug = 'regular-season';
    e.competitions[0]!.competitors[0]!.team.id = '9817';
    expect(isMlsLeagueEvent(e)).toBe(false);
    expect(() => parseMlsEvent(e)).toThrow('outside league coverage');
  });
  it('parses the captured final, scheduled and MLS Cup responses', () => {
    expect(fixtures.map(parseMlsEvent).every((g) => g.sport === 'mls')).toBe(true);
  });
  it('keeps goals separate from shootout kicks in the 2022 final', () => {
    const g = parseMlsEvent(cup);
    expect(g).toMatchObject({
      homeScore: 3,
      awayScore: 3,
      homeShootoutScore: 3,
      awayShootoutScore: 0,
      winnerProviderTeamId: '18966',
      isTie: false,
      decisionMethod: 'shootout',
      gameType: 'postseason',
    });
    const row = gameRow(g, {
      teamMap: new Map([
        ['18966', 'lafc'],
        ['10739', 'phi'],
      ]),
      resolveVenue: () => null,
    });
    expect(row).toMatchObject({
      home_score: 3,
      away_score: 3,
      winner_team_id: 'lafc',
      home_shootout_score: 3,
      season_key: 'mls:2022',
    });
    const attended = {
      gameId: 'cup',
      status: g.status,
      scheduledStart: g.scheduledStart,
      homeTeamId: 'lafc',
      awayTeamId: 'phi',
      homeScore: 3,
      awayScore: 3,
      winnerTeamId: 'lafc',
      rootingTeamId: 'lafc',
      rootingBasis: 'favorite' as const,
    };
    expect(gameResult(attended, 'lafc')).toBe('win');
    expect(gameResult(attended, 'phi')).toBe('loss');
  });
  it.each(['0', '2'])('keeps a %s-all regular-season draw', (goals) => {
    const e = clone();
    e.season.slug = 'regular-season';
    const c = e.competitions[0]!;
    c.status.type = { name: 'STATUS_FULL_TIME', state: 'post', completed: true };
    c.competitors.forEach((t) => {
      t.score = goals;
      delete t.shootoutScore;
    });
    expect(parseMlsEvent(e)).toMatchObject({
      isTie: true,
      winnerProviderTeamId: null,
      homeShootoutScore: null,
    });
  });
  it('does not publish zero-zero as a score before kickoff', () => {
    const e = clone();
    e.competitions[0]!.status.type = { name: 'STATUS_SCHEDULED', state: 'pre', completed: false };
    expect(parseMlsEvent(e)).toMatchObject({
      status: 'scheduled',
      homeScore: null,
      awayScore: null,
      decisionMethod: null,
      isTie: false,
    });
  });
  it('recognizes extra time, not as a shootout', () => {
    const e = clone();
    const c = e.competitions[0]!;
    c.status.type.name = 'STATUS_FINAL_AET';
    c.competitors[0]!.score = '4';
    expect(parseMlsEvent(e)).toMatchObject({
      decisionMethod: 'extra_time',
      homeScore: 4,
      awayScore: 3,
      homeShootoutScore: null,
    });
  });
  it('refuses incomplete final scores and shootout results', () => {
    const e = clone();
    delete e.competitions[0]!.competitors[0]!.shootoutScore;
    expect(() => parseMlsEvent(e)).toThrow('Invalid MLS shootout');
    const missing = clone();
    delete missing.competitions[0]!.competitors[0]!.score;
    expect(() => parseMlsEvent(missing)).toThrow('Missing MLS final score');
  });
  it('does not confuse a two-leg series winner with the match winner', () => {
    const e = clone();
    const c = e.competitions[0]!;
    c.status.type.name = 'STATUS_FULL_TIME';
    c.competitors[0]!.score = '0';
    c.competitors[1]!.score = '1';
    expect(parseMlsEvent(e).winnerProviderTeamId).toBe('10739');
  });
  it.each([
    'regular-season-2016',
    'semi-finals---western-conf',
    'eastern-conference-playoffs---round-one',
  ])('accepts verified historical format %s', (slug) => {
    const e = clone();
    e.season = { year: 2016, type: 1, slug };
    expect(parseMlsEvent(e).seasonKey).toBe('mls:2016');
  });
  it.each(['all-star-game', 'mls-is-back---round-of-16', 'mls-is-back---quarterfinals'])(
    'excludes %s',
    (slug) => {
      const e = clone();
      e.season.slug = slug;
      expect(isMlsLeagueEvent(e)).toBe(false);
    },
  );
  it.each([
    ['1', '0', '18966'],
    ['0', '1', '10739'],
    ['1', '1', null],
  ])('keeps a %s-%s match result separate from series penalties', (home, away, winner) => {
    const e = clone();
    const c = e.competitions[0]!;
    c.leg = { value: 2 };
    c.competitors[0]!.score = home;
    c.competitors[1]!.score = away;
    c.competitors.forEach((t) => {
      t.aggregateScore = 2;
    });
    const g = parseMlsEvent(e);
    expect(g).toMatchObject({
      decisionMethod: 'aggregate_shootout',
      winnerProviderTeamId: winner,
      isTie: winner === null,
      homeShootoutScore: 3,
    });
    const row = gameRow(g, {
      teamMap: new Map([
        ['18966', 'lafc'],
        ['10739', 'phi'],
      ]),
      resolveVenue: () => null,
    });
    expect(row.winner_team_id).toBe(winner === null ? null : winner === '18966' ? 'lafc' : 'phi');
  });
  it('rejects missing or unequal aggregate scores for series penalties', () => {
    const e = clone();
    const c = e.competitions[0]!;
    c.leg = { value: 2 };
    expect(() => parseMlsEvent(e)).toThrow('aggregate shootout');
    c.competitors[0]!.aggregateScore = 2;
    c.competitors[1]!.aggregateScore = 1;
    expect(() => parseMlsEvent(e)).toThrow('aggregate shootout');
  });
  it('refuses unsupported cups and unverified 2027 season mappings', () => {
    const e = clone();
    e.season.slug = 'leagues-cup';
    expect(() => parseMlsEvent(e)).toThrow('season type');
    e.season.slug = 'regular-season';
    e.season.year = 2027;
    expect(() => parseMlsEvent(e)).toThrow('season mapping');
  });
  it.each([
    ['STATUS_POSTPONED', 'postponed'],
    ['STATUS_SUSPENDED', 'suspended'],
    ['STATUS_CANCELED', 'cancelled'],
  ])('maps %s without counting it as final', (name, status) => {
    expect(mlsStatus(name, 'post', true)).toBe(status);
  });
  it('throws on unrecognized status instead of inventing a final', () => {
    expect(() => mlsStatus('NEW_STATUS', 'post', true)).toThrow('Unknown MLS status');
  });
});

describe('MLS provider', () => {
  it('refuses malformed or truncated responses', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ events: Array(1000).fill(cup) })));
    await expect(new MlsProvider({ fetchImpl, intervalMs: 0 }).month(2022, 11)).rejects.toThrow(
      'Incomplete',
    );
  });
  it('does not retry forbidden requests', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 403 }));
    await expect(new MlsProvider({ fetchImpl, intervalMs: 0 }).month(2022, 11)).rejects.toThrow(
      '403',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('caches within the TTL and refreshes expired entries', async () => {
    let now = 1;
    const entries = new Map<string, string>();
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => new Response(JSON.stringify({ events: [] })));
    const client = new MlsProvider({
      fetchImpl,
      intervalMs: 0,
      now: () => now,
      cache: {
        get: async (k) => entries.get(k) ?? null,
        set: async (k, v) => {
          entries.set(k, v);
        },
      },
    });
    await client.month(2026, 9);
    await client.month(2026, 9);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    now += 3600001;
    await client.month(2026, 9);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

it('uses the sourced venue correction only for the missing Union–Toronto venue', () => {
  const e = clone();
  e.id = '623627';
  delete e.competitions[0]!.venue;
  expect(parseMlsEvent(e)).toMatchObject({
    providerVenueId: 'espn:4061',
    venueName: 'Subaru Park',
  });
  e.id = 'unmapped';
  expect(parseMlsEvent(e).providerVenueId).toBeNull();
});

describe('when a match ended', () => {
  const summary = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`../../../../../ingest/fixtures/mls/${name}`, import.meta.url), 'utf8'),
    ) as MlsSummary;
  it('estimates from the scoreboard, which has no wall clock: kickoff lag, 90 minutes, stoppage, the interval', () => {
    expect(stoppageMinutes("90'+6'")).toBe(6);
    expect(stoppageMinutes("90'")).toBe(0);
    expect(stoppageMinutes(undefined)).toBe(0);
    // 761829, scheduled 23:00Z, really ended 01:15:29Z: within seven minutes.
    expect(mlsScoreboardFinalAt('2026-09-20T23:00Z', { displayClock: "90'+6'", period: 2 })).toBe(
      '2026-09-21T01:09:00.000Z',
    );
    // Extra time and a shootout push it out; a bad kickoff gives nothing.
    expect(mlsScoreboardFinalAt('2026-09-20T23:00Z', { displayClock: "120'+2'", period: 5 })).toBe(
      '2026-09-21T01:53:00.000Z',
    );
    expect(mlsScoreboardFinalAt('nonsense', {})).toBeNull();
  });
  it("takes the last key event wall clock from the summary when it is the match's own", () => {
    expect(
      mlsSummaryFinalAt(
        summary('espn_summary_761829_MIA_SD_wallclock_2026-09-22.json'),
        '2026-09-20T23:00Z',
      ),
    ).toBe('2026-09-21T01:15:29.000Z');
    expect(
      mlsSummaryFinalAt(
        summary('espn_summary_761828_POR_ATL_wallclock_2026-09-22.json'),
        '2026-09-20T02:30Z',
      ),
    ).toBe('2026-09-20T04:38:47.000Z');
  });
  it('refuses a re-processing timestamp on an old match', () => {
    // 440952 (2016-03-06) carries 2021-11-17 as its last wall clock.
    const old: MlsSummary = {
      meta: { lastPlayWallClock: '2021-11-17T15:51:11Z' },
      keyEvents: [{ type: { text: 'End Regular Time' }, wallclock: '2021-11-17T15:51:11Z' }],
    };
    expect(mlsSummaryFinalAt(old, '2016-03-06T18:30Z')).toBeNull();
    expect(mlsSummaryFinalAt({}, '2016-03-06T18:30Z')).toBeNull();
  });
});

describe('live state from the summary header (the app reads it from the phone)', () => {
  const header = (
    name: string,
    state: string,
    completed: boolean,
    period: number,
    clock: string,
  ) => ({
    header: {
      competitions: [
        {
          status: { type: { name, state, completed }, displayClock: clock, period },
          competitors: [
            { homeAway: 'home' as const, score: '2' },
            { homeAway: 'away' as const, score: '1' },
          ],
        },
      ],
    },
  });
  it('maps the halves to periods, halftime to the break, full time to the end', () => {
    expect(parseMlsLiveState(header('STATUS_FIRST_HALF', 'in', false, 1, "23'"), 't')).toEqual({
      status: 'live',
      inning: 1,
      inningState: 'live',
      clock: "23'",
      homeScore: 2,
      awayScore: 1,
      fetchedAt: 't',
    });
    expect(
      parseMlsLiveState(header('STATUS_HALFTIME', 'in', false, 1, "45'+2'"), 't'),
    ).toMatchObject({
      status: 'live',
      inning: 1,
      inningState: 'halftime',
      clock: null,
    });
    expect(
      parseMlsLiveState(header('STATUS_FULL_TIME', 'post', true, 2, "90'+4'"), 't'),
    ).toMatchObject({
      status: 'final',
      inning: 2,
      inningState: 'end',
      clock: null,
    });
    expect(parseMlsLiveState(header('STATUS_SCHEDULED', 'pre', false, 0, "0'"), 't')).toMatchObject(
      {
        status: 'scheduled',
        inning: null,
        inningState: null,
      },
    );
    expect(parseMlsLiveState({}, 't')).toBeNull();
  });
  it('reads the real 761829 summary as a 2-2 final', () => {
    const doc = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../ingest/fixtures/mls/espn_summary_761829_MIA_SD_wallclock_2026-09-22.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    // The fixture keeps the header's competition object; ESPN nests it under competitions[].
    expect(parseMlsLiveState({ header: { competitions: [doc.header] } }, 't')).toMatchObject({
      status: 'final',
      homeScore: 2,
      awayScore: 2,
    });
  });
});

describe('rosters from ESPN (favourite players, E.3)', () => {
  it("reads Inter Miami's roster fixture: id, name, position, jersey, every row active", () => {
    const doc = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../ingest/fixtures/mls/espn_roster_20232_trimmed_2026-09-22.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const roster = parseMlsRoster(doc);
    expect(roster.length).toBeGreaterThan(0);
    expect(roster[0]).toEqual({
      providerPlayerId: '231059',
      fullName: 'Dayne St. Clair',
      position: 'G',
      jersey: '97',
      status: 'A',
    });
    expect(
      parseMlsRoster({
        athletes: [{ id: 1, displayName: 'A' }, { id: 1, displayName: 'A' }, { id: 2 }],
      }),
    ).toHaveLength(1);
  });
});
