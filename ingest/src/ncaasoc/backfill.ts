/**
 * Men's and women's college soccer schedules and results (session C, 03_soccer.md).
 *
 *   npx tsx ingest/src/ncaasoc/backfill.ts --sport ncaaws --from 2016 --to 2026   # history
 *   npx tsx ingest/src/ncaasoc/backfill.ts --sport ncaams --recent 3              # the daily job
 *   node scripts/ncaasoc-local.mjs --from 2016 --to 2026 --max-mb 398             # both, into local, stopping before 398 MB
 *
 * One ESPN board a day (a range answers 400), cached for good once a week old. Coverage is real
 * from 2025 only (docs/verification.md: about a quarter of the matches before, though every
 * College Cup is whole); the thin seasons are loaded because each match in them is real and
 * they warm the Elo. ESPN names the venue on the board from 2026 only (about 1% of 2025's
 * matches, none before), and the summary of a match without one has none either (0 of 5,313
 * 2025 summaries, read 2026-11-30), so such a match is left without a venue rather than given
 * its home side's field: nothing says it was played there. The College Cup's rounds, seeds and neutral sites come from
 * seed/college_cup_{year}.json. An opponent the seed lacks gets an inactive team row. Finals in
 * the last `--settle-days` (default 14) go through process_game_final, so records and Going
 * entries move; history has nobody waiting on it. Never fetches detail: there is none.
 */
import { execFileSync } from 'node:child_process';

import { COLLEGE_SOCCER_PROVIDER, type CollegeSoccerSport } from '@jinx/core';

import {
  createDb,
  getProgress,
  loadTeamMap,
  loadVenueMaps,
  setProgress,
  upsertRows,
} from '../db.js';
import { upsertGames } from '../games.js';
import { readSeason, seasonDays } from './boards.js';
import { readCupFile } from './college_cup.js';
import { cupMap } from './cup.js';
import { espnSoccer, soccerSport } from './espn.js';
import { missingTeams, outsideTeamRow, planGames, uniqueAbbreviations } from './plan.js';
import { divisionOneTeams } from './teams.js';

const FIRST_SEASON = 2016;

/**
 * `--max-mb N` stops the load before the database passes N megabytes (session I's ceiling for the
 * college load on local). It reads the size with psql through SUPABASE_DB_URL, which
 * scripts/ncaasoc-local.mjs sets; without that URL the flag refuses to run rather than guess.
 */
function databaseMb(): number {
  const url = process.env['SUPABASE_DB_URL'];
  if (!url) throw new Error('--max-mb needs SUPABASE_DB_URL (scripts/ncaasoc-local.mjs sets it)');
  const out = execFileSync('psql', [url, '-Atc', 'select pg_database_size(current_database())'], {
    encoding: 'utf8',
  });
  return Number(out.trim()) / 1024 / 1024;
}

function checkSize(maxMb: number | null, where: string): void {
  if (maxMb == null) return;
  const mb = databaseMb();
  if (mb >= maxMb)
    throw new Error(
      `Stopped at ${where}: the database is ${mb.toFixed(1)} MB, the ceiling ${maxMb} MB`,
    );
  console.log(`size ${mb.toFixed(1)} MB of ${maxMb} (${where})`);
}
const DAY = 86_400_000;

function num(name: string): number | null {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return null;
  const v = Number(process.argv[i + 1]);
  if (!Number.isInteger(v)) throw new Error(`--${name} needs a whole number`);
  return v;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The season a day belongs to: the spring of 2021 is the 2020 season. */
function seasonOfDay(ms: number): number {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  if (y === 2021 && d.getUTCMonth() < 6) return 2020;
  return y;
}

async function run(sport: CollegeSoccerSport) {
  const db = createDb();
  const client = espnSoccer();
  const provider = COLLEGE_SOCCER_PROVIDER[sport];
  const di = divisionOneTeams(sport);
  const force = process.argv.includes('--force');
  const settleDays = num('settle-days') ?? 14;
  const recent = num('recent');
  const maxMb = num('max-mb');
  checkSize(maxMb, 'the start');
  const nowMs = Date.now();

  // Which seasons, and which days of them: the whole season, or the daily job's window.
  const plan: { season: number; days?: string[] }[] = [];
  if (recent != null) {
    const ahead = num('ahead') ?? 7;
    const days: string[] = [];
    for (let t = nowMs - recent * DAY; t <= nowMs + ahead * DAY; t += DAY)
      days.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, ''));
    for (const season of new Set(
      days.map((d) => seasonOfDay(Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`))),
    ))
      plan.push({ season, days: days.filter((d) => seasonDays(season).includes(d)) });
  } else {
    const from = num('from') ?? FIRST_SEASON;
    const to = num('to') ?? new Date(nowMs).getUTCFullYear();
    if (from < FIRST_SEASON || to > new Date(nowMs).getUTCFullYear() || from > to)
      throw new Error(`--from and --to must lie in ${FIRST_SEASON} to this year`);
    for (let s = from; s <= to; s++) plan.push({ season: s });
  }

  let teamMap = await loadTeamMap(db, provider);
  const venueMaps = await loadVenueMaps(db);
  for (const { season, days } of plan) {
    const key = `${sport}-${season}`;
    const current = season >= seasonOfDay(nowMs);
    if (
      !days &&
      !force &&
      !current &&
      (await getProgress(db, 'ncaasoc_schedule', key)) === 'done'
    ) {
      console.log(`${key}: done, skipped (--force reloads)`);
      continue;
    }
    await setProgress(db, 'ncaasoc_schedule', key, 'running');
    try {
      const events = await readSeason(client, sport, season, (id) => di.has(id), {
        nowMs,
        ...(days ? { days } : {}),
        log: console.log,
      });

      const add = missingTeams(events, new Set(teamMap.keys())).filter(
        (t) => !/^TBD\b/.test(t.name),
      );
      if (add.length) {
        const { data, error } = await db
          .from('teams')
          .select('abbreviation')
          .eq('sport_id', sport)
          .limit(5000);
        if (error) throw new Error(`teams: ${error.message}`);
        const taken = new Set(
          ((data ?? []) as { abbreviation: string }[]).map((t) => t.abbreviation),
        );
        await upsertRows(
          db,
          'teams',
          uniqueAbbreviations(add, taken).map((t) => outsideTeamRow(sport, t)),
          'provider,provider_team_id',
        );
        teamMap = await loadTeamMap(db, provider);
      }

      const cup = cupMap(readCupFile(season)?.[sport]);
      const games = planGames(sport, events, cup);
      for (let i = 0; i < games.length; i += 500) {
        checkSize(maxMb, `${key}, before rows ${i} to ${i + 499}`);
        await upsertGames(db, games.slice(i, i + 500), {
          teamMap,
          venueMaps,
          venueLookup: sport,
        });
      }

      // Recent finals refresh records and flip Going entries.
      let settled = 0;
      for (const g of games) {
        if (g.status !== 'final' || Date.parse(g.scheduledStart) < nowMs - settleDays * DAY)
          continue;
        const { data, error } = await db
          .from('games')
          .select('id')
          .eq('provider', provider)
          .eq('provider_game_id', g.providerGameId)
          .single();
        if (error || !data) throw new Error(error?.message ?? `missing ${g.providerGameId}`);
        const { error: rpc } = await db.rpc('process_game_final', {
          p_game_id: (data as { id: string }).id,
        });
        if (rpc) throw new Error(rpc.message);
        settled++;
      }

      const unmapped = new Map<string, number>();
      for (const g of games) {
        const id = g.providerVenueId?.slice(5);
        if (id && !venueMaps.byEspnSoccerVenueId.has(id))
          unmapped.set(id, (unmapped.get(id) ?? 0) + 1);
      }
      const report = {
        matches: games.length,
        finals: games.filter((g) => g.status === 'final').length,
        draws: games.filter((g) => g.isTie).length,
        shootouts: games.filter((g) => g.decisionMethod === 'shootout').length,
        college_cup: games.filter((g) => g.gameType === 'postseason').length,
        without_venue: games.filter((g) => !g.providerVenueId).length,
        unmapped_venue_ids: [...unmapped.keys()].slice(0, 20),
        outside_teams_added: add.length,
        settled,
        requests: client.requests,
      };
      if (!days) await setProgress(db, 'ncaasoc_schedule', key, 'done', report);
      console.log(`${key}: ${JSON.stringify(report)}`);
    } catch (e) {
      await setProgress(db, 'ncaasoc_schedule', key, 'failed', { error: String(e) });
      throw e;
    }
  }
}

const sports = arg('sport') ? [soccerSport(arg('sport'))] : (['ncaams', 'ncaaws'] as const);
(async () => {
  for (const s of sports) await run(s);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
