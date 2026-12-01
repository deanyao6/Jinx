/**
 * College football detail and Relive from ESPN's summary, for logged games only (SPEC 4.7).
 *
 *   npx tsx ingest/src/ncaaf/detail.ts --events 401628566,401635568   # specific games
 *   npx tsx ingest/src/ncaaf/detail.ts --queue [--limit 100]          # drain detail_queue (daily)
 *   npx tsx ingest/src/ncaaf/detail.ts --attended [--rebuild]         # every attended final without detail
 *
 * One summary request per game. It writes the box-score appearances with their lines, the
 * scoring plays with kind and scorer, the crowd, the moments, the pledge lock (first score or
 * the end of the first quarter) and the exact end, then the Relive story on ESPN's own win
 * probability line where the summary has one (about 2016 on) and on the state model otherwise.
 *
 * The schedule pass owns the postseason name, the ranks and the seeds: this pass reads them
 * from the game row for the moments (an upset needs the rank) and never writes them back.
 * A game whose scoring list does not add up to its final (ncaafDetailProblems) keeps its
 * score, its box score and its game-level moments, and gets no timeline and no story.
 */
import {
  NCAAF_PROVIDER,
  buildNcaafStory,
  detectNcaafMoments,
  ncaafDetailProblems,
  parseNcaafSummary,
  resolveStepScorers,
  selectAll,
  upsertGameDetail,
  writeRelive,
  type CanonicalGameDetail,
  type GameStatus,
  type GameWriteContext,
  type NcaafGame,
  type NcaafRound,
  type NcaafSummary,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { createDb, loadTeamMap, loadVenueMaps, type Db } from '../db.js';

interface GameRow {
  id: string;
  provider_game_id: string;
  season: number;
  season_label: string | null;
  game_type: string;
  scheduled_start: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  is_neutral_site: boolean;
  venue_id: string | null;
  attendance: number | null;
  final_at: string | null;
  detail_ingested_at: string | null;
  postseason_note: string | null;
  postseason_round: string | null;
  home_rank: number | null;
  away_rank: number | null;
  home: { name: string; nickname: string | null; provider_team_id: string } | null;
  away: { name: string; nickname: string | null; provider_team_id: string } | null;
  prob: { home_win_prob: number } | null;
}

const COLUMNS =
  'id, provider_game_id, season, season_label, game_type, scheduled_start, status, home_score, away_score, is_neutral_site, venue_id, attendance, final_at, detail_ingested_at, postseason_note, postseason_round, home_rank, away_rank, home:home_team_id(name, nickname, provider_team_id), away:away_team_id(name, nickname, provider_team_id), prob:game_win_prob(home_win_prob)';

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : null;
}

async function targets(db: Db): Promise<GameRow[]> {
  const events = arg('events')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (events?.length) {
    return selectAll<GameRow>(db, 'games', COLUMNS, (q) =>
      q.eq('provider', NCAAF_PROVIDER).in('provider_game_id', events),
    );
  }
  if (process.argv.includes('--queue')) {
    const { data, error } = await db.rpc('detail_queue_pending', {
      p_provider: NCAAF_PROVIDER,
      p_limit: Number(arg('limit') ?? 100),
    });
    if (error) throw new Error(`detail_queue_pending: ${error.message}`);
    const ids = ((data ?? []) as { game_id: string }[]).map((r) => r.game_id);
    if (ids.length === 0) return [];
    return selectAll<GameRow>(db, 'games', COLUMNS, (q) => q.in('id', ids));
  }
  // Attended finals, through the relation so PostgREST filters on the server (trap 4).
  const { data, error } = await db
    .from('attendances')
    .select(`game_id, games!inner(${COLUMNS})`)
    .eq('games.provider', NCAAF_PROVIDER)
    .eq('games.status', 'final')
    .limit(1000);
  if (error) throw new Error(`attendances: ${error.message}`);
  const byId = new Map<string, GameRow>();
  for (const row of (data ?? []) as unknown as { games: GameRow }[])
    byId.set(row.games.id, row.games);
  const rebuild = process.argv.includes('--rebuild');
  return [...byId.values()].filter((g) => rebuild || g.detail_ingested_at == null);
}

/**
 * The schedule half of the detail, from the game row. It carries none of the six schedule-owned
 * fields, so the detail write leaves them as they are; `ranked` adds the ranks back for the
 * moment detectors only.
 */
export function scheduleGame(g: GameRow): NcaafGame {
  if (!g.home || !g.away) throw new Error(`game ${g.provider_game_id} has no teams`);
  return {
    provider: NCAAF_PROVIDER,
    providerGameId: g.provider_game_id,
    sport: 'ncaaf',
    season: g.season,
    seasonLabel: g.season_label ?? String(g.season),
    gameType: g.game_type === 'postseason' ? 'postseason' : 'regular',
    scheduledStart: new Date(g.scheduled_start).toISOString(),
    // The venue row is already resolved: keep it, whatever the summary calls the building.
    providerVenueId: g.venue_id ? `venue:${g.venue_id}` : null,
    venueName: null,
    homeProviderTeamId: g.home.provider_team_id,
    awayProviderTeamId: g.away.provider_team_id,
    status: g.status as GameStatus,
    homeScore: g.home_score,
    awayScore: g.away_score,
    isTie: false,
    doubleheaderNumber: null,
    rescheduledFromProviderGameId: null,
    rescheduledToProviderGameId: null,
    isNeutralSite: g.is_neutral_site,
    finalAt: g.final_at,
    attendance: g.attendance,
  };
}

export function ranked(detail: CanonicalGameDetail, g: GameRow): CanonicalGameDetail {
  return {
    ...detail,
    homeRank: g.home_rank,
    awayRank: g.away_rank,
    postseasonRound: g.postseason_round as NcaafRound | null,
    postseasonNote: g.postseason_note,
  };
}

async function main(): Promise<void> {
  const db = createDb();
  const client = espnCollege();
  const ctx: GameWriteContext = {
    teamMap: await loadTeamMap(db, NCAAF_PROVIDER),
    venueMaps: await loadVenueMaps(db),
    venueLookup: 'ncaaf',
  };
  const games = await targets(db);
  if (games.length === 0) {
    console.log('nothing to do');
    return;
  }
  let done = 0;
  for (const g of games) {
    try {
      const summary = await client.summary<NcaafSummary>('ncaaf', g.provider_game_id);
      const detail = parseNcaafSummary(summary, scheduleGame(g));
      const problems = ncaafDetailProblems(detail);
      const r = await upsertGameDetail(db, detail, ctx, (d) => detectNcaafMoments(ranked(d, g)));
      const head = `${g.provider_game_id}: ${detail.awayScore}-${detail.homeScore}; ${r.appearances} appearances, ${r.timeline} scores, ${r.events} moments`;
      if (detail.status !== 'final') {
        console.log(`${head}; not final, detail only`);
      } else if (problems.length > 0) {
        console.log(`${head}; NO STORY: ${problems.join('; ')}`);
      } else {
        const story = buildNcaafStory(
          detail,
          summary,
          {
            homeName: g.home?.nickname ?? g.home?.name ?? 'Home',
            awayName: g.away?.nickname ?? g.away?.name ?? 'Away',
          },
          g.prob?.home_win_prob != null ? Number(g.prob.home_win_prob) : null,
        );
        if (story) {
          const rows = await resolveStepScorers(db, NCAAF_PROVIDER, story.steps);
          await writeRelive(db, r.gameId, story.points, rows);
          console.log(
            `${head}; ${story.points.length} points (${story.method}), ${story.steps.length} steps`,
          );
        } else console.log(`${head}; no story`);
      }
      done += 1;
    } catch (err) {
      console.error(`${g.provider_game_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (process.argv.includes('--queue')) {
    const { data } = await db.rpc('detail_queue_settle', {});
    console.log(`queue settled: ${String(data ?? 0)} row(s)`);
  }
  console.log(`done: ${done} of ${games.length}`);
  if (done < games.length) process.exitCode = 1;
}

const isEntrypoint = process.argv[1] != null && /[\\/]detail\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
