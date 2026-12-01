/**
 * College basketball current rosters into `team_rosters`, men's and women's, for the
 * favorite-player picker.
 *
 *   node --import tsx ingest/src/ncaab/rosters.ts --sport ncaamb [--teams 150,2509]
 *
 * One request per Division I team to ESPN's `teams/{id}/roster` (about 365 a sport), cached for
 * a day. New players are inserted under the sport's provider (ESPN's athlete id, the one the box
 * scores use). A team ESPN has no roster for is counted, not fatal: the run fails only when more
 * than one team in ten comes back empty, which means the source is down, not a small school.
 */
import {
  COLLEGE_LEAGUES,
  ESPN_SITE,
  NCAAB_SPORTS,
  parseNcaabRoster,
  selectAll,
  upsertTeamRoster,
  type NcaabRoster,
  type NcaabSport,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { createDb } from '../db.js';
import { ncaabSeasonOf } from './history.js';

interface TeamRow {
  id: string;
  provider_team_id: string;
  abbreviation: string;
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<void> {
  const sport = arg('sport') as NcaabSport | null;
  if (!sport || !(NCAAB_SPORTS as readonly string[]).includes(sport))
    throw new Error('--sport ncaamb or ncaawb');
  const provider = `espn_${sport}`;
  const db = createDb();
  const client = espnCollege();
  const season = ncaabSeasonOf(new Date());
  const only = new Set(
    (arg('teams') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  // Only teams with a school: an outside opponent has no favorites to pick players for.
  const teams = (
    await selectAll<TeamRow>(db, 'teams', 'id, provider_team_id, abbreviation', (q) =>
      q.eq('provider', provider).eq('active', true).not('school_id', 'is', null).order('id'),
    )
  ).filter((t) => only.size === 0 || only.has(t.provider_team_id));
  if (teams.length === 0) throw new Error(`no ${sport} teams with a school`);

  let empty = 0;
  let total = 0;
  for (const team of teams.sort((a, b) => a.abbreviation.localeCompare(b.abbreviation))) {
    try {
      const doc = await client.getJson<NcaabRoster>(
        `${ESPN_SITE}${COLLEGE_LEAGUES[sport].site}/teams/${team.provider_team_id}/roster`,
        86_400_000,
      );
      const entries = parseNcaabRoster(doc);
      if (entries.length === 0) throw new Error('empty roster');
      const r = await upsertTeamRoster(db, { provider, sport, teamId: team.id, season, entries });
      total += r.written;
      console.log(`${team.abbreviation}: ${r.written} (${r.newPlayers} new, ${r.removed} removed)`);
    } catch (err) {
      empty += 1;
      console.error(`${team.abbreviation} (${team.provider_team_id}): ${String(err)}`);
    }
  }
  console.log(
    `${sport} ${season}: ${total} roster rows across ${teams.length - empty} of ${teams.length} teams`,
  );
  if (empty * 10 > teams.length) {
    console.error(`${empty} teams failed: the source looks down`);
    process.exit(1);
  }
}

const isEntrypoint = process.argv[1] != null && /[\\/]ncaab[\\/]rosters\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
