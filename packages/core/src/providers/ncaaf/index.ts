export {
  NCAAF_PROVIDER,
  NcaafTieError,
  ncaafAthletes,
  ncaafDetailProblems,
  ncaafPlayPoints,
  ncaafWallClock,
  resolveNcaafScores,
  ncaafScorerName,
  ncaafStatus,
  parseNcaafEvent,
  parseNcaafSummary,
  type NcaafGame,
  type NcaafSummary,
  type NcaafSummaryPlay,
} from './parse.js';
export {
  CFP_ROUNDS,
  NCAAF_ROUNDS,
  parseNcaafPostseason,
  type NcaafPostseason,
  type NcaafRound,
} from './postseason.js';
export { NCAAF_COMEBACK_DEFICIT, NCAAF_RARE_MOMENTS, detectNcaafMoments } from './moments.js';
export { NCAAF_WP_MODEL, buildNcaafStory, ncaafModelHomeWp, type NcaafStory } from './story.js';
export { parseNcaafRoster, type NcaafRoster } from './roster.js';

/**
 * ESPN's college football scoreboard. `${url}/{eventId}` answers one event, about 16 KB, with
 * the same shape as an entry of the day's board (docs/verification.md): what the phone polls.
 */
export const ESPN_NCAAF_SCOREBOARD_URL =
  'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard';
