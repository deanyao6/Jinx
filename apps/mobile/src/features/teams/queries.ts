import { useQuery } from '@tanstack/react-query';

import { useAuthStore } from '@/features/auth/store';
import { supabase } from '@/lib/supabase';
import type { TeamTokens } from '@/theme/reference/teams';

import { TEAM_COLOR_COLUMNS, toTeamTokens, type TeamColorsRow } from './palettes';

export const TEAM_COLUMNS =
  'id, sport_id, name, city, nickname, abbreviation, franchise_id, active';

export type Team = {
  id: string;
  sport_id: string;
  name: string;
  city: string;
  nickname: string | null;
  abbreviation: string;
  franchise_id: string;
  active: boolean;
};

export const teamPaletteKeys = {
  all: ['team-colors'] as const,
};

/**
 * Every team's palette, keyed by team id (SPEC.md 5.1, 8.2).
 *
 * 65 rows covering every MLB and NFL team. Without these, only the 14 palettes the
 * reference itself defines are available and every other team renders in the neutral grey
 * theme. The table is small and effectively static, so it is fetched once and kept a day.
 *
 * The result is a Map, which is not JSON, so `app/_layout.tsx` excludes it from the
 * persisted query cache. That costs one small request on a cold start.
 */
export function useTeamPalettes() {
  // `team_colors` is readable by authenticated users only. The provider that calls this mounts
  // above the navigator, so on an app that starts signed out the query ran as anon, got no rows
  // and cached that for a day: every palette was neutral until the next launch (found
  // 2026-09-22 after the sign-out fix). It waits for a session now.
  const signedIn = useAuthStore((s) => s.status === 'signedIn');
  return useQuery({
    queryKey: teamPaletteKeys.all,
    enabled: signedIn,
    queryFn: async (): Promise<Map<string, TeamTokens>> => {
      // Paged: with college teams the table is past PostgREST's 1,000-row cap (STATE.md trap 4).
      const rows = await allPages<TeamColorsRow>((from, to) =>
        supabase.from('team_colors').select(TEAM_COLOR_COLUMNS).order('team_id').range(from, to),
      );
      const map = new Map<string, TeamTokens>();
      for (const row of rows) map.set(row.team_id, toTeamTokens(row));
      return map;
    },
    staleTime: 24 * 60 * 60_000,
    gcTime: 24 * 60 * 60_000,
  });
}

/**
 * Every page of a PostgREST read, 1,000 rows at a time. The college catalog (about 1,700
 * teams and palettes) is past the cap, and a capped read drops rows silently (trap 4).
 */
export async function allPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  size = 1000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

/** 'pro': the four leagues, what every team picker lists. 'all': college teams too, for lookups. */
export type TeamScope = 'pro' | 'all';

export const teamKeys = {
  all: ['teams'] as const,
  // Invalidate persisted pre-MLS catalogs when this release first opens.
  list: (activeOnly: boolean, scope: TeamScope = 'pro') =>
    ['teams', 'list', activeOnly, 'mls-v1', scope] as const,
  search: (query: string, sport: string | null) => ['teams', 'search', query, sport] as const,
};

/**
 * Teams. The pickers keep the pros' layout exactly (scope 'pro', no school): college teams are
 * picked by school (features/schools). Lookups by id ask for 'all', paged past the row cap.
 */
export function useTeams(activeOnly = false, scope: TeamScope = 'pro') {
  return useQuery({
    queryKey: teamKeys.list(activeOnly, scope),
    queryFn: async (): Promise<Team[]> =>
      allPages<Team>((from, to) => {
        let q = supabase.from('teams').select(TEAM_COLUMNS).order('sport_id').order('name');
        if (activeOnly) q = q.eq('active', true);
        if (scope === 'pro') q = q.is('school_id', null);
        return q.order('id').range(from, to);
      }),
    staleTime: 24 * 60 * 60_000,
  });
}

export function useTeamsById() {
  const teams = useTeams(false, 'all');
  const map = new Map<string, Team>();
  for (const t of teams.data ?? []) map.set(t.id, t);
  return { ...teams, byId: map };
}

export type TeamSearchHit = {
  id: string;
  sport_id: string;
  name: string;
  city: string;
  abbreviation: string;
  active: boolean;
};

export function useSearchTeams(query: string, sport: string | null) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: teamKeys.search(trimmed.toLowerCase(), sport),
    queryFn: async (): Promise<TeamSearchHit[]> => {
      const { data, error } = await supabase.rpc('search_teams', {
        p_query: trimmed,
        p_sport: sport ?? undefined,
        p_limit: 8,
      });
      if (error) throw error;
      return data;
    },
    enabled: trimmed.length >= 2,
    staleTime: 60_000,
  });
}

/** Plain team name, never a logo or mark. `name` already includes the market ("Philadelphia Phillies"). */
export function teamLabel(t: { name: string }): string {
  return t.name;
}
