/**
 * ESPN's college basketball `teams/{id}/roster`, men's and women's: one flat `athletes` list
 * (football's groups athletes by unit; basketball does not), each with its status. Verified on
 * Duke's two rosters, 2026-12-01 (ingest/fixtures/college/basketball/*-roster-150-duke-2026.json).
 */
import type { RosterEntry } from '../../types.js';

export interface NcaabRoster {
  athletes?: Array<{
    id: string | number;
    displayName?: string;
    fullName?: string;
    jersey?: string | number;
    position?: { abbreviation?: string };
    status?: { type?: string };
  }>;
}

export function parseNcaabRoster(doc: NcaabRoster): RosterEntry[] {
  const out: RosterEntry[] = [];
  const seen = new Set<string>();
  for (const a of doc.athletes ?? []) {
    const id = String(a.id);
    const name = (a.displayName ?? a.fullName ?? '').trim();
    if (!name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      providerPlayerId: id,
      fullName: name,
      position: a.position?.abbreviation ?? null,
      jersey: a.jersey != null && a.jersey !== '' ? String(a.jersey) : null,
      // Anything but active (injured, redshirt, suspended) is kept, marked out.
      status: (a.status?.type ?? 'active') === 'active' ? 'A' : 'OUT',
    });
  }
  return out;
}
