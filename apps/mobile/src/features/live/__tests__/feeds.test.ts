import { COLLEGE_SOCCER_SUMMARY_URL } from '@jinx/core';

import {
  CLIENT_LIVE_FEEDS,
  MLS_SUMMARY_URL,
  NBA_SCOREBOARD_URL,
  clientLiveFeed,
  mlsLiveFeed,
  nbaLiveFeed,
  nflLiveFeed,
  nflScoreboardUrl,
  pollDelayMs,
  toRow,
} from '../feeds';
import { isUnderWay, liveStatusLabel } from '../format';

// Trimmed from ingest/fixtures/nba/cdn_todaysScoreboard_empty_offseason_2026-09-22.json and
// ingest/fixtures/mls/espn_summary_761829_MIA_SD_wallclock_2026-09-22.json (Metro tests cannot
// read files).
const EMPTY_BOARD = { scoreboard: { gameDate: '2026-09-22', leagueId: '00', games: [] } };
const SUMMARY_761829_HEADER = {
  date: '2026-09-20T23:00Z',
  status: {
    type: {
      id: '28',
      name: 'STATUS_FULL_TIME',
      state: 'post',
      completed: true,
      description: 'Full Time',
      detail: 'FT',
      shortDetail: 'FT',
    },
  },
  competitors: [
    { id: '20232', abbreviation: 'MIA', homeAway: 'home', score: '2' },
    { id: '22529', abbreviation: 'SD', homeAway: 'away', score: '2' },
  ],
};

function mockFetch(
  handler: (url: string, init?: RequestInit) => { status: number; body: unknown },
) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} });
    const { status, body } = handler(url, init);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

describe("college basketball reads ESPN's Division I board", () => {
  // Trimmed from ingest/fixtures/college/basketball/mcbb-scoreboard-event-400873651.json, with
  // the status of a game under way (Metro tests cannot read files).
  const board = {
    events: [
      {
        id: '400873651',
        date: '2016-04-05T01:19Z',
        competitions: [
          {
            status: {
              period: 1,
              displayClock: '7:58',
              type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false },
            },
            competitors: [
              { homeAway: 'home', score: '20', team: { id: '153', abbreviation: 'UNC' } },
              { homeAway: 'away', score: '22', team: { id: '222', abbreviation: 'VILL' } },
            ],
          },
        ],
      },
    ],
  };
  it('asks for the board of the Eastern date and finds the game by ESPN id', async () => {
    const calls = mockFetch(() => ({ status: 200, body: board }));
    const live = await clientLiveFeed('ncaamb')!.fetchLive(
      { provider_game_id: '400873651', scheduled_start: '2016-04-05T01:19:00Z' },
      '2016-04-05T01:40:00Z',
    );
    expect(calls[0]!.url).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?groups=50&limit=500&dates=20160404',
    );
    expect(live).toMatchObject({
      status: 'live',
      inning: 1,
      inning_state: 'live',
      clock: '7:58',
      home_score: 20,
      away_score: 22,
    });
    const none = await clientLiveFeed('ncaawb')!.fetchLive(
      { provider_game_id: '1', scheduled_start: '2016-04-05T01:19:00Z' },
      '2016-04-05T01:40:00Z',
    );
    expect(none).toBeNull();
  });
});

describe('the feeds the app reads itself', () => {
  it('are the NBA, MLS, the NFL and college football, basketball and soccer, keyed by sport; MLB stays server-side', () => {
    expect(Object.keys(CLIENT_LIVE_FEEDS).sort()).toEqual([
      'mls',
      'nba',
      'ncaaf',
      'ncaamb',
      'ncaams',
      'ncaawb',
      'ncaaws',
      'nfl',
    ]);
    expect(clientLiveFeed('mlb')).toBeUndefined();
    expect(clientLiveFeed('nfl')?.sport).toBe('nfl');
    expect(clientLiveFeed(null)).toBeUndefined();
  });

  it('college football: one event by its ESPN id, no board and no club matching', async () => {
    // The shape of scoreboard/{eventId} (ingest/fixtures/ncaaf/scoreboard-event-401628566.json),
    // put back in the third quarter.
    const event = {
      id: '401628566',
      competitions: [
        {
          status: {
            clock: 252,
            displayClock: '4:12',
            period: 3,
            type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false },
          },
          competitors: [
            { homeAway: 'home', score: '10', team: { abbreviation: 'OSU' } },
            { homeAway: 'away', score: '10', team: { abbreviation: 'MICH' } },
          ],
          situation: {
            lastPlay: {
              text: 'D. Edwards run for 3 yds',
              type: { text: 'Rush' },
              probability: { homeWinPercentage: 0.71 },
            },
          },
        },
      ],
    };
    const calls = mockFetch(() => ({ status: 200, body: event }));
    const row = await clientLiveFeed('ncaaf')!.fetchLive(
      { provider_game_id: '401628566', scheduled_start: '2024-11-30T17:00:00Z' },
      '2024-11-30T19:10:00.000Z',
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard/401628566',
    );
    expect(row).toMatchObject({
      status: 'live',
      inning: 3,
      inning_state: 'live',
      clock: '4:12',
      home_score: 10,
      away_score: 10,
      extras: { homeWp: 0.71, lastPlay: { type: 'Rush' } },
    });
    // A game with no ESPN id (never the case for college, but never a request either).
    expect(
      await clientLiveFeed('ncaaf')!.fetchLive({ provider_game_id: null, scheduled_start: '' }),
    ).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('NBA: the game on today’s board becomes the row Pick a side reads, with the CDN headers', async () => {
    const calls = mockFetch(() => ({
      status: 200,
      body: {
        scoreboard: {
          gameDate: '2025-10-21',
          games: [
            {
              gameId: '0022500001',
              gameStatus: 2,
              gameStatusText: 'Q3 4:12',
              period: 3,
              gameClock: 'PT04M12.00S',
              gameTimeUTC: '2025-10-21T23:30:00Z',
              homeTeam: { teamId: 1610612747, teamTricode: 'LAL', score: 78 },
              awayTeam: { teamId: 1610612744, teamTricode: 'GSW', score: 81 },
            },
          ],
        },
      },
    }));
    const row = await nbaLiveFeed.fetchLive(
      { provider_game_id: '0022500001', scheduled_start: '2025-10-21T23:30:00Z' },
      '2025-10-22T01:10:00Z',
    );
    expect(row).toEqual({
      status: 'live',
      inning: 3,
      inning_state: 'live',
      clock: '4:12',
      home_score: 78,
      away_score: 81,
      locked: false,
      lock_reason: null,
      fetched_at: '2025-10-22T01:10:00Z',
    });
    expect(calls[0]!.url).toBe(NBA_SCOREBOARD_URL);
    expect(calls[0]!.headers['Referer']).toBe('https://www.nba.com/');
    expect(liveStatusLabel('nba', row)).toBe('Q3 4:12');
  });

  it('NBA: a game not on today’s board is null, so the countdown keeps its estimate', async () => {
    mockFetch(() => ({ status: 200, body: EMPTY_BOARD }));
    await expect(
      nbaLiveFeed.fetchLive({
        provider_game_id: '0022500001',
        scheduled_start: '2025-10-21T23:30:00Z',
      }),
    ).resolves.toBeNull();
  });

  it('NBA: the end of the first quarter and halftime read as the lock and the break', async () => {
    const game = (text: string, period: number, status = 2) => ({
      scoreboard: {
        games: [
          {
            gameId: 'g',
            gameStatus: status,
            gameStatusText: text,
            period,
            gameClock: 'PT00M00.00S',
            gameTimeUTC: '',
            homeTeam: { teamId: 1, teamTricode: 'A', score: 30 },
            awayTeam: { teamId: 2, teamTricode: 'B', score: 28 },
          },
        ],
      },
    });
    mockFetch(() => ({ status: 200, body: game('End of 1st Qtr', 1) }));
    let row = await nbaLiveFeed.fetchLive({ provider_game_id: 'g', scheduled_start: '' });
    expect(row?.inning_state).toBe('end');
    expect(liveStatusLabel('nba', row)).toBe('End of 1st');
    mockFetch(() => ({ status: 200, body: game('Halftime', 2) }));
    row = await nbaLiveFeed.fetchLive({ provider_game_id: 'g', scheduled_start: '' });
    expect(row?.inning_state).toBe('halftime');
    expect(liveStatusLabel('nba', row)).toBe('Halftime');
    mockFetch(() => ({ status: 200, body: game('Final', 4, 3) }));
    row = await nbaLiveFeed.fetchLive({ provider_game_id: 'g', scheduled_start: '' });
    expect(row?.status).toBe('final');
    expect(liveStatusLabel('nba', row)).toBeNull();
  });

  it("college soccer: the summary by event id, the men at the men's path, a match under way", async () => {
    // Trimmed from ingest/fixtures/college/soccer/2026-11-29/usa.ncaa.m.1/
    // summary-401932613-2026-11-30T0012Z-in.json: Kansas City 0, Vermont 0, 49 minutes.
    const summary = {
      header: {
        competitions: [
          {
            date: '2026-11-29T23:00Z',
            status: {
              displayClock: "49'",
              period: 2,
              type: { name: 'STATUS_SECOND_HALF', state: 'in', completed: false },
            },
            competitors: [
              { homeAway: 'home', score: '0' },
              { homeAway: 'away', score: '0' },
            ],
          },
        ],
      },
    };
    const calls = mockFetch(() => ({ status: 200, body: summary }));
    const row = await CLIENT_LIVE_FEEDS['ncaams']!.fetchLive(
      { provider_game_id: '401932613', scheduled_start: '2026-11-29T23:00:00Z' },
      '2026-11-30T00:12:00Z',
    );
    expect(calls[0]!.url).toBe(`${COLLEGE_SOCCER_SUMMARY_URL.ncaams}?event=401932613`);
    expect(row?.status).toBe('live');
    expect(row?.inning).toBe(2);
    expect(row?.clock).toBe("49'");
    expect(liveStatusLabel('ncaams', row)).toBe("49'");
    mockFetch(() => ({ status: 200, body: summary }));
    await CLIENT_LIVE_FEEDS['ncaaws']!.fetchLive({ provider_game_id: '1', scheduled_start: '' });
    expect(COLLEGE_SOCCER_SUMMARY_URL.ncaaws).toContain('usa.ncaa.w.1');
  });

  it('MLS: the summary header of a finished match, fetched by event id with no custom User-Agent', async () => {
    const summary = { header: { competitions: [SUMMARY_761829_HEADER] } };
    const calls = mockFetch(() => ({ status: 200, body: summary }));
    const row = await mlsLiveFeed.fetchLive(
      { provider_game_id: '761829', scheduled_start: '2026-09-20T23:00:00Z' },
      '2026-09-21T01:20:00Z',
    );
    expect(calls[0]!.url).toBe(`${MLS_SUMMARY_URL}?event=761829`);
    expect(calls[0]!.headers['User-Agent']).toBeUndefined();
    expect(row?.status).toBe('final');
    expect(row?.inning_state).toBe('end');
    expect(row?.home_score).toBe(2);
    expect(row?.away_score).toBe(2);
  });

  it('MLS: a match in its second half carries the clock; halftime is the break; a goal shows', async () => {
    const header = (
      name: string,
      state: string,
      period: number,
      clock: string,
      home: string,
      away: string,
    ) => ({
      header: {
        competitions: [
          {
            status: { type: { name, state, completed: false }, displayClock: clock, period },
            competitors: [
              { homeAway: 'home', score: home },
              { homeAway: 'away', score: away },
            ],
          },
        ],
      },
    });
    mockFetch(() => ({
      status: 200,
      body: header('STATUS_SECOND_HALF', 'in', 2, "67'", '1', '0'),
    }));
    let row = await mlsLiveFeed.fetchLive({ provider_game_id: 'e', scheduled_start: '' });
    expect(row).toMatchObject({
      status: 'live',
      inning: 2,
      inning_state: 'live',
      clock: "67'",
      home_score: 1,
      away_score: 0,
    });
    expect(liveStatusLabel('mls', row)).toBe("67'");
    mockFetch(() => ({ status: 200, body: header('STATUS_HALFTIME', 'in', 1, "45'", '0', '0') }));
    row = await mlsLiveFeed.fetchLive({ provider_game_id: 'e', scheduled_start: '' });
    expect(row?.inning_state).toBe('halftime');
    expect(liveStatusLabel('mls', row)).toBe('Halftime');
  });

  it('a refused fetch throws, and the poller backs off from 30 s to five minutes', async () => {
    mockFetch(() => ({ status: 403, body: {} }));
    await expect(
      nbaLiveFeed.fetchLive({ provider_game_id: 'g', scheduled_start: '' }),
    ).rejects.toThrow('cdn.nba.com 403');
    expect(pollDelayMs(30_000, 0)).toBe(30_000);
    expect(pollDelayMs(30_000, 1)).toBe(60_000);
    expect(pollDelayMs(30_000, 3)).toBe(240_000);
    expect(pollDelayMs(30_000, 4)).toBe(300_000);
    expect(pollDelayMs(30_000, 20)).toBe(300_000);
  });

  it('toRow keeps the MLB path’s column names', () => {
    expect(
      toRow({
        status: 'live',
        inning: 7,
        inningState: 'middle',
        homeScore: 3,
        awayScore: 2,
        fetchedAt: 't',
      }),
    ).toEqual({
      status: 'live',
      inning: 7,
      inning_state: 'middle',
      clock: null,
      home_score: 3,
      away_score: 2,
      locked: false,
      lock_reason: null,
      fetched_at: 't',
    });
  });
});

describe('when a page polls', () => {
  const start = '2026-10-21T23:30:00Z';
  const t = (iso: string) => Date.parse(iso);
  it('a live game always, a scheduled game from 15 minutes before tip-off to six hours after, a final never', () => {
    expect(isUnderWay('live', start, t('2027-01-01T00:00:00Z'))).toBe(true);
    expect(isUnderWay('scheduled', start, t('2026-10-21T23:14:00Z'))).toBe(false);
    expect(isUnderWay('scheduled', start, t('2026-10-21T23:16:00Z'))).toBe(true);
    expect(isUnderWay('scheduled', start, t('2026-10-22T05:29:00Z'))).toBe(true);
    expect(isUnderWay('scheduled', start, t('2026-10-22T05:31:00Z'))).toBe(false);
    expect(isUnderWay('final', start, t('2026-10-22T01:00:00Z'))).toBe(false);
  });
  it('MLB status lines read as the linescore', () => {
    const live = (inning: number, state: string) => ({
      status: 'live',
      inning,
      inning_state: state,
      home_score: 0,
      away_score: 0,
      locked: false,
      lock_reason: null,
      fetched_at: 't',
    });
    expect(liveStatusLabel('mlb', live(7, 'middle'))).toBe('Middle 7th');
    expect(liveStatusLabel('mlb', live(11, 'top'))).toBe('Top 11th');
    expect(liveStatusLabel('mlb', live(1, 'bottom'))).toBe('Bottom 1st');
    expect(liveStatusLabel('nba', { ...live(5, 'live'), clock: '2:00' })).toBe('OT 2:00');
    expect(liveStatusLabel('nba', { ...live(6, 'live'), clock: '0:30' })).toBe('2OT 0:30');
    expect(liveStatusLabel('mls', live(5, 'live'))).toBe('Penalties');
    expect(liveStatusLabel('mls', { ...live(3, 'live'), clock: "97'" })).toBe("ET 1 97'");
  });
});

// Trimmed from ingest/fixtures/nfl/espn_scoreboard_2026-09-21_NYG_LAR_final.json.
const NFL_EVENT = (status: Record<string, unknown>, situation?: unknown) => ({
  id: '401872947',
  date: '2026-09-22T00:15Z',
  name: 'New York Giants at Los Angeles Rams',
  competitions: [
    {
      id: '401872947',
      status,
      competitors: [
        {
          id: '14',
          homeAway: 'home',
          score: '28',
          team: { id: '14', abbreviation: 'LAR', displayName: 'Los Angeles Rams' },
        },
        {
          id: '19',
          homeAway: 'away',
          score: '6',
          team: { id: '19', abbreviation: 'NYG', displayName: 'New York Giants' },
        },
      ],
      ...(situation ? { situation } : {}),
    },
  ],
});

describe('the NFL feed: ESPN’s scoreboard for the game’s day', () => {
  const game = { provider_game_id: '2026_02_NYG_LA', scheduled_start: '2026-09-22T00:15:00Z' };

  it('asks for the Eastern date of the kickoff, and matches the Rams under ESPN’s spelling', async () => {
    expect(nflScoreboardUrl('2026-09-22T00:15:00Z')).toBe(
      'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20260921',
    );
    const calls = mockFetch(() => ({
      status: 200,
      body: {
        events: [
          NFL_EVENT({
            period: 4,
            displayClock: '0:00',
            type: { name: 'STATUS_FINAL', state: 'post', completed: true },
          }),
        ],
      },
    }));
    const row = await nflLiveFeed.fetchLive(game, '2026-09-22T04:00:00Z');
    expect(calls[0]?.url).toContain('dates=20260921');
    expect(row).toMatchObject({
      status: 'final',
      inning: 4,
      inning_state: 'end',
      clock: null,
      home_score: 28,
      away_score: 6,
      locked: false,
    });
    expect(row?.extras).toEqual({ homeWp: null, lastPlay: null });
  });

  it('reads a game under way, the last two minutes of a half as the two-minute warning, and the last play', async () => {
    mockFetch(() => ({
      status: 200,
      body: {
        events: [
          NFL_EVENT(
            {
              period: 4,
              displayClock: '1:52',
              type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false },
            },
            {
              lastPlay: {
                text: 'C.DeJean 38 yd interception return',
                type: { text: 'Interception Return Touchdown' },
                probability: { homeWinPercentage: 0.81 },
              },
            },
          ),
        ],
      },
    }));
    const row = await nflLiveFeed.fetchLive(game, 'now');
    expect(row).toMatchObject({
      status: 'live',
      inning: 4,
      inning_state: 'two_minute_warning',
      clock: '1:52',
    });
    expect(row?.extras).toEqual({
      homeWp: 0.81,
      lastPlay: {
        text: 'C.DeJean 38 yd interception return',
        type: 'Interception Return Touchdown',
      },
    });
    expect(liveStatusLabel('nfl', row)).toBe('Q4 1:52');
  });

  it('is null when the game is not on that day’s board', async () => {
    mockFetch(() => ({ status: 200, body: { events: [] } }));
    expect(await nflLiveFeed.fetchLive(game, 'now')).toBeNull();
  });
});
