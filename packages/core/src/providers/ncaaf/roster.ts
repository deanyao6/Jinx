/**
 * ESPN's college football `teams/{id}/roster`: athletes grouped by unit (offense, defense,
 * specialTeam, injuredReserveOrOut, suspended, practiceSquad), each with `items`
 * (docs/verification.md). One entry per athlete; the group a player is filed under is the
 * status when it is not an active one.
 */
import type { RosterEntry } from '../../types.js';

export interface NcaafRoster {
  athletes?: Array<{
    position?: string;
    items?: Array<{
      id: string | number;
      displayName?: string;
      fullName?: string;
      jersey?: string | number;
      position?: { abbreviation?: string };
      status?: { type?: string };
    }>;
  }>;
}

const INACTIVE_GROUPS: Readonly<Record<string, string>> = {
  injuredReserveOrOut: 'OUT',
  suspended: 'SUS',
  practiceSquad: 'PS',
};

export function parseNcaafRoster(doc: NcaafRoster): RosterEntry[] {
  const out: RosterEntry[] = [];
  const seen = new Set<string>();
  for (const group of doc.athletes ?? []) {
    for (const a of group.items ?? []) {
      const id = String(a.id);
      const name = (a.displayName ?? a.fullName ?? '').trim();
      if (!name || seen.has(id)) continue;
      seen.add(id);
      out.push({
        providerPlayerId: id,
        fullName: name,
        position: a.position?.abbreviation ?? null,
        jersey: a.jersey != null && a.jersey !== '' ? String(a.jersey) : null,
        status: INACTIVE_GROUPS[group.position ?? ''] ?? 'A',
      });
    }
  }
  return out;
}
