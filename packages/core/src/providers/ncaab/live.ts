/**
 * College basketball live state, read by the phone from ESPN's free scoreboard (decision 8 of
 * 2026-09-22: the app may read free public feeds; Supabase's egress cannot reach ESPN). One
 * document per sport per Eastern date, Division I only (`groups=50`), every game that day.
 *
 * The event's shape is ESPN's site scoreboard, the same as the NFL's (`status.period`,
 * `status.displayClock`, `status.type.name`, each competitor's `score`), so the state is read by
 * the NFL's parser: the period in `inning`, `live`, `halftime` or `end` in `inningState`, the
 * clock while play is on. Games are matched by ESPN's own id, which is `provider_game_id`.
 */
import { COLLEGE_LEAGUES, ESPN_SITE } from '../../ingest/espnCollegeClient.js';
import type { LiveState } from '../../types.js';
import { easternDateOf } from '../nba/ids.js';
import { parseEspnNflLiveState, type EspnNflEvent, type EspnNflScoreboard } from '../nfl/live.js';
import type { NcaabSport } from './rules.js';

/** The day's Division I board: ESPN keys it by the Eastern date, `dates=YYYYMMDD`. */
export function ncaabScoreboardUrl(sport: NcaabSport, scheduledStart: string): string {
  const league = COLLEGE_LEAGUES[sport];
  const groups = league.groups.map((g) => g.id).join(',');
  const date = easternDateOf(scheduledStart).replace(/-/g, '');
  return `${ESPN_SITE}${league.site}/scoreboard?groups=${groups}&limit=500&dates=${date}`;
}

export function findNcaabEvent(doc: EspnNflScoreboard, espnId: string): EspnNflEvent | null {
  return (doc.events ?? []).find((e) => e.id === espnId) ?? null;
}

/** One event as the app's live row, or null when the board does not carry a status. */
export function parseNcaabLiveState(event: EspnNflEvent, fetchedAt: string): LiveState | null {
  return parseEspnNflLiveState(event, fetchedAt)?.live ?? null;
}
