/**
 * College basketball Relive: game_wp_timeline and game_story_steps for attended games with
 * detail (SPEC 4.3b, 6.19), in the game's format (core providers/ncaab/relive.ts).
 *
 *   node --import tsx ingest/src/ncaab/relive.ts --sport ncaamb --attended [--limit 300]
 *   node --import tsx ingest/src/ncaab/relive.ts --sport ncaawb --events 401746004,401757006
 *
 * The line is ESPN's where the summary carries one (cached for good), else the state model.
 */
import {
  NCAAB_SPORTS,
  buildNcaabRelive,
  formatFor,
  regulationPeriods,
  reliveTargets,
  writeRelive,
  type EspnSummary,
  type NcaabSport,
  type ReliveTarget,
  type ScoringEvent,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { createDb, selectAll, type Db } from '../db.js';

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

interface TimelineRow {
  seq: number;
  occurred_at: string | null;
  period: number;
  clock: string | null;
  home_score: number;
  away_score: number;
  scoring_side: 'home' | 'away';
  description: string;
  kind: string | null;
  scorer_player_id: string | null;
  scorer_name: string | null;
}

async function timeline(
  db: Db,
  gameId: string,
): Promise<(ScoringEvent & { playerId: string | null })[]> {
  const rows = await selectAll<TimelineRow>(
    db,
    'game_scoring_timeline',
    'seq, occurred_at, period, clock, home_score, away_score, scoring_side, description, kind, scorer_player_id, scorer_name',
    { filter: (q) => q.eq('game_id', gameId), order: ['game_id', 'seq'] },
  );
  return rows.map((r) => ({
    seq: r.seq,
    occurredAt: r.occurred_at,
    period: r.period,
    half: null,
    clock: r.clock,
    homeScore: r.home_score,
    awayScore: r.away_score,
    scoringSide: r.scoring_side,
    description: r.description,
    ...(r.kind ? { kind: r.kind as NonNullable<ScoringEvent['kind']> } : {}),
    scorerProviderId: null,
    scorerName: r.scorer_name,
    playerId: r.scorer_player_id,
  }));
}

async function homePrior(db: Db, gameId: string): Promise<number> {
  const { data } = await db
    .from('game_win_prob')
    .select('home_win_prob')
    .eq('game_id', gameId)
    .maybeSingle();
  const n = Number((data as { home_win_prob: number | string } | null)?.home_win_prob);
  return Number.isFinite(n) && n > 0 && n < 1 ? n : 0.5;
}

async function eventTargets(db: Db, sport: NcaabSport, ids: string[]): Promise<ReliveTarget[]> {
  const rows = await selectAll<{
    id: string;
    provider_game_id: string;
    season: number;
    home_score: number | null;
    away_score: number | null;
    home: { name: string } | null;
    away: { name: string } | null;
  }>(
    db,
    'games',
    'id, provider_game_id, season, home_score, away_score, home:home_team_id(name), away:away_team_id(name)',
    (q) => q.eq('provider', `espn_${sport}`).in('provider_game_id', ids).order('id'),
  );
  return rows.map((r) => ({
    game_id: r.id,
    provider_game_id: r.provider_game_id,
    season: r.season,
    home_score: r.home_score,
    away_score: r.away_score,
    home_name: r.home?.name ?? 'Home',
    away_name: r.away?.name ?? 'Away',
  }));
}

async function main(): Promise<void> {
  const sport = arg('sport') as NcaabSport | null;
  if (!sport || !(NCAAB_SPORTS as readonly string[]).includes(sport))
    throw new Error('--sport ncaamb or ncaawb');
  const db = createDb();
  const events = (arg('events') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const targets = events.length
    ? await eventTargets(db, sport, events)
    : process.argv.includes('--attended')
      ? // reliveTargets' type names the pro providers; the SQL takes any provider.
        await reliveTargets(db, `espn_${sport}` as 'nba', Number(arg('limit') ?? '300'))
      : [];
  if (targets.length === 0) {
    console.log('nothing to do');
    return;
  }
  const client = espnCollege();
  for (const t of targets) {
    const rows = await timeline(db, t.game_id);
    if (rows.length === 0) {
      console.log(`${t.provider_game_id}: skipped (no scoring timeline: run detail first)`);
      continue;
    }
    const last = rows[rows.length - 1]!;
    const final = {
      awayScore: t.away_score ?? last.awayScore,
      homeScore: t.home_score ?? last.homeScore,
      awayName: t.away_name,
      homeName: t.home_name,
    };
    const summary = await client
      .summary<EspnSummary>(sport, t.provider_game_id, Number.POSITIVE_INFINITY)
      .catch(() => null);
    const format = formatFor(sport, regulationPeriods(sport, t.season));
    const { points, steps, source } = buildNcaabRelive(
      rows,
      final,
      format,
      summary,
      await homePrior(db, t.game_id),
    );
    // A step built from a scoring row carries that row's scorer; pregame and final name nobody.
    const withIds = steps.map((s) => {
      const row = s.scorerName
        ? rows.find(
            (r) =>
              r.homeScore === s.homeScore &&
              r.awayScore === s.awayScore &&
              r.scorerName === s.scorerName,
          )
        : undefined;
      return { ...s, scorerPlayerId: row?.playerId ?? null };
    });
    await writeRelive(db, t.game_id, points, withIds);
    console.log(
      `${t.provider_game_id}: ${source} line, ${points.length} points, ${withIds.length} steps (${t.away_name} ${final.awayScore}, ${t.home_name} ${final.homeScore})`,
    );
  }
}

const isEntrypoint = process.argv[1] != null && /[\\/]ncaab[\\/]relive\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
