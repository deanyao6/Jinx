/**
 * The seed files list every sport Jinx knows (seed/famous_games.json, seed/franchise_players.json),
 * but a database may not have all of them yet: hosted had no college sports when college merged
 * to main (2026-12-01). A loader that refused the whole file on one unknown team would stop the
 * daily job at its step, the way an unreachable host did from 2026-10-12 to 2026-11-29. So the
 * loaders keep only the entries whose sport is a row in this database's `sports` table, and say
 * how many they left out. Once the sport is migrated, the same run picks its entries up.
 */
import type { MinimalDb } from '@jinx/core';

export async function knownSports(db: MinimalDb): Promise<Set<string>> {
  const { data, error } = await db.from('sports').select('id');
  if (error) throw new Error(`sports: ${error.message}`);
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

/** Entries for sports this database has, and a log line naming the sports it left out. */
export function forKnownSports<T extends { sport: string }>(
  entries: readonly T[],
  known: ReadonlySet<string>,
  what: string,
): { kept: T[]; note: string | null } {
  const kept = entries.filter((e) => known.has(e.sport));
  const skipped = entries.filter((e) => !known.has(e.sport));
  if (skipped.length === 0) return { kept, note: null };
  const sports = [...new Set(skipped.map((e) => e.sport))].sort().join(', ');
  return {
    kept,
    note: `${what}: left out ${skipped.length} entr${skipped.length === 1 ? 'y' : 'ies'} for ${sports}, not in this database's sports yet`,
  };
}

/**
 * The UTC date of each sport's earliest game in this database, for the sports named. Hosted keeps
 * games from 2016 on (Dean's choice), local from 2000, so a curated famous game from 2006 is real
 * on one and absent from the other; a sport with no games yet is absent from the map.
 */
export async function firstGameDates(
  db: MinimalDb,
  sports: Iterable<string>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const sport of new Set(sports)) {
    const { data, error } = await db
      .from('games')
      .select('scheduled_start')
      .eq('sport_id', sport)
      .order('scheduled_start', { ascending: true })
      .limit(1);
    if (error) throw new Error(`first ${sport} game: ${error.message}`);
    const first = (data ?? [])[0] as { scheduled_start: string } | undefined;
    if (first) out.set(sport, first.scheduled_start.slice(0, 10));
  }
  return out;
}

/**
 * Entries on or after the first loaded game of their sport, and a log line naming what it left
 * out. A game's local date is its UTC date or the day before, so an entry is left out only when
 * its date is before the day before the first game's UTC date: never one the database could hold.
 */
export function withinLoadedHistory<T extends { sport: string; local_date: string }>(
  entries: readonly T[],
  firstDate: ReadonlyMap<string, string>,
  what: string,
): { kept: T[]; note: string | null } {
  const dayBefore = (d: string) =>
    new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const loaded = (e: T) => {
    const first = firstDate.get(e.sport);
    return first != null && e.local_date >= dayBefore(first);
  };
  const kept = entries.filter(loaded);
  const skipped = entries.filter((e) => !loaded(e));
  if (skipped.length === 0) return { kept, note: null };
  const list = skipped.map((e) => `${e.sport} ${e.local_date}`).join(', ');
  return {
    kept,
    note: `${what}: left out ${skipped.length} entr${skipped.length === 1 ? 'y' : 'ies'} older than this database's games (${list})`,
  };
}
