/**
 * The seed is the authority on which venue row holds each college ESPN venue id (session I,
 * finding 22). load.ts used to add the seed's ids to whatever a database already had, so when a
 * rerun of seed/scripts/college_venues.py moved an id (Northwestern football from Welsh-Ryan Arena
 * to Ryan Field) or merged a row into a pro venue (Levi's Stadium), the old row kept the id, two
 * rows answered for it, and its games stayed on the wrong building.
 *
 * planVenueIds is pure: given the seed and the venue rows a database has, it says which rows'
 * ids change and where games follow. load.ts applies it.
 */

/** The three ESPN venue id namespaces college games use, and the sports each one carries. */
export const COLLEGE_VENUE_FIELDS = {
  espn_football_venue_ids: ['ncaaf'],
  espn_venue_ids: ['ncaamb', 'ncaawb'],
  espn_soccer_venue_ids: ['ncaams', 'ncaaws'],
} as const;
export type CollegeVenueField = keyof typeof COLLEGE_VENUE_FIELDS;
const FIELDS = Object.keys(COLLEGE_VENUE_FIELDS) as CollegeVenueField[];

export interface SeedVenueIds {
  key: string;
  merge_into: string | null;
  provider_ids: Partial<Record<string, string[]>>;
}
export interface DbVenueIds {
  id: string;
  key: string;
  provider_ids: Record<string, unknown> | null;
}
export interface GameMove {
  /** The row the games are on now. */
  fromId: string;
  fromKey: string;
  /** The seed key (a college row or the pro venue it merges into) that owns the ids now. */
  toKey: string;
  sports: readonly string[];
  field: CollegeVenueField;
}
export interface VenueIdPlan {
  /** Every seed owner's provider_ids, and every existing row whose ids change. By key. */
  providerIds: Map<string, Record<string, unknown>>;
  moves: GameMove[];
  /** A row that lost ids to more than one owner, or kept some: its games cannot be split by id. */
  ambiguous: string[];
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const isCollegeRow = (key: string) => key.startsWith('college-');

export function planVenueIds(seed: SeedVenueIds[], existing: DbVenueIds[]): VenueIdPlan {
  // Who owns each id the seed mentions: a row's own key, or the pro venue it merges into.
  const owner = new Map<string, string>();
  const given = new Map<string, Partial<Record<CollegeVenueField, string[]>>>();
  for (const v of seed) {
    const at = v.merge_into ?? v.key;
    const mine = given.get(at) ?? {};
    for (const f of FIELDS)
      for (const id of ids(v.provider_ids[f])) {
        owner.set(`${f}:${id}`, at);
        mine[f] = [...new Set([...(mine[f] ?? []), id])];
      }
    given.set(at, mine);
  }

  const providerIds = new Map<string, Record<string, unknown>>();
  const moves: GameMove[] = [];
  const ambiguous: string[] = [];
  const seen = new Set<string>();
  for (const row of existing) {
    seen.add(row.key);
    const have = row.provider_ids ?? {};
    const out: Record<string, unknown> = { ...have };
    let changed = false;
    for (const f of FIELDS) {
      const before = ids(have[f]);
      // Keep an id the seed gives this row; drop one it gives another row; an id the seed never
      // mentions stays on a pro venue (its NBA or MLS id) and leaves a college row.
      const kept = before.filter((id) => {
        const o = owner.get(`${f}:${id}`);
        return o ? o === row.key : !isCollegeRow(row.key);
      });
      const after = [...new Set([...kept, ...(given.get(row.key)?.[f] ?? [])])].sort();
      const lost = before.filter((id) => !kept.includes(id));
      if (after.join() !== [...before].sort().join()) changed = true;
      if (after.length) out[f] = after;
      else delete out[f];
      if (!lost.length) continue;
      const to = new Set(lost.map((id) => owner.get(`${f}:${id}`)).filter(Boolean) as string[]);
      if (to.size === 1 && !after.length)
        moves.push({
          fromId: row.id,
          fromKey: row.key,
          toKey: [...to][0]!,
          sports: COLLEGE_VENUE_FIELDS[f],
          field: f,
        });
      else if (to.size)
        ambiguous.push(
          `${row.key}: ${f} lost ${lost.join(', ')} to ${[...to].join(', ')}${after.length ? ` and kept ${after.join(', ')}` : ''}`,
        );
    }
    if (changed || given.has(row.key)) providerIds.set(row.key, out);
  }
  // Seed rows the database does not have yet.
  for (const [key, mine] of given) if (!seen.has(key)) providerIds.set(key, { ...mine });
  return { providerIds, moves, ambiguous };
}
