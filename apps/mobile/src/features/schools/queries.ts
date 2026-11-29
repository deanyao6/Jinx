import { useQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';
import { TEAM_COLUMNS, type Team } from '@/features/teams/queries';

import type { School } from './picker';

export const schoolKeys = {
  directory: ['schools', 'directory', 'v1'] as const,
  search: (q: string) => ['schools', 'search', q] as const,
  teams: (ids: readonly string[]) => ['schools', 'teams', [...ids].sort().join(',')] as const,
};

/** Every school with its latest conference and teams (`school_directory()`), kept a day. */
export function useSchoolDirectory(enabled = true) {
  return useQuery({
    queryKey: schoolKeys.directory,
    enabled,
    queryFn: async (): Promise<School[]> => {
      const { data, error } = await supabase.rpc('school_directory');
      if (error) throw error;
      return (data ?? []) as School[];
    },
    staleTime: 24 * 60 * 60_000,
  });
}

export type SchoolHit = School & { match_alias: string | null; tier: number; quality: number };

/** Names, aliases ("bama", "the u"), ESPN's location and city, through `search_schools()`. */
export function useSearchSchools(query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: schoolKeys.search(q.toLowerCase()),
    enabled: q.length >= 2,
    queryFn: async (): Promise<SchoolHit[]> => {
      const { data, error } = await supabase.rpc('search_schools', { p_query: q, p_limit: 20 });
      if (error) throw error;
      return (data ?? []) as SchoolHit[];
    },
    staleTime: 60_000,
  });
}

/** The full team rows for a school's ids, so a pick joins the same `Team[]` favorites list. */
export async function fetchTeams(ids: readonly string[]): Promise<Team[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('teams')
    .select(TEAM_COLUMNS)
    .in('id', [...ids]);
  if (error) throw error;
  return (data ?? []) as Team[];
}
