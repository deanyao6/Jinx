/**
 * College football current rosters into `team_rosters`, for the favorite-player picker.
 *
 *   npx tsx ingest/src/ncaaf/rosters.ts [--teams 194,130] [--level fbs]
 *
 * One request per Division I team to ESPN's `teams/{id}/roster`, about 260 at four a second,
 * cached for a day. Players new to the provider (`espn_ncaaf`, ESPN's athlete id) are inserted
 * into `players`. A team ESPN has no roster for is counted, not fatal: the run fails only when
 * more than one team in ten comes back empty, which means the source is down, not a small school.
 */
import {
  NCAAF_PROVIDER,
  parseNcaafRoster,
  selectAll,
  upsertTeamRoster,
  type NcaafRoster,
} from '@jinx/core';

import { espnCollege } from '../college/espn.js';
import { ESPN_SITE, COLLEGE_LEAGUES } from '@jinx/core';
import { createDb } from '../db.js';
import { seasonOf } from './backfill.js';

interface TeamRow {
  id: string;
  provider_team_id: string;
  abbreviation: string;
  school_id: string | null;
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : null;
}

async function main(): Promise<void> {
  const db = createDb();
  const client = espnCollege();
  const season = seasonOf(new Date());
  const only = new Set(
    arg('teams')
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? [],
  );
  // Only teams with a school: a lower-division opponent has no favorites to pick players for.
  const teams = (
    await selectAll<TeamRow>(db, 'teams', 'id, provider_team_id, abbreviation, school_id', (q) =>
      q.eq('provider', NCAAF_PROVIDER).eq('active', true).not('school_id', 'is', null),
    )
  ).filter((t) => only.size === 0 || only.has(t.provider_team_id));
  if (teams.length === 0) throw new Error('no college football teams with a school');

  let empty = 0;
  let total = 0;
  for (const team of teams.sort((a, b) => a.abbreviation.localeCompare(b.abbreviation))) {
    try {
      const doc = await client.getJson<NcaafRoster>(
        `${ESPN_SITE}${COLLEGE_LEAGUES.ncaaf.site}/teams/${team.provider_team_id}/roster`,
        86_400_000,
      );
      const entries = parseNcaafRoster(doc);
      if (entries.length === 0) throw new Error('empty roster');
      const r = await upsertTeamRoster(db, {
        provider: NCAAF_PROVIDER,
        sport: 'ncaaf',
        teamId: team.id,
        season,
        entries,
      });
      total += r.written;
      console.log(`${team.abbreviation}: ${r.written} (${r.newPlayers} new, ${r.removed} removed)`);
    } catch (err) {
      empty += 1;
      console.error(`${team.abbreviation} (${team.provider_team_id}): ${String(err)}`);
    }
  }
  console.log(
    `${season}: ${total} roster rows across ${teams.length - empty} of ${teams.length} teams`,
  );
  if (empty * 10 > teams.length) {
    console.error(`${empty} teams failed: the source looks down`);
    process.exit(1);
  }
}

const isEntrypoint = process.argv[1] != null && /[\\/]rosters\.ts$/.test(process.argv[1]);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
