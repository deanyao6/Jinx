/**
 * Live feeds the app reads itself (Dean, decision 8, 2026-09-22): free public feeds that answer
 * plain HTTPS from a phone and need no key. Supabase's egress cannot reach any NBA host or
 * ESPN, which is why NBA live state never existed server-side (docs/verification.md); the phone
 * can. MLB keeps its server-side path (`game_live_state`, written by `mlb-live`) because it
 * works. The MLB Stats API and the Anthropic API are still never called from the client.
 *
 * One row per sport, keyed by `sport_id`, behind the shape the MLB path already returns to the
 * app (`LiveState` in features/checkin/lock.ts), so Pick a side, the check-in window, the
 * scoreboard and the eggs read either the same way. A feed never writes to the database: the
 * server stays the source of truth for the final score. Since 2026-09-23 the NFL reads ESPN's
 * free scoreboard the same way (00_repo_reality.md R1: no paid feed), and a row may carry
 * `extras` for the reaction rules: the plays (MLS), the last play and ESPN's own win
 * probability (NFL).
 *
 * Polled only while a fan is checked in or on a game page with a game under way, every
 * `pollMs`, backing off on errors (features/checkin/queries.ts, `useLiveState`).
 */
import {
  COLLEGE_SOCCER_SUMMARY_URL,
  ESPN_NCAAF_SCOREBOARD_URL,
  ESPN_NFL_SCOREBOARD_URL,
  easternDateOf,
  findEspnNflEvent,
  findNcaabEvent,
  ncaabScoreboardUrl,
  parseNcaabLiveState,
  parseCdnLiveState,
  parseCollegeSoccerLiveState,
  parseEspnNflLiveState,
  parseMlsKeyEvents,
  parseMlsLiveState,
  type CdnScoreboardGame,
  type CollegeSoccerSport,
  type EspnNflEvent,
  type EspnNflScoreboard,
  type MlsPlay,
  type NcaabSport,
} from '@jinx/core';

import type { LiveState } from '@/features/checkin/lock';

/** What a feed needs to know about the game: the provider's id and when it starts. */
export type LiveGame = {
  provider_game_id?: string | null;
  scheduled_start: string;
};

export type LiveFeed = {
  sport: string;
  /** How often to ask while a game is under way. */
  pollMs: number;
  /**
   * The game's live state, or null when the feed does not carry it (the game is not on today's
   * board yet), which leaves the countdown on its estimate. Throws on a network failure, which
   * the poller backs off from.
   */
  fetchLive(game: LiveGame, now?: string): Promise<LiveState | null>;
};

// The header set nba.com's own pages send; nothing is impersonated (docs/verification.md).
// React Native sets its own User-Agent; the CDN answered these from a device build on
// 2026-09-22 (the probe on the Easter eggs page).
const NBA_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://www.nba.com/',
  Origin: 'https://www.nba.com',
};

export const NBA_SCOREBOARD_URL =
  'https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json';
export const MLS_SUMMARY_URL = 'https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1/summary';
export const NFL_SCOREBOARD_URL = ESPN_NFL_SCOREBOARD_URL;

/** The day's board: ESPN keys it by the Eastern date, `dates=YYYYMMDD`. */
export function nflScoreboardUrl(scheduledStart: string): string {
  return `${NFL_SCOREBOARD_URL}?dates=${easternDateOf(scheduledStart).replace(/-/g, '')}`;
}

async function getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers: headers ?? { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  return (await res.json()) as T;
}

/** A core `LiveState` as the app's row: the column names of `game_live_state`. */
export function toRow(live: {
  status: string;
  inning: number | null;
  inningState: string | null;
  clock?: string | null;
  homeScore: number;
  awayScore: number;
  fetchedAt: string;
}): LiveState {
  return {
    status: live.status,
    inning: live.inning,
    inning_state: live.inningState,
    clock: live.clock ?? null,
    home_score: live.homeScore,
    away_score: live.awayScore,
    // The lock is decided by estimateLock from the state itself; the server's precomputed
    // flag belongs to the MLB path only.
    locked: false,
    lock_reason: null,
    fetched_at: live.fetchedAt,
  };
}

type CdnScoreboard = { scoreboard?: { gameDate?: string; games?: CdnScoreboardGame[] } };

/** The NBA CDN's live scoreboard: every game of the day in one document. */
export const nbaLiveFeed: LiveFeed = {
  sport: 'nba',
  pollMs: 30_000,
  async fetchLive(game, now = new Date().toISOString()) {
    if (!game.provider_game_id) return null;
    const doc = await getJson<CdnScoreboard>(NBA_SCOREBOARD_URL, NBA_HEADERS);
    const g = doc.scoreboard?.games?.find((x) => x.gameId === game.provider_game_id);
    return g ? toRow(parseCdnLiveState(g, now)) : null;
  },
};

type MlsSummaryDoc = Parameters<typeof parseMlsLiveState>[0] &
  Parameters<typeof parseMlsKeyEvents>[0];

/** ESPN's match summary: status, clock and score for one match, and its key events as plays. */
export const mlsLiveFeed: LiveFeed = {
  sport: 'mls',
  pollMs: 30_000,
  async fetchLive(game, now = new Date().toISOString()) {
    if (!game.provider_game_id) return null;
    const doc = await getJson<MlsSummaryDoc>(
      `${MLS_SUMMARY_URL}?event=${encodeURIComponent(game.provider_game_id)}`,
    );
    const live = parseMlsLiveState(doc, now);
    if (!live) return null;
    let plays: MlsPlay[] = [];
    try {
      plays = parseMlsKeyEvents(doc);
    } catch {
      // The header is enough for the scoreboard; the plays only feed the reaction rules.
    }
    return { ...toRow(live), extras: { plays } };
  },
};

/**
 * ESPN's NFL scoreboard for the game's day, matched by club (an nflverse id names both). The
 * last two minutes of a half read as `two_minute_warning`, the state the eggs' NFL row has
 * always named for the stretch confetti (features/eggs/live.ts).
 */
export const nflLiveFeed: LiveFeed = {
  sport: 'nfl',
  pollMs: 30_000,
  async fetchLive(game, now = new Date().toISOString()) {
    if (!game.provider_game_id) return null;
    const doc = await getJson<EspnNflScoreboard>(nflScoreboardUrl(game.scheduled_start));
    const event = findEspnNflEvent(doc, game.provider_game_id);
    if (!event) return null;
    const parsed = parseEspnNflLiveState(event, now);
    if (!parsed) return null;
    const row = toRow(parsed.live);
    const clock = /^(\d+):(\d+)/.exec(row.clock ?? '');
    const seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
    if (
      row.status === 'live' &&
      row.inning_state === 'live' &&
      (row.inning === 2 || row.inning === 4) &&
      seconds != null &&
      seconds <= 120
    ) {
      row.inning_state = 'two_minute_warning';
    }
    return { ...row, extras: { homeWp: parsed.extras.homeWp, lastPlay: parsed.extras.lastPlay } };
  },
};

/**
 * College football: ESPN's scoreboard for one event (`scoreboard/{eventId}`, about 16 KB
 * against 800 KB for a Saturday's whole board), matched by the event id every college game
 * stores as its `provider_game_id`, so there is no club matching as there is for the NFL
 * (Dean's D6, 2026-11-29). The event has the NFL board's shape, status, clock, score and
 * `situation.lastPlay`, so the NFL's parser reads it. No two-minute warning in college: the
 * signature break is halftime.
 */
export const ncaafLiveFeed: LiveFeed = {
  sport: 'ncaaf',
  pollMs: 30_000,
  async fetchLive(game, now = new Date().toISOString()) {
    const id = game.provider_game_id;
    if (!id || !/^\d+$/.test(id)) return null;
    const event = await getJson<EspnNflEvent>(`${ESPN_NCAAF_SCOREBOARD_URL}/${id}`);
    if (!event?.competitions) return null;
    const parsed = parseEspnNflLiveState(event, now);
    if (!parsed) return null;
    return {
      ...toRow(parsed.live),
      extras: { homeWp: parsed.extras.homeWp, lastPlay: parsed.extras.lastPlay },
    };
  },
};

/**
 * College basketball: ESPN's Division I scoreboard for the game's Eastern date, men's or women's, matched by ESPN's
 * id (`provider_game_id`). The period in `inning`, `live`, `halftime` or `end` in `inning_state`.
 */
export function ncaabLiveFeed(sport: NcaabSport): LiveFeed {
  return {
    sport,
    pollMs: 30_000,
    async fetchLive(game, now = new Date().toISOString()) {
      if (!game.provider_game_id) return null;
      const doc = await getJson<EspnNflScoreboard>(ncaabScoreboardUrl(sport, game.scheduled_start));
      const event = findNcaabEvent(doc, game.provider_game_id);
      const live = event ? parseNcaabLiveState(event, now) : null;
      return live ? toRow(live) : null;
    },
  };
}

/**
 * College soccer (session C; decision D6, the phone reads ESPN's college feeds): the match's
 * summary, whose header has the same status names, periods and display clock as MLS (verified
 * on the 2026-11-29 College Cup snapshots, ingest/fixtures/college/soccer/2026-11-29/). The
 * summary carries no key events, so there are no plays for the reaction rules.
 */
export function collegeSoccerLiveFeed(sport: CollegeSoccerSport): LiveFeed {
  return {
    sport,
    pollMs: 30_000,
    async fetchLive(game, now = new Date().toISOString()) {
      if (!game.provider_game_id) return null;
      const doc = await getJson<Parameters<typeof parseCollegeSoccerLiveState>[0]>(
        `${COLLEGE_SOCCER_SUMMARY_URL[sport]}?event=${encodeURIComponent(game.provider_game_id)}`,
      );
      const live = parseCollegeSoccerLiveState(doc, now);
      return live ? toRow(live) : null;
    },
  };
}

/** The feeds the app reads itself. A sport not here reads `game_live_state` (MLB). */
export const CLIENT_LIVE_FEEDS: Readonly<Record<string, LiveFeed>> = {
  nba: nbaLiveFeed,
  mls: mlsLiveFeed,
  nfl: nflLiveFeed,
  ncaaf: ncaafLiveFeed,
  ncaamb: ncaabLiveFeed('ncaamb'),
  ncaawb: ncaabLiveFeed('ncaawb'),
  ncaams: collegeSoccerLiveFeed('ncaams'),
  ncaaws: collegeSoccerLiveFeed('ncaaws'),
};

export function clientLiveFeed(sport: string | null | undefined): LiveFeed | undefined {
  return sport ? CLIENT_LIVE_FEEDS[sport] : undefined;
}

/** Backoff for a failing poll: 30 s, 1 min, 2 min, 4 min, then 5 min at most. */
export function pollDelayMs(base: number, failures: number): number {
  return Math.min(base * 2 ** Math.min(failures, 8), 5 * 60_000);
}
