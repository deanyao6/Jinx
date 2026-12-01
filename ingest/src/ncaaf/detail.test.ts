/**
 * The detail write path against an in-memory double: what rows each table would receive for a
 * real game. It cannot prove a constraint or a policy (pgTAP and the one batched database run
 * do that); it proves the column names, the key sets and the counts before that run.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import {
  buildNcaafStory,
  detectNcaafMoments,
  parseNcaafSummary,
  resolveStepScorers,
  upsertGameDetail,
  writeRelive,
  type GameWriteContext,
  type MinimalDb,
  type NcaafSummary,
} from '@jinx/core';

import { ranked, scheduleGame } from './detail.js';

type Row = Record<string, unknown>;

/** Tables as arrays; upsert by its conflict columns; filters by equality and `in`. */
function memoryDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = { ...seed };
  const writes: { table: string; op: string; rows: Row[] }[] = [];
  let nextId = 1;
  const builder = (table: string, mode: 'select' | 'delete') => {
    const filters: ((r: Row) => boolean)[] = [];
    const run = () => {
      const rows = (tables[table] ??= []);
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === 'delete') {
        tables[table] = rows.filter((r) => !hit.includes(r));
        writes.push({ table, op: 'delete', rows: hit });
        return { data: [], error: null };
      }
      return { data: hit, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      limit: () => b,
      order: () => b,
      range: () => b,
      single: () => Promise.resolve({ data: run().data[0] ?? null, error: null }),
      maybeSingle: () => Promise.resolve({ data: run().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return b;
  };
  const db = {
    from: (table: string) => ({
      select: () => builder(table, 'select'),
      delete: () => builder(table, 'delete'),
      insert: (rows: Row[]) => {
        (tables[table] ??= []).push(...rows);
        writes.push({ table, op: 'insert', rows });
        return Promise.resolve({ data: null, error: null });
      },
      upsert: (rows: Row[], opts?: { onConflict?: string }) => {
        const keys = (opts?.onConflict ?? 'id').split(',');
        const all = (tables[table] ??= []);
        for (const row of rows) {
          const old = all.find((r) => keys.every((k) => r[k] === row[k]));
          if (old) Object.assign(old, row);
          else all.push({ id: `${table}-${nextId++}`, ...row });
        }
        writes.push({ table, op: 'upsert', rows });
        return Promise.resolve({ data: null, error: null });
      },
      update: (patch: Row) => {
        const b = builder(table, 'select') as { eq: (c: string, v: unknown) => unknown };
        writes.push({ table, op: 'update', rows: [patch] });
        return b;
      },
    }),
    rpc: (fn: string, args?: Row) => {
      writes.push({ table: `rpc:${fn}`, op: 'rpc', rows: [args ?? {}] });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { db: db as unknown as MinimalDb, tables, writes };
}

const summary = JSON.parse(
  readFileSync(
    new URL('../../fixtures/ncaaf/summary-401635568-2024-comeback-miami-cal.json', import.meta.url),
    'utf8',
  ),
) as NcaafSummary;

/** The game row as the schedule pass left it: Miami ranked eighth, Cal unranked. */
const gameRow = {
  id: 'game-1',
  provider: 'espn_ncaaf',
  provider_game_id: '401635568',
  season: 2024,
  season_label: '2024',
  game_type: 'regular',
  scheduled_start: '2024-10-06T02:30:00+00:00',
  status: 'final',
  home_score: 38,
  away_score: 39,
  is_neutral_site: false,
  venue_id: 'venue-memorial',
  attendance: null,
  final_at: null,
  detail_ingested_at: null,
  postseason_note: null,
  postseason_round: null,
  home_rank: null,
  away_rank: 8,
  home_team_id: 'team-cal',
  away_team_id: 'team-miami',
  home: { name: 'California Golden Bears', nickname: 'California', provider_team_id: '25' },
  away: { name: 'Miami Hurricanes', nickname: 'Miami', provider_team_id: '2390' },
  prob: { home_win_prob: 0.31 },
};

const ctx: GameWriteContext = {
  teamMap: new Map([
    ['25', 'team-cal'],
    ['2390', 'team-miami'],
  ]),
  venueMaps: {
    byMlbVenueId: new Map(),
    byNflverseStadiumId: new Map(),
    byEspnVenueId: new Map(),
    byEspnSoccerVenueId: new Map(),
    byEspnFootballVenueId: new Map(),
    byAlias: new Map(),
    byKey: new Map(),
  },
  venueLookup: 'ncaaf',
};

describe('the detail pass, written to an in-memory database', () => {
  it('writes the game, the players, the lines, the timeline and the moments', async () => {
    const { db, tables, writes } = memoryDb({ games: [{ ...gameRow }] });
    const detail = parseNcaafSummary(summary, scheduleGame(gameRow));
    const r = await upsertGameDetail(db, detail, ctx, (d) =>
      detectNcaafMoments(ranked(d, gameRow)),
    );

    const game = tables['games']![0]!;
    expect(tables['games']).toHaveLength(1);
    expect(game).toMatchObject({
      id: 'game-1',
      sport_id: 'ncaaf',
      status: 'final',
      home_score: 38,
      away_score: 39,
      winner_team_id: 'team-miami',
      is_tie: false,
      venue_id: 'venue-memorial',
      attendance: 52428,
      innings_or_periods: 4,
      pledge_lock_reliable: true,
    });
    expect(game['final_at']).toMatch(/^2024-10-06T0[5-6]:/);
    expect(game['detail_ingested_at']).not.toBeNull();
    // The schedule pass owns these six: the detail write never names them, so it cannot blank them.
    const written = writes.find((w) => w.table === 'games' && w.op === 'upsert')!.rows[0]!;
    for (const col of [
      'postseason_note',
      'postseason_round',
      'home_rank',
      'away_rank',
      'home_seed',
      'away_seed',
    ])
      expect(Object.keys(written), col).not.toContain(col);
    expect(game['away_rank']).toBe(8);

    expect(r.appearances).toBe(tables['game_appearances']!.length);
    expect(r.appearances).toBeGreaterThan(50);
    expect(
      tables['players']!.every((p) => p['sport_id'] === 'ncaaf' && p['provider'] === 'espn_ncaaf'),
    ).toBe(true);
    const ward = tables['players']!.find((p) => p['full_name'] === 'Cam Ward')!;
    const line = tables['game_appearances']!.find((a) => a['player_id'] === ward['id'])!;
    expect(line).toMatchObject({ team_id: 'team-miami', good_game: true, line: { pass_yds: 437 } });

    const timeline = tables['game_scoring_timeline']!;
    expect(timeline).toHaveLength(12);
    expect(timeline[11]).toMatchObject({
      seq: 12,
      period: 4,
      clock: '0:26',
      home_score: 38,
      away_score: 39,
      scoring_side: 'away',
      kind: 'touchdown',
      scorer_name: 'Elijah Arroyo',
    });
    expect(timeline.every((t) => t['scorer_player_id'] != null)).toBe(true);

    const events = tables['game_events']!.map((e) => e['type']).sort();
    expect(events).toEqual(['comeback_21', 'late_go_ahead_score', 'pick_six']);
    expect(writes.some((w) => w.table === 'rpc:process_game_final')).toBe(true);
  });

  it('an upset needs the rank the schedule pass wrote', async () => {
    const { db, tables } = memoryDb({ games: [{ ...gameRow }] });
    const detail = parseNcaafSummary(summary, scheduleGame(gameRow));
    // Had Cal been ranked fourth and Miami unranked, Miami's win is a top-five upset.
    const flipped = { ...gameRow, home_rank: 4, away_rank: null };
    await upsertGameDetail(db, detail, ctx, (d) => detectNcaafMoments(ranked(d, flipped)));
    expect(tables['game_events']!.map((e) => e['type'])).toEqual(
      expect.arrayContaining(['upset', 'top5_upset']),
    );
  });

  it('writes the story on its line, every step on a point', async () => {
    const { db, tables } = memoryDb({ games: [{ ...gameRow }] });
    const detail = parseNcaafSummary(summary, scheduleGame(gameRow));
    await upsertGameDetail(db, detail, ctx, (d) => detectNcaafMoments(ranked(d, gameRow)));
    const story = buildNcaafStory(
      detail,
      summary,
      { homeName: 'California', awayName: 'Miami' },
      0.31,
    )!;
    const rows = await resolveStepScorers(db, 'espn_ncaaf', story.steps);
    await writeRelive(db, 'game-1', story.points, rows);
    const points = tables['game_wp_timeline']!;
    const steps = tables['game_story_steps']!;
    expect(points.length).toBe(story.points.length);
    expect(steps).toHaveLength(14);
    const seqs = new Set(points.map((p) => p['seq']));
    expect(steps.every((s) => seqs.has(s['wp_seq']))).toBe(true);
    expect(steps[12]).toMatchObject({
      scorer_name: 'Elijah Arroyo',
      kind: 'touchdown',
      label: '4th quarter',
    });
    expect(steps[12]!['scorer_player_id']).not.toBeNull();
    expect(steps[13]).toMatchObject({ label: 'Final', text: 'Miami wins 39–38.' });
  });
});
