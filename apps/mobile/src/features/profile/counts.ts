/**
 * The Profile counts block (social brief 04, section 4): per sport, the games this season, and
 * in the offseason the season that just ended, labelled as such; plus how many of all the games
 * are verified. Pure, over `user_counts` rows, so it is unit tested without a screen.
 */

import type { CountRow } from '@/features/communities/queries';

export type { CountRow };

/**
 * When each sport is played, as months (0 = January), first month of the regular season to the
 * last month of the postseason. A season that crosses New Year has `end < start`, and its
 * `games.season` is the year it started (the rule `features/wrapped/seasons.ts` documents).
 */
const SEASONS: Record<string, { label: string; start: number; end: number; split?: boolean }> = {
  mlb: { label: 'MLB', start: 2, end: 9 },
  nfl: { label: 'NFL', start: 8, end: 1 },
  nba: { label: 'NBA', start: 9, end: 5, split: true },
  mls: { label: 'MLS', start: 1, end: 11 },
};

/** The season to show for a sport today, and whether it is under way. */
export function seasonInView(
  sport: string,
  now = new Date(),
): { season: number; inSeason: boolean } | null {
  const s = SEASONS[sport];
  if (!s) return null;
  const m = now.getMonth();
  const y = now.getFullYear();
  const wraps = s.end < s.start;
  const inSeason = wraps ? m >= s.start || m <= s.end : m >= s.start && m <= s.end;
  if (inSeason) return { season: wraps && m <= s.end ? y - 1 : y, inSeason };
  // The offseason shows the season that ended most recently.
  if (wraps) return { season: y - 1, inSeason };
  return { season: m > s.end ? y : y - 1, inSeason };
}

function seasonLabel(sport: string, season: number): string {
  return SEASONS[sport]?.split
    ? `${season}-${String((season + 1) % 100).padStart(2, '0')}`
    : String(season);
}

export type CountsSummary = {
  /** "17 MLB this season", "3 NFL in 2025", most games first, at most three. */
  seasons: string[];
  /** "14 of 48 verified", or null with no games. */
  verified: string | null;
};

export function summarizeCounts(rows: readonly CountRow[], now = new Date()): CountsSummary {
  const seasons: { games: number; text: string }[] = [];
  for (const sport of Object.keys(SEASONS)) {
    const view = seasonInView(sport, now);
    if (!view) continue;
    const games = rows
      .filter((r) => r.sport_id === sport && r.season === view.season)
      .reduce((n, r) => n + r.games, 0);
    if (games === 0) continue;
    const when = view.inSeason ? 'this season' : `in ${seasonLabel(sport, view.season)}`;
    seasons.push({ games, text: `${games} ${SEASONS[sport]!.label} ${when}` });
  }
  seasons.sort((a, b) => b.games - a.games);
  const total = rows.reduce((n, r) => n + r.games, 0);
  const verified = rows.reduce((n, r) => n + r.verified_games, 0);
  return {
    seasons: seasons.slice(0, 3).map((s) => s.text),
    verified: total > 0 ? `${verified} of ${total} verified` : null,
  };
}
