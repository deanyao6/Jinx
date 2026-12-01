/**
 * College basketball detail (box score, scoring timeline, plays, moments) from ESPN's summary,
 * for logged games only (SPEC 4.7):
 *
 *   node --import tsx ingest/src/ncaab/detail.ts --sport ncaamb --events 401025813,401745972
 *   node --import tsx ingest/src/ncaab/detail.ts --sport ncaawb --pending [--limit 200]
 *
 * The game itself is rebuilt from that day's ESPN Division I board, so a history game gains
 * what the bulk file lacks (ranks and seeds before 2022), then the summary is parsed in the
 * season's format (core parseNcaabSummaryDetail). A game played in a format the season table
 * does not allow is reported and skipped, never written. Past boards and summaries are cached.
 */
import {
  NCAAB_SPORTS,
  PeriodsContradiction,
  ncaabEventToGame,
  parseNcaabSummaryDetail,
  type CanonicalGame,
  type NcaabEspnSummary,
  type NcaabSport,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { createDb, loadTeamMap, loadVenueMaps, selectAll, type Db } from '../db.js';
import { upsertGameDetail } from '../games.js';

const FOREVER = Number.POSITIVE_INFINITY;

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

/** ESPN's board keys a day by the Eastern date. */
export const easternYmd = (iso: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
    .format(new Date(iso))
    .replace(/-/g, '');

async function pendingIds(db: Db, sport: NcaabSport, limit: number): Promise<string[]> {
  const { data, error } = await db.rpc('games_needing_detail', {
    p_provider: `espn_${sport}`,
    p_limit: limit,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as { provider_game_id: string }[]).map((r) => r.provider_game_id);
}

async function main(): Promise<void> {
  const sport = arg('sport') as NcaabSport | null;
  if (!sport || !(NCAAB_SPORTS as readonly string[]).includes(sport))
    throw new Error('--sport ncaamb or ncaawb');
  const db = createDb();
  const provider = `espn_${sport}`;
  const ids = process.argv.includes('--pending')
    ? await pendingIds(db, sport, Number(arg('limit') ?? '200'))
    : (arg('events') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  if (ids.length === 0) {
    console.log('nothing to do');
    return;
  }
  const rows = await selectAll<{ provider_game_id: string; scheduled_start: string }>(
    db,
    'games',
    'provider_game_id, scheduled_start',
    (q) => q.eq('provider', provider).in('provider_game_id', ids).order('provider_game_id'),
  );
  const start = new Map(rows.map((r) => [r.provider_game_id, r.scheduled_start]));
  const conferences = await selectAll<{ name: string; short_name: string | null }>(
    db,
    'conferences',
    'name, short_name',
    (q) => q.order('name'),
  );
  const conferenceNames = conferences.flatMap((c) => [c.name, c.short_name ?? ''].filter(Boolean));
  const ctx = {
    teamMap: await loadTeamMap(db, provider),
    venueMaps: await loadVenueMaps(db),
    venueLookup: sport,
  };
  const client = espnCollege();
  const today = easternYmd(new Date().toISOString());
  let failed = 0;
  for (const id of ids) {
    const when = start.get(id);
    if (!when) {
      console.log(`${id}: skipped (not a loaded ${sport} game; run the backfill first)`);
      continue;
    }
    const day = easternYmd(when);
    const ttl = day < today ? FOREVER : 0;
    const board = await client.scoreboard(sport, day, ttl);
    const event = board.events.find((e) => e.id === id);
    if (!event) {
      console.log(`${id}: skipped (not on ESPN's Division I board for ${day})`);
      continue;
    }
    const game: CanonicalGame = ncaabEventToGame(sport, event, { conferenceNames });
    if (game.status !== 'final') {
      console.log(`${id}: skipped (${game.status})`);
      continue;
    }
    const summary = await client.summary<NcaabEspnSummary>(sport, id, ttl);
    try {
      const { detail, verdict } = parseNcaabSummaryDetail(summary, game);
      const r = await upsertGameDetail(db, detail, ctx);
      const plays = detail.plays.sport === sport ? detail.plays.items.length : 0;
      console.log(
        `${id}: ${detail.awayScore}-${detail.homeScore}, ${detail.inningsOrPeriods} periods; ${r.appearances} appearances, ${r.timeline} scoring plays, ${plays} plays, ${r.events} moments, attendance ${detail.attendance ?? '?'}, ${detail.durationMinutes ?? '?'} min, wall clock ${detail.timestampsReliable ? 'trusted' : 'not trusted'}, format ${verdict}`,
      );
    } catch (err) {
      if (!(err instanceof PeriodsContradiction)) throw err;
      failed += 1;
      console.log(`${id}: refused, ${err.message}`);
    }
  }
  if (failed > 0) process.exitCode = 2;
}

const isEntrypoint = process.argv[1] != null && /[\\/]ncaab[\\/]detail\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
