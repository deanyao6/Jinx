/**
 * College football schedules and finals from sportsdataverse's `cfb_schedules` (bulk history;
 * docs/verification.md, "College football"). One file per season, keyed on ESPN's event id,
 * with what the scoreboard does not give in bulk: each side's division that season, the AP
 * rank at kickoff (2004 on), the playoff seed, attendance.
 *
 * Read here from the raw CSV, beside the foundation's typed reader (`college/sdv.ts`), because
 * football needs columns that reader does not carry (status, rank, seed, attendance).
 *
 * What the file gets wrong, and what this does about it:
 *   - A cancelled game is `completed = true` at 0-0 with an empty status. All six such rows
 *     from 2022 to 2024 are STATUS_CANCELED on ESPN (checked 2026-11-29), so a completed 0-0
 *     is cancelled. A completed game level at any other score is refused: there are no ties.
 *   - The FCS playoff's early rounds and the conference championships are `season_type =
 *     regular`; the note decides (`parseNcaafPostseason`).
 *   - In a playoff game `home_rank` is the seed, not the AP rank.
 *   - 2001 and 2002 hold no game between two FCS teams, and no ranks before 2004.
 */
import path from 'node:path';

import {
  CFP_ROUNDS,
  NCAAF_PROVIDER,
  NcaafTieError,
  parseNcaafPostseason,
  type NcaafGame,
} from '@jinx/core';

import { fetchAsset, openAsset } from '../nfl/assets.js';
import { collectCsv, str, type RawRecord } from '../nfl/csv.js';
import { SDV_CACHE, SDV_TAGS } from '../college/sdv.js';

/** Divisions that make a game ours: either side in FBS or FCS. */
export const DIVISION_ONE = new Set(['fbs', 'fcs']);

export interface SdvFootballRow {
  game: NcaafGame;
  /** `fbs`, `fcs`, `ii`, `iii` or null, per side, in that season. */
  homeDivision: string | null;
  awayDivision: string | null;
  homeConference: string | null;
  awayConference: string | null;
  homeName: string | null;
  awayName: string | null;
  homeAbbreviation: string | null;
  awayAbbreviation: string | null;
}

const int = (r: RawRecord, k: string): number | null => {
  const v = str(r, k);
  if (v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};
const yes = (r: RawRecord, k: string): boolean => str(r, k)?.toLowerCase() === 'true';
const within = (n: number | null, max: number): number | null =>
  n != null && n >= 1 && n <= max ? n : null;

/** One CSV row, or null when neither side is Division I or the row lacks an id. */
export function sdvFootballRow(r: RawRecord): SdvFootballRow | null {
  const id = str(r, 'game_id');
  const homeId = str(r, 'home_id');
  const awayId = str(r, 'away_id');
  const season = int(r, 'season');
  const start = str(r, 'start_date');
  if (!id || !homeId || !awayId || season == null || !start) return null;
  const homeDivision = str(r, 'home_division');
  const awayDivision = str(r, 'away_division');
  if (!DIVISION_ONE.has(homeDivision ?? '') && !DIVISION_ONE.has(awayDivision ?? '')) return null;

  const home = int(r, 'home_points');
  const away = int(r, 'away_points');
  const sdvStatus = str(r, 'status') ?? '';
  const completed = yes(r, 'completed');
  let status: NcaafGame['status'] = 'scheduled';
  if (/CANCEL|FORFEIT/.test(sdvStatus)) status = 'cancelled';
  else if (/POSTPONED/.test(sdvStatus)) status = 'postponed';
  else if (completed && home != null && away != null) {
    if (home !== away) status = 'final';
    else if (home === 0) status = 'cancelled';
    else throw new NcaafTieError(id, home);
  }
  const final = status === 'final';

  const post = parseNcaafPostseason(str(r, 'notes'), season);
  const postseason = post != null || str(r, 'season_type') === 'postseason';
  const playoff =
    post != null && (CFP_ROUNDS.includes(post.round) || post.round.startsWith('fcs_'));
  const homeRank = int(r, 'home_rank');
  const awayRank = int(r, 'away_rank');
  const venueId = str(r, 'venue_id');
  const attendance = int(r, 'attendance');

  return {
    game: {
      provider: NCAAF_PROVIDER,
      providerGameId: id,
      sport: 'ncaaf',
      season,
      seasonLabel: String(season),
      gameType: postseason ? 'postseason' : 'regular',
      scheduledStart: new Date(start).toISOString(),
      providerVenueId: venueId ? `espn:${venueId}` : null,
      venueName: str(r, 'venue'),
      homeProviderTeamId: homeId,
      awayProviderTeamId: awayId,
      status,
      homeScore: final ? home : null,
      awayScore: final ? away : null,
      isTie: false,
      doubleheaderNumber: null,
      rescheduledFromProviderGameId: null,
      rescheduledToProviderGameId: null,
      isNeutralSite: yes(r, 'neutral_site'),
      finalAt: null,
      // Every row carries all six, a value or null, so a batch never mixes key sets (rows.ts).
      postseasonNote: post?.note ?? null,
      postseasonRound: post?.round ?? null,
      homeRank: playoff ? null : within(homeRank, 25),
      awayRank: playoff ? null : within(awayRank, 25),
      homeSeed: within(int(r, 'playoff_home_seed') ?? (playoff ? homeRank : null), 24),
      awaySeed: within(int(r, 'playoff_away_seed') ?? (playoff ? awayRank : null), 24),
      attendance: attendance != null && attendance > 0 ? attendance : null,
    },
    homeDivision,
    awayDivision,
    homeConference: str(r, 'home_conference'),
    awayConference: str(r, 'away_conference'),
    homeName: str(r, 'home_team'),
    awayName: str(r, 'away_team'),
    homeAbbreviation: str(r, 'home_abbreviation'),
    awayAbbreviation: str(r, 'away_abbreviation'),
  };
}

export async function parseSdvFootball(
  source: Parameters<typeof collectCsv>[0],
): Promise<SdvFootballRow[]> {
  const out: SdvFootballRow[] = [];
  for (const r of await collectCsv(source)) {
    const row = sdvFootballRow(r);
    if (row) out.push(row);
  }
  return out;
}

/** One season, downloaded once (ETag) into ingest/.cache/sdv/cfb_schedules/. */
export async function readSdvFootball(
  season: number,
  opts: { log?: (s: string) => void; force?: boolean } = {},
): Promise<SdvFootballRow[]> {
  const ref = SDV_TAGS.cfb_schedules.asset(season);
  const { path: file } = await fetchAsset(ref, {
    cacheDir: path.join(SDV_CACHE, ref.tag),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.force ? { force: true } : {}),
  });
  return parseSdvFootball(openAsset(file));
}
