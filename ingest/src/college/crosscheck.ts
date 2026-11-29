/**
 * Cross-check conference membership (seed/college_team_seasons.json, from ESPN's core API)
 * against sportsdataverse, an independent read (session F, step 4).
 *
 *   npx tsx ingest/src/college/crosscheck.ts [--from 2002] [--to 2025]
 *
 * Football: each team's division and conference per season from cfb_schedules (CFBD's names),
 * compared by division exactly and by conference through a name map built from the seasons
 * that agree. Basketball: each team's ESPN conference group id per season from the schedules'
 * `home_conference_id` / `away_conference_id`, compared to the group ids the core API listed.
 * Prints per-season agreement and every disagreement; exits non-zero below 98% agreement.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ConferenceRow, TeamSeasonsFile } from './reference.js';
import { readSdv } from './sdv.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const arg = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};

/** The most frequent value per key. */
function mode<K, V>(pairs: Array<[K, V]>): Map<K, V> {
  const counts = new Map<K, Map<V, number>>();
  for (const [k, v] of pairs) {
    const m = counts.get(k) ?? new Map<V, number>();
    m.set(v, (m.get(v) ?? 0) + 1);
    counts.set(k, m);
  }
  return new Map([...counts].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0]![0]]));
}

async function main() {
  const from = arg('from', 2002);
  const to = arg('to', 2025);
  const seasons = JSON.parse(
    await readFile(path.join(REPO, 'seed/college_team_seasons.json'), 'utf8'),
  ) as TeamSeasonsFile;
  const conferences = JSON.parse(
    await readFile(path.join(REPO, 'seed/college_conferences.json'), 'utf8'),
  ) as ConferenceRow[];
  const groupsOf = new Map(conferences.map((c) => [c.key, c.provider_ids]));
  let checked = 0;
  let agreed = 0;
  const report: string[] = [];

  // Football: divisions exactly; conferences through a learned CFBD-name -> key map.
  const nameVotes: Array<[string, string]> = [];
  const football: Array<{
    season: number;
    id: string;
    level: string;
    conf: string | null;
    sdvDiv: string | null;
    sdvConf: string | null;
  }> = [];
  for (let season = Math.max(from, 2002); season <= to; season++) {
    const rows = await readSdv('cfb_schedules', season);
    const div = mode<string, string>(
      rows.flatMap((g) => [
        [g.homeId, g.homeDivision ?? ''] as [string, string],
        [g.awayId, g.awayDivision ?? ''] as [string, string],
      ]),
    );
    const conf = mode<string, string>(
      rows.flatMap((g) => [
        [g.homeId, g.homeConference ?? ''] as [string, string],
        [g.awayId, g.awayConference ?? ''] as [string, string],
      ]),
    );
    for (const [id, key, level] of seasons['ncaaf']?.[String(season)] ?? []) {
      football.push({
        season,
        id,
        level,
        conf: key,
        sdvDiv: div.get(id) || null,
        sdvConf: conf.get(id) || null,
      });
      if (key && conf.get(id)) nameVotes.push([conf.get(id)!, key]);
    }
  }
  const nameMap = mode(nameVotes);
  const perSeason = new Map<number, [number, number]>();
  for (const f of football) {
    if (!f.sdvDiv) continue; // a team that played no game in the file: nothing to compare
    const divOk = f.sdvDiv === f.level;
    const confOk =
      f.conf === null
        ? /independent/i.test(f.sdvConf ?? '') || !f.sdvConf
        : nameMap.get(f.sdvConf ?? '') === f.conf;
    const ok = divOk && confOk;
    checked++;
    if (ok) agreed++;
    const s = perSeason.get(f.season) ?? [0, 0];
    perSeason.set(f.season, [s[0] + (ok ? 1 : 0), s[1] + 1]);
    if (!ok)
      report.push(
        `ncaaf ${f.season} team ${f.id}: ESPN ${f.level}/${f.conf ?? 'independent'}, sdv ${f.sdvDiv}/${f.sdvConf}`,
      );
  }
  console.log(
    'ncaaf per season:',
    [...perSeason].map(([s, [a, n]]) => `${s} ${a}/${n}`).join(', '),
  );

  // Basketball: conference group ids per team per season.
  for (const [sport, tag] of [
    ['ncaamb', 'mbb_schedules'],
    ['ncaawb', 'wbb_schedules'],
  ] as const) {
    const per = new Map<number, [number, number]>();
    for (let season = Math.max(from, 2004); season <= to; season++) {
      let rows;
      try {
        rows = await readSdv(tag, season);
      } catch (e) {
        console.log(`${sport} ${season}: ${(e as Error).message}`);
        continue;
      }
      const conf = mode<string, string>(
        rows.flatMap((g) => [
          [g.homeId, g.homeConferenceId ?? ''] as [string, string],
          [g.awayId, g.awayConferenceId ?? ''] as [string, string],
        ]),
      );
      for (const [id, key] of seasons[sport]?.[String(season)] ?? []) {
        const got = conf.get(id);
        if (!got) continue;
        const want = key ? (groupsOf.get(key)?.[sport] ?? []) : [];
        const ok = key ? want.includes(got) : !rows.length || ['43', ''].includes(got);
        checked++;
        if (ok) agreed++;
        const s = per.get(season) ?? [0, 0];
        per.set(season, [s[0] + (ok ? 1 : 0), s[1] + 1]);
        if (!ok)
          report.push(
            `${sport} ${season} team ${id}: ESPN core ${key ?? 'independent'} (${want.join('/') || '-'}), sdv group ${got}`,
          );
      }
    }
    console.log(`${sport} per season:`, [...per].map(([s, [a, n]]) => `${s} ${a}/${n}`).join(', '));
  }

  for (const line of report.slice(0, Number(process.env.SHOW ?? 80))) console.log('  ' + line);
  if (report.length > 80) console.log(`  ... and ${report.length - 80} more`);
  const pct = (100 * agreed) / Math.max(1, checked);
  console.log(
    `agreement ${agreed}/${checked} = ${pct.toFixed(2)}%; football CFBD names mapped: ${nameMap.size}`,
  );
  if (pct < 98) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
