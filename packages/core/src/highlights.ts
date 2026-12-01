/**
 * The league's own video page for one game (SPEC.md 6.19: a link out, never hosted clips).
 *
 * Both leagues have a stable per-game page, checked on 2026-09-17 by requesting real games and
 * a made-up one: real ids answer 200, the made-up ones 404, so these are pages about the game
 * and not a catch-all that accepts anything (docs/verification.md).
 *
 *   MLB  https://www.mlb.com/gameday/{gamePk}/final/video
 *   NFL  https://www.nfl.com/games/{away}-at-{home}-{season}-{reg|post}-{week}
 *   NBA  https://www.nba.com/game/{gameId}  (checked 2026-09-18: a real id answers 200, a
 *        made-up one is redirected to /games, so it is a page about the game)
 *   MLS  the hub only: mlssoccer.com's match pages are slugs that ESPN's event id cannot
 *        derive (checked 2026-09-22, docs/verification.md), so every match opens the video hub.
 *
 * When a piece is missing the league's video hub is returned instead. A hub is a weaker link,
 * but it opens; a guessed per-game URL that 404s is a broken button.
 */
import type { Sport } from './types.js';

export interface HighlightsGame {
  sport: 'mlb' | 'nfl' | 'nba' | string;
  /** MLB gamePk, the nflverse id such as `2025_13_CHI_PHI`, or the NBA id such as `0022400001`. */
  providerGameId: string | null | undefined;
  season: number | null | undefined;
  gameType: 'preseason' | 'regular' | 'postseason' | string | null | undefined;
  awayNickname: string | null | undefined;
  homeNickname: string | null | undefined;
}

export const MLB_VIDEO_HUB = 'https://www.mlb.com/video';
export const NFL_VIDEO_HUB = 'https://www.nfl.com/videos/';
export const ESPN_CFB_HUB = 'https://www.espn.com/college-football/';
export const ESPN_CFB_GAME = 'https://www.espn.com/college-football/game/_/gameId/';
export const NBA_VIDEO_HUB = 'https://www.nba.com/watch/';
export const MLS_VIDEO_HUB = 'https://www.mlssoccer.com/video/';
/**
 * College soccer: ESPN's match page by ESPN's event id (checked 2026-11-30: 401932613 and 761399
 * answer 200 with the match's own title, a made-up 999999999 answers 404), or the sport's
 * scoreboard when the id is missing. No league has a video page for these matches.
 */
export const ESPN_SOCCER_MATCH = 'https://www.espn.com/soccer/match/_/gameId/';
export const ESPN_COLLEGE_SOCCER_HUB: Readonly<Record<string, string>> = {
  ncaams: 'https://www.espn.com/soccer/scoreboard/_/league/usa.ncaa.m.1',
  ncaaws: 'https://www.espn.com/soccer/scoreboard/_/league/usa.ncaa.w.1',
};

/** "49ers" -> "49ers", "Football Team" -> "football-team". */
function slug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * nfl.com files a game under the name the team had that season, and `teams.nickname` is today's.
 * Washington is the only franchise whose nickname changed since 2000, twice. Checked 2026-09-17:
 * `redskins-at-eagles-2019-reg-1` and `football-team-at-eagles-2020-reg-17` answer 200, and
 * `commanders-at-eagles-2019-reg-1` answers 404.
 */
export function nflNicknameInSeason(nickname: string, season: number): string {
  if (nickname.trim().toLowerCase() !== 'commanders') return nickname;
  if (season <= 2019) return 'Redskins';
  if (season <= 2021) return 'Football Team';
  return nickname;
}

/**
 * nflverse numbers playoff weeks on from the regular season: 18 to 21 while the season had 17
 * weeks, 19 to 22 since it grew to 18 in 2021. nfl.com restarts at post-1.
 */
export function nflWeekSlug(season: number, week: number, gameType: string): string | null {
  if (!Number.isInteger(week) || week < 1) return null;
  if (gameType === 'postseason') {
    const round = week - (season >= 2021 ? 18 : 17);
    return round >= 1 && round <= 4 ? `post-${round}` : null;
  }
  if (gameType === 'preseason') return null;
  return `reg-${week}`;
}

/**
 * College sports have no league site, so the link is ESPN's public game page (a link out; no
 * marks are shown). Keyed by sport: the ESPN path segment. A numeric event id opens the game,
 * anything else the sport's front page.
 */
export const ESPN_GAME_PATH: Partial<Record<Sport, string>> = {
  ncaamb: 'mens-college-basketball',
  ncaawb: 'womens-college-basketball',
};

export function officialHighlightsUrl(game: HighlightsGame): string {
  const espnPath = ESPN_GAME_PATH[game.sport as Sport];
  if (espnPath) {
    const id = (game.providerGameId ?? '').trim();
    return /^\d+$/.test(id)
      ? `https://www.espn.com/${espnPath}/game/_/gameId/${id}`
      : `https://www.espn.com/${espnPath}/`;
  }
  if (game.sport === 'mlb') {
    const pk = (game.providerGameId ?? '').trim();
    return /^\d+$/.test(pk) ? `https://www.mlb.com/gameday/${pk}/final/video` : MLB_VIDEO_HUB;
  }
  if (game.sport === 'nfl') {
    const week = Number((game.providerGameId ?? '').split('_')[1]);
    const season = game.season ?? 0;
    const away = slug(nflNicknameInSeason(game.awayNickname ?? '', season));
    const home = slug(nflNicknameInSeason(game.homeNickname ?? '', season));
    const weekSlug = game.season
      ? nflWeekSlug(game.season, week, game.gameType ?? 'regular')
      : null;
    if (!away || !home || !game.season || !weekSlug) return NFL_VIDEO_HUB;
    return `https://www.nfl.com/games/${away}-at-${home}-${game.season}-${weekSlug}`;
  }
  if (game.sport === 'nba') {
    const id = (game.providerGameId ?? '').trim();
    return /^\d{10}$/.test(id) ? `https://www.nba.com/game/${id}` : NBA_VIDEO_HUB;
  }
  if (game.sport === 'mls') return MLS_VIDEO_HUB;
  if (game.sport === 'ncaaf') {
    // The provider id is ESPN's event id; its game page carries the highlights.
    const id = (game.providerGameId ?? '').trim();
    return /^\d+$/.test(id) ? `${ESPN_CFB_GAME}${id}` : ESPN_CFB_HUB;
  }
  const soccerHub = ESPN_COLLEGE_SOCCER_HUB[game.sport];
  if (soccerHub) {
    const id = (game.providerGameId ?? '').trim();
    return /^\d+$/.test(id) ? `${ESPN_SOCCER_MATCH}${id}` : soccerHub;
  }
  return MLB_VIDEO_HUB;
}

export const SITE_LABEL: Record<string, string> = {
  mlb: 'Opens on MLB.com',
  nfl: 'Opens on NFL.com',
  nba: 'Opens on NBA.com',
  mls: 'Opens on MLSsoccer.com',
  ncaaf: 'Opens on ESPN.com',
  ncaamb: 'Opens on ESPN.com',
  ncaawb: 'Opens on ESPN.com',
  ncaams: 'Opens on ESPN.com',
  ncaaws: 'Opens on ESPN.com',
};

/** What the row under the link says, so it never promises MLB's site for an NFL game. */
export function highlightsSiteLabel(sport: string): string {
  return SITE_LABEL[sport] ?? SITE_LABEL['mlb']!;
}
