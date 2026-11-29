/**
 * sportsdataverse-data release assets (MIT; docs/verification.md, "College data sources"):
 * the college equivalent of nflverse, keyed on ESPN ids, one file per season per tag. Bulk
 * history comes from here, not from thousands of scoreboard calls.
 *
 * Downloads go through the nflverse downloader (ETag, offline fallback) into
 * ingest/.cache/sdv/{tag}/; rows are typed per tag. Basketball files are named by ESPN's
 * season year (the end year), so `season` here is always ours (the start year) and the file is
 * worked out per tag.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { readCsv } from '../nfl/csv.js';
import { collectCsv, str, type RawRecord } from '../nfl/csv.js';
import { fetchAsset, openAsset, type AssetRef } from '../nfl/assets.js';

export const SDV_BASE = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download';
export const SDV_CACHE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.cache/sdv',
);

const num = (r: RawRecord, k: string): number | null => {
  const v = str(r, k);
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bool = (r: RawRecord, k: string): boolean | null => {
  const v = str(r, k)?.toLowerCase();
  return v == null ? null : v === 'true' || v === '1';
};

/** cfb_schedules: CFBD-derived, 2001 on, per-season conference and division per side. */
export interface SdvCfbGame {
  gameId: string;
  season: number;
  seasonType: string | null;
  startDate: string | null;
  neutralSite: boolean | null;
  venueId: string | null;
  venue: string | null;
  homeId: string;
  homeTeam: string | null;
  homeDivision: string | null;
  homeConference: string | null;
  homePoints: number | null;
  awayId: string;
  awayTeam: string | null;
  awayDivision: string | null;
  awayConference: string | null;
  awayPoints: number | null;
  notes: string | null;
  bowlName: string | null;
}

/** espn_{mens,womens}_college_basketball_schedules: ESPN's board flattened, all divisions. */
export interface SdvCbbGame {
  gameId: string;
  /** Ours: the start year. The file's own column is ESPN's end year. */
  season: number;
  seasonType: number | null;
  date: string | null;
  neutralSite: boolean | null;
  venueId: string | null;
  venueName: string | null;
  venueCity: string | null;
  venueState: string | null;
  notesHeadline: string | null;
  homeId: string;
  homeLocation: string | null;
  homeConferenceId: string | null;
  homeScore: number | null;
  awayId: string;
  awayLocation: string | null;
  awayConferenceId: string | null;
  awayScore: number | null;
  /** ESPN's scoreboard group for the event: "50" is Division I. */
  groupsId: string | null;
}

interface SdvTag<T> {
  asset(season: number): AssetRef;
  map(r: RawRecord, season: number): T | null;
}

export const SDV_TAGS = {
  cfb_schedules: {
    asset: (season: number) => ({
      base: SDV_BASE,
      tag: 'cfb_schedules',
      file: `cfb_schedules_${season}.csv.gz`,
    }),
    map: (r: RawRecord): SdvCfbGame | null => {
      const gameId = str(r, 'game_id');
      const homeId = str(r, 'home_id');
      const awayId = str(r, 'away_id');
      if (!gameId || !homeId || !awayId) return null;
      return {
        gameId,
        season: num(r, 'season')!,
        seasonType: str(r, 'season_type'),
        startDate: str(r, 'start_date'),
        neutralSite: bool(r, 'neutral_site'),
        venueId: str(r, 'venue_id'),
        venue: str(r, 'venue'),
        homeId,
        homeTeam: str(r, 'home_team'),
        homeDivision: str(r, 'home_division'),
        homeConference: str(r, 'home_conference'),
        homePoints: num(r, 'home_points'),
        awayId,
        awayTeam: str(r, 'away_team'),
        awayDivision: str(r, 'away_division'),
        awayConference: str(r, 'away_conference'),
        awayPoints: num(r, 'away_points'),
        notes: str(r, 'notes'),
        bowlName: str(r, 'playoff_bowl_name'),
      };
    },
  } satisfies SdvTag<SdvCfbGame>,
  mbb_schedules: cbbTag('espn_mens_college_basketball_schedules', 'mbb'),
  wbb_schedules: cbbTag('espn_womens_college_basketball_schedules', 'wbb'),
} as const;

function cbbTag(tag: string, prefix: string): SdvTag<SdvCbbGame> {
  return {
    asset: (season) => ({ base: SDV_BASE, tag, file: `${prefix}_schedule_${season + 1}.csv` }),
    map: (r, season) => {
      const gameId = str(r, 'game_id') ?? str(r, 'id');
      const homeId = str(r, 'home_id');
      const awayId = str(r, 'away_id');
      if (!gameId || !homeId || !awayId) return null;
      return {
        gameId,
        season,
        seasonType: num(r, 'season_type'),
        date: str(r, 'date') ?? str(r, 'start_date'),
        neutralSite: bool(r, 'neutral_site'),
        venueId: str(r, 'venue_id'),
        venueName: str(r, 'venue_full_name'),
        venueCity: str(r, 'venue_address_city'),
        venueState: str(r, 'venue_address_state'),
        notesHeadline: str(r, 'notes_headline'),
        homeId,
        homeLocation: str(r, 'home_location'),
        homeConferenceId: str(r, 'home_conference_id'),
        homeScore: num(r, 'home_score'),
        awayId,
        awayLocation: str(r, 'away_location'),
        awayConferenceId: str(r, 'away_conference_id'),
        awayScore: num(r, 'away_score'),
        groupsId: str(r, 'groups_id'),
      };
    },
  };
}

export type SdvTagName = keyof typeof SDV_TAGS;
export type SdvRow<K extends SdvTagName> = ReturnType<(typeof SDV_TAGS)[K]['map']> & object;

/** Parse one tag's CSV text (or stream) into typed rows. Exposed for fixture tests. */
export async function parseSdv<K extends SdvTagName>(
  tag: K,
  season: number,
  source: Parameters<typeof readCsv>[0],
): Promise<Array<SdvRow<K>>> {
  const out: Array<SdvRow<K>> = [];
  for (const r of await collectCsv(source)) {
    const row = (SDV_TAGS[tag] as SdvTag<unknown>).map(r, season);
    if (row) out.push(row as SdvRow<K>);
  }
  return out;
}

/** Download (cached by ETag) and read one season of a tag. */
export async function readSdv<K extends SdvTagName>(
  tag: K,
  season: number,
  opts: { log?: (s: string) => void; force?: boolean } = {},
): Promise<Array<SdvRow<K>>> {
  const ref = SDV_TAGS[tag].asset(season);
  const { path: file } = await fetchAsset(ref, {
    cacheDir: path.join(SDV_CACHE, ref.tag),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.force ? { force: true } : {}),
  });
  return parseSdv(tag, season, openAsset(file));
}
