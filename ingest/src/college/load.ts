/**
 * Load the college reference seed files into a database (session F). Idempotent: every write is
 * an upsert on a natural key, so a rerun changes nothing.
 *
 *   node scripts/college-local.mjs                      # local, keys read from `supabase status`
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx ingest/src/college/load.ts   # hosted rollout
 *   ... load.ts --prune-unused   # after the game backfills: drop unplaced venues no game used
 *
 * Order: conferences, schools, aliases, venues (new rows, and college ESPN ids merged into the
 * pro venues they share), teams with school and home venue, team seasons, palettes (one per
 * school, written to every team of it), then `seed_official_communities()` for the D7
 * communities. Nothing here loads a game.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDb, selectAll, upsertRows } from '../db.js';

import type { ConferenceRow, SchoolRow, TeamRow, TeamSeasonsFile } from './reference.js';
import { planVenueIds, type DbVenueIds } from './venueIds.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = async <T>(f: string): Promise<T> =>
  JSON.parse(await readFile(path.join(REPO, f), 'utf8')) as T;

interface VenueSeed {
  key: string;
  merge_into: string | null;
  name: string;
  city: string | null;
  state: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  tz?: string | null;
  elevation_ft?: number | null;
  geofence_m: number;
  aliases: string[];
  games: number;
  provider_ids: Record<string, string[]>;
  home_of: Record<string, string[]>;
}
interface PaletteSeed {
  school_key: string;
  fill_hex: string;
  on_fill_hex: string;
  primary_light_hex: string;
  secondary_light_hex: string;
  primary_dark_hex: string;
  secondary_dark_hex: string;
  source: string;
}

const sortKeys = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

export async function load(log: (s: string) => void = console.log): Promise<void> {
  const db = createDb();
  const conferences = await read<ConferenceRow[]>('seed/college_conferences.json');
  const schools = await read<SchoolRow[]>('seed/college_schools.json');
  const aliases = await read<{ aliases: Record<string, string[]> }>('seed/college_aliases.json');
  const teams = await read<TeamRow[]>('seed/college_teams.json');
  const seasons = await read<TeamSeasonsFile>('seed/college_team_seasons.json');
  const venues = (await read<{ venues: VenueSeed[] }>('seed/college_venues.json')).venues;
  const palettes = (await read<{ schools: PaletteSeed[] }>('seed/college_colors.json')).schools;

  await upsertRows(
    db,
    'conferences',
    conferences.map((c) => ({
      key: c.key,
      name: c.name,
      short_name: c.short_name,
      abbreviation: c.abbreviation,
      provider_ids: c.provider_ids,
    })),
    'key',
  );
  const confId = new Map(
    (await selectAll<{ id: string; key: string }>(db, 'conferences', 'id, key')).map((r) => [
      r.key,
      r.id,
    ]),
  );
  log(`conferences: ${confId.size}`);

  await upsertRows(
    db,
    'schools',
    schools.map((s) => ({
      key: s.key,
      short_name: s.short_name,
      name: s.name,
      espn_location: s.espn_location,
      mascot: s.mascot,
      home_city: s.home_city,
      state: s.state,
      espn_school_id: s.espn_school_id,
      color_hex: s.color_hex,
      alternate_color_hex: s.alternate_color_hex,
    })),
    'key',
  );
  const schoolId = new Map(
    (await selectAll<{ id: string; key: string }>(db, 'schools', 'id, key')).map((r) => [
      r.key,
      r.id,
    ]),
  );
  log(`schools: ${schoolId.size}`);

  const aliasRows = Object.entries(aliases.aliases).flatMap(([key, list]) => {
    const id = schoolId.get(key);
    if (!id) throw new Error(`college_aliases.json names an unknown school "${key}"`);
    return list.map((alias) => ({ school_id: id, alias }));
  });
  await upsertRows(db, 'school_aliases', aliasRows, 'school_id,alias', { ignoreDuplicates: true });
  log(`school aliases: ${aliasRows.length}`);

  // Venues: college ids join a pro venue's row; the rest are new rows. The seed decides which
  // row holds each college ESPN id (venueIds.ts): an id it moved leaves the old row, and that
  // row's games of the sport follow it, so a rerun of the geocoder never leaves an id on two
  // rows or games on the wrong building (session I, finding 22).
  const existing = await selectAll<DbVenueIds>(db, 'venues', 'id, key, provider_ids');
  const plan = planVenueIds(venues, existing);
  const byKey = new Map(existing.map((v) => [v.key, v]));
  const merged = venues.filter((v) => v.merge_into);
  for (const key of new Set(merged.map((v) => v.merge_into!)))
    if (!byKey.has(key)) throw new Error(`college venue merges into unknown venue "${key}"`);
  const fresh = venues.filter((v) => !v.merge_into);
  const freshKeys = new Set(fresh.map((v) => v.key));
  // Rows outside the seed's own (pro venues, rows that left the seed) first, so an id is off its
  // old row before its new one claims it.
  let patched = 0;
  for (const [key, ids] of plan.providerIds) {
    const row = byKey.get(key);
    if (!row || freshKeys.has(key)) continue;
    if (JSON.stringify(sortKeys(row.provider_ids ?? {})) === JSON.stringify(sortKeys(ids)))
      continue;
    const { error } = await db.from('venues').update({ provider_ids: ids }).eq('id', row.id);
    if (error) throw new Error(`venue ${key}: ${error.message}`);
    patched++;
  }
  await upsertRows(
    db,
    'venues',
    fresh.map((v) => ({
      key: v.key,
      name: v.name,
      city: v.city,
      state: v.state,
      country: v.country,
      lat: v.lat,
      lng: v.lng,
      tz: v.tz ?? null,
      elevation_ft: v.elevation_ft ?? null,
      geofence_m: v.geofence_m,
      provider_ids: plan.providerIds.get(v.key) ?? v.provider_ids,
    })),
    'key',
  );
  const venueId = new Map(
    (await selectAll<{ id: string; key: string }>(db, 'venues', 'id, key')).map((r) => [
      r.key,
      r.id,
    ]),
  );
  for (const m of plan.moves) {
    const to = venueId.get(m.toKey);
    if (!to) throw new Error(`venue ${m.toKey} missing after load`);
    const { data, error } = await db
      .from('games')
      .update({ venue_id: to })
      .eq('venue_id', m.fromId)
      .in('sport_id', [...m.sports])
      .select('id');
    if (error) throw new Error(`games ${m.fromKey} -> ${m.toKey}: ${error.message}`);
    log(
      `venues: ${m.field} moved ${m.fromKey} -> ${m.toKey}, ${(data ?? []).length} ${m.sports.join('/')} games`,
    );
  }
  for (const a of plan.ambiguous) log(`venues: games left in place, ids went two ways: ${a}`);
  log(`venues: ${patched} rows outside the seed had their college ESPN ids corrected`);
  const aliasesOut = venues.flatMap((v) => {
    const id = venueId.get(v.merge_into ?? v.key);
    return id ? v.aliases.map((alias) => ({ venue_id: id, alias })) : [];
  });
  await upsertRows(db, 'venue_aliases', aliasesOut, 'venue_id,alias', { ignoreDuplicates: true });
  log(
    `venues: ${fresh.length} new, ${merged.length} pro venues gained college ids, ${aliasesOut.length} aliases`,
  );

  // A team's home venue was decided by seed/scripts/college_venues.py (`team_homes`): its
  // most-used home venue within 50 km of its school's city.
  const teamHomes =
    (await read<{ team_homes: Record<string, string> }>('seed/college_venues.json')).team_homes ??
    {};
  await upsertRows(
    db,
    'teams',
    teams.map((t) => ({
      sport_id: t.sport_id,
      name: t.name,
      city: t.city,
      abbreviation: t.abbreviation,
      nickname: t.nickname,
      provider: t.provider,
      provider_team_id: t.provider_team_id,
      franchise_id: t.franchise_id,
      active: true,
      school_id: schoolId.get(t.school_key) ?? null,
      home_venue_id: venueId.get(teamHomes[`${t.sport_id}:${t.provider_team_id}`] ?? '') ?? null,
    })),
    'provider,provider_team_id',
  );
  // A college venue an earlier load wrote under a key the seed no longer has (a rerun of the
  // geocoder can rename or merge one) goes, when nothing refers to it: after the game moves
  // above took its games and the team homes above stopped pointing at it.
  const keep = new Set(fresh.map((v) => v.key));
  const stale = (
    await selectAll<{ id: string; key: string }>(db, 'venues', 'id, key', (q) =>
      q.like('key', 'college-%'),
    )
  ).filter((v) => !keep.has(v.key));
  let pruned = 0;
  for (const v of stale) {
    const used = await db.from('games').select('id').eq('venue_id', v.id).limit(1);
    const home = await db.from('teams').select('id').eq('home_venue_id', v.id).limit(1);
    if ((used.data ?? []).length || (home.data ?? []).length) continue;
    await db.from('communities').delete().eq('venue_id', v.id);
    const { error } = await db.from('venues').delete().eq('id', v.id);
    if (error) throw new Error(`prune venue ${v.key}: ${error.message}`);
    pruned++;
  }
  if (stale.length)
    log(`venues: pruned ${pruned} of ${stale.length} no longer in the seed (the rest are in use)`);
  const collegeTeams = await selectAll<{
    id: string;
    provider: string;
    provider_team_id: string;
    school_id: string | null;
  }>(db, 'teams', 'id, provider, provider_team_id, school_id', (q) =>
    q.not('school_id', 'is', null),
  );
  const teamId = new Map(collegeTeams.map((t) => [`${t.provider}:${t.provider_team_id}`, t.id]));
  log(
    `teams: ${collegeTeams.length}, ${teams.filter((t) => teamHomes[`${t.sport_id}:${t.provider_team_id}`]).length} with a home venue`,
  );

  const tsRows: Record<string, unknown>[] = [];
  for (const [sport, bySeason] of Object.entries(seasons))
    for (const [season, rows] of Object.entries(bySeason))
      for (const [espnId, conf, level, division] of rows) {
        const id = teamId.get(`espn_${sport}:${espnId}`);
        if (!id) throw new Error(`team season for unknown team ${sport} ${espnId}`);
        tsRows.push({
          team_id: id,
          season: Number(season),
          conference_id: conf ? (confId.get(conf) ?? null) : null,
          division_level: level,
          conference_division: division,
        });
      }
  await upsertRows(db, 'team_seasons', tsRows, 'team_id,season', { chunkSize: 1000 });
  log(`team seasons: ${tsRows.length}`);

  const palette = new Map(palettes.map((p) => [p.school_key, p]));
  const keyOfSchool = new Map([...schoolId.entries()].map(([k, id]) => [id, k]));
  const colorRows = collegeTeams.flatMap((t) => {
    const p = palette.get(keyOfSchool.get(t.school_id!) ?? '');
    if (!p) return [];
    return [
      {
        team_id: t.id,
        fill_hex: p.fill_hex,
        on_fill_hex: p.on_fill_hex,
        primary_light_hex: p.primary_light_hex,
        secondary_light_hex: p.secondary_light_hex,
        primary_dark_hex: p.primary_dark_hex,
        secondary_dark_hex: p.secondary_dark_hex,
        source: p.source === 'hand_tuned' ? 'hand_tuned' : 'espn_tuned',
      },
    ];
  });
  await upsertRows(db, 'team_colors', colorRows, 'team_id');
  log(`palettes: ${colorRows.length} team rows from ${palette.size} schools`);

  const { error } = await db.rpc('seed_official_communities');
  if (error) throw new Error(`seed_official_communities: ${error.message}`);
  log('communities: seeded');
}

/**
 * After the game backfills: a college venue with no coordinates that no game uses goes (pgTAP
 * 046, "no venue without coordinates is left without a game"). ESPN lists venues for games the
 * backfills keep out (a Division II opponent's field: Burke-Tarr Stadium, Younts Stadium), and the
 * seed cannot know which until the games are loaded. A team whose home it was loses that home;
 * with no game there it was never visited. A placed venue stays whether used or not.
 */
export async function pruneUnused(db = createDb(), log = console.log): Promise<number> {
  const unplaced = await selectAll<{ id: string; key: string }>(db, 'venues', 'id, key', (q) =>
    q.like('key', 'college-%').is('lat', null),
  );
  let pruned = 0;
  for (const v of unplaced) {
    const used = await db.from('games').select('id').eq('venue_id', v.id).limit(1);
    if (used.error) throw new Error(`games at ${v.key}: ${used.error.message}`);
    if ((used.data ?? []).length) continue;
    const homes = await db.from('teams').update({ home_venue_id: null }).eq('home_venue_id', v.id);
    if (homes.error) throw new Error(`teams at ${v.key}: ${homes.error.message}`);
    await db.from('communities').delete().eq('venue_id', v.id);
    const { error } = await db.from('venues').delete().eq('id', v.id);
    if (error) throw new Error(`prune venue ${v.key}: ${error.message}`);
    pruned++;
  }
  log(`venues: pruned ${pruned} of ${unplaced.length} without coordinates (no game uses them)`);
  return pruned;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--prune-unused')) await pruneUnused();
  else await load();
}
